import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ToolRegistryService } from '../tool-registry.service';
import { ProductsService } from '../../products/products.service';
import { SuppliersService } from '../../suppliers/suppliers.service';
import { CustomersService } from '../../customers/customers.service';
import { ProductEntity } from '../../entities/product.entity';
import { SupplierEntity, CustomerEntity } from '../../entities/partner.entity';
import { InventoryEntity } from '../../entities/inventory.entity';
import { BusinessException } from '../../common/exceptions/business.exception';
import { data, optStr, pageOf, pageProps, propose, readTool, reqId, reqStr, writeTool } from './tool-kit';
import type { AgentTool } from '../agent-tool';

/** 基础资料工具包：商品 / 供应商 / 客户的增删改（写操作全部走提案确认） */

/** 往来单位（供应商 / 客户）的差异描述：字段、权限前缀、错误码 */
interface PartnerSpec {
  key: 'supplier' | 'customer';
  label: string;
  idKey: string;
  perm: string;
  notFound: number;
  /** 客户独有「等级」，供应商没有 */
  extra: Array<{ key: string; label: string }>;
  /** 创建前提示里展示的字段 */
  previewKeys: string[];
  depNote: string;
}

const SUPPLIER: PartnerSpec = {
  key: 'supplier',
  label: '供应商',
  idKey: 'supplierId',
  perm: 'supplier',
  notFound: 40404,
  extra: [],
  previewKeys: ['contact', 'phone'],
  depNote: '仅当该供应商没有关联采购订单时可删除；已有采购记录的会被拒绝',
};

const CUSTOMER: PartnerSpec = {
  key: 'customer',
  label: '客户',
  idKey: 'customerId',
  perm: 'customer',
  notFound: 40405,
  extra: [{ key: 'level', label: '等级' }],
  previewKeys: ['contact', 'level'],
  depNote: '仅当该客户没有关联销售订单时可删除；已有销售记录的会被拒绝',
};

