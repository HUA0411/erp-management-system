import { AgentService } from './agent.service';
import { BusinessException } from '../common/exceptions/business.exception';
import type { AgentLlmClient, LlmChatResult, LlmMessage } from './deepseek-llm.client';
import type { ToolDescriptor } from './tool-registry.service';
import type { ToolContext, ToolResult } from './agent-tool';
import type { TenantContextData } from '../tenant/tenant-context';

const user: TenantContextData = {
  companyId: 1,
  userId: 10,
  username: 'admin',
  isSuperAdmin: true,
};

const llmResult = (overrides: Partial<LlmChatResult> = {}): LlmChatResult => ({
  content: null,
  toolCalls: [],
  ...overrides,
});

describe('AgentService', () => {
  let service: AgentService;
  let llm: jest.Mocked<AgentLlmClient>;
  let registry: {
    describeFor: jest.Mock<ToolDescriptor[], [string[]]>;
    get: jest.Mock;
    execute: jest.Mock<Promise<ToolResult>, [string, ToolContext, Record<string, unknown>, string, string[]]>;
  };
  let config: { getCredentials: jest.Mock };
  let usage: { assertWithinBudget: jest.Mock; record: jest.Mock };
  let pending: { create: jest.Mock };
  let permission: { getUserPermissionCodes: jest.Mock };
  let convRepo: { findOne: jest.Mock; insert: jest.Mock; find: jest.Mock };
  let msgRepo: { find: jest.Mock; insert: jest.Mock };

  beforeEach(() => {
    llm = {
      chat: jest.fn(),
      testConnection: jest.fn(),
    } as unknown as jest.Mocked<AgentLlmClient>;
    registry = {
      describeFor: jest.fn().mockReturnValue([]),
      get: jest.fn(),
      execute: jest.fn(),
    };
    config = {
      getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', baseUrl: 'https://x', model: 'm' }),
    };
    usage = {
      assertWithinBudget: jest.fn().mockResolvedValue(undefined),
      record: jest.fn().mockResolvedValue(undefined),
    };
    pending = { create: jest.fn().mockResolvedValue({ id: 7 }) };
    permission = { getUserPermissionCodes: jest.fn().mockResolvedValue(['*']) };
    convRepo = {
      findOne: jest.fn(),
      insert: jest.fn().mockResolvedValue({ identifiers: [{ id: 99 }] }),
      find: jest.fn().mockResolvedValue([]),
    };
    msgRepo = { find: jest.fn().mockResolvedValue([]), insert: jest.fn().mockResolvedValue(undefined) };

    service = new AgentService(
      llm,
      registry as never,
      config as never,
      usage as never,
      pending as never,
      permission as never,
      convRepo as never,
      msgRepo as never,
    );
  });

  it('同一轮的两个只读工具并行执行', async () => {
    llm.chat
      .mockResolvedValueOnce(
        llmResult({
          toolCalls: [
            { id: 'c1', name: 'r1', arguments: '{}' },
            { id: 'c2', name: 'r2', arguments: '{}' },
          ],
        }),
      )
      .mockResolvedValueOnce(llmResult({ content: '完成' }));
    registry.get.mockReturnValue({ kind: 'read' });

    let active = 0;
    let maxActive = 0;
    registry.execute.mockImplementation(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
      return { type: 'data', data: { ok: true } };
    });

    await service.chat(user, { message: '同时查两个' });
    expect(registry.execute).toHaveBeenCalledTimes(2);
    expect(maxActive).toBe(2);
  });

  it('相同只读工具 + 相同参数在整次对话内只执行一次', async () => {
    const call = { id: 'c1', name: 'query_stock', arguments: '{"productId":1}' };
    llm.chat
      .mockResolvedValueOnce(llmResult({ toolCalls: [call] }))
      .mockResolvedValueOnce(llmResult({ toolCalls: [{ ...call, id: 'c2' }] }))
      .mockResolvedValueOnce(llmResult({ content: '完成' }));
    registry.get.mockReturnValue({ kind: 'read' });
    registry.execute.mockResolvedValue({ type: 'data', data: { quantity: 5 } });

    await service.chat(user, { message: '查库存' });
    expect(registry.execute).toHaveBeenCalledTimes(1);
    expect(llm.chat).toHaveBeenCalledTimes(3);
  });

  it('写工具只生成提案卡片，不直接执行', async () => {
    llm.chat
      .mockResolvedValueOnce(
        llmResult({ toolCalls: [{ id: 'c1', name: 'create_product', arguments: '{"name":"A"}' }] }),
      )
      .mockResolvedValueOnce(llmResult({ content: '已生成提案' }));
    registry.get.mockReturnValue({ kind: 'write' });
    registry.execute.mockResolvedValue({
      type: 'propose',
      params: { name: 'A' },
      preview: { title: '新增商品', rows: [{ label: '名称', value: 'A' }] },
    });

    const events: Array<{ type: string }> = [];
    const result = await service.chat(user, { message: '新增商品' }, (e) => events.push(e));

    expect(pending.create).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 1 }),
      'create_product',
      { name: 'A' },
      expect.objectContaining({ title: '新增商品' }),
    );
    expect(result.cards).toEqual([
      { type: 'confirmation', pendingId: 7, title: '新增商品', rows: [{ label: '名称', value: 'A' }] },
    ]);
    expect(events.some((e) => e.type === 'card')).toBe(true);
  });

  it('历史消息里的卡片会压成摘要进入上下文', async () => {
    msgRepo.find.mockResolvedValueOnce([
      {
        role: 'assistant',
        content: '已生成提案',
        cards: JSON.stringify([
          {
            type: 'confirmation',
            pendingId: 5,
            title: '创建销售订单',
            rows: [{ label: '客户', value: '测试客户' }],
          },
        ]),
        reasoningContent: null,
      },
    ]);
    llm.chat.mockResolvedValueOnce(llmResult({ content: '好的' }));

    await service.chat(user, { message: '刚才那个提案再确认下' });

    const sent = llm.chat.mock.calls[0][1] as LlmMessage[];
    expect(sent[1].content).toContain('[历史操作提案#5] 创建销售订单');
    expect(sent[1].content).toContain('客户=测试客户');
  });

  it('同一用户并发对话被拒绝', async () => {
    let release!: (value: LlmChatResult) => void;
    llm.chat.mockReturnValueOnce(new Promise<LlmChatResult>((resolve) => (release = resolve)));

    const first = service.chat(user, { message: '第一条' });
    await new Promise((resolve) => setImmediate(resolve));

    const err = await service.chat(user, { message: '第二条' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BusinessException);
    expect((err as BusinessException).getResponse()).toMatchObject({ code: 40045 });

    release(llmResult({ content: '完成' }));
    await first;
  });

  it('预算超限时在调用模型前拒绝', async () => {
    usage.assertWithinBudget.mockRejectedValueOnce(new BusinessException('额度已用完', 40048));

    const err = await service.chat(user, { message: '你好' }).catch((e: unknown) => e);
    expect((err as BusinessException).getResponse()).toMatchObject({ code: 40048 });
    expect(llm.chat).not.toHaveBeenCalled();
  });

  it('模型返回 usage 时累加并落库', async () => {
    llm.chat.mockResolvedValueOnce(
      llmResult({
        content: '完成',
        usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
      }),
    );

    await service.chat(user, { message: '你好' });
    expect(usage.record).toHaveBeenCalledWith(1, {
      promptTokens: 100,
      completionTokens: 20,
      totalTokens: 120,
    });
  });
});
