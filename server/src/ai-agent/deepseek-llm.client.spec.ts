import { DeepSeekLlmClient } from './deepseek-llm.client';
import type { LlmCredentials, LlmMessage } from './deepseek-llm.client';
import { BusinessException } from '../common/exceptions/business.exception';

const credentials: LlmCredentials = {
  apiKey: 'sk-test',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-flash',
};
const messages: LlmMessage[] = [{ role: 'user', content: '你好' }];

const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;

/** 构造一个流式 SSE 响应 */
function streamResponse(chunks: string[], init?: ResponseInit): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    ...init,
  });
}

describe('DeepSeekLlmClient', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    // 测试里不要真的等 1 秒退避
    process.env.AI_LLM_RETRY_BASE_MS = '1';
    process.env.AI_LLM_MAX_ATTEMPTS = '3';
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.AI_LLM_RETRY_BASE_MS;
    delete process.env.AI_LLM_MAX_ATTEMPTS;
  });

  it('解析流式文本、工具调用参数分片与 usage', async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        sse({ choices: [{ delta: { content: '你好' } }] }),
        sse({
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, id: 'c1', function: { name: 'query_stock', arguments: '{"a"' } }],
              },
            },
          ],
        }),
        sse({
          choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':1}' } }] } }],
        }),
        sse({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }),
        'data: [DONE]\n\n',
      ]),
    );

    const result = await new DeepSeekLlmClient().chat(credentials, messages, []);
    expect(result.content).toBe('你好');
    expect(result.toolCalls).toEqual([{ id: 'c1', name: 'query_stock', arguments: '{"a":1}' }]);
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('429 后按退避重试，第二次成功', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(streamResponse([sse({ choices: [{ delta: { content: 'ok' } }] })]));

    const result = await new DeepSeekLlmClient().chat(credentials, messages, []);
    expect(result.content).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('401 不重试，直接转成 Key 无效业务错误', async () => {
    fetchMock.mockResolvedValue(new Response('unauthorized', { status: 401 }));

    await expect(new DeepSeekLlmClient().chat(credentials, messages, [])).rejects.toThrow('API Key 无效');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('客户端已取消时不再发起请求', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      new DeepSeekLlmClient().chat(credentials, messages, [], { signal: controller.signal }),
    ).rejects.toThrow('对话已取消');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('服务商不支持 stream_options 时自动去掉并重发', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('400 unknown field: stream_options', { status: 400 }))
      .mockResolvedValueOnce(streamResponse([sse({ choices: [{ delta: { content: 'ok' } }] })]));

    const result = await new DeepSeekLlmClient().chat(credentials, messages, []);
    expect(result.content).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(fetchMock.mock.calls[0][1].body as string) as Record<string, unknown>;
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body as string) as Record<string, unknown>;
    expect(firstBody.stream_options).toEqual({ include_usage: true });
    expect(secondBody.stream_options).toBeUndefined();
  });

  it('用户取消时抛业务异常而不是普通上游错误', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementationOnce((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
        setTimeout(() => controller.abort(), 1);
      });
    });

    await expect(
      new DeepSeekLlmClient().chat(credentials, messages, [], { signal: controller.signal }),
    ).rejects.toBeInstanceOf(BusinessException);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
