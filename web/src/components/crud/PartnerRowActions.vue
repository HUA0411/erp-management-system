<template>
  <el-button v-permission="`${cfg.perm}:update`" link type="primary" size="small" @click="emit('edit', row)"
    >编辑</el-button
  >
  <el-popconfirm :title="cfg.removeConfirm" @confirm="emit('remove', row)">
    <template #reference>
      <el-button v-permission="`${cfg.perm}:delete`" link type="danger" size="small">删除</el-button>
    </template>
  </el-popconfirm>
</template>

<script setup lang="ts">
/** 客户/供应商行操作：桌面表格与移动卡片共用 */
interface Row {
  id: number;
  code: string;
  name: string;
  status: number;
}

defineProps<{
  row: Row;
  cfg: { perm: string; removeConfirm: string; removed: string };
}>();

const emit = defineEmits<{ edit: [Row]; remove: [Row]; reload: [] }>();
</script>
