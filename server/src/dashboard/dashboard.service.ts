import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TenantContext } from '../tenant/tenant-context';
import { todayLocal, formatDate } from '../common/utils/no-generator';
import { TtlCache } from '../common/utils/ttl-cache';
import type { DashboardSummary, RecentOrder, TopProduct, TrendPoint } from '@erp/shared';

/**
 * 数据看板。
 *
 * 性能要点：
 *  - 所有查询都带 (company_id, …) 复合索引；「今日单据」用
 *    `created_at >= CURDATE() AND created_at < CURDATE() + INTERVAL 1 DAY`
 *    代替 `DATE(created_at)=CURDATE()` —— 后者对列做函数，索引必然失效。
 *  - 汇总的 8 个独立统计改到一轮 Promise.all，且把「收款/付款」合并成一条
 *    条件聚合，避免串行往返。
 *  - 看板是登录后的首页，同一租户几秒内重复刷新结果几乎不变，
 *    因此做 5 秒 TTL 缓存（精确值复用，不是估算）；写操作最迟 5 秒后可见。
 *    聚合查询本身仍会在过期后重新执行，缓存只是削掉重复扫描。
 */
@Injectable()
export class DashboardService {
  private readonly cache = new TtlCache();

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async summary(): Promise<DashboardSummary> {
    const companyId = TenantContext.companyId;
    return this.cache.getOrSet(`dashboard:summary:${companyId}`, 5_000, () => this.loadSummary(companyId));
  }

  private async loadSummary(companyId: number): Promise<DashboardSummary> {
    const today = todayLocal();
    const monthStart = `${today.slice(0, 7)}-01`;

    const [
      saleAgg,
      todayOrders,
      pendingInbound,
      lowStock,
      productCount,
      receivableSum,
      payableSum,
      paymentAgg,
    ] = await Promise.all([
      // 今日销售额 + 本月销售额：一次扫描本月索引区间
      this.one(
        `SELECT
             COALESCE(SUM(CASE WHEN outbound_date = ? THEN total_amount END), 0) AS today,
             COALESCE(SUM(total_amount), 0) AS month
           FROM sale_outbound
           WHERE company_id = ? AND outbound_date BETWEEN ? AND ?`,
        [today, companyId, monthStart, today],
      ),
      // 今日单据数：范围条件可走 (company_id, created_at) 索引
      this.one(
        `SELECT
             (SELECT COUNT(*) FROM sale_order
               WHERE company_id = ? AND created_at >= CURDATE() AND created_at < CURDATE() + INTERVAL 1 DAY)
             +
             (SELECT COUNT(*) FROM purchase_order
               WHERE company_id = ? AND created_at >= CURDATE() AND created_at < CURDATE() + INTERVAL 1 DAY) AS v`,
        [companyId, companyId],
      ),
      this.scalar(`SELECT COUNT(*) AS v FROM purchase_order WHERE company_id = ? AND status = 'confirmed'`, [
        companyId,
      ]),
      this.scalar(
        `SELECT COUNT(*) AS v FROM inventory i JOIN product p ON p.id = i.product_id AND p.company_id = i.company_id
           WHERE i.company_id = ? AND i.quantity < p.safety_stock`,
        [companyId],
      ),
      this.scalar(`SELECT COUNT(*) AS v FROM product WHERE company_id = ? AND status = 1`, [companyId]),
      this.scalar(
        `SELECT COALESCE(SUM(total_amount), 0) AS v FROM sale_order
           WHERE company_id = ? AND status IN ('confirmed', 'outbound')`,
        [companyId],
      ),
      this.scalar(
        `SELECT COALESCE(SUM(total_amount), 0) AS v FROM purchase_order
           WHERE company_id = ? AND status IN ('confirmed', 'warehoused')`,
        [companyId],
      ),
      // 收款/付款一次条件聚合，替代原先两条串行查询
      this.one(
        `SELECT
             COALESCE(SUM(CASE WHEN type = 'receive' THEN amount END), 0) AS receive,
             COALESCE(SUM(CASE WHEN type = 'pay' THEN amount END), 0) AS pay
           FROM payment WHERE company_id = ?`,
        [companyId],
      ),
    ]);

    const receivable = Math.round((receivableSum - Number(paymentAgg.receive ?? 0)) * 100) / 100;
    const payable = Math.round((payableSum - Number(paymentAgg.pay ?? 0)) * 100) / 100;

    return {
      todaySaleAmount: Number(saleAgg.today ?? 0),
      monthSaleAmount: Number(saleAgg.month ?? 0),
      todayOrderCount: Number(todayOrders.v ?? 0),
      pendingInboundCount: pendingInbound,
      lowStockCount: lowStock,
      productCount,
      receivable,
      payable,
    };
  }

