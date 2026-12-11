import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PurchaseInboundEntity, PurchaseInboundItemEntity } from '../entities/inbound.entity';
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

export interface InboundDetail {
  id: number;
  inboundNo: string;
  orderId?: number;
  supplierId: number;
  supplierName: string;
  inboundDate: string;
  totalAmount: number;
  remark?: string;
  createdAt: string;
  items?: unknown[];
}

/** 采购入库单列表/详情（与销售出库共用 document-query 的实现） */
@Injectable()
export class PurchaseInboundsService {
  private readonly listCache = new TtlCache();

  constructor(
    @InjectRepository(PurchaseInboundEntity)
    private readonly inboundRepo: Repository<PurchaseInboundEntity>,
    @InjectRepository(PurchaseInboundItemEntity)
    private readonly itemRepo: Repository<PurchaseInboundItemEntity>,
  ) {}

  private get spec(): DocumentQuerySpec<PurchaseInboundEntity, InboundDetail> {
    return {
      repo: this.inboundRepo,
      itemRepo: this.itemRepo,
      alias: 'i',
      keywordColumns: ['inbound_no', 'supplier_name'],
      dateColumn: 'inbound_date',
      keyPrefix: 'inbounds',
      itemFk: 'inboundId',
      notFoundCode: 40407,
      notFoundMessage: '入库单不存在',
      cache: this.listCache,
      toDetail: (r) => ({
        id: r.id,
        inboundNo: r.inboundNo,
        orderId: r.orderId ?? undefined,
        supplierId: r.supplierId,
        supplierName: r.supplierName,
        inboundDate: docDate(r.inboundDate),
        totalAmount: r.totalAmount,
        remark: r.remark ?? undefined,
        createdAt: formatDateTime(r.createdAt),
      }),
    };
  }

  list(query: DocumentQuery): Promise<PageResult<InboundDetail>> {
    return listDocuments(this.spec, query);
  }

  detail(id: number): Promise<InboundDetail> {
    return documentDetail(this.spec, id);
  }
}
