<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { read, upload, write } from './api';
import type { RhinoRecord } from './rhino-model';
const props = defineProps<{resource:string; project:string; area:string; mayImport:boolean; intake:boolean}>();
const records = ref<RhinoRecord[]>([]);
const file = ref<File>();
const code = ref('');
const name = ref('');
const version = ref(1);
const busy = ref(false);
const progress = ref('');
const error = ref('');
const saved = ref('');
const query = ref('');
const recordsShown = computed(() => records.value.filter(row =>
  [row.name, row.code, row.sourceName].some(value => value.toLowerCase().includes(query.value.trim().toLowerCase()))));
const status = { uploading:'上传未完成', processing:'后台生成三维预览', ready:'可浏览', failed:'处理失败' };
let refresh = () => Promise.resolve();

watch(() => props.resource, (resource, _, cleanup) => {
  records.value = [];
  error.value = '';
  saved.value = '';
  file.value = undefined;
  busy.value = false;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request = 0;
  refresh = async () => {
    clearTimeout(timer);
    const current = ++request;
    try {
      const rows = await read<RhinoRecord[]>(resource, controller.signal);
      if (controller.signal.aborted || request !== current) return;
      records.value = rows;
    } catch (reason) {
      if (!controller.signal.aborted && request === current) error.value = (reason as Error).message;
    } finally {
      if (!controller.signal.aborted && request === current && records.value.some(row => row.status === 'processing')) {
        timer = setTimeout(() => void refresh(), 2500);
      }
    }
  };
  void refresh();
  cleanup(() => { controller.abort(); clearTimeout(timer); });
}, { immediate:true });

function choose(input: HTMLInputElement) {
  file.value = input.files?.[0];
  if (!name.value && file.value) name.value = file.value.name.replace(/\.3dm$/i, '').slice(0, 80);
}
function viewer(row: RhinoRecord) {
  return { path:'/modules/bim/viewer', query:{ project:props.project, area:props.area, rhino:row.id } };
}
function continueUpload(row: RhinoRecord) {
  code.value = row.code;
  name.value = row.name;
  version.value = row.version;
  progress.value = '请选择与记录对应的原件，再继续上传。';
}
async function transfer() {
  const current = file.value;
  const resource = props.resource;
  if (!current || busy.value) return;
  saved.value = '';
  error.value = '';
  busy.value = true;
  try {
    if (current.size > 1024 ** 3) throw new Error('原件超过 1 GiB。');
    const job = await write<RhinoRecord & {partSize:number; received:number[]}>(resource, 'POST', {
      size:current.size, sourceName:current.name, code:code.value, name:name.value, version:version.value,
    });
    const number = Math.ceil(current.size / job.partSize);
    // Resending a manually reselected file replaces each part, preventing mixtures of two originals.
    for (let i = 0; i < number; i++) {
      const part = current.slice(i * job.partSize, (i + 1) * job.partSize);
      for (let attempt = 1; ; attempt++) {
        progress.value = '正在上传第 ' + (i + 1) + ' / ' + number + ' 个分片' + (attempt > 1 ? ' · 第 ' + attempt + ' 次尝试' : '');
        const data = new FormData();
        data.set('file', part, 'chunk');
        try {
          await upload(resource + '/' + job.id + '/parts/' + i, data);
          break;
        } catch (reason) {
          if (attempt === 3) throw new Error(progress.value + '失败。' + (reason as Error).message);
          await new Promise(resolve => setTimeout(resolve, 350 * attempt));
        }
      }
    }
    progress.value = '正在确认接收并排队生成预览…';
    await write(resource + '/' + job.id + '/finish', 'POST', {});
    saved.value = '原件接收完成，正在后台生成三维预览。';
    file.value = undefined;
  } catch (reason) {
    error.value = (reason as Error).message;
  } finally {
    progress.value = '';
    busy.value = false;
    if (resource === props.resource) await refresh();
  }
}
async function retry(row: RhinoRecord) {
  busy.value = true;
  error.value = '';
  try { await write(props.resource + '/' + row.id + '/finish', 'POST', {}); }
  catch (reason) { error.value = (reason as Error).message; }
  finally { busy.value = false; await refresh(); }
}
</script>

<template>
  <section class="panel rhino-panel">
    <div class="panel-heading"><div><h2>幕墙施工详模</h2><p v-if="intake" class="muted">Rhinoceros 3DM · 原件在本地接收 · 单文件 ≤ 1 GiB</p></div>
      <input v-if="!intake && records.length" v-model="query" type="search" aria-label="搜索施工详模" placeholder="名称、编码或文件名">
    </div>
    <form v-if="intake && mayImport" class="record-form rhino-intake" @submit.prevent="transfer">
      <fieldset class="design-fieldset" :disabled="busy">
        <div class="form-fields">
          <label>详模编码<input v-model.trim="code" required maxlength="40" placeholder="例如 CW-RHINO"></label>
          <label>详模名称<input v-model.trim="name" required maxlength="80"></label>
          <label>详模版本<input v-model.number="version" type="number" required min="1" max="999999"></label>
          <label>Rhino 原件<input type="file" accept=".3dm" required @change="choose($event.target as HTMLInputElement)"></label>
        </div>
        <div class="actions"><button class="button primary" type="submit" :disabled="!file">上传并生成预览</button></div>
      </fieldset>
      <p v-if="progress" role="status" class="muted">{{progress}}</p>
      <p v-if="saved" role="status" class="saved">{{saved}}</p>
    </form>
    <p v-if="error" class="notice" role="alert">{{error}} <button type="button" class="button compact" @click="refresh">刷新记录</button></p>
    <p v-if="!recordsShown.length" class="empty">当前区域没有符合条件的施工详模。</p>
    <div v-else class="table-scroll">
      <table>
        <thead><tr><th>模型 / 版本</th><th>原件</th><th>处理状态</th><th>操作</th></tr></thead>
        <tbody><tr v-for="row in recordsShown" :key="row.id">
          <td><strong>{{row.name}} · V{{row.version}}</strong><br><small>{{row.code}}</small></td>
          <td>{{row.sourceName}}<br><small>{{(row.size / 1024 ** 2).toFixed(1)}} MiB</small></td>
          <td>{{status[row.status]}} <small v-if="row.error" class="muted">{{row.error}}</small></td>
          <td><div class="actions">
            <RouterLink v-if="row.status==='ready'" class="button compact primary" :to="viewer(row)">打开 3DM 三维</RouterLink>
            <a v-if="row.status==='ready' || row.status==='failed'" class="button compact" :href="'/api/v1/'+resource+'/'+row.id+'/source'">原件</a>
            <button v-if="intake && mayImport && row.status==='failed'" class="button compact" :disabled="busy" @click="retry(row)">重试生成预览</button>
            <button v-if="intake && mayImport && row.status==='uploading'" class="button compact" :disabled="busy" @click="continueUpload(row)">选取原件重试</button>
          </div></td>
        </tr></tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.rhino-intake {padding:16px}
.rhino-panel .panel-heading p {margin:.3rem 0 0}
</style>
