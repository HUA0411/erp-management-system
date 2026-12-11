<template>
  <el-button link type="primary" size="small" @click="emit('detail', row.id)">详情</el-button>
  <el-button
    v-if="row.status === 'draft'"
    v-permission="`${cfg.perm}:update`"
    link
    type="primary"
    size="small"
    @click="emit('edit', row)"
    >编辑</el-button
  >
  <el-button
    v-if="row.status === 'draft'"
    v-permission="`${cfg.perm}:confirm`"
    link
    type="success"
    size="small"
    @click="confirmOrder"
    >确认</el-button
  >
  <el-button
    v-if="row.status === 'confirmed'"
    v-permission="cfg.advancePerm"
    link
    type="warning"
    size="small"
    @click="advance"
    >{{ cfg.advanceVerb }}</el-button
  >
  <el-popconfirm
    v-if="['draft', 'confirmed'].includes(row.status)"
    title="确定取消该订单？"
    @confirm="cancelOrder"
  >
    <template #reference>
      <el-button v-permission="`${cfg.perm}:cancel`" link type="danger" size="small">取消</el-button>
    </template>
  </el-popconfirm>
</template>

<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus';
import { purchaseApi, saleApi } from '@/api';

/** 订单行操作按钮：桌面表格与移动卡片共用，避免两份逻辑漂移 */
interface Row {
  id: number;
  orderNo: string;
  status: string;
}

const props = defineProps<{
  row: Row;
  cfg: {
    perm: string;
    advanceVerb: string;
    advancePerm: string;
    advanceTitle: string;
    advanceConfirm: (no: string) => string;
    advanceDone: (no: string) => string;
    api: { confirm: (id: number) => Promise<unknown>; cancel: (id: number) => Promise<unknown> };
    kind: 'sale' | 'purchase';
  };
}>();

const emit = defineEmits<{ detail: [number]; edit: [Row]; reload: [] }>();

async function confirmOrder() {
  await props.cfg.api.confirm(props.row.id);
  ElMessage.success('订单已确认');
  emit('reload');
}

async function cancelOrder() {
  await props.cfg.api.cancel(props.row.id);
  ElMessage.success('订单已取消');
  emit('reload');
}

async function advance() {
  await ElMessageBox.confirm(props.cfg.advanceConfirm(props.row.orderNo), props.cfg.advanceTitle, {
    type: 'warning',
  });
  const res: { outboundNo?: string; inboundNo?: string } =
    props.cfg.kind === 'sale'
      ? await saleApi.outbound(props.row.id)
      : await purchaseApi.warehouse(props.row.id);
  ElMessage.success(props.cfg.advanceDone(res.outboundNo ?? res.inboundNo ?? ''));
  emit('reload');
}
</script>
