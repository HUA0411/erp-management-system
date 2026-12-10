import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { TenantBaseEntity } from '../tenant/tenant-base.entity';

/**
 * AI token 用量日汇总（每租户每天一行）。
 *
 * 为什么单独建表而不是塞进 ai_message：一次对话会调用模型多轮（工具循环），
 * 对话消息和模型调用不是一对一；按天原子累加才能做预算控制，也方便直接查账单。
 */
@Entity('ai_usage_daily')
@Index(['companyId', 'usageDate'], { unique: true })
export class AiUsageDailyEntity extends TenantBaseEntity {
  @PrimaryGeneratedColumn()
  id: number;

  /** 本地日期 YYYY-MM-DD（与 no-generator.todayLocal 一致，避免 UTC 偏移） */
  @Column({ type: 'date', comment: '统计日期（本地时区）' })
  usageDate: string;

  @Column({ type: 'int', default: 0, comment: '输入 token 数' })
  promptTokens: number;

  @Column({ type: 'int', default: 0, comment: '输出 token 数' })
  completionTokens: number;

  @Column({ type: 'int', default: 0, comment: '总 token 数' })
  totalTokens: number;

  @Column({ type: 'int', default: 0, comment: '模型调用次数' })
  requests: number;

  @UpdateDateColumn()
  updatedAt: Date;
}
