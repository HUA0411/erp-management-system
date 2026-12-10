import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AiReportEntity } from '../entities/ai-report.entity';
import { TenantEntity } from '../entities/tenant.entity';
import { InventoryService } from '../inventory/inventory.service';
import { TenantContext } from '../tenant/tenant-context';
import type { AiReport } from '@erp/shared';
import { formatDateTime } from '../common/utils/no-generator';

/** 缺货汇报：定时扫描 + 手动触发；确定性生成（不调用 LLM，零成本可靠） */
@Injectable()
export class AgentReportService {
  private readonly logger = new Logger(AgentReportService.name);

  /**
   * PM2 cluster 下每个 worker 都会注册自己的 @Cron，同一时刻全都会跑。
   * 用 MySQL 连接级咨询锁（GET_LOCK）保证跨进程只有一个执行者：
   * 抢不到锁的进程直接跳过；持锁进程崩溃时连接断开，MySQL 会自动释放。
   * 锁必须绑在同一个 QueryRunner 上（同一物理连接），否则 RELEASE_LOCK 找不到锁。
   */
  private static readonly LOCK_NAME = 'erp:ai-low-stock-report';

  constructor(
    @InjectRepository(AiReportEntity) private readonly reportRepo: Repository<AiReportEntity>,
    @InjectRepository(TenantEntity) private readonly tenantRepo: Repository<TenantEntity>,
    private readonly inventoryService: InventoryService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** 每日 08:30 为所有启用租户生成缺货汇报（如需改时间，修改下方 cron 表达式） */
  @Cron('0 30 8 * * *', { name: 'ai-low-stock-report' })
  async handleCron(): Promise<void> {
    const runner = this.dataSource.createQueryRunner();
    let connected = false;
    let locked = false;
    try {
      await runner.connect();
      connected = true;
      const rows: Array<{ ok: number | string | null }> = await runner.query('SELECT GET_LOCK(?, 0) AS ok', [
        AgentReportService.LOCK_NAME,
      ]);
      if (Number(rows?.[0]?.ok) !== 1) {
        this.logger.log('缺货汇报任务已由其它进程执行，本进程跳过');
        return;
      }
      locked = true;

      const tenants = await this.tenantRepo.find({ where: { status: 1 } });
      for (const tenant of tenants) {
        try {
          await TenantContext.run({ companyId: tenant.id }, async () => {
            await this.insertReportIfAny(tenant.id);
          });
        } catch (err) {
          this.logger.error(`租户 ${tenant.id} 缺货汇报生成失败: ${(err as Error).message}`);
        }
      }
      this.logger.log(`缺货汇报定时任务完成（${tenants.length} 个租户）`);
    } finally {
      if (locked) {
        try {
          await runner.query('SELECT RELEASE_LOCK(?)', [AgentReportService.LOCK_NAME]);
        } catch (err) {
          this.logger.warn(`释放缺货汇报咨询锁失败: ${(err as Error).message}`);
        }
      }
      if (connected && !runner.isReleased) {
        try {
          await runner.release();
        } catch (err) {
          this.logger.warn(`释放数据库连接失败: ${(err as Error).message}`);
        }
      }
    }
  }

  /** 手动触发当前租户汇报（前端"刷新汇报"用） */
  async refreshForCompany(companyId: number): Promise<AiReport | null> {
    await TenantContext.run({ companyId }, async () => {
      await this.insertReportIfAny(companyId);
    });
    return this.latestForCompany(companyId);
  }

  async latestForCompany(companyId: number): Promise<AiReport | null> {
    const row = await this.reportRepo.findOne({
      where: { companyId, type: 'LOW_STOCK' },
      order: { id: 'DESC' },
    });
    if (!row) return null;
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      content: JSON.parse(row.content) as Array<{ label: string; value: string }>,
      createdAt: formatDateTime(row.createdAt),
    };
  }

  private async insertReportIfAny(companyId: number): Promise<void> {
    const list = await this.inventoryService.alerts();
    if (!list.length) return; // 无缺货不生成
    const today = new Date().toLocaleDateString('zh-CN');
    await this.reportRepo.insert({
      companyId,
      type: 'LOW_STOCK',
      title: `缺货汇报（${today}）`,
      content: JSON.stringify(
        list.slice(0, 100).map((i) => ({
          label: `${i.productName}（${i.productCode}）`,
          value: `库存 ${i.quantity} / 安全线 ${i.safetyStock}`,
        })),
      ),
    });
  }
}