  /** 近 N 天销售趋势（按出库日） */
  async saleTrend(days = 30): Promise<TrendPoint[]> {
    const companyId = TenantContext.companyId;
    const rows = await this.dataSource.query<Array<{ d: string | Date; amount: string; cnt: string }>>(
      `SELECT outbound_date AS d, SUM(total_amount) AS amount, COUNT(*) AS cnt
       FROM sale_outbound WHERE company_id = ? AND outbound_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
       GROUP BY outbound_date ORDER BY d ASC`,
      [companyId, days - 1],
    );
    // 注意：mysql2 的 DATE 列返回 Date 对象，String(Date) 不是 YYYY-MM-DD，必须用 todayLocal 格式化
    const map = new Map(rows.map((r) => [todayLocal(new Date(r.d)), r]));
    const result: TrendPoint[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = todayLocal(d);
      const hit = map.get(key);
      result.push({
        date: key,
        amount: hit ? Number(hit.amount) : 0,
        count: hit ? Number(hit.cnt) : 0,
      });
    }
    return result;
  }

  /** 热销商品 TOP N（按出库数量） */
  async topProducts(limit = 10): Promise<TopProduct[]> {
    const companyId = TenantContext.companyId;
    // 全量明细聚合，无法靠索引跳过扫描；结果按天变化很小，缓存 30 秒
    return this.cache.getOrSet(`dashboard:top:${companyId}:${limit}`, 30_000, async () => {
      const rows = await this.dataSource.query<
        Array<{ productId: string; productName: string; quantity: string; amount: string }>
      >(
        `SELECT i.product_id AS productId, MAX(i.product_name) AS productName,
                SUM(i.quantity) AS quantity, SUM(i.amount) AS amount
         FROM sale_outbound_item i
         JOIN sale_outbound o ON o.id = i.outbound_id AND o.company_id = ?
         GROUP BY i.product_id
         ORDER BY quantity DESC LIMIT ?`,
        [companyId, limit],
      );
      return rows.map((r) => ({
        productId: Number(r.productId),
        productName: r.productName,
        quantity: Number(r.quantity),
        amount: Number(r.amount),
      }));
    });
  }

  /**
   * 最近单据（采购+销售合并）。
   *
   * 原写法是两条全租户查询 UNION ALL 后再 ORDER BY date DESC LIMIT：
   * 等于先把 16 万行拼起来再排序（240ms+）。现在各自利用
   * (company_id, order_date) 索引倒序取前 N 条，再在应用层归并 ——
   * 每次只读 2×N 行，成本与总单量无关。
   */
  async recentOrders(limit = 8): Promise<RecentOrder[]> {
    const companyId = TenantContext.companyId;
    return this.cache.getOrSet(`dashboard:recent:${companyId}:${limit}`, 5_000, async () => {
      const [purchase, sale] = await Promise.all([
        this.dataSource.query<RecentOrderRow[]>(
          `SELECT 'purchase' AS type, order_no AS orderNo, supplier_name AS partnerName,
                  total_amount AS amount, status, order_date AS date
           FROM purchase_order WHERE company_id = ?
           ORDER BY order_date DESC, id DESC LIMIT ?`,
          [companyId, limit],
        ),
        this.dataSource.query<RecentOrderRow[]>(
          `SELECT 'sale' AS type, order_no AS orderNo, customer_name AS partnerName,
                  total_amount AS amount, status, order_date AS date
           FROM sale_order WHERE company_id = ?
           ORDER BY order_date DESC, id DESC LIMIT ?`,
          [companyId, limit],
        ),
      ]);
      return [...purchase, ...sale]
        .sort((a, b) => (formatDate(b.date) + b.orderNo).localeCompare(formatDate(a.date) + a.orderNo))
        .slice(0, limit)
        .map((r) => ({
          type: r.type,
          orderNo: r.orderNo,
          partnerName: r.partnerName,
          amount: Number(r.amount),
          status: r.status as RecentOrder['status'],
          // order_date 是 MySQL DATE 列，经 mysql2 会变成 JS Date；
          // 直接 String(d).slice(0,10) 会得到英文的 "Mon Sep 07"。
          date: formatDate(r.date),
        }));
    });
  }

  private async scalar(sql: string, params: unknown[]): Promise<number> {
    const row = await this.one(sql, params);
    return Number(row.v ?? 0);
  }

  private async one(sql: string, params: unknown[]): Promise<Record<string, string | number | null>> {
    const rows = await this.dataSource.query<Array<Record<string, string | number | null>>>(sql, params);
    return rows[0] ?? {};
  }
}

interface RecentOrderRow {
  type: 'purchase' | 'sale';
  orderNo: string;
  partnerName: string;
  amount: string;
  status: string;
  date: string | Date;
}
