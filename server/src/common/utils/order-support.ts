import { In, Repository } from 'typeorm';
import { BusinessException } from '../exceptions/business.exception';
import { sleep, round2 } from './no-generator';
import type { DataSource, EntityManager } from 'typeorm';
import type { ProductEntity } from '../../entities/product.entity';

/** 订单明细输入 */
export interface OrderLineInput {
  productId: number;
  quantity: number;
  price: number;
}

/** 校验后的明细行（含冗余商品信息与金额） */
export interface PreparedOrderLine {
  productId: number;
  productName: string;
  spec?: string;
  unit?: string;
  quantity: number;
  price: number;
  amount: number;
}

/**
 * 事务重试：仅针对可重试的数据库错误。
 *
 * 1062 唯一键冲突 —— 取号并发兜底（改用 seq_counter 后应极少触发）
 * 1213 死锁、1205 锁等待超时 —— InnoDB 主动回滚，重试是标准处理方式
 *
 * 每次重试前加随机退避：失败的事务如果同时重试会再次撞在一起。
 * 次数用尽后抛出可读的业务异常，而不是让 QueryFailedError 冒到
 * 全局过滤器变成光秃秃的「服务器内部错误」。
 */
export async function withTxRetry<T>(
  dataSource: DataSource,
  fn: (manager: EntityManager) => Promise<T>,
): Promise<T> {
  const MAX_ATTEMPTS = 4;
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      return await dataSource.transaction(fn);
    } catch (err) {
      lastError = err;
      const errno = (err as { errno?: number })?.errno;
      const retryable = errno === 1062 || errno === 1213 || errno === 1205;
      if (retryable && attempt < MAX_ATTEMPTS - 1) {
        await sleep(15 + Math.floor(Math.random() * 45) * (attempt + 1));
        continue;
      }
      if (retryable) {
        throw new BusinessException('当前操作较为频繁，请稍后重试', 40039);
      }
      throw err;
    }
  }
  throw lastError;
}

/**
 * 校验订单明细：商品必须存在、属于当前租户且启用；
 * 同时补全名称/规格/单位等冗余字段并计算行金额。
 * 销售与采购订单共用，避免两张单据对「商品是否可售/可采」判断不一致。
 */
export async function prepareOrderLines(
  productRepo: Repository<ProductEntity>,
  companyId: number,
  items: OrderLineInput[],
): Promise<PreparedOrderLine[]> {
  const productIds = [...new Set(items.map((i) => i.productId))];
  const products = await productRepo.find({
    where: { id: In(productIds), companyId, status: 1 },
  });
  const productMap = new Map(products.map((p) => [p.id, p]));
  return items.map((i) => {
    const product = productMap.get(i.productId);
    if (!product) throw new BusinessException(`商品 ID ${i.productId} 不存在或已停用`, 40019);
    return {
      productId: product.id,
      productName: product.name,
      spec: product.spec ?? undefined,
      unit: product.unit ?? undefined,
      quantity: i.quantity,
      price: round2(i.price),
      amount: round2(i.quantity * i.price),
    };
  });
}
