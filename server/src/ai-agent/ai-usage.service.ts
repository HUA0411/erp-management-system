import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AiUsageDailyEntity } from '../entities/ai-usage-daily.entity';
import { BusinessException } from '../common/exceptions/business.exception';
import { todayLocal } from '../common/utils/no-generator';
import type { LlmUsage } from './deepseek-llm.client';

/**
 * AI token 用量统计与日预算。
 *
 * - 每次模型调用后按 (company_id, usage_date) 原子累加，进程重启/多实例都不会丢；
 * - AI_DAILY_TOKEN_BUDGET > 0 时，当天累计 token 达到上限就拒绝新对话
 *   （0 或留空表示不限制，默认不改变现有部署行为）。
 * - 预算检查在对话开始前做一次；并发对话可能略微超出预算，属于可接受的软限额。
 */
@Injectable()
export class AiUsageService {
  private readonly logger = new Logger(AiUsageService.name);

  constructor(
    @InjectRepository(AiUsageDailyEntity)
    private readonly repo: Repository<AiUsageDailyEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** 每日 token 预算；<=0 表示不限制 */
  dailyBudget(): number {
    const value = Number(process.env.AI_DAILY_TOKEN_BUDGET ?? 0);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }

  async usedToday(companyId: number): Promise<number> {
    const row = await this.repo.findOne({
      where: { companyId, usageDate: todayLocal() },
    });
    return Number(row?.totalTokens ?? 0);
  }

  /** 对话开始前检查预算；超限直接拒绝，避免跑完整轮再报错 */
  async assertWithinBudget(companyId: number): Promise<void> {
    const budget = this.dailyBudget();
    if (budget <= 0) return;
    const used = await this.usedToday(companyId);
    if (used >= budget) {
      throw new BusinessException('AI 今日额度已用完，请联系管理员调整预算', 40048);
    }
  }

  /** 记录一次模型调用的用量（服务商未返回 usage 时静默跳过） */
  async record(companyId: number, usage?: LlmUsage): Promise<void> {
    if (!usage) return;
    const promptTokens = Math.max(0, Math.floor(usage.promptTokens || 0));
    const completionTokens = Math.max(0, Math.floor(usage.completionTokens || 0));
    const totalTokens = Math.max(0, Math.floor(usage.totalTokens || promptTokens + completionTokens));
    if (totalTokens <= 0 && promptTokens <= 0 && completionTokens <= 0) return;

    try {
      await this.dataSource.query(
        `INSERT INTO ai_usage_daily
           (company_id, usage_date, prompt_tokens, completion_tokens, total_tokens, requests)
         VALUES (?, ?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE
           prompt_tokens = prompt_tokens + VALUES(prompt_tokens),
           completion_tokens = completion_tokens + VALUES(completion_tokens),
           total_tokens = total_tokens + VALUES(total_tokens),
           requests = requests + 1`,
        [companyId, todayLocal(), promptTokens, completionTokens, totalTokens],
      );
    } catch (err) {
      // 统计失败不能影响对话本身：只记日志，不向上抛
      this.logger.error(`AI 用量记录失败（租户 ${companyId}）：${(err as Error).message}`);
    }
  }

  /** 供状态接口/排查使用：今天已用与预算 */
  async summaryToday(companyId: number): Promise<{ used: number; budget: number }> {
    return { used: await this.usedToday(companyId), budget: this.dailyBudget() };
  }
}
