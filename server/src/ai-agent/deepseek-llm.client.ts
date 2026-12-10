import { Injectable, Logger } from '@nestjs/common';
import { BusinessException } from '../common/exceptions/business.exception';
import type { ToolDescriptor } from './tool-registry.service';

export interface LlmToolCall {
  id: string;
  name: string;
  /** 参数 JSON 字符串 */
  arguments: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_call_id?: string;
  /** 请求消息中的工具调用（标准 OpenAI 格式） */
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  /** 思考模式模型的推理内容（带工具调用的 assistant 消息需原样回传） */
  reasoning_content?: string;
}

export interface LlmCredentials {
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** 单次模型调用的 token 用量（服务商返回 usage 时才有） */
export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LlmChatResult {
  content: string | null;
  toolCalls: LlmToolCall[];
  /** 思考模式模型的推理内容（后续请求需回传） */
  reasoningContent?: string | null;
  /** token 用量；服务商未返回时为 undefined */
  usage?: LlmUsage;
}

export interface LlmDelta {
  text?: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
}

/** 对话选项：思考强度、流式回调与取消信号 */
export interface ChatOptions {
  /**
   * 思考强度（DeepSeek v4 思考模式）：low / medium / high / max。
   * 默认 high。仅对 DeepSeek 思考模型生效，其它服务商忽略。
   */
  reasoningEffort?: string;
  /** 流式文本增量回调（工具调用参数不回调） */
  onDelta?: (delta: LlmDelta) => void;
  /** 客户端断开 / 用户点停止时取消上游请求，避免继续烧 token */
  signal?: AbortSignal;
}

/** 模型客户端抽象：测试注入 FakeLlmClient，生产走 OpenAI 兼容协议 */
export interface AgentLlmClient {
  /**
   * 对话（支持流式）：opts.onDelta 每收到一段文本增量即回调（工具调用参数不回调）。
   * 实现可选择忽略 onDelta（非流式），但建议支持以获得流式体验。
   */
  chat(
    credentials: LlmCredentials,
    messages: LlmMessage[],
    tools: ToolDescriptor[],
    opts?: ChatOptions,
  ): Promise<LlmChatResult>;

  /** 连接测试：用最小请求验证 Key/地址/模型是否可用 */
  testConnection(credentials: LlmCredentials): Promise<ConnectionTestResult>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 带重试语义的上游错误（区分「可重试」「已向客户端输出过文本」） */
class LlmRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
    readonly retryAfterMs?: number,
    readonly emitted = false,
    readonly body = '',
  ) {
    super(message);
    this.name = 'LlmRequestError';
  }
}

/** OpenAI 兼容 Chat Completions 客户端（支持流式 + function calling + 重试/取消） */
@Injectable()
export class DeepSeekLlmClient implements AgentLlmClient {
  private readonly logger = new Logger(DeepSeekLlmClient.name);
  private readonly timeoutMs = 60_000;

  async chat(
    credentials: LlmCredentials,
    messages: LlmMessage[],
    tools: ToolDescriptor[],
    opts?: ChatOptions,
  ): Promise<LlmChatResult> {
    const maxAttempts = Math.max(1, Number(process.env.AI_LLM_MAX_ATTEMPTS ?? 3) || 3);
    let includeUsage = true;
    let attempt = 0;
    let lastError: unknown;

    while (attempt < maxAttempts) {
      attempt++;
      this.throwIfAborted(opts?.signal);
      try {
        return await this.requestOnce(credentials, messages, tools, opts, includeUsage);
      } catch (err) {
        lastError = err;
        /**
         * 兼容性回退：部分 OpenAI 兼容服务商不认识 `stream_options`。
         * 只在 400 且错误体明确提到该字段时去掉它重发一次，不计入重试次数。
         */
        if (
          includeUsage &&
          err instanceof LlmRequestError &&
          err.status === 400 &&
          /stream_options/i.test(err.body)
        ) {
          includeUsage = false;
          attempt--;
          this.logger.warn('服务商不支持 stream_options，已关闭 token 用量统计后重试');
          continue;
        }
        if (!this.shouldRetry(err, opts?.signal) || attempt >= maxAttempts) break;
        const waitMs = this.retryDelay(err, attempt);
        this.logger.warn(
          `LLM 调用失败（第 ${attempt}/${maxAttempts} 次）：${(err as Error).message}，${waitMs}ms 后重试`,
        );
        await sleep(waitMs);
      }
    }

    throw this.toBusinessError(lastError);
  }

