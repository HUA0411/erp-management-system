import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Public } from '../common/decorators/public.decorator';

/**
 * 探针接口。
 *
 * /health 只回答「进程还活着」，用于 liveness（容器重启判断）；
 * /ready  额外检查数据库，用于 readiness（负载均衡是否把流量切进来）。
 * 两者必须分开：数据库短暂不可用时不应该让容器被反复重启。
 */
@ApiTags('系统')
@Controller()
export class SystemController {
  constructor(private readonly dataSource: DataSource) {}

  @Public()
  @Get('health')
  health() {
    return { status: 'ok', uptime: Math.round(process.uptime()), time: new Date().toISOString() };
  }

  @Public()
  @Get('ready')
  async ready() {
    try {
      await this.dataSource.query('SELECT 1');
      return { status: 'ready', db: 'up' };
    } catch {
      throw new ServiceUnavailableException({ status: 'not-ready', db: 'down' });
    }
  }
}