@Injectable()
export class BaseAgentTools implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistryService,
    private readonly productsService: ProductsService,
    private readonly suppliersService: SuppliersService,
    private readonly customersService: CustomersService,
    @InjectRepository(ProductEntity) private readonly productRepo: Repository<ProductEntity>,
    @InjectRepository(SupplierEntity) private readonly supplierRepo: Repository<SupplierEntity>,
    @InjectRepository(CustomerEntity) private readonly customerRepo: Repository<CustomerEntity>,
    @InjectRepository(InventoryEntity) private readonly inventoryRepo: Repository<InventoryEntity>,
  ) {}

  onModuleInit(): void {
    this.registry.register([
      this.queryCustomers(),
      this.createProduct(),
      this.updateProduct(),
      this.removeProduct(),
      ...this.partnerTools(SUPPLIER),
      ...this.partnerTools(CUSTOMER),
    ]);
  }

  /** 客户列表（建销售订单前置） */
  private queryCustomers(): AgentTool {
    return readTool(
      {
        name: 'query_customers',
        description:
          '查询客户列表（启用中）。可按名称/编码关键字筛选。返回客户ID、编码、名称、联系人、电话、等级。创建销售订单前应先调用本工具确认客户ID。',
        props: {
          keyword: { type: 'string', description: '名称或编码关键字，可选' },
          ...pageProps(),
        },
      },
      'base:customer',
      async (ctx, args) => {
        const { page, pageSize } = pageOf(args);
        const keyword = optStr(args, 'keyword');
        const qb = this.customerRepo
          .createQueryBuilder('c')
          .where('c.company_id = :cid', { cid: ctx.companyId })
          .andWhere('c.status = 1')
          .orderBy('c.id', 'ASC')
          .skip((page - 1) * pageSize)
          .take(pageSize);
        if (keyword) qb.andWhere('(c.name LIKE :kw OR c.code LIKE :kw)', { kw: `%${keyword}%` });
        const [rows, total] = await qb.getManyAndCount();
        return data({
          count: total,
          items: rows.map((c) => ({
            id: c.id,
            code: c.code,
            name: c.name,
            contact: c.contact ?? undefined,
            phone: c.phone ?? undefined,
            level: c.level ?? undefined,
          })),
        });
      },
    );
  }

  // ==================== 商品 ====================

  private createProduct(): AgentTool {
    return writeTool(
      {
        name: 'create_product',
        description:
          '新增商品。必填：编码（code，唯一）、名称（name）、采购价（purchasePrice）、销售价（salePrice）。可选：分类ID（categoryId）、规格（spec）、单位（unit）、安全库存（safetyStock）、默认供应商ID（supplierId，可后续更换或解除）、备注（remark）。生成操作提案，必须用户确认后创建。',
        props: {
          code: { type: 'string', description: '商品编码，唯一' },
          name: { type: 'string', description: '商品名称' },
          categoryId: { type: 'number', description: '分类ID，可选' },
          spec: { type: 'string', description: '规格型号，可选' },
          unit: { type: 'string', description: '单位，可选' },
          purchasePrice: { type: 'number', description: '采购价' },
          salePrice: { type: 'number', description: '销售价' },
          safetyStock: { type: 'number', description: '安全库存，可选，默认 0' },
          supplierId: { type: 'number', description: '默认供应商ID，可选（先查 query_suppliers 获取）' },
          remark: { type: 'string', description: '备注，可选' },
        },
        required: ['code', 'name', 'purchasePrice', 'salePrice'],
      },
      'product:create',
      async (ctx, args, mode) => {
        const code = reqStr(args, 'code', '商品编码');
        const name = reqStr(args, 'name', '商品名称');
        const purchasePrice = Number(args.purchasePrice);
        const salePrice = Number(args.salePrice);
        if (
          !Number.isFinite(purchasePrice) ||
          purchasePrice < 0 ||
          !Number.isFinite(salePrice) ||
          salePrice < 0
        ) {
          throw new BusinessException('采购价/销售价必须为不小于 0 的数字');
        }
        const supplierId = args.supplierId == null ? undefined : Number(args.supplierId);
        let supplierName: string | undefined;
        if (supplierId != null && supplierId > 0) {
          const s = await this.supplierRepo.findOne({ where: { id: supplierId, companyId: ctx.companyId } });
          if (!s) throw new BusinessException('默认供应商不存在', 40404);
          supplierName = s.name;
        }
        const params = {
          code,
          name,
          categoryId: args.categoryId == null ? undefined : Number(args.categoryId),
          spec: optStr(args, 'spec'),
          unit: optStr(args, 'unit'),
          purchasePrice,
          salePrice,
          safetyStock: args.safetyStock == null ? 0 : Number(args.safetyStock),
          supplierId,
          remark: optStr(args, 'remark'),
        };
        if (mode === 'propose') {
          return propose(params, '新增商品', [
            { label: '编码', value: code },
            { label: '名称', value: name },
            { label: '采购价', value: `¥${purchasePrice.toFixed(2)}` },
            { label: '销售价', value: `¥${salePrice.toFixed(2)}` },
            { label: '安全库存', value: String(params.safetyStock) },
            ...(params.spec ? [{ label: '规格', value: params.spec }] : []),
            ...(params.unit ? [{ label: '单位', value: params.unit }] : []),
            ...(supplierName ? [{ label: '默认供应商', value: supplierName }] : []),
          ]);
        }
        const entity = await this.productsService.create(params);
        return data({ ok: true, id: entity.id, code: entity.code, name: entity.name });
      },
    );
  }

  private updateProduct(): AgentTool {
    /** 可改字段：key / 展示名 / 校验与格式化方式 */
    const editable: Array<{
      key: string;
      label: string;
      coerce?: (v: unknown) => string;
    }> = [
      { key: 'name', label: '名称' },
      { key: 'spec', label: '规格' },
      { key: 'unit', label: '单位' },
      { key: 'purchasePrice', label: '采购价', coerce: this.price },
      { key: 'salePrice', label: '销售价', coerce: this.price },
      { key: 'safetyStock', label: '安全库存', coerce: this.qty },
      { key: 'remark', label: '备注' },
    ];

    return writeTool(
      {
        name: 'update_product',
        description:
          '编辑商品信息。需要商品ID（productId），可修改：名称、规格、单位、采购价、销售价、安全库存、默认供应商ID（supplierId，传 0 表示解除绑定，可随时更换供应商）、备注、状态（1启用/0停用）。只传需要修改的字段。生成操作提案，必须用户确认后修改。',
        props: {
          productId: { type: 'number', description: '商品ID' },
          name: { type: 'string', description: '名称，可选' },
          spec: { type: 'string', description: '规格，可选' },
          unit: { type: 'string', description: '单位，可选' },
          purchasePrice: { type: 'number', description: '采购价，可选' },
          salePrice: { type: 'number', description: '销售价，可选' },
          safetyStock: { type: 'number', description: '安全库存，可选' },
          supplierId: {
            type: 'number',
            description: '默认供应商ID，可选（先查 query_suppliers；传 0 解除绑定）',
          },
          status: { type: 'number', description: '状态：1启用/0停用，可选' },
          remark: { type: 'string', description: '备注，可选' },
        },
        required: ['productId'],
      },
      'product:update',
      async (ctx, args, mode) => {
        const productId = reqId(args, 'productId', '商品ID');
        const product = await this.productRepo.findOne({
          where: { id: productId, companyId: ctx.companyId },
        });
        if (!product) throw new BusinessException('商品不存在', 40403);

        const fields: Array<{ label: string; value: string }> = [];
        const params: Record<string, unknown> = {};
        for (const f of editable) {
          if (args[f.key] == null) continue;
          const value = f.coerce ? f.coerce(args[f.key]) : String(args[f.key]);
          params[f.key] = f.coerce === this.price ? Number(value.replace('¥', '')) : value;
          fields.push({ label: f.label, value });
        }
        if ('supplierId' in args) {
          const v = Number(args.supplierId);
          if (!Number.isFinite(v) || v < 0) throw new BusinessException('默认供应商ID无效');
          if (v === 0) {
            params.supplierId = null;
            fields.push({ label: '默认供应商', value: '解除绑定' });
          } else {
            const s = await this.supplierRepo.findOne({ where: { id: v, companyId: ctx.companyId } });
            if (!s) throw new BusinessException('默认供应商不存在', 40404);
            params.supplierId = v;
            fields.push({ label: '默认供应商', value: s.name });
          }
        }
        const status = this.statusOf(args);
        if (status !== undefined) {
          params.status = status;
          fields.push({ label: '状态', value: status === 1 ? '启用' : '停用' });
        }
        if (!fields.length) throw new BusinessException('没有需要修改的字段');

        if (mode === 'propose') {
          return propose({ productId, ...params }, '编辑商品', [
            { label: '商品', value: `${product.name}（${product.code}）` },
            ...fields,
          ]);
        }
        await this.productsService.update(productId, params);
        return data({ ok: true, productId });
      },
    );
  }

  private removeProduct(): AgentTool {
    return writeTool(
      {
        name: 'remove_product',
        description:
          '删除（停用）商品。仅当商品无剩余库存时可删除；有库存的会被拒绝。删除后商品从可选列表消失。生成操作提案，必须用户确认后执行。',
        props: { productId: { type: 'number', description: '商品ID' } },
        required: ['productId'],
      },
      'product:delete',
      async (ctx, args, mode) => {
        const productId = reqId(args, 'productId', '商品ID');
        const product = await this.productRepo.findOne({
          where: { id: productId, companyId: ctx.companyId },
        });
        if (!product) throw new BusinessException('商品不存在', 40403);
        const inv = await this.inventoryRepo.findOne({ where: { companyId: ctx.companyId, productId } });
        const quantity = Number(inv?.quantity ?? 0);

        if (mode === 'propose') {
          if (quantity > 0) {
            throw new BusinessException(
              `商品「${product.name}」仍有库存 ${quantity}，无法删除，请先清零或停用`,
              40013,
            );
          }
          return propose({ productId }, '删除商品', [
            { label: '商品', value: `${product.name}（${product.code}）` },
            { label: '当前库存', value: '0' },
            { label: '操作', value: '删除（停用）后不可再使用' },
          ]);
        }
        await this.productsService.remove(productId);
        return data({ ok: true, productId, code: product.code });
      },
    );
  }

  // ==================== 供应商 / 客户 ====================

  /**
   * 生成某一类往来单位的 3 个工具（增 / 改 / 删）。
   * 供应商与客户除名词、权限前缀和「等级」字段外完全一致，
   * 原先 6 个工具约 380 行重复代码，差异只有下面的 spec。
   */
  private partnerTools(spec: PartnerSpec): AgentTool[] {
    const repo: Repository<SupplierEntity | CustomerEntity> =
      spec.key === 'supplier' ? this.supplierRepo : this.customerRepo;
    // 两个 service 的 CRUD 签名一致，用统一视图调用（差异只在 DTO 类型）
    const service = (spec.key === 'supplier' ? this.suppliersService : this.customersService) as unknown as {
      create(dto: never): Promise<{ id: number; code: string; name: string }>;
      update(id: number, dto: never): Promise<unknown>;
      remove(id: number): Promise<unknown>;
    };
    const editable = [
      { key: 'name', label: '名称' },
      { key: 'contact', label: '联系人' },
      { key: 'phone', label: '电话' },
      { key: 'address', label: '地址' },
      ...spec.extra.map((f) => ({ key: f.key, label: f.label })),
      { key: 'remark', label: '备注' },
    ];
    const createProps: Record<string, { type: 'string'; description: string }> = {
      code: { type: 'string', description: `${spec.label}编码，唯一` },
      name: { type: 'string', description: `${spec.label}名称` },
      contact: { type: 'string', description: '联系人，可选' },
      phone: { type: 'string', description: '电话，可选' },
      address: { type: 'string', description: '地址，可选' },
      ...Object.fromEntries(
        spec.extra.map((f) => [f.key, { type: 'string' as const, description: `${f.label}，可选` }]),
      ),
      remark: { type: 'string', description: '备注，可选' },
    };

    const create = writeTool(
      {
        name: `create_${spec.key}`,
        description: `新增${spec.label}。必填：编码（code，唯一）、名称（name）。可选：${editable
          .slice(1)
          .map((f) => `${f.label}（${f.key}）`)
          .join('、')}。生成操作提案，必须用户确认后创建。`,
        props: createProps,
        required: ['code', 'name'],
      },
      `${spec.perm}:create`,
      async (ctx, args, mode) => {
        const code = reqStr(args, 'code', `${spec.label}编码`);
        const name = reqStr(args, 'name', `${spec.label}名称`);
        const params: Record<string, unknown> = { code, name };
        for (const f of editable.slice(1)) params[f.key] = optStr(args, f.key);
        if (mode === 'propose') {
          return propose(params, `新增${spec.label}`, [
            { label: '编码', value: code },
            { label: '名称', value: name },
            ...spec.previewKeys.flatMap((k) => {
              const f = editable.find((e) => e.key === k);
              const v = params[k];
              return f && v ? [{ label: f.label, value: String(v) }] : [];
            }),
          ]);
        }
        const entity = (await service.create(params as never)) as { id: number; code: string; name: string };
        return data({ ok: true, id: entity.id, code: entity.code, name: entity.name });
      },
    );

    const update = writeTool(
      {
        name: `update_${spec.key}`,
        description: `编辑${spec.label}信息。需要${spec.label}ID（${spec.idKey}），可修改：${editable
          .slice(1)
          .map((f) => f.label)
          .join('、')}、状态。只传需要修改的字段。生成操作提案，必须用户确认后修改。`,
        props: {
          [spec.idKey]: { type: 'number', description: `${spec.label}ID` },
          ...Object.fromEntries(
            editable
              .slice(1)
              .map((f) => [f.key, { type: 'string' as const, description: `${f.label}，可选` }]),
          ),
          status: { type: 'number', description: '状态：1启用/0停用，可选' },
        },
        required: [spec.idKey],
      },
      `${spec.perm}:update`,
      async (ctx, args, mode) => {
        const id = reqId(args, spec.idKey, `${spec.label}ID`);
        const existing = await repo.findOne({ where: { id, companyId: ctx.companyId } });
        if (!existing) throw new BusinessException(`${spec.label}不存在`, spec.notFound);

        const fields: Array<{ label: string; value: string }> = [];
        const params: Record<string, unknown> = {};
        for (const f of editable) {
          if (args[f.key] == null) continue;
          params[f.key] = String(args[f.key]);
          fields.push({ label: f.label, value: String(args[f.key]) });
        }
        const status = this.statusOf(args);
        if (status !== undefined) {
          params.status = status;
          fields.push({ label: '状态', value: status === 1 ? '启用' : '停用' });
        }
        if (!fields.length) throw new BusinessException('没有需要修改的字段');

        if (mode === 'propose') {
          return propose({ [spec.idKey]: id, ...params }, `编辑${spec.label}`, [
            { label: spec.label, value: existing.name },
            ...fields,
          ]);
        }
        await service.update(id, params as never);
        return data({ ok: true, [spec.idKey]: id });
      },
    );

    const remove = writeTool(
      {
        name: `remove_${spec.key}`,
        description: `删除（停用）${spec.label}。${spec.depNote}。生成操作提案，必须用户确认后执行。`,
        props: { [spec.idKey]: { type: 'number', description: `${spec.label}ID` } },
        required: [spec.idKey],
      },
      `${spec.perm}:delete`,
      async (ctx, args, mode) => {
        const id = reqId(args, spec.idKey, `${spec.label}ID`);
        const existing = await repo.findOne({ where: { id, companyId: ctx.companyId } });
        if (!existing) throw new BusinessException(`${spec.label}不存在`, spec.notFound);

        if (mode === 'propose') {
          return propose({ [spec.idKey]: id }, `删除${spec.label}`, [
            { label: spec.label, value: `${existing.name}（${existing.code}）` },
            { label: '操作', value: '删除（停用）后不可再使用' },
          ]);
        }
        await service.remove(id);
        return data({ ok: true, [spec.idKey]: id, code: existing.code });
      },
    );

    return [create, update, remove];
  }

  private price = (v: unknown): string => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new BusinessException('价格无效');
    return `¥${n.toFixed(2)}`;
  };

  private qty = (v: unknown): string => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new BusinessException('数量无效');
    return String(n);
  };

  private statusOf(args: Record<string, unknown>): number | undefined {
    if (args.status == null) return undefined;
    const v = Number(args.status);
    if (v !== 0 && v !== 1) throw new BusinessException('状态仅可为 0 或 1');
    return v;
  }
}
