import { AgentReportService } from './agent-report.service';

describe('AgentReportService 定时任务（多进程去重）', () => {
  const runner = {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    release: jest.fn().mockResolvedValue(undefined),
    isReleased: false,
  };
  const dataSource = { createQueryRunner: jest.fn(() => runner) };
  const reportRepo = { findOne: jest.fn(), insert: jest.fn() };
  const tenantRepo = { find: jest.fn() };
  const inventoryService = { alerts: jest.fn() };

  let service: AgentReportService;

  beforeEach(() => {
    jest.clearAllMocks();
    runner.isReleased = false;
    runner.release.mockImplementation(() => {
      runner.isReleased = true;
      return Promise.resolve();
    });
    service = new AgentReportService(
      reportRepo as never,
      tenantRepo as never,
      inventoryService as never,
      dataSource as never,
    );
  });

  it('抢不到咨询锁时直接跳过，不扫描租户', async () => {
    runner.query.mockResolvedValueOnce([{ ok: 0 }]);

    await service.handleCron();

    expect(tenantRepo.find).not.toHaveBeenCalled();
    expect(runner.query).toHaveBeenCalledTimes(1); // 只有 GET_LOCK，没有 RELEASE_LOCK
    expect(runner.release).toHaveBeenCalledTimes(1);
  });

  it('抢到锁时执行任务并在 finally 释放锁', async () => {
    runner.query.mockResolvedValueOnce([{ ok: 1 }]).mockResolvedValueOnce([{ ok: 1 }]);
    tenantRepo.find.mockResolvedValueOnce([]);

    await service.handleCron();

    expect(tenantRepo.find).toHaveBeenCalledTimes(1);
    expect(runner.query).toHaveBeenNthCalledWith(2, 'SELECT RELEASE_LOCK(?)', ['erp:ai-low-stock-report']);
    expect(runner.release).toHaveBeenCalledTimes(1);
  });

  it('查询锁本身失败时也会释放连接', async () => {
    runner.query.mockRejectedValueOnce(new Error('db down'));

    await expect(service.handleCron()).rejects.toThrow('db down');
    expect(runner.release).toHaveBeenCalledTimes(1);
  });
});
