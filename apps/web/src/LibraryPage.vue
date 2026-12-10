<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ModuleHeader from './ModuleHeader.vue';
import { permitted } from './session';
import RecordDialog from './RecordDialog.vue';
import SubmissionDialog from './SubmissionDialog.vue';
import { read, write } from './api';
import { catalogKinds, materialUsages, type CatalogKind, type CatalogRecord, type MaterialReference, type StandardReference } from './catalog';
import LibraryEditor from './LibraryEditor.vue';
import LibraryTransfer from './LibraryTransfer.vue';
import './catalog.css';

const props = defineProps<{ kind: CatalogKind }>();
const catalogWritable = computed(() => permitted('catalog.write',undefined,undefined,'foundation/'+props.kind,true));
const route = useRoute();
const router = useRouter();
const dedicated = computed(() => route.query.mode === 'submit' || typeof route.query.edit === 'string');
const info = computed(() => catalogKinds[props.kind]);
const entries = ref<CatalogRecord[]>([]);
const materials = ref<MaterialReference[]>([]);
const standards = ref<StandardReference[]>([]);
const search = ref('');
const loading = ref(true);
const loadError = ref('');
const form = ref<{ row?: CatalogRecord }>();
const saving = ref(false);
const formError = ref('');
const saved = ref('');
const historyOpen = ref(false);
const history = ref<{id:string;createdAt:string;snapshot:object}[]>([]);
async function showHistory(row: CatalogRecord) {
  try {
    history.value = await read('catalog/history/' + props.kind + '/' + row.id);
    historyOpen.value = true;
  } catch (cause) { loadError.value = (cause as Error).message; }
}
function afterImport(message: string) {
  saved.value = message;
  void load();
}

const visible = computed(() => {
  const keyword = search.value.trim().toLocaleLowerCase();
  return entries.value.filter((row) => [row.code, row.name, row.category, row.revision].filter(Boolean).join(' ').toLocaleLowerCase().includes(keyword));
});

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    if (props.kind === 'components') {
      const [rows, materialList, standardList] = await Promise.all([
        read<CatalogRecord[]>('catalog/components'),
        read<MaterialReference[]>('catalog/materials'),
        read<StandardReference[]>('catalog/standards'),
      ]);
      entries.value = rows;
      materials.value = materialList;
      standards.value = standardList;
    } else {
      entries.value = await read<CatalogRecord[]>('catalog/' + props.kind);
    }
  } catch (error) {
    loadError.value = (error as Error).message;
  } finally {
    loading.value = false;
  }
}

function open(row?: CatalogRecord) {
  if (saving.value) return;
  formError.value = '';
  saved.value = '';
  form.value = { row };
}

async function save(value: Record<string, unknown>) {
  if (!form.value || saving.value) return;
  const id = form.value.row?.id;
  saving.value = true;
  formError.value = '';
  try {
    const result = await write<CatalogRecord>('catalog/' + props.kind + (id ? '/' + encodeURIComponent(id) : ''), id ? 'PATCH' : 'POST', value);
    entries.value = [
      ...entries.value.filter((entry) => entry.id !== result.id),
      result,
    ].sort((a, b) => a.code.localeCompare(b.code) || (b.revision ?? '').localeCompare(a.revision ?? ''));
    search.value = '';
    form.value = undefined;
    saved.value = info.value.item + '已保存。';
    if (dedicated.value) await router.push({ path: '/modules/foundation/records', query: { project: route.query.project, area: route.query.area, record: result.id } });
  } catch (error) {
    formError.value = (error as Error).message;
  } finally {
    saving.value = false;
  }
}

onMounted(async () => {
  await load();
  if (!loadError.value && dedicated.value && !catalogWritable.value) loadError.value = '当前角色没有此资料库的维护权限。';
  if (!loadError.value && dedicated.value) {
    const row = entries.value.find(({ id }) => id === route.query.edit);
    if (route.query.edit && !row) loadError.value = '找不到所选基础资料。';
    else open(row);
  }
});
function cancel() {
  form.value = undefined;
  if (dedicated.value) void router.replace({ query: { ...route.query, mode: undefined, edit: undefined } });
}
</script>

