import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AI token 用量日汇总表。
 *
 * 用途：
 *   1. 成本可观测：按租户 / 按天看模型调用量和 token 消耗；
 *   2. 预算控制：AI_DAILY_TOKEN_BUDGET > 0 时，超预算直接拒绝新对话。
 *
 * 单独建表而不是加在 ai_config / ai_message 上：用量按天累加，
 * 需要 (company_id, usage_date) 唯一键做原子 upsert，和业务配置的生命周期不同。
 */
export class AiUsageDaily1786900000008 implements MigrationInterface {
  name = 'AiUsageDaily1786900000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const tables: Array<{ n: number }> = await queryRunner.query(
      `SELECT COUNT(*) AS n FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name = 'ai_usage_daily'`,
    );
    if (Number(tables[0]?.n ?? 0) > 0) return;

    await queryRunner.query(
      `CREATE TABLE \`ai_usage_daily\` (
         \`id\` int NOT NULL AUTO_INCREMENT,
         \`company_id\` int NOT NULL COMMENT '所属租户',
         \`usage_date\` date NOT NULL COMMENT '统计日期（本地时区）',
         \`prompt_tokens\` int NOT NULL DEFAULT 0 COMMENT '输入 token 数',
         \`completion_tokens\` int NOT NULL DEFAULT 0 COMMENT '输出 token 数',
         \`total_tokens\` int NOT NULL DEFAULT 0 COMMENT '总 token 数',
         \`requests\` int NOT NULL DEFAULT 0 COMMENT '模型调用次数',
         \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
         PRIMARY KEY (\`id\`),
         UNIQUE KEY \`uk_ai_usage_company_date\` (\`company_id\`, \`usage_date\`)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `ai_usage_daily`');
  }
}
