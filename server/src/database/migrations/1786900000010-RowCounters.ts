import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 追加型大表的精确行数计数器。
 *
 * 问题：操作日志和库存流水都是只增不删的流水表，列表页每翻一页都要
 * `SELECT COUNT(*) ... WHERE company_id = ?`。InnoDB 没有 O(1) 的行数，
 * 这个 COUNT 必须扫完该租户在索引里的全部条目：40 万行约 15ms，
 * 400 万行就是 150ms，且每次翻页都重复一遍。加索引只能减少回表，
 * 消不掉「数一遍」这个动作本身。
 *
 * 方案：单独维护 (company_id, table_name) → n 的计数器，写入时在同一事务/同一次
 * 请求内 +1，读取总数变成一次主键查询（O(1)）。
 *
 * 一致性边界：
 *  - 只覆盖「无筛选条件」的总数；带 module/type/日期/keyword 的筛选仍走 COUNT(*)。
 *  - 现有数据由本迁移按实际行数回填；种子脚本在重建演示数据后会重新校准。
 *  - 绕过应用层直接 INSERT 的数据不会自动计数（本项目没有这种写入路径）。
 *  - 计数器只增不减：这两张表目前没有删除接口，将来加删除时要同步 -1。
 */
export class RowCounters1786900000010 implements MigrationInterface {
  name = 'RowCounters1786900000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS \`sys_row_counter\` (
         \`company_id\` int NOT NULL COMMENT '所属租户',
         \`table_name\` varchar(64) NOT NULL COMMENT '被计数的表名',
         \`n\` bigint NOT NULL DEFAULT 0 COMMENT '当前行数',
         PRIMARY KEY (\`company_id\`, \`table_name\`)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    );

    // 按现有数据回填（表为空时不会插入任何行，读取端会自动回退到 COUNT）
    for (const table of ['sys_operation_log', 'inventory_record']) {
      await queryRunner.query(
        `INSERT INTO sys_row_counter (company_id, table_name, n)
         SELECT company_id, ?, COUNT(*) FROM \`${table}\` GROUP BY company_id
         ON DUPLICATE KEY UPDATE n = VALUES(n)`,
        [table],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `sys_row_counter`');
  }
}