<template>
  <main class="main">
    <div class="content">
      <ModuleHeader module="foundation" :title="dedicated ? (route.query.edit ? '编辑' : '新增') + info.item : info.title" :description="info.description" :submit="dedicated">
        <button v-if="catalogWritable" class="button primary compact" :disabled="loading || saving || Boolean(loadError)" @click="open()">新增{{ info.item }}</button>
      </ModuleHeader>
      <p v-if="dedicated && loading" class="notice" role="status">正在准备录入表单…</p>
      <div v-if="dedicated && loadError" class="notice" role="alert">{{ loadError }}</div>
      <p v-if="saved" class="saved" role="status">{{ saved }}</p>
      <SubmissionDialog :open="Boolean(form)" :title="(form?.row ? '编辑' : '新增') + info.item" :busy="saving" @close="cancel">
        <LibraryEditor v-if="form" :key="form.row?.id ?? 'new'" :kind="kind" :record="form.row" :materials="materials" :standards="standards"
          :busy="saving" :error="formError" @save="save" @cancel="cancel" />
      </SubmissionDialog>
      <section class="panel">
        <div class="panel-heading library-heading">
          <h2>{{ info.item }}列表</h2>
          <div class="actions"><LibraryTransfer :kind="kind" :disabled="loading || saving" @imported="afterImport" /></div>
          <input v-if="!loading && !loadError" type="search" v-model="search" aria-label="搜索基础数据" placeholder="搜索编码、名称或分类" />
        </div>
        <div v-if="loading" class="empty" role="status">正在读取{{ info.item }}…</div>
        <div v-else-if="loadError" class="notice" role="alert">{{ loadError }} <button class="button" @click="load">重试</button></div>
        <p v-else-if="!entries.length" class="empty">暂无记录，点击右上角新增。</p>
        <p v-else-if="!visible.length" class="empty">找不到匹配记录。</p>
        <div v-else class="table-scroll">
          <table role="table" class="phone-records">
            <thead role="rowgroup"><tr role="row">
              <th role="columnheader" scope="col">{{ kind === 'standards' ? '编号' : '编码' }}</th><th role="columnheader" scope="col">名称</th>
              <th role="columnheader" v-if="kind !== 'standards'" scope="col">分类</th>
              <th role="columnheader" v-if="kind === 'materials'" scope="col">用途</th>
              <th role="columnheader" v-if="kind === 'materials'" scope="col">计量单位</th>
              <th role="columnheader" v-if="kind === 'materials'" scope="col">规格说明</th>
              <th role="columnheader" v-if="kind === 'standards'" scope="col">版本</th>
              <th role="columnheader" v-if="kind === 'standards'" scope="col">适用说明</th>
              <th role="columnheader" v-if="kind === 'components'" scope="col">关联材料</th>
              <th role="columnheader" v-if="kind === 'components'" scope="col">关联规范版本</th>
              <th role="columnheader" scope="col">操作</th>
            </tr></thead>
            <tbody role="rowgroup"><tr role="row" v-for="row in visible" :key="row.id">
              <td role="cell">{{ row.code }}</td><td role="cell" data-phone-title><strong>{{ row.name }}</strong></td>
              <td role="cell" data-phone-label="分类" v-if="kind !== 'standards'">{{ row.category || '—' }}</td>
              <td role="cell" data-phone-label="用途" v-if="kind === 'materials'"><span class="state">{{ materialUsages[row.usage ?? 'UNCLASSIFIED'] || '待分类' }}</span></td>
              <td role="cell" data-phone-label="计量单位" v-if="kind === 'materials'">{{ row.unit }}</td>
              <td role="cell" data-phone-wide data-phone-label="规格说明" v-if="kind === 'materials'" class="cell-note">{{ row.specification || '—' }}</td>
              <td role="cell" data-phone-label="版本" v-if="kind === 'standards'">{{ row.revision }}</td>
              <td role="cell" data-phone-wide data-phone-label="适用说明" v-if="kind === 'standards'" class="cell-note">{{ row.notes || '—' }}</td>
              <td role="cell" data-phone-wide data-phone-label="关联材料" v-if="kind === 'components'" class="cell-note">{{ row.materials?.map((ref) => ref.name).join('、') || '—' }}</td>
              <td role="cell" data-phone-wide data-phone-label="关联规范版本" v-if="kind === 'components'" class="cell-note">{{ row.standards?.map((ref) => ref.code + ' ' + ref.revision).join('、') || '—' }}</td>
              <td role="cell"><div class="actions"><button v-if="catalogWritable" class="button compact" :disabled="saving" @click="open(row)">编辑</button>
                <button class="button compact" @click="showHistory(row)">版本历史</button></div></td>
            </tr></tbody>
          </table>
        </div>
      </section>
      <RecordDialog :open="historyOpen" title="基础资料版本历史" @close="historyOpen = false">
        <div class="record-detail"><p v-if="!history.length" class="muted">目前只有现有记录，后续修改会保留版本。</p>
          <details v-for="row in history" :key="row.id" class="version">
            <summary>{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</summary><pre style="white-space: pre-wrap; overflow-wrap: anywhere">{{ JSON.stringify(row.snapshot, null, 2) }}</pre>
          </details>
        </div>
      </RecordDialog>
    </div>
  </main>
</template>
