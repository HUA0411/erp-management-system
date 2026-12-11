import { TtlCache } from './ttl-cache';

describe('TtlCache', () => {
  it('TTL 内复用结果，过期后重新加载', async () => {
    const cache = new TtlCache();
    let calls = 0;
    const loader = async (): Promise<number> => ++calls;

    expect(await cache.getOrSet('k', 50, loader)).toBe(1);
    expect(await cache.getOrSet('k', 50, loader)).toBe(1);
    expect(calls).toBe(1);

    await new Promise((r) => setTimeout(r, 60));
    expect(await cache.getOrSet('k', 50, loader)).toBe(2);
    expect(calls).toBe(2);
  });

  it('并发请求同一个 key 只执行一次 loader（请求合并）', async () => {
    const cache = new TtlCache();
    let calls = 0;
    const loader = async (): Promise<string> => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return 'v';
    };

    const results = await Promise.all(Array.from({ length: 10 }, () => cache.getOrSet('same', 1000, loader)));
    expect(calls).toBe(1);
    expect(results.every((r) => r === 'v')).toBe(true);
  });

  it('loader 抛错时不缓存错误，下一次会重试', async () => {
    const cache = new TtlCache();
    let calls = 0;
    const failing = async (): Promise<number> => {
      calls++;
      throw new Error('boom');
    };

    await expect(cache.getOrSet('bad', 1000, failing)).rejects.toThrow('boom');
    await expect(cache.getOrSet('bad', 1000, failing)).rejects.toThrow('boom');
    expect(calls).toBe(2);

    expect(await cache.getOrSet('bad', 1000, async () => 42)).toBe(42);
  });

  it('deletePrefix 只清掉匹配前缀的 key', async () => {
    const cache = new TtlCache();
    let a = 0;
    let b = 0;
    await cache.getOrSet('company:1:a', 1000, async () => ++a);
    await cache.getOrSet('company:2:b', 1000, async () => ++b);

    cache.deletePrefix('company:1:');
    expect(await cache.getOrSet('company:1:a', 1000, async () => ++a)).toBe(2);
    expect(await cache.getOrSet('company:2:b', 1000, async () => ++b)).toBe(1);
  });

  it('超过容量上限时清空，避免无界增长', async () => {
    const cache = new TtlCache(2);
    await cache.getOrSet('a', 1000, async () => 1);
    await cache.getOrSet('b', 1000, async () => 2);
    let calls = 0;
    await cache.getOrSet('c', 1000, async () => ++calls); // 触发清空
    await cache.getOrSet('a', 1000, async () => 9);
    expect(calls).toBe(1);
  });
});
