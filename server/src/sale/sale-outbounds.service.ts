import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SaleOutboundEntity, SaleOutboundItemEntity } from '../entities/outbound.entity';
import { TtlCache } from '../common/utils/ttl-cache';
import {
  docDate,
  documentDetail,
  listDocuments,
  type DocumentQuery,
  type DocumentQuerySpec,
} from '../common/utils/document-query';
import { formatDateTime } from '../common/utils/no-generator';
import type { PageResult } from '@erp/shared';

export interface OutboundDetail {
  id: number;
  outboundNo: string;
  orderId?: number;
  customerId: number;
  customerName: string;
  outboundDate: string;
  totalAmount: number;
  remark?: string;
  createdAt: string;
  items?: unknown[];
}

/** 销售出库单列表/详情（与采购入库共用 document-query 的实现） */
@Injectable()
export class SaleOutboundsService {
  private readonly listCache = new TtlCache();

  constructor(
    @InjectRepository(SaleOutboundEntity)
    private readonly outboundRepo: Repository<SaleOutboundEntity>,
    @InjectRepository(SaleOutboundItemEntity)
    private readonly itemRepo: Repository<SaleOutboundItemEntity>,
  ) {}

  private get spec(): DocumentQuerySpec<SaleOutboundEntity, OutboundDetail> {
    return {
      repo: this.outboundRepo,
      itemRepo: this.itemRepo,
      alias: 'o',
      keywordColumns: ['outbound_no', 'customer_name'],
      dateColumn: 'outbound_date',
      keyPrefix: 'outbounds',
      itemFk: 'outboundId',
      notFoundCode: 40409,
      notFoundMessage: '出库单不存在',
      cache: this.listCache,
      toDetail: (r) => ({
        id: r.id,
        outboundNo: r.outboundNo,
        orderId: r.orderId ?? undefined,
        customerId: r.customerId,
        customerName: r.customerName,
        outboundDate: docDate(r.outboundDate),
        totalAmount: r.totalAmount,
        remark: r.remark ?? undefined,
        createdAt: formatDateTime(r.createdAt),
      }),
    };
  }

  list(query: DocumentQuery): Promise<PageResult<OutboundDetail>> {
    return listDocuments(this.spec, query);
  }

  detail(id: number): Promise<OutboundDetail> {
    return documentDetail(this.spec, id);
  }
}
