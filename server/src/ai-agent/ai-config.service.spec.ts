import { BusinessException } from '../common/exceptions/business.exception';
import { AiConfigService } from './ai-config.service';

/**
 * 密钥轮换后的降级行为。
 *
 * 背景：AI_KEY_ENC_SECRET / JWT_SECRET 变化后，库里旧密文无法解密。
 * 原实现直接 decryptSecret，导致 GET /ai-agent/status 500 —— 用户连配置表单都打不开。
 * 这里锁住「解密失败 = 未配置，但保留服务商/地址/模型，可重新填 Key」的契约。
 */
describe('AiConfigService 解密失败降级', () => {
  const BROKEN = 'enc:v1:aaaa:bbbb:cccc';
  const user = { companyId: 1, userId: 1, username: 'admin', isSuperAdmin: true };

  function create(brokenKey = BROKEN) {
    const configRepo = {
      findOne: jest.fn(async () => ({
        companyId: 1,
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        apiKey: brokenKey,
      })),
      update: jest.fn(),
      insert: jest.fn(),
    };
    const permissionService = { getUserPermissionCodes: jest.fn(async () => []) };
    const llm = { testConnection: jest.fn(async () => ({ ok: true, message: 'ok' })) };
    const service = new AiConfigService(
      configRepo as never,
      { findOne: jest.fn(), insert: jest.fn() } as never,
      permissionService as never,
      llm as never,
    );
    return { service, configRepo, llm };
  }

  it('view 解密失败时降级为未配置，而不是抛 500', async () => {
    const { service } = create();
    await expect(service.view(user)).resolves.toEqual({
      configured: false,
      canConfigure: true,
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      keyMasked: undefined,
    });
  });

  it('不填新 Key 且旧密文不可解密时，保存直接拒绝并提示重填', async () => {
    const { service } = create();
    await expect(
      service.save(user, {
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        apiKey: '',
      }),
    ).rejects.toMatchObject({ response: { code: 40035 } } as Partial<BusinessException>);
  });

  it('测试连接同样给出可读提示，而不是内部错误', async () => {
    const { service, llm } = create();
    const result = await service.test(user, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: '',
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('无法解密');
    expect(llm.testConnection).not.toHaveBeenCalled();
  });

  it('getCredentials 解密失败时抛业务异常，提示重新保存配置', async () => {
    const prev = process.env.AI_ALLOW_INSECURE_BASEURL;
    process.env.AI_ALLOW_INSECURE_BASEURL = '1';
    try {
      const { service } = create();
      await expect(service.getCredentials(1)).rejects.toMatchObject({
        response: { code: 40036 },
      } as Partial<BusinessException>);
    } finally {
      if (prev === undefined) delete process.env.AI_ALLOW_INSECURE_BASEURL;
      else process.env.AI_ALLOW_INSECURE_BASEURL = prev;
    }
  });
});
