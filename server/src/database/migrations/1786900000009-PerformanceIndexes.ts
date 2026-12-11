import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 性能索引补齐。
 *
 * 背景：初版 schema 只给「业务唯一键」建了索引（company_id + 单号），
 * 而所有列表/详情/看板查询走的却是另一组列：
 *   - 明细表按 order_id / outbound_id / inbound_id 查，完全没有索引 → 每次详情都全表扫；
 *   - 流水表 inventory_record、日志表 sys_operation_log 按 company_id 过滤，
 *     也没有索引 → 列表页的 count + 分页两条 SQL 各自全表扫；
 *   - 看板按 outbound_date / created_at / status 过滤，同样无索引。
 *
 * 在 10 万级订单、40 万级流水的数据集上，这些缺失会把首页看板拖到 1 秒、
 * 明细分页拖到 40ms 以上，而且随数据量线性恶化。
 *
 * 这里只加索引，不改任何业务语义。全部操作可重复执行（先查 information_schema）。
 */
export class PerformanceIndexes1786900000009 implements MigrationInterface {
  name = 'PerformanceIndexes1786900000009';

  private readonly indexes: Array<[table: string, name: string, columns: string[]]> = [
    // 订单主表：列表按 company_id + id 倒序分页、按状态/日期筛选
    ['sale_order', 'idx_sale_order_company_id', ['company_id', 'id']],
    // status/total_amount 做覆盖索引：看板「应收/应付」只读索引不回表
    ['sale_order', 'idx_sale_order_company_status', ['company_id', 'status', 'total_amount']],
    ['sale_order', 'idx_sale_order_company_date', ['company_id', 'order_date']],
    ['sale_order', 'idx_sale_order_company_created', ['company_id', 'created_at']],
    ['purchase_order', 'idx_purchase_order_company_id', ['company_id', 'id']],
    ['purchase_order', 'idx_purchase_order_company_status', ['company_id', 'status', 'total_amount']],
    ['purchase_order', 'idx_purchase_order_company_date', ['company_id', 'order_date']],
    ['purchase_order', 'idx_purchase_order_company_created', ['company_id', 'created_at']],

    // 明细表：详情/出库/入库/删除全部按父单 id 查
    ['sale_order_item', 'idx_sale_item_order', ['order_id']],
    ['sale_order_item', 'idx_sale_item_product', ['product_id']],
    ['purchase_order_item', 'idx_purchase_item_order', ['order_id']],
    ['purchase_order_item', 'idx_purchase_item_product', ['product_id']],
    ['sale_outbound_item', 'idx_outbound_item_outbound', ['outbound_id']],
    ['sale_outbound_item', 'idx_outbound_item_product', ['product_id']],
    ['purchase_inbound_item', 'idx_inbound_item_inbound', ['inbound_id']],
    ['purchase_inbound_item', 'idx_inbound_item_product', ['product_id']],
    ['stocktake_item', 'idx_stocktake_item_stocktake', ['stocktake_id']],

    // 出入库主表：看板趋势/最近单据按日期排序
    ['sale_outbound', 'idx_sale_outbound_company_id', ['company_id', 'id']],
    // 覆盖索引：今日/本月销售额、销售趋势都只读索引
    ['sale_outbound', 'idx_sale_outbound_company_date', ['company_id', 'outbound_date', 'total_amount']],
    ['purchase_inbound', 'idx_purchase_inbound_company_id', ['company_id', 'id']],
    ['purchase_inbound', 'idx_purchase_inbound_company_date', ['company_id', 'inbound_date']],

    // 库存流水：列表恒带 company_id，并按 id 倒序分页
    ['inventory_record', 'idx_inv_record_company_id', ['company_id', 'id']],
    ['inventory_record', 'idx_inv_record_company_created', ['company_id', 'created_at']],
    ['inventory_record', 'idx_inv_record_company_product', ['company_id', 'product_id']],
    ['inventory_record', 'idx_inv_record_company_type', ['company_id', 'type']],

    // 操作日志：列表 count + 分页 + filesort
    ['sys_operation_log', 'idx_op_log_company_id', ['company_id', 'id']],
    ['sys_operation_log', 'idx_op_log_company_created', ['company_id', 'created_at']],
    ['sys_operation_log', 'idx_op_log_company_module', ['company_id', 'module']],

    // 收付款：syncPaidAmount 按 order_no 回写，登记收付款在事务内
    ['payment', 'idx_payment_company_order', ['company_id', 'order_no', 'type']],
    ['payment', 'idx_payment_company_date', ['company_id', 'pay_date']],
    // 覆盖索引：看板收/付款按 type 条件聚合只读索引
    ['payment', 'idx_payment_company_type_amount', ['company_id', 'type', 'amount']],

    // AI 会话：按用户拉最近会话
    ['ai_conversation', 'idx_ai_conversation_company_user_updated', ['company_id', 'user_id', 'updated_at']],
    ['ai_message', 'idx_ai_message_conversation_id', ['conversation_id', 'id']],

    // 基础资料筛选
    ['product', 'idx_product_company_category', ['company_id', 'category_id']],
    ['product', 'idx_product_company_status', ['company_id', 'status']],
    ['product_category', 'idx_category_company_parent', ['company_id', 'parent_id']],
    ['customer', 'idx_customer_company_status', ['company_id', 'status']],
    ['supplier', 'idx_supplier_company_status', ['company_id', 'status']],

    // 角色反查：sys_user_role 现有唯一键前缀是 user_id，按 role_id 查会全表扫
    ['sys_user_role', 'idx_user_role_role', ['role_id']],
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [table, name, columns] of this.indexes) {
      if (await this.hasIndex(queryRunner, table, name)) continue;
      await queryRunner.query(
        `ALTER TABLE \`${table}\` ADD INDEX \`${name}\` (${columns.map((c) => `\`${c}\``).join(', ')})`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [table, name] of [...this.indexes].reverse()) {
      if (!(await this.hasIndex(queryRunner, table, name))) continue;
      await queryRunner.query(`ALTER TABLE \`${table}\` DROP INDEX \`${name}\``);
    }
  }

  private async hasIndex(queryRunner: QueryRunner, table: string, name: string): Promise<boolean> {
    const rows: Array<{ n: number }> = await queryRunner.query(
      `SELECT COUNT(*) AS n FROM information_schema.statistics
       WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?`,
      [table, name],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  }
}
