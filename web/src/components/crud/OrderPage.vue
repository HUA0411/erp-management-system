<template>
  <div class="page">
    <div class="page-card">
      <div class="toolbar">
        <el-input
          v-model="query.keyword"
          :placeholder="cfg.searchPlaceholder"
          clearable
          style="width: 200px"
          @keyup.enter="load"
          @clear="load"
        />
        <el-select
          v-model="query.status"
          placeholder="全部状态"
          clearable
          style="width: 130px"
          @change="load"
        >
          <el-option v-for="(v, k) in ORDER_STATUS" :key="k" :label="v.text" :value="k" />
        </el-select>
        <el-date-picker
          v-model="dateRange"
          type="daterange"
          value-format="YYYY-MM-DD"
          start-placeholder="开始日期"
          end-placeholder="结束日期"
          style="width: 250px"
        />
        <el-button type="primary" :icon="Search" @click="load">查询</el-button>
        <div class="spacer"></div>
        <el-button v-permission="`${cfg.perm}:create`" type="primary" :icon="Plus" @click="openCreate"
          >新增{{ cfg.doc }}</el-button
        >
      </div>

      <ResponsiveList :items="list" :fields="cardFields" :loading="loading" :empty-text="`暂无${cfg.doc}`">
        <el-table v-loading="loading" :data="list">
          <template #empty>
            <EmptyState variant="no-doc" :title="cfg.emptyTitle" :desc="cfg.emptyDesc" compact />
          </template>
          <el-table-column prop="orderNo" label="单号" width="170" />
          <el-table-column
            prop="partnerName"
            :label="cfg.partnerLabel"
            min-width="180"
            show-overflow-tooltip
          />
          <el-table-column prop="orderDate" label="订单日期" width="110" />
          <el-table-column label="金额" width="130" align="right">
            <template #default="{ row }"
              ><span class="num">¥{{ fmtMoney(row.totalAmount) }}</span></template
            >
          </el-table-column>
          <el-table-column :label="cfg.paidLabel" width="110" align="right">
            <template #default="{ row }"
              ><span class="num">¥{{ fmtMoney(row.paidAmount) }}</span></template
            >
          </el-table-column>
          <el-table-column label="状态" width="95" align="center">
            <template #default="{ row }">
              <el-tag :type="ORDER_STATUS[row.status]?.type || 'info'" size="small">{{
                ORDER_STATUS[row.status]?.text || row.status
              }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="createdAt" label="创建时间" width="165" />
          <el-table-column label="操作" width="250" align="center" fixed="right">
            <template #default="{ row }">
              <OrderRowActions :row="row" :cfg="cfg" @detail="openDetail" @edit="openEdit" @reload="load" />
            </template>
          </el-table-column>
        </el-table>

        <!-- 窄屏卡片里的操作按钮：与表格共用同一个操作组件 -->
        <template #actions="{ row }">
          <OrderRowActions :row="row" :cfg="cfg" @detail="openDetail" @edit="openEdit" @reload="load" />
        </template>
      </ResponsiveList>

      <el-pagination
        v-model:current-page="query.page"
        v-model:page-size="query.pageSize"
        class="pager"
        background
        layout="total, sizes, prev, pager, next"
        :total="total"
        :page-sizes="[10, 20, 50]"
        @change="load"
      />
    </div>

    <!-- 新增/编辑 -->
    <el-dialog
      v-model="dialogVisible"
      :title="form.id ? `编辑${cfg.doc}` : `新增${cfg.doc}`"
      width="860px"
      :close-on-click-modal="false"
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="90px">
        <el-row :gutter="12">
          <el-col :span="10">
            <el-form-item :label="cfg.partnerLabel" :prop="cfg.partnerField">
              <el-select
                v-model="form[cfg.partnerField]"
                filterable
                :placeholder="`选择${cfg.partnerLabel}`"
                style="width: 100%"
              >
                <el-option
                  v-for="p in partners"
                  :key="p.id"
                  :label="`${p.name}（${p.code}）`"
                  :value="p.id"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="订单日期" prop="orderDate">
              <el-date-picker
                v-model="form.orderDate"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="备注"><el-input v-model="form.remark" maxlength="255" /></el-form-item>
          </el-col>
        </el-row>
      </el-form>

      <div class="items-head">
        <span class="items-title">{{ cfg.itemsHint }}</span>
        <el-button size="small" :icon="Plus" @click="addLine">添加商品</el-button>
      </div>
      <el-table :data="form.items" size="small" border>
        <el-table-column label="商品" min-width="220">
          <template #default="{ row }">
            <el-select
              v-model="row.productId"
              filterable
              placeholder="搜索商品"
              style="width: 100%"
              @change="(id: number) => onProductChange(row, id)"
            >
              <el-option
                v-for="p in productOptions"
                :key="p.id"
                :label="`${p.name}（${p.code}）`"
                :value="p.id"
              />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="数量" width="130">
          <template #default="{ row }">
            <el-input-number
              v-model="row.quantity"
              :min="0.01"
              :precision="2"
              size="small"
              style="width: 100%"
              @change="recalc"
            />
          </template>
        </el-table-column>
        <el-table-column label="单价" width="130">
          <template #default="{ row }">
            <el-input-number
              v-model="row.price"
              :min="0"
              :precision="2"
              size="small"
              style="width: 100%"
              @change="recalc"
            />
          </template>
        </el-table-column>
        <el-table-column label="金额" width="120" align="right">
          <template #default="{ row }"
            ><span class="num">¥{{ fmtMoney(row.amount) }}</span></template
          >
        </el-table-column>
        <el-table-column label="操作" width="60" align="center">
          <template #default="{ $index }">
            <el-button
              link
              type="danger"
              size="small"
              @click="
                form.items.splice($index, 1);
                recalc();
              "
              >删除</el-button
            >
          </template>
        </el-table-column>
      </el-table>
      <div class="total-line">
        合计：<span class="num total-amount">¥{{ fmtMoney(totalAmount) }}</span>
      </div>

      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <!-- 详情 -->
    <el-drawer v-model="detailVisible" :title="`${cfg.doc}详情`" size="640px">
      <template v-if="detail">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="单号">{{ detail.orderNo }}</el-descriptions-item>
          <el-descriptions-item label="状态">
            <el-tag :type="ORDER_STATUS[detail.status]?.type || 'info'" size="small">{{
              ORDER_STATUS[detail.status]?.text || detail.status
            }}</el-tag>
          </el-descriptions-item>
          <el-descriptions-item :label="cfg.partnerLabel">{{ detail.partnerName }}</el-descriptions-item>
          <el-descriptions-item label="订单日期">{{ detail.orderDate }}</el-descriptions-item>
          <el-descriptions-item label="订单总额">¥{{ fmtMoney(detail.totalAmount) }}</el-descriptions-item>
          <el-descriptions-item :label="cfg.paidLabel"
            >¥{{ fmtMoney(detail.paidAmount) }}</el-descriptions-item
          >
          <el-descriptions-item label="备注" :span="2">{{ detail.remark || '-' }}</el-descriptions-item>
        </el-descriptions>
        <h4 class="detail-title">商品明细</h4>
        <el-table :data="detail.items" size="small" border>
          <el-table-column prop="productName" label="商品" min-width="160" />
          <el-table-column prop="spec" label="规格" width="100" />
          <el-table-column prop="quantity" label="数量" width="90" align="right" />
          <el-table-column label="单价" width="100" align="right">
            <template #default="{ row }"
              ><span class="num">¥{{ fmtMoney(row.price) }}</span></template
            >
          </el-table-column>
          <el-table-column label="金额" width="110" align="right">
            <template #default="{ row }"
              ><span class="num">¥{{ fmtMoney(row.amount) }}</span></template
            >
          </el-table-column>
        </el-table>
        <div v-if="detail.status === 'confirmed'" class="detail-actions">
          <el-button v-permission="cfg.advancePerm" type="warning" @click="advance(detail)"
            >立即{{ cfg.advanceVerb }}</el-button
          >
        </div>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus';
import { Plus, Search } from '@element-plus/icons-vue';
import { customerApi, productApi, purchaseApi, saleApi, supplierApi } from '@/api';
import { fmtMoney, ORDER_STATUS, today } from '@/utils';
import ResponsiveList, { type ListField } from '@/components/ResponsiveList.vue';
import EmptyState from '@/components/EmptyState.vue';
import OrderRowActions from './OrderRowActions.vue';
import type { OrderItemLine } from '@erp/shared';

/**
 * 销售 / 采购订单页共用实现。
 *
 * 两页原本是两份 550 行的复制粘贴，除了「客户/供应商」「出库/入库」
 * 「销售价/采购价」这些名词差异外逻辑完全相同，改一处忘了另一处
 * 会直接造成两张单据行为不一致。这里把差异收敛到下方的 ROLE 表。
 */
const props = defineProps<{ kind: 'sale' | 'purchase' }>();

interface OrderRow {
  id: number;
  orderNo: string;
  partnerName: string;
  partnerId: number;
  orderDate: string;
  totalAmount: number;
  paidAmount: number;
  status: string;
  items?: OrderItemLine[];
}

/** 两个订单 API 的公共面（差异仅在于合作方字段名，调用处不需要具体签名） */
interface OrderApi {
  list: (params: Record<string, unknown>) => Promise<{ list: unknown[]; total: number }>;
  detail: (id: number) => Promise<unknown>;
  create: (data: unknown) => Promise<unknown>;
  update: (id: number, data: Record<string, unknown>) => Promise<unknown>;
  confirm: (id: number) => Promise<unknown>;
  cancel: (id: number) => Promise<unknown>;
}

const ROLE = {
  sale: {
    kind: 'sale' as const,
    doc: '销售订单',
    partnerLabel: '客户',
    partnerField: 'customerId' as const,
    partnerOptions: customerApi.options,
    priceField: 'salePrice',
    perm: 'sale:order',
    advanceVerb: '出库',
    advancePerm: 'sale:order:outbound',
    paidLabel: '已收',
    searchPlaceholder: '单号 / 客户',
    emptyTitle: '这里还没有销售单',
    emptyDesc: '换个单号或清空筛选试试。新库的话开第一张：选客户 → 加商品 → 确认 → 出库，库存会自动扣减。',
    itemsHint: '商品明细（出库时校验库存）',
    advanceTitle: '销售出库',
    advanceConfirm: (no: string) => `确认对订单 ${no} 执行出库？将扣减库存并校验库存充足。`,
    advanceDone: (no: string) => `出库成功：${no}`,
    api: saleApi as unknown as OrderApi,
  },
  purchase: {
    kind: 'purchase' as const,
    doc: '采购订单',
    partnerLabel: '供应商',
    partnerField: 'supplierId' as const,
    partnerOptions: supplierApi.options,
    priceField: 'purchasePrice',
    perm: 'purchase:order',
    advanceVerb: '入库',
    advancePerm: 'purchase:order:inbound',
    paidLabel: '已付',
    searchPlaceholder: '单号 / 供应商',
    emptyTitle: '这里还没有采购单',
    emptyDesc: '换个单号或清空筛选试试。新库的话开第一张：选供应商 → 加商品 → 确认 → 入库，库存会自动增加。',
    itemsHint: '商品明细（入库后增加库存）',
    advanceTitle: '采购入库',
    advanceConfirm: (no: string) => `确认对订单 ${no} 执行入库？入库后库存将增加且订单锁定。`,
    advanceDone: (no: string) => `入库成功：${no}`,
    api: purchaseApi as unknown as OrderApi,
  },
} as const;

const cfg = computed(() => ROLE[props.kind]);

/** 销售字段叫 customerId/customerName，采购叫 supplierId/supplierName，视图统一成 partner* */
function normalize(row: Record<string, unknown>): OrderRow {
  const suffix = props.kind === 'sale' ? 'customer' : 'supplier';
  return {
    ...(row as unknown as OrderRow),
    partnerId: Number(row[`${suffix}Id`]),
    partnerName: String(row[`${suffix}Name`] ?? ''),
  };
}

const cardFields = computed<ListField<OrderRow>[]>(() => [
  { label: '单号', prop: 'orderNo', primary: true },
  {
    label: '状态',
    badge: (r) => {
      const s = ORDER_STATUS[r.status];
      return { text: s?.text || String(r.status), type: s?.type };
    },
  },
  { label: cfg.value.partnerLabel, prop: 'partnerName' },
  { label: '订单日期', prop: 'orderDate' },
  { label: '金额', format: (r) => `¥${fmtMoney(r.totalAmount)}`, numeric: true },
  { label: cfg.value.paidLabel, format: (r) => `¥${fmtMoney(r.paidAmount)}`, numeric: true },
  { label: '创建时间', prop: 'createdAt' },
]);

const loading = ref(false);
const list = ref<OrderRow[]>([]);
const total = ref(0);
const partners = ref<Array<{ id: number; name: string; code: string }>>([]);
const productOptions = ref<any[]>([]);
const dateRange = ref<[string, string] | null>(null);
const query = reactive({ page: 1, pageSize: 10, keyword: '', status: '' });

const dialogVisible = ref(false);
const detailVisible = ref(false);
const saving = ref(false);
const formRef = ref<FormInstance>();
const detail = ref<OrderRow | null>(null);

interface OrderForm {
  id?: number;
  customerId?: number;
  supplierId?: number;
  orderDate: string;
  remark: string;
  items: (OrderItemLine & { productName?: string; spec?: string; unit?: string })[];
}

const form = reactive<OrderForm>({ orderDate: today(), remark: '', items: [] });

const rules = computed<FormRules>(() => ({
  [cfg.value.partnerField]: [
    { required: true, message: `请选择${cfg.value.partnerLabel}`, trigger: 'change' },
  ],
  orderDate: [{ required: true, message: '请选择日期', trigger: 'change' }],
}));

const totalAmount = computed(() => form.items.reduce((s, i) => s + Number(i.amount || 0), 0));

async function load() {
  loading.value = true;
  try {
    const res = await cfg.value.api.list({
      page: query.page,
      pageSize: query.pageSize,
      keyword: query.keyword || undefined,
      status: query.status || undefined,
      startDate: dateRange.value?.[0],
      endDate: dateRange.value?.[1],
    });
    list.value = res.list.map((r) => normalize(r as unknown as Record<string, unknown>));
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

async function loadOptions() {
  const [p, opts] = await Promise.all([cfg.value.partnerOptions(), productApi.options()]);
  partners.value = p as typeof partners.value;
  productOptions.value = opts;
}

function addLine() {
  form.items.push({
    productId: undefined as unknown as number,
    productName: '',
    quantity: 1,
    price: 0,
    amount: 0,
  });
}

function onProductChange(row: any, id: number) {
  const p = productOptions.value.find((x) => x.id === id);
  if (p) {
    row.productName = p.name;
    row.spec = p.spec;
    row.unit = p.unit;
    row.price = Number(p[cfg.value.priceField] ?? 0);
  }
  recalc();
}

function recalc() {
  for (const i of form.items) {
    i.amount = Math.round(Number(i.quantity || 0) * Number(i.price || 0) * 100) / 100;
  }
}

function openCreate() {
  Object.assign(form, {
    id: undefined,
    customerId: undefined,
    supplierId: undefined,
    orderDate: today(),
    remark: '',
    items: [],
  });
  addLine();
  dialogVisible.value = true;
}

function openEdit(row: OrderRow) {
  Object.assign(form, {
    id: row.id,
    [cfg.value.partnerField]: row.partnerId,
    orderDate: row.orderDate,
    remark: (row as unknown as { remark?: string }).remark || '',
    items: (row.items || []).map((i) => ({ ...i })),
  });
  if (!form.items.length) addLine();
  dialogVisible.value = true;
}

async function save() {
  await formRef.value?.validate();
  if (!form.items.length || form.items.some((i) => !i.productId)) {
    ElMessage.warning('请填写完整的商品明细');
    return;
  }
  saving.value = true;
  try {
    const payload = {
      [cfg.value.partnerField]: form[cfg.value.partnerField],
      orderDate: form.orderDate,
      remark: form.remark,
      items: form.items.map((i) => ({ productId: i.productId, quantity: i.quantity, price: i.price })),
    };
    if (form.id) await cfg.value.api.update(form.id, payload);
    else await cfg.value.api.create(payload);
    ElMessage.success('保存成功');
    dialogVisible.value = false;
    load();
  } finally {
    saving.value = false;
  }
}

async function advance(row: OrderRow) {
  await ElMessageBox.confirm(cfg.value.advanceConfirm(row.orderNo), cfg.value.advanceTitle, {
    type: 'warning',
  });
  const res: { outboundNo?: string; inboundNo?: string } =
    props.kind === 'sale' ? await saleApi.outbound(row.id) : await purchaseApi.warehouse(row.id);
  ElMessage.success(cfg.value.advanceDone(res.outboundNo ?? res.inboundNo ?? ''));
  detailVisible.value = false;
  load();
}

async function openDetail(id: number) {
  const raw = await cfg.value.api.detail(id);
  detail.value = normalize({
    ...(raw as unknown as Record<string, unknown>),
    items: (raw as unknown as { items?: OrderItemLine[] }).items,
  });
  detailVisible.value = true;
}

onMounted(() => {
  loadOptions();
  load();
});
</script>

<style scoped>
.pager {
  margin-top: 14px;
  justify-content: flex-end;
}

.items-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 4px 0 10px;

  .items-title {
    font-weight: 600;
    color: var(--text-2);
  }
}

.total-line {
  text-align: right;
  padding: 10px 4px 0;
  color: var(--text-2);

  .total-amount {
    font-size: var(--fs-lg);
    font-weight: 700;
    color: var(--el-color-danger);
  }
}

.detail-title {
  margin: 18px 0 8px;
  color: var(--text-2);
}

.detail-actions {
  margin-top: 16px;
  text-align: right;
}
</style>
