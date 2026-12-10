import { lookup } from 'node:dns/promises';
import { assertSafeOutboundUrl } from './safe-url';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));

const lookupMock = lookup as unknown as jest.Mock;

describe('assertSafeOutboundUrl', () => {
  beforeEach(() => {
    lookupMock.mockReset();
  });

  it('同一域名的 DNS 校验结果在 TTL 内复用', async () => {
    lookupMock.mockResolvedValue([{ address: '93.184.216.34' }]);

    await assertSafeOutboundUrl('https://cache-test-1.example.com/v1', 'AI 接口地址');
    await assertSafeOutboundUrl('https://cache-test-1.example.com/v1', 'AI 接口地址');

    expect(lookupMock).toHaveBeenCalledTimes(1);
  });

  it('不同域名分别解析', async () => {
    lookupMock.mockResolvedValue([{ address: '93.184.216.34' }]);

    await assertSafeOutboundUrl('https://cache-test-2.example.com/v1', 'AI 接口地址');
    await assertSafeOutboundUrl('https://cache-test-3.example.com/v1', 'AI 接口地址');

    expect(lookupMock).toHaveBeenCalledTimes(2);
  });

  it('解析到内网地址时拒绝', async () => {
    lookupMock.mockResolvedValue([{ address: '127.0.0.1' }]);

    await expect(assertSafeOutboundUrl('https://cache-test-4.example.com/v1', 'AI 接口地址')).rejects.toThrow(
      '解析后指向内网地址',
    );
  });

  it('非 https 地址直接拒绝', async () => {
    await expect(assertSafeOutboundUrl('http://cache-test-5.example.com/v1', 'AI 接口地址')).rejects.toThrow(
      '必须使用 https',
    );
    expect(lookupMock).not.toHaveBeenCalled();
  });
});
