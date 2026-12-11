import { Repository } from 'typeorm';
import type { ObjectLiteral } from 'typeorm';
import type { PageResult } from '@erp/shared';
import { BusinessException } from '../exceptions/business.exception';
import { TenantContext } from '../../tenant/tenant-context';
import { formatDate, formatDateTime } from './no-generator';
import type { TtlCache } from './ttl-cache';

/** 出库单 / 入库单查询条件（两张单据完全一致） */
export interface DocumentQuery {
  page: number;
  pageSize: number;
  keyword?: string;
  startDate?: string;
  endDate?: string;
}

/**
 * 出库单与入库单的列表/详情查询。
 *
 * 两张单据的表结构、筛选、分页、缓存策略逐字相同，只有列名和文案不同，
 * 原先两份约 110 行的 service 复制粘贴。差异全部收敛进这份配置。
 */
export interface DocumentQuerySpec<D extends ObjectLiteral, T> {
  repo: Repository<D>;
  itemRepo: Repository<any>;
  /** SQL 别名 */
  alias: string;
  /** 关键字匹配的列（单号列 + 往来单位列） */
  keywordColumns: string[];
  dateColumn: string;
  /** 缓存 key 前缀，如 outbounds */
  keyPrefix: string;
  /** 明细表指向表头的外键列，如 outbound_id */
  itemFk: string;
  notFoundCode: number;
  notFoundMessage: string;
  cache: TtlCache;
  toDetail: (row: D) => T;
}

export async function listDocuments<D extends ObjectLiteral, T>(
  spec: DocumentQuerySpec<D, T>,
  query: DocumentQuery,
): Promise<PageResult<T>> {
  const { page, pageSize, keyword, startDate, endDate } = query;
  const companyId = TenantContext.companyId;
  const qb = spec.repo
    .createQueryBuilder(spec.alias)
    .where(`${spec.alias}.company_id = :cid`, { cid: companyId });
  if (keyword) {
    const like = spec.keywordColumns.map((c) => `${spec.alias}.${c} LIKE :kw`).join(' OR ');
    qb.andWhere(`(${like})`, { kw: `%${keyword}%` });
  }
  if (startDate) qb.andWhere(`${spec.alias}.${spec.dateColumn} >= :startDate`, { startDate });
  if (endDate) qb.andWhere(`${spec.alias}.${spec.dateColumn} <= :endDate`, { endDate });

  const countQb = qb.clone();
  const countKey = `${spec.keyPrefix}:total:${companyId}:${keyword ?? ''}:${startDate ?? ''}:${endDate ?? ''}`;
  const [rows, total] = await Promise.all([
    qb
      .orderBy(`${spec.alias}.id`, 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getMany(),
    spec.cache.getOrSet(countKey, 5_000, () => countQb.getCount()),
  ]);
  return { list: rows.map((r) => spec.toDetail(r)), total, page, pageSize };
}

export async function documentDetail<D extends ObjectLiteral, T>(
  spec: DocumentQuerySpec<D, T>,
  id: number,
): Promise<T> {
  const doc = await spec.repo.findOne({
    where: { id, companyId: TenantContext.companyId } as never,
  });
  if (!doc) throw new BusinessException(spec.notFoundMessage, spec.notFoundCode);
  const items = await spec.itemRepo.find({ where: { [spec.itemFk]: id } as never });
  return {
    ...spec.toDetail(doc),
    items: items.map((i: any) => ({
      productId: i.productId,
      productName: i.productName,
      spec: i.spec ?? undefined,
      unit: i.unit ?? undefined,
      quantity: i.quantity,
      price: i.price,
      amount: i.amount,
    })),
  };
}

/** 单号/日期这类列的统一格式化（DB 驱动可能返回字符串） */
export function docDate(v: string | Date): string {
  return typeof v === 'string' ? v : formatDate(v);
}

export { formatDateTime };
