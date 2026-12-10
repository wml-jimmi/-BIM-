<script setup lang="ts">
import { computed, ref } from 'vue';
import { upload } from './api';
import { catalogKinds, type CatalogKind } from './catalog';
import { permitted, showPage } from './session';
import SubmissionDialog from './SubmissionDialog.vue';
import UiIcon from './UiIcon.vue';

const props = defineProps<{ kind?: CatalogKind; disabled?: boolean }>();
const emit = defineEmits<{ imported: [message: string] }>();
const formats = { xlsx: 'Excel (.xlsx)', csv: 'CSV (.csv)', json: 'JSON (.json)' } as const;
type Format = keyof typeof formats;
type Operation = 'import' | 'export';
const maxFileSize = 8 * 1024 * 1024;
const operation = ref<Operation>();
const target = ref<CatalogKind>();
const format = ref<Format>('xlsx');
const fileInput = ref<HTMLInputElement>();
const file = ref<File>();
const dragging = ref(false);
const busy = ref(false);
const error = ref('');

const readable = computed(() => (props.kind ? [props.kind] : (Object.keys(catalogKinds) as CatalogKind[]))
  .filter(kind => showPage('foundation', kind)));
const writable = computed(() => readable.value.filter(kind => permitted('catalog.write', undefined, undefined, 'foundation/' + kind, true)));
const choices = computed(() => operation.value === 'import' ? writable.value : readable.value);
const canSubmit = computed(() => Boolean(target.value && choices.value.includes(target.value) && (operation.value !== 'import' || file.value)));

