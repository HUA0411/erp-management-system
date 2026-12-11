<template>
  <div class="page">
    <div class="page-card">
      <div class="toolbar">
        <el-input
          v-model="query.keyword"
          :placeholder="cfg.searchPlaceholder"
          clearable
          style="width: 220px"
          @keyup.enter="load"
          @clear="load"
        />
        <el-date-picker
          v-model="dateRange"
          type="daterange"
          value-format="YYYY-MM-DD"
          start-placeholder="开始日期"
          end-placeholder="结束日期"
          style="width: 250px"
        />
        <el-button type="primary" :icon="Search" @click="load">查询</el-button>
      </div>

      <el-table v-loading="loading" :data="list">
        <template #empty>
          <EmptyState variant="no-doc" :title="cfg.emptyTitle" :desc="cfg.emptyDesc" compact />
        </template>
        <el-table-column prop="docNo" :label="cfg.docNoLabel" width="170" />
        <el-table-column prop="partnerName" :label="cfg.partnerLabel" min-width="180" show-overflow-tooltip />
        <el-table-column prop="docDate" :label="cfg.dateLabel" width="110" />
        <el-table-column label="金额" width="130" align="right">
          <template #default="{ row }"
            ><span class="num">¥{{ fmtMoney(row.totalAmount) }}</span></template
          >
        </el-table-column>
        <el-table-column prop="createdAt" label="创建时间" width="165" />
        <el-table-column label="操作" width="90" align="center">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openDetail(row.id)">详情</el-button>
          </template>
        </el-table-column>
      </el-table>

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

    <el-drawer v-model="detailVisible" :title="`${cfg.docName}详情`" size="620px">
      <template v-if="detail">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item :label="cfg.docNoLabel">{{ detail.docNo }}</el-descriptions-item>
          <el-descriptions-item :label="cfg.dateLabel">{{ detail.docDate }}</el-descriptions-item>
          <el-descriptions-item :label="cfg.partnerLabel">{{ detail.partnerName }}</el-descriptions-item>
          <el-descriptions-item label="关联订单">{{
            detail.orderId ? `#${detail.orderId}` : '直接' + cfg.docName
          }}</el-descriptions-item>
          <el-descriptions-item label="总金额">¥{{ fmtMoney(detail.totalAmount) }}</el-descriptions-item>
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
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { Search } from '@element-plus/icons-vue';
import { purchaseApi, saleApi } from '@/api';
import EmptyState from '@/components/EmptyState.vue';
import { fmtMoney } from '@/utils';

/**
 * 出库单 / 入库单列表共用实现。
 * 两张单据的结构、筛选、详情完全一致，只有名词和字段前缀不同。
 */
const props = defineProps<{ kind: 'outbound' | 'inbound' }>();

const CFG = {
  outbound: {
    api: saleApi.outbounds,
    detailApi: saleApi.outboundDetail,
    docName: '出库单',
    docNoLabel: '出库单号',
    dateLabel: '出库日期',
    partnerLabel: '客户',
    searchPlaceholder: '出库单号 / 客户',
    emptyTitle: '还没有出库单',
    emptyDesc: '销售单确认后点「出库」才会生成出库单，库存也在这时候扣减。',
    noKey: 'outboundNo',
    dateKey: 'outboundDate',
    partnerKey: 'customerName',
  },
  inbound: {
    api: purchaseApi.inbounds,
    detailApi: purchaseApi.inboundDetail,
    docName: '入库单',
    docNoLabel: '入库单号',
    dateLabel: '入库日期',
    partnerLabel: '供应商',
    searchPlaceholder: '入库单号 / 供应商',
    emptyTitle: '还没有入库单',
    emptyDesc: '采购单确认后点「入库」才会生成入库单，库存也在这时候增加。',
    noKey: 'inboundNo',
    dateKey: 'inboundDate',
    partnerKey: 'supplierName',
  },
} as const;

const cfg = computed(() => CFG[props.kind]);

interface DocRow {
  id: number;
  orderId?: number;
  docNo: string;
  docDate: string;
  partnerName: string;
  totalAmount: number;
  createdAt: string;
  items?: unknown[];
}

const loading = ref(false);
const list = ref<DocRow[]>([]);
const total = ref(0);
const dateRange = ref<[string, string] | null>(null);
const query = reactive({ page: 1, pageSize: 10, keyword: '' });

const detailVisible = ref(false);
const detail = ref<DocRow | null>(null);

function normalize(raw: Record<string, unknown>): DocRow {
  return {
    ...(raw as unknown as DocRow),
    docNo: String(raw[cfg.value.noKey] ?? ''),
    docDate: String(raw[cfg.value.dateKey] ?? ''),
    partnerName: String(raw[cfg.value.partnerKey] ?? ''),
  };
}

async function load() {
  loading.value = true;
  try {
    const res = await cfg.value.api({
      page: query.page,
      pageSize: query.pageSize,
      keyword: query.keyword || undefined,
      startDate: dateRange.value?.[0],
      endDate: dateRange.value?.[1],
    });
    list.value = res.list.map((r) => normalize(r as unknown as Record<string, unknown>));
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

async function openDetail(id: number) {
  detail.value = normalize((await cfg.value.detailApi(id)) as unknown as Record<string, unknown>);
  detailVisible.value = true;
}

onMounted(load);
</script>

<style scoped>
.pager {
  margin-top: 14px;
  justify-content: flex-end;
}

.detail-title {
  margin: 18px 0 8px;
  color: var(--text-2);
}
</style>
