<template>
  <div class="page">
    <div class="page-card">
      <div class="toolbar">
        <el-input
          v-model="query.keyword"
          placeholder="名称 / 编码 / 联系人 / 电话"
          clearable
          style="width: 240px"
          @keyup.enter="load"
          @clear="load"
        />
        <el-select
          v-model="query.status"
          placeholder="全部状态"
          clearable
          style="width: 120px"
          @change="load"
        >
          <el-option label="启用" :value="1" />
          <el-option label="停用" :value="0" />
        </el-select>
        <el-button type="primary" :icon="Search" @click="load">查询</el-button>
        <div class="spacer"></div>
        <el-button v-permission="`${cfg.perm}:create`" type="primary" :icon="Plus" @click="openCreate"
          >新增{{ cfg.label }}</el-button
        >
      </div>

      <ResponsiveList :items="list" :fields="cardFields" :loading="loading" :empty-text="`暂无${cfg.label}`">
        <el-table v-loading="loading" :data="list">
          <template #empty>
            <EmptyState variant="no-doc" :title="cfg.emptyTitle" :desc="cfg.emptyDesc" compact />
          </template>
          <el-table-column prop="code" label="编码" width="110" />
          <el-table-column prop="name" :label="`${cfg.label}名称`" min-width="200" show-overflow-tooltip />
          <el-table-column prop="contact" label="联系人" width="110" />
          <el-table-column prop="phone" label="联系电话" width="140" />
          <el-table-column v-if="cfg.hasLevel" label="等级" width="90" align="center">
            <template #default="{ row }">
              <el-tag
                v-if="row.level"
                :type="row.level === 'VIP' || row.level === '重点' ? 'warning' : 'info'"
                size="small"
                >{{ row.level }}</el-tag
              >
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column
            prop="address"
            label="地址"
            :min-width="cfg.hasLevel ? 160 : 180"
            show-overflow-tooltip
          />
          <el-table-column label="状态" width="80" align="center">
            <template #default="{ row }">
              <el-tag :type="row.status === 1 ? 'success' : 'info'" size="small">{{
                row.status === 1 ? '启用' : '停用'
              }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="130" align="center" fixed="right">
            <template #default="{ row }">
              <PartnerRowActions :row="row" :cfg="cfg" @edit="openEdit" @remove="doRemove" @reload="load" />
            </template>
          </el-table-column>
        </el-table>

        <!-- 窄屏卡片里的操作按钮：与表格共用同一套逻辑 -->
        <template #actions="{ row }">
          <PartnerRowActions :row="row" :cfg="cfg" @edit="openEdit" @remove="doRemove" @reload="load" />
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

    <el-dialog
      v-model="dialogVisible"
      :title="form.id ? `编辑${cfg.label}` : `新增${cfg.label}`"
      width="520px"
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="90px">
        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="编码" prop="code"
              ><el-input v-model="form.code" :disabled="!!form.id" :placeholder="cfg.codePlaceholder"
            /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="名称" prop="name"
              ><el-input v-model="form.name" :placeholder="`${cfg.label}名称`"
            /></el-form-item>
          </el-col>
        </el-row>
        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="联系人"><el-input v-model="form.contact" /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="电话"><el-input v-model="form.phone" /></el-form-item>
          </el-col>
        </el-row>
        <el-row v-if="cfg.hasLevel" :gutter="12">
          <el-col :span="12">
            <el-form-item label="等级">
              <el-select v-model="form.level" clearable style="width: 100%">
                <el-option label="普通" value="普通" />
                <el-option label="重点" value="重点" />
                <el-option label="VIP" value="VIP" />
              </el-select>
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="地址"><el-input v-model="form.address" /></el-form-item>
        <el-form-item label="备注"><el-input v-model="form.remark" type="textarea" :rows="2" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">确定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, type FormInstance, type FormRules } from 'element-plus';
import { Plus, Search } from '@element-plus/icons-vue';
import { customerApi, supplierApi } from '@/api';
import ResponsiveList, { type ListField } from '@/components/ResponsiveList.vue';
import EmptyState from '@/components/EmptyState.vue';
import PartnerRowActions from './PartnerRowActions.vue';

/**
 * 客户 / 供应商档案页共用实现。
 * 两者字段（编码、名称、联系人、电话、地址、备注）与操作完全一致，
 * 客户多一个「等级」。原先是 480 行两份复制，现在差异只剩这里的一张表。
 */
const props = defineProps<{ kind: 'customer' | 'supplier' }>();

const CFG = {
  customer: {
    label: '客户',
    perm: 'customer',
    api: customerApi,
    hasLevel: true,
    codePlaceholder: '如 CUS004',
    emptyTitle: '这里还没有客户',
    emptyDesc: '换个关键字或清空筛选试试。新库的话先建几个客户，开销售单时才有得选。',
    removeConfirm: '停用该客户？',
    removed: '客户已停用',
  },
  supplier: {
    label: '供应商',
    perm: 'supplier',
    api: supplierApi,
    hasLevel: false,
    codePlaceholder: '如 SUP004',
    emptyTitle: '这里还没有供应商',
    emptyDesc: '换个关键字或清空筛选试试。新库的话先建供应商，采购单才能选到它。',
    removeConfirm: '停用该供应商？',
    removed: '供应商已停用',
  },
} as const;

const cfg = computed(() => CFG[props.kind]);

interface PartnerRow {
  id: number;
  code: string;
  name: string;
  contact?: string;
  phone?: string;
  level?: string;
  address?: string;
  remark?: string;
  status: number;
}

const cardFields = computed<ListField<PartnerRow>[]>(() => [
  { label: `${cfg.value.label}名称`, prop: 'name', primary: true },
  {
    label: '状态',
    badge: (r) => ({ text: r.status === 1 ? '启用' : '停用', type: r.status === 1 ? 'success' : 'info' }),
  },
  { label: '编码', prop: 'code' },
  { label: '联系人', prop: 'contact' },
  { label: '联系电话', prop: 'phone' },
  ...(cfg.value.hasLevel ? [{ label: '等级', prop: 'level' as const }] : []),
  { label: '地址', prop: 'address' },
]);

const loading = ref(false);
const list = ref<PartnerRow[]>([]);
const total = ref(0);
const query = reactive({ page: 1, pageSize: 10, keyword: '', status: undefined as number | undefined });

const dialogVisible = ref(false);
const saving = ref(false);
const formRef = ref<FormInstance>();
const form = reactive<Record<string, any>>({});
const rules: FormRules = {
  code: [{ required: true, message: '请输入编码', trigger: 'blur' }],
  name: [{ required: true, message: '请输入名称', trigger: 'blur' }],
};

async function load() {
  loading.value = true;
  try {
    const res = await cfg.value.api.list({
      ...query,
      keyword: query.keyword || undefined,
      status: query.status,
    });
    list.value = res.list;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  Object.assign(form, {
    id: undefined,
    code: '',
    name: '',
    contact: '',
    phone: '',
    level: '',
    address: '',
    remark: '',
  });
  dialogVisible.value = true;
}

function openEdit(row: PartnerRow) {
  Object.assign(form, { ...row });
  dialogVisible.value = true;
}

async function save() {
  await formRef.value?.validate();
  saving.value = true;
  try {
    const payload = {
      name: form.name,
      contact: form.contact,
      phone: form.phone,
      level: cfg.value.hasLevel ? form.level || undefined : undefined,
      address: form.address,
      remark: form.remark,
    };
    if (form.id) await cfg.value.api.update(form.id, payload);
    else await cfg.value.api.create({ ...payload, code: form.code });
    ElMessage.success('保存成功');
    dialogVisible.value = false;
    load();
  } finally {
    saving.value = false;
  }
}

async function doRemove(row: PartnerRow) {
  await cfg.value.api.remove(row.id);
  ElMessage.success(cfg.value.removed);
  load();
}

onMounted(load);
</script>

<style scoped>
.pager {
  margin-top: 14px;
  justify-content: flex-end;
}
</style>