  /** 单次请求：发请求 + 解析 SSE 流（不重试） */
  private async requestOnce(
    credentials: LlmCredentials,
    messages: LlmMessage[],
    tools: ToolDescriptor[],
    opts: ChatOptions | undefined,
    includeUsage: boolean,
  ): Promise<LlmChatResult> {
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    // DeepSeek v4 思考模式：默认开启思考，强度由 reasoning_effort 控制；
    // 思考模式下 temperature/top_p 等不生效，因此 DeepSeek 不发 temperature。
    // 非 DeepSeek（其它 OpenAI 兼容服务商）仍沿用原逻辑，发送 temperature 不加思考参数。
    const body: Record<string, unknown> = {
      model: credentials.model,
      messages,
      tools,
      tool_choice: 'auto',
      max_tokens: 4096,
      stream: true,
    };
    if (includeUsage) body.stream_options = { include_usage: true };
    if (this.isDeepSeek(credentials)) {
      // 思考强度：none=关闭思考（thinking.disabled，不设 reasoning_effort）
      //            low/high/max=开启思考 + reasoning_effort（默认 high）
      const effort = opts?.reasoningEffort || 'high';
      if (effort === 'none') {
        body.thinking = { type: 'disabled' };
      } else {
        body.thinking = { type: 'enabled' };
        body.reasoning_effort = effort;
      }
    } else {
      body.temperature = 0.2;
    }

    // 超时与客户端取消共用一个 controller：任一条件触发都终止 fetch 与流读取
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    const onAbort = (): void => controller.abort();
    opts?.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${credentials.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (err) {
        throw this.mapFetchError(err, timedOut, opts?.signal);
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        this.logger.error(`LLM 返回 ${res.status}: ${text.slice(0, 300)}`);
        const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
        throw new LlmRequestError(
          `LLM 返回 HTTP ${res.status}`,
          res.status,
          retryable,
          this.parseRetryAfter(res.headers.get('retry-after')),
          false,
          text,
        );
      }

      if (!res.body) {
        throw new LlmRequestError('AI 服务无响应内容', 0, false);
      }

      // 流式解析：data: {...} 逐行；累积文本增量、推理内容、工具调用参数与 usage
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let reasoningContent = '';
      let emitted = false;
      let usage: LlmUsage | undefined;
      const toolCalls: Array<{ index: number; id: string; name: string; arguments: string }> = [];
      let finished = false;

      try {
        while (!finished) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === '[DONE]') {
              finished = true;
              break;
            }
            try {
              const json = JSON.parse(payload) as {
                choices?: Array<{
                  delta?: {
                    content?: string | null;
                    reasoning_content?: string | null;
                    tool_calls?: Array<{
                      index?: number;
                      id?: string;
                      function?: { name?: string; arguments?: string };
                    }>;
                  };
                }>;
                usage?: {
                  prompt_tokens?: number;
                  completion_tokens?: number;
                  total_tokens?: number;
                } | null;
              };
              if (json.usage) {
                const promptTokens = Number(json.usage.prompt_tokens) || 0;
                const completionTokens = Number(json.usage.completion_tokens) || 0;
                usage = {
                  promptTokens,
                  completionTokens,
                  totalTokens: Number(json.usage.total_tokens) || promptTokens + completionTokens,
                };
              }
              const delta = json.choices?.[0]?.delta;
              if (!delta) continue;
              if (delta.content) {
                content += delta.content;
                emitted = true;
                opts?.onDelta?.({ text: delta.content });
              }
              if (delta.reasoning_content) {
                reasoningContent += delta.reasoning_content;
              }
              for (const tc of delta.tool_calls ?? []) {
                const idx = tc.index ?? 0;
                let entry = toolCalls.find((t) => t.index === idx);
                if (!entry) {
                  entry = { index: idx, id: '', name: '', arguments: '' };
                  toolCalls.push(entry);
                }
                if (tc.id) entry.id = tc.id;
                if (tc.function?.name) entry.name = tc.function.name;
                if (tc.function?.arguments) entry.arguments += tc.function.arguments;
              }
            } catch {
              // 忽略无法解析的中间行
            }
          }
        }
      } catch (err) {
        throw this.mapFetchError(err, timedOut, opts?.signal, emitted);
      }

      return {
        content: content || null,
        toolCalls: toolCalls.map((t) => ({ id: t.id, name: t.name, arguments: t.arguments || '{}' })),
        reasoningContent: reasoningContent || null,
        usage,
      };
    } finally {
      clearTimeout(timer);
      opts?.signal?.removeEventListener('abort', onAbort);
    }
  }

  async testConnection(credentials: LlmCredentials): Promise<ConnectionTestResult> {
    const url = `${credentials.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${credentials.apiKey}`,
        },
        body: JSON.stringify({
          model: credentials.model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
          stream: false,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return { ok: true, message: '连接成功' };
      if (res.status === 401) return { ok: false, message: 'API Key 无效，请检查' };
      if (res.status === 404) {
        return { ok: false, message: '模型名或接口地址不存在，请检查' };
      }
      /**
       * 只回状态码，不回上游响应体。
       * 原先是 `服务返回错误（${res.status}）：${text.slice(0, 120)}` —— 由于
       * baseUrl 由用户自由填写，这个回显等于把服务器变成了内网探测代理：
       * 指向任意内网地址，就能把对方的响应内容读到客户端。
       */
      return { ok: false, message: `服务返回错误（HTTP ${res.status}），请检查接口地址与密钥` };
    } catch {
      return { ok: false, message: '无法连接服务，请检查 API 地址与网络' };
    }
  }

  /** 是否为 DeepSeek 官方端点：仅对 DeepSeek 发送 thinking/reasoning_effort（思考模式） */
  private isDeepSeek(credentials: LlmCredentials): boolean {
    return /deepseek\.com/i.test(credentials.baseUrl) || /^deepseek[-/]/i.test(credentials.model);
  }

  private throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw new BusinessException('对话已取消', 40046);
  }

  /**
   * 把 fetch / 流读取阶段的异常统一成 LlmRequestError。
   * - 用户取消：抛 BusinessException（不重试，也不向已断开的客户端写错误）
   * - 超时 / 网络错误：可重试
   * - 已经向客户端输出过文本后再中断：不可重试，否则前端会出现重复文本
   */
  private mapFetchError(
    err: unknown,
    timedOut: boolean,
    signal: AbortSignal | undefined,
    emitted = false,
  ): BusinessException | LlmRequestError {
    if (signal?.aborted) return new BusinessException('对话已取消', 40046);
    if (err instanceof BusinessException) return err;
    const message = timedOut ? 'AI 请求超时' : `AI 服务连接失败：${(err as Error).message}`;
    return new LlmRequestError(message, 0, !emitted, undefined, emitted);
  }

  private shouldRetry(err: unknown, signal?: AbortSignal): boolean {
    if (signal?.aborted) return false;
    if (err instanceof BusinessException) return false;
    if (err instanceof LlmRequestError) return err.retryable && !err.emitted;
    return false;
  }

  /** 指数退避 + 抖动；429 优先尊重上游 Retry-After */
  private retryDelay(err: unknown, attempt: number): number {
    const base = Math.max(1, Number(process.env.AI_LLM_RETRY_BASE_MS ?? 1000) || 1000);
    const exponential = Math.min(base * 2 ** (attempt - 1), 8000);
    const jitter = Math.floor(Math.random() * Math.min(250, base));
    const retryAfter = err instanceof LlmRequestError ? err.retryAfterMs : undefined;
    return Math.min(Math.max(retryAfter ?? exponential + jitter, 0), 10_000);
  }

  private parseRetryAfter(value: string | null): number | undefined {
    if (!value) return undefined;
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const at = Date.parse(value);
    return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
  }

  /** 重试耗尽后的用户可见错误（沿用既有业务错误码，便于前端识别） */
  private toBusinessError(err: unknown): BusinessException {
    if (err instanceof BusinessException) return err;
    if (err instanceof LlmRequestError) {
      if (err.status === 401) return new BusinessException('API Key 无效，请检查配置', 40031);
      if (err.status === 404 || /model/i.test(err.body)) {
        return new BusinessException('模型名或接口地址不正确，请检查配置', 40041);
      }
      if (err.status === 429) {
        return new BusinessException('AI 服务繁忙，请稍后再试', 40047);
      }
      if (/超时/.test(err.message)) {
        return new BusinessException('AI 响应超时，请稍后再试', 40030);
      }
    }
    return new BusinessException('AI 服务暂时不可用，请稍后再试', 40030);
  }
}
