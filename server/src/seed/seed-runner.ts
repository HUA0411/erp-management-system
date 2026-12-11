import 'dotenv/config';
import 'reflect-metadata';
import dataSource from '../database/data-source';
import { TenantEntity } from '../entities/tenant.entity';
import { SeedService } from './seed.service';

/**
 * 种子入口。
 *
 * 默认（`npm run seed`）：演示数据，含 DEMO/T2 两个租户、7 个 123456 账号和演示业务单据，
 * 只适合本地开发与演示。
 * 生产（`npm run db:init:prod`，或加 `--production`）：只建权限、一个租户和一个管理员，
 * 账号密码来自环境变量。
 */
async function main(): Promise<void> {
  const production = process.argv.includes('--production') || process.env.SEED_PRODUCTION === '1';

  await dataSource.initialize();
  console.log('[seed] 数据库连接成功');
  const seedService = new SeedService(dataSource);

  if (production) {
    const companyCode = (process.env.SEED_COMPANY_CODE ?? '').trim();
    const companyName = (process.env.SEED_COMPANY_NAME ?? '').trim();
    const username = (process.env.SEED_ADMIN_USERNAME ?? 'admin').trim();
    const password = process.env.SEED_ADMIN_PASSWORD ?? '';

    if (!companyCode || !companyName) {
      throw new Error('生产初始化需要设置 SEED_COMPANY_CODE 与 SEED_COMPANY_NAME');
    }
    if (password.length < 8 || password === '123456') {
      throw new Error('生产初始化需要设置 SEED_ADMIN_PASSWORD（至少 8 位，且不能是 123456）');
    }
    const exists = await dataSource.getRepository(TenantEntity).findOne({ where: { code: companyCode } });
    if (exists) {
      console.log(`[seed] 租户 ${companyCode} 已存在，跳过（幂等）`);
    } else {
      await dataSource.transaction((manager) =>
        seedService.seedProduction(manager, { companyCode, companyName, username, password }),
      );
    }
  } else {
    await seedService.seed();
  }

  await dataSource.destroy();
  console.log('[seed] 完成');
}

main().catch((err) => {
  console.error('[seed] 失败:', err);
  process.exit(1);
});
