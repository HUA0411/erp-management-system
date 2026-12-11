/**
 * 极简进程内 TTL 缓存，用于「读多写少、允许秒级延迟」的聚合查询。
 *
 * 为什么需要：分页接口的 `COUNT(*)` 和看板聚合都是 O(命中行数) 的扫描，
 * 数据量上来后单次 20–300ms，而同一租户在几秒内重复请求的结果几乎不变。
 * 缓存 5–30 秒可以把重复请求从「每次扫表」降为「一次 Map 查找」，
 * 同时保留精确语义（不是估算值，只是短暂复用上一次的精确结果）。
 *
 * 设计要点：
 *  - 缓存的是 Promise 而不是结果：并发请求同一 key 时只会有一次真实查询，
 *    其余请求等待同一个 Promise（请求合并），避免缓存击穿时把 DB 打满。
 *  - loader 抛错时立即删除该 key，错误不会被缓存。
 *  - 有容量上限，满了直接清空（本项目缓存条目是「租户 × 查询条件」，量级很小）。
 *  - 仅进程内：PM2 cluster 下各进程独立，最长有一个 TTL 的不一致窗口。
 *    需要跨进程强一致时按 README 的 Redis 升级路径替换即可。
 */
export class TtlCache {
  private readonly map = new Map<string, { exp: number; value: Promise<unknown> }>();

  constructor(private readonly maxEntries = 1000) {}

  async getOrSet<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.map.get(key);
    if (hit && hit.exp > now) return hit.value as Promise<T>;

    if (this.map.size >= this.maxEntries) this.map.clear();
    const value = loader();
    const entry = { exp: now + ttlMs, value };
    this.map.set(key, entry);
    try {
      return await value;
    } catch (err) {
      // 只删自己写入的条目，避免误删后来者覆盖的新值
      if (this.map.get(key) === entry) this.map.delete(key);
      throw err;
    }
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  /** 按前缀失效，例如某租户写入后清掉 dashboard:1:* */
  deletePrefix(prefix: string): void {
    for (const key of this.map.keys()) {
      if (key.startsWith(prefix)) this.map.delete(key);
    }
  }

  clear(): void {
    this.map.clear();
  }
}
