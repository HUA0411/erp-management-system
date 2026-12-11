import { DataSource } from 'typeorm';
import { DashboardService } from './dashboard.service';
import { TenantContext } from '../tenant/tenant-context';

/**
 * 用 SQL 片段路由 mock 结果，验证「汇总口径」与「缓存/并行」行为。
 * 这些断言锁住两点：多个子查询结果被正确拼装；TTL 内重复刷新不再打 DB。
 */
describe('DashboardService', () => {
  function createService() {
    const query = jest.fn(
      async (sql: string, _params?: unknown[]): Promise<Array<Record<string, unknown>>> => {
        if (sql.includes('FROM sale_outbound') && sql.includes('CASE WHEN outbound_date')) {
          return [{ today: '100.5', month: '1000.5' }];
        }
        if (sql.includes('CURDATE()') && sql.includes('sale_order') && sql.includes('purchase_order')) {
          return [{ v: '3' }];
        }
        if (sql.includes('FROM purchase_order') && sql.includes("status = 'confirmed'")) {
          return [{ v: '4' }];
        }
        if (sql.includes('quantity < p.safety_stock')) {
          return [{ v: '2' }];
        }
        if (sql.includes('FROM product') && sql.includes('status = 1')) {
          return [{ v: '7' }];
        }
        if (sql.includes('FROM sale_order') && sql.includes("status IN ('confirmed', 'outbound')")) {
          return [{ v: '500' }];
        }
        if (sql.includes('FROM purchase_order') && sql.includes("status IN ('confirmed', 'warehoused')")) {
          return [{ v: '300' }];
        }
        if (sql.includes('FROM payment')) {
          return [{ receive: '50', pay: '30' }];
        }
        throw new Error(`unexpected sql: ${sql.slice(0, 80)}`);
      },
    );
    const service = new DashboardService({ query } as unknown as DataSource);
    return { service, query };
  }

  it('summary 正确拼装各子查询，并计算应收/应付', async () => {
    const { service } = createService();
    const result = await TenantContext.run({ companyId: 1 }, () => service.summary());
    expect(result).toEqual({
      todaySaleAmount: 100.5,
      monthSaleAmount: 1000.5,
      todayOrderCount: 3,
      pendingInboundCount: 4,
      lowStockCount: 2,
      productCount: 7,
      receivable: 450,
      payable: 270,
    });
  });

  it('summary 在 TTL 内命中缓存，不再查询数据库', async () => {
    const { service, query } = createService();
    await TenantContext.run({ companyId: 2 }, () => service.summary());
    const afterFirst = query.mock.calls.length;
    await TenantContext.run({ companyId: 2 }, () => service.summary());
    expect(query.mock.calls.length).toBe(afterFirst);
  });

  it('summary 缓存按租户隔离', async () => {
    const { service, query } = createService();
    await TenantContext.run({ companyId: 3 }, () => service.summary());
    const afterFirst = query.mock.calls.length;
    await TenantContext.run({ companyId: 4 }, () => service.summary());
    expect(query.mock.calls.length).toBeGreaterThan(afterFirst);
  });

  it('recentOrders 各取前 N 条后在应用层归并、截断', async () => {
    const query = jest.fn(
      async (sql: string, _params?: unknown[]): Promise<Array<Record<string, unknown>>> => {
        if (sql.includes('FROM purchase_order')) {
          return [
            {
              type: 'purchase',
              orderNo: 'PO2',
              partnerName: '供应商',
              amount: '20',
              status: 'draft',
              date: '2026-12-10',
            },
          ];
        }
        return [
          {
            type: 'sale',
            orderNo: 'SO1',
            partnerName: '客户',
            amount: '10',
            status: 'draft',
            date: '2026-12-11',
          },
          {
            type: 'sale',
            orderNo: 'SO0',
            partnerName: '客户',
            amount: '5',
            status: 'draft',
            date: '2026-12-09',
          },
        ];
      },
    );
    const service = new DashboardService({ query } as unknown as DataSource);

    const rows = await TenantContext.run({ companyId: 5 }, () => service.recentOrders(2));
    expect(rows.map((r) => r.orderNo)).toEqual(['SO1', 'PO2']);
    // 两条子查询都必须带 LIMIT，而不是取全量再排序
    for (const call of query.mock.calls) {
      expect(String(call[0])).toContain('LIMIT ?');
      expect(call[1]).toEqual([5, 2]);
    }
  });
});