function open(mode: Operation) {
  if (busy.value || props.disabled) return;
  const options = mode === 'import' ? writable.value : readable.value;
  if (!options.length) return;
  target.value = options[0];
  format.value = 'xlsx';
  clearFile();
  operation.value = mode;
}
function close() {
  if (busy.value) return;
  operation.value = undefined;
  clearFile();
}
function clearFile() {
  file.value = undefined;
  error.value = '';
  dragging.value = false;
  if (fileInput.value) fileInput.value.value = '';
}
function selectFiles(files: FileList | null | undefined) {
  if (!files?.length || busy.value) return;
  const candidate = files[0];
  const count = files.length;
  clearFile();
  if (count !== 1) error.value = '每次请选择一个文件。';
  else if (!candidate.name.toLowerCase().endsWith('.' + format.value)) error.value = '请选择 ' + formats[format.value] + ' 文件，或切换上方的格式。';
  else if (!candidate.size || candidate.size > maxFileSize) error.value = '请选择有内容且不超过 8 MiB 的文件。';
  else file.value = candidate;
}
function dropFile(event: DragEvent) {
  dragging.value = false;
  selectFiles(event.dataTransfer?.files);
}
function leaveDropZone(event: DragEvent) {
  if (!(event.relatedTarget instanceof Node) || !(event.currentTarget as HTMLElement).contains(event.relatedTarget)) {
    dragging.value = false;
  }
}
async function download(kind: CatalogKind) {
  const response = await fetch('/api/v1/catalog/export/' + kind + '?format=' + format.value);
  if (response.status === 401) window.dispatchEvent(new Event('curtain-session-expired'));
  if (!response.ok) throw new Error(response.status === 403 ? '当前账号没有该资料库的导出权限。' : '导出失败，请重试。');
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = kind + '.' + format.value;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function confirmTransfer() {
  if (busy.value || !canSubmit.value || !target.value) return;
  const kind = target.value;
  busy.value = true;
  error.value = '';
  try {
    if (operation.value === 'import' && file.value) {
      const data = new FormData();
      data.set('file', file.value);
      const result = await upload<{ created: number; updated: number; unchanged: number }>('catalog/transfer/' + kind, data);
      emit('imported', catalogKinds[kind].title + '导入完成。新增 ' + result.created + ' 条，更新 ' + result.updated + ' 条，未变化 ' + result.unchanged + ' 条。');
    } else {
      await download(kind);
    }
    operation.value = undefined;
    clearFile();
  } catch (cause) {
    error.value = (cause as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <template v-if="readable.length">
    <button type="button" class="button compact" :disabled="disabled" @click="open('export')">导出</button>
    <button type="button" class="button compact" :disabled="disabled || !writable.length"
      :title="writable.length ? undefined : '当前账号没有此资料库的导入权限'" @click="open('import')">批量导入</button>
    <SubmissionDialog :open="Boolean(operation)" :title="operation === 'import' ? '批量导入基础数据' : '导出基础数据'"
      :error="error" :busy="busy" close-label="关闭导入或导出" @close="close">
      <form class="catalog-transfer" @submit.prevent="confirmTransfer">
        <label v-if="!props.kind" class="catalog-target">资料库
          <select v-model="target" :disabled="busy" @change="clearFile">
            <option v-for="kind in choices" :key="kind" :value="kind">{{ catalogKinds[kind].title }}</option>
          </select>
        </label>
        <p v-else-if="target" class="catalog-target">{{ catalogKinds[target].title }}</p>
        <fieldset class="catalog-formats" :disabled="busy">
          <legend>文件格式</legend>
          <label v-for="(label, value) in formats" :key="value" :class="{ chosen: format === value }">
            <input v-model="format" type="radio" name="catalog-format" :value="value" @change="clearFile">
            {{ label }}
          </label>
        </fieldset>
        <template v-if="operation === 'import'">
          <div class="catalog-drop-area" :class="{ dragging }" @dragenter.prevent="dragging = !busy" @dragover.prevent="dragging = !busy"
            @dragleave="leaveDropZone" @drop.stop.prevent="dropFile">
            <UiIcon name="upload" :size="25" />
            <strong>拖拽文件到这里</strong>
            <span>1–2,000 条资料，文件不超过 8 MiB</span>
            <button type="button" class="button compact" :disabled="busy" @click="fileInput?.click()">选择文件</button>
            <input ref="fileInput" type="file" :accept="'.' + format" :disabled="busy" aria-label="导入文件"
              hidden @change="selectFiles(($event.target as HTMLInputElement).files)">
          </div>
          <div v-if="file" class="catalog-picked" aria-live="polite">
            <span>{{ file.name }}</span><button type="button" class="button compact" :disabled="busy" @click="clearFile">移除文件</button>
          </div>
          <p class="muted">同一编码{{ target === 'standards' ? '和版本' : '' }}按所填列更新，未提供的列保留当前值。<template v-if="target === 'components'">关联材料列留空可清除原有关联。</template></p>
        </template>
        <div class="actions catalog-transfer-actions">
          <button type="button" class="button compact" :disabled="busy" @click="close">取消</button>
          <button type="submit" class="button primary compact" :disabled="busy || !canSubmit">
            {{ operation === 'import' ? (busy ? '正在导入…' : '确认导入') : (busy ? '正在导出…' : '确认导出') }}
          </button>
        </div>
      </form>
    </SubmissionDialog>
  </template>
</template>

<style scoped>
.catalog-transfer { display: grid; gap: 15px; }
.catalog-target { display: flex; align-items: center; gap: 10px; font-weight: 650; }
.catalog-target select { min-width: 150px; font-weight: normal; }
.catalog-formats { display: flex; flex-wrap: wrap; gap: 8px; border: 0; margin: 0; padding: 0; }
.catalog-formats legend { margin-bottom: 6px; padding: 0; font-weight: 650; }
.catalog-formats label { display: flex; align-items: center; gap: 6px; cursor: pointer; border: 1px solid var(--line-strong); padding: 7px 11px; border-radius: 7px; }
.catalog-formats label.chosen { background: var(--blue-soft); color: var(--blue); border-color: var(--blue); }
.catalog-formats input { accent-color: var(--blue); }
.catalog-drop-area { display: grid; justify-items: center; gap: 6px; padding: 18px 10px; border: 1px dashed var(--line-strong); border-radius: 10px; background: #f8f9fd; color: var(--blue); text-align: center; }
.catalog-drop-area.dragging { background: var(--blue-soft); border-color: var(--blue); }
.catalog-drop-area span, .catalog-transfer .muted { color: var(--muted); margin: 0; }
.catalog-picked { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 7px 10px; border-radius: 7px; background: var(--blue-soft); }
.catalog-picked span { min-width: 0; overflow-wrap: anywhere; }
.catalog-picked button { flex: none; }
.catalog-transfer-actions { justify-content: flex-end; }
</style>
