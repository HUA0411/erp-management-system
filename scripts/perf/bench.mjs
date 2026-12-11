#!/usr/bin/env node
/**
 * HTTP 压测脚本（零依赖，Node 18+ 内置 fetch）。
 *
 * 用法：
 *   BASE=http://127.0.0.1:3000/api BENCH_USER=admin BENCH_PASSWORD=123456 BENCH_COMPANY=DEMO \
 *   N=200 C=10 node scripts/perf/bench.mjs
 *
 * 说明：
 *  - 每个接口先预热 10 次，再并发发起 N 个请求，输出 p50/p95/p99 与 RPS。
 *  - 只读接口，不会写入业务数据（登录会产生一条会话记录）。
 *  - 结果受机器、MySQL 缓冲池、数据量影响，比较优化前后时务必用同一数据集与并发度。
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3000/api';
const N = Number(process.env.N || 100);
const C = Number(process.env.C || 5);
const USER = process.env.BENCH_USER || 'admin';
const PASSWORD = process.env.BENCH_PASSWORD || '123456';
const COMPANY = process.env.BENCH_COMPANY || 'DEMO';

async function login() {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: USER, password: PASSWORD, companyCode: COMPANY }),
  });
  const body = await res.json();
  if (!body.data?.token) throw new Error(`登录失败: ${JSON.stringify(body)}`);
  return body.data.token;
}

const CASES = [
  ['products', '/products?page=1&pageSize=20'],
  ['products-100', '/products?page=1&pageSize=100'],
  ['sale-orders', '/sale-orders?page=1&pageSize=20'],
  ['purchase-orders', '/purchase-orders?page=1&pageSize=20'],
  ['inventory', '/inventory?page=1&pageSize=20'],
  ['inventory-alerts', '/inventory/alerts?limit=20'],
  ['dashboard-summary', '/dashboard/summary'],
  ['sale-trend', '/dashboard/sale-trend?days=30'],
  ['top-products', '/dashboard/top-products?limit=8'],
  ['recent-orders', '/dashboard/recent-orders'],
  ['roles', '/roles'],
  ['users', '/users'],
  ['sale-order-detail', '/sale-orders/1'],
  ['purchase-order-detail', '/purchase-orders/1'],
  ['sale-outbounds', '/sale-outbounds?page=1&pageSize=20'],
  ['purchase-inbounds', '/purchase-inbounds?page=1&pageSize=20'],
  ['inventory-records', '/inventory/records?page=1&pageSize=20'],
  ['payments', '/payments?page=1&pageSize=20'],
  ['profile', '/auth/profile'],
  ['logs', '/logs?page=1&pageSize=20'],
  ['permissions-all', '/permissions/all'],
  ['ai-conversations', '/ai-agent/conversations'],
];

const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.ceil((p / 100) * arr.length) - 1)];

async function bench(token, path) {
  for (let i = 0; i < 10; i++) {
    const r = await fetch(BASE + path, { headers: { authorization: `Bearer ${token}` } });
    await r.arrayBuffer();
  }
  const lat = [];
  let errors = 0;
  let next = 0;
  const t0 = performance.now();
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= N) return;
      const s = performance.now();
      try {
        const r = await fetch(BASE + path, { headers: { authorization: `Bearer ${token}` } });
        await r.arrayBuffer();
        if (!r.ok) errors++;
      } catch {
        errors++;
      }
      lat.push(performance.now() - s);
    }
  }
  await Promise.all(Array.from({ length: C }, worker));
  const total = performance.now() - t0;
  lat.sort((a, b) => a - b);
  return {
    n: N,
    concurrency: C,
    errors,
    avgMs: +(lat.reduce((a, b) => a + b, 0) / lat.length).toFixed(2),
    p50: +pct(lat, 50).toFixed(2),
    p95: +pct(lat, 95).toFixed(2),
    p99: +pct(lat, 99).toFixed(2),
    rps: +((N / total) * 1000).toFixed(1),
  };
}

const token = await login();
const results = {};
for (const [name, path] of CASES) {
  results[name] = await bench(token, path);
  console.log(`${name.padEnd(22)} ${JSON.stringify(results[name])}`);
}
console.log('\nJSON=' + JSON.stringify(results));
