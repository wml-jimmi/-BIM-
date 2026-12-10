<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import SubmissionDialog from './SubmissionDialog.vue';
import { permitted } from './session';
import { read, upload, write } from './api';
import UiIcon from './UiIcon.vue';
import { rvtFailureLabels, type RvtFailureStage } from './rvt-status';

type Job = {
  id: string; serialNo?: string | null; code: string; name: string; version: number; sourceName: string; bytes: number; discipline: string; phase: string;
  status: 'RECEIVED' | 'CONVERTING' | 'READY' | 'FAILED'; message: string | null; modelVersionId: string | null;
  failureStage?: RvtFailureStage | null; ifcSizeBytes?: number | null; ifcSizeIsExact?: boolean | null;
};
const props = defineProps<{ resource: string; project: string; area: string; submissionOnly?: boolean; jobId?: string }>();
const router = useRouter();
const route = useRoute();
const formOpen = ref(Boolean(props.submissionOnly));
const canImport = computed(() => permitted('bim.write',props.project,props.area,'bim/convert',true));
function closeForm() {
  formOpen.value = false; original.value = undefined; error.value = '';
  if (route.query.mode === 'submit') void router.replace({ query: { ...route.query, mode: undefined } });
}
const jobs = ref<Job[]>([]);
const submittedId = ref('');
const shownJobs = computed(() => {
  const id = props.jobId;
  return id ? jobs.value.filter((entry) => entry.id === id) : jobs.value;
});
const localAvailable = ref(false);
const cloudOnUpload = ref(false);
const autoOpen = ref('');
let polling = false;
let active = true;
const apsAvailable = ref(false);
const mib = 1024 * 1024;
const maxRvtBytes = ref(300 * mib);
const maxConvertedIfcBytes = ref(300 * mib);
const loading = ref(true);
const busy = ref('');
const error = ref('');
const saved = ref('');
const code = ref('');
const name = ref('');
const version = ref(1);
const discipline = ref('建筑');
const phase = ref('阶段模型');
const original = ref<File>();
const transfer = ref<HTMLInputElement>();
const batchMode = ref('');
const paired = ref<File>();
const cloud = ref('');
const authorized = ref(false);
const status = { RECEIVED: '已收件 · 待转换', CONVERTING: '转换中', READY: '可查看', FAILED: '需处理' };
function jobStatus(job: Job) {
  return job.status === 'FAILED' && job.failureStage ? rvtFailureLabels[job.failureStage] ?? status.FAILED : status[job.status];
}

function cleanActions() { batchMode.value = ''; cloud.value = ''; paired.value = undefined; authorized.value = false; }
watch(() => props.resource, async (path, _, cleanup) => {
  const request = new AbortController();
  cleanup(() => request.abort());
  jobs.value = [];
  submittedId.value = '';
  autoOpen.value = '';
  cloudOnUpload.value = false;
  localAvailable.value = false;
  apsAvailable.value = false;
  loading.value = true;
  error.value = '';
  saved.value = '';
  original.value = undefined;
  if (transfer.value) transfer.value.value = '';
  cleanActions();
  try {
    const data = await read<{ jobs: Job[]; apsAvailable: boolean; localAvailable: boolean; maxRvtBytes?: number; maxConvertedIfcBytes?: number }>(path, request.signal);
    if (!request.signal.aborted) {
      jobs.value = data.jobs; apsAvailable.value = data.apsAvailable; localAvailable.value = data.localAvailable;
      maxRvtBytes.value = data.maxRvtBytes ?? 300 * mib;
      maxConvertedIfcBytes.value = data.maxConvertedIfcBytes ?? 300 * mib;
    }
  } catch (cause) {
    if (!request.signal.aborted) error.value = (cause as Error).message;
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
}, { immediate: true });

function selectRvt(event: Event) {
  original.value = (event.target as HTMLInputElement).files?.[0];
  if (original.value && !name.value) name.value = original.value.name.replace(/\.rvt$/i, '');
}
async function submit() {
  if (!original.value || busy.value) return;
  if (original.value.size > maxRvtBytes.value) {
    error.value = '网站接收原件失败：RVT 单文件上限为 ' + maxRvtBytes.value / mib + ' MiB。';
    return;
  }
  const path = props.resource;
  busy.value = 'upload';
  error.value = '';
  saved.value = '';
  try {
    const form = new FormData();
    for (const [key, value] of Object.entries({ code: code.value, name: name.value, version: String(version.value), discipline: discipline.value, phase: phase.value, approved: String(cloudOnUpload.value), file: original.value })) form.append(key, value);
    const job = await upload<Job>(path, form);
    if (path !== props.resource) return;
    jobs.value = [job, ...jobs.value];
    submittedId.value = job.id;
    closeForm();
    if (job.status === 'CONVERTING') autoOpen.value = job.id;
    saved.value = job.status === 'CONVERTING' ? '原件已上传，转换在后台进行，完成后将打开三维。' : 'RVT 原件已保存，请在接收记录中完成转换。';
    cloudOnUpload.value = false;
    original.value = undefined;
    name.value = '';
    code.value = '';
    if (transfer.value) transfer.value.value = '';
  } catch (reason) { if (path === props.resource) error.value = '网站接收原件失败：' + (reason as Error).message; }
  finally { busy.value = ''; }
}
async function openIfReady(job: Job | undefined) {
  if (job?.status === 'FAILED') {
    autoOpen.value = '';
    saved.value = '';
  } else if (job?.status === 'READY' && job.modelVersionId) {
    autoOpen.value = '';
    await router.push({ path: '/modules/bim/viewer', query: { project: props.project, area: props.area, model: job.modelVersionId } });
  }
}

async function update(job: Job, action: 'ifc' | 'aps' | 'local' | 'refresh') {
  if (busy.value) return;
  const path = props.resource;
  busy.value = job.id;
  error.value = ''; saved.value = '';
  try {
    const endpoint = path + '/' + job.id + '/' + action;
    let result: Job;
    if (action === 'ifc') {
      if (!paired.value) return;
      if (paired.value.size > maxConvertedIfcBytes.value) throw new Error('配套 IFC 的上传上限为 ' + maxConvertedIfcBytes.value / mib + ' MiB。');
      const form = new FormData();
      form.append('file', paired.value);
      result = await upload<Job>(endpoint, form);
    } else result = await write<Job>(endpoint, 'POST', action === 'aps' ? { approved: authorized.value } : {});
    if (path !== props.resource) return;
    jobs.value = jobs.value.map((item) => item.id === result.id ? result : item);
    if (result.status === 'CONVERTING' && (action === 'aps' || action === 'local')) autoOpen.value = result.id;
    if (result.status === 'READY') saved.value = '模型已入库，可以打开三维或用于成果送审。';
    if (action !== 'refresh' || result.status === 'READY') cleanActions();
    if (result.id === autoOpen.value) await openIfReady(result);
  } catch (cause) {
    if (path === props.resource) error.value = (cause as Error).message;
  } finally { busy.value = ''; }
}
async function pollJobs() {
  if (polling || busy.value || document.hidden || !jobs.value.some(({ status }) => status === 'CONVERTING')) return;
  const path = props.resource;
  polling = true;
  try {
    const data = await read<{ jobs: Job[] }>(path);
    if (!active || path !== props.resource) return;
    jobs.value = data.jobs;
    await openIfReady(data.jobs.find(({ id }) => id === autoOpen.value));
  } catch {
    // Polling resumes after a temporary connectivity issue.
  } finally { polling = false; }
}
const poll = window.setInterval(() => void pollJobs(), 3500);
onUnmounted(() => { active = false; window.clearInterval(poll); });
</script>

<template>
  <div class="intake-grid">
    <SubmissionDialog :open="formOpen && canImport && !jobId" title="接收 RVT 原件" :project="project" :area="area" :busy="Boolean(busy)" :error="error" @close="closeForm">
      <form class="record-form" @submit.prevent="submit">
        <p class="muted">RVT 单文件上限 {{ maxRvtBytes / mib }} MiB。</p>
        <fieldset class="design-fieldset" :disabled="Boolean(busy)">
          <div class="form-fields">
            <label>模型编码<input v-model.trim="code" required maxlength="40" placeholder="例如 ARCH-01"></label>
            <label>模型名称<input v-model.trim="name" required maxlength="80"></label>
            <label>版本号<input v-model.number="version" type="number" min="1" max="999999" required></label>
            <label>专业<select v-model="discipline"><option v-for="item in ['建筑','结构','机电','幕墙','其他']" :key="item">{{ item }}</option></select></label>
            <label>交付阶段<select v-model="phase"><option>阶段模型</option><option>竣工模型</option></select></label>
            <label>RVT 原件<input ref="transfer" type="file" accept=".rvt" required @change="selectRvt"></label>
          </div>
          <p v-if="localAvailable && !cloudOnUpload" class="file-label">已启用本地转换，上传后自动生成三维模型。</p>
          <p v-if="apsAvailable" class="file-label"><label><input v-model="cloudOnUpload" type="checkbox"> 当前项目允许将这份原件发送给 Autodesk，上传后立即云转换</label></p>
          <p v-if="!localAvailable && !apsAvailable" class="file-label">当前环境尚无可用转换器。你可以先保留原件，配置后从同一条记录继续。</p>
          <div class="actions"><button type="submit" class="button primary"><UiIcon name="bim" :size="17" />{{ busy === 'upload' ? '正在接收 RVT…' : cloudOnUpload ? '上传并提交 Autodesk' : localAvailable ? '上传并本地转换' : '保存 RVT 原件' }}</button>
            <button type="button" class="button" @click="closeForm">取消</button></div>
        </fieldset>
      </form>
    </SubmissionDialog>
    <section class="panel intake-jobs">
      <div class="panel-heading"><h2>{{ jobId ? '接收与转换详情' : 'RVT 接收与转换记录' }}</h2>
        <button v-if="canImport && !jobId" type="button" class="button primary compact" :disabled="loading" @click="formOpen=true">上传 RVT</button>
        <span v-else>{{ shownJobs.length }} 条</span>
      </div>
      <p v-if="error" class="notice form-message" role="alert">{{ error }}</p>
      <p v-if="saved" class="saved" role="status">{{ saved }} <RouterLink v-if="submittedId" class="button compact" :to="{path:'/modules/bim/records',query:{project,area,record:submittedId}}">查看接收单</RouterLink></p>
      <p v-if="loading" class="empty">正在读取接收记录…</p>
      <p v-else-if="!shownJobs.length" class="empty">{{ jobId ? '当前区域找不到该条接收记录。' : '当前区域暂无 RVT 接收记录。' }}</p>
      <div v-if="!jobId && shownJobs.length" class="table-scroll"><table>
        <thead><tr><th>流水号</th><th>模型版本</th><th>转换状态</th><th>操作</th></tr></thead>
        <tbody><tr v-for="job in shownJobs" :key="job.id">
          <td class="document-serial">{{ job.serialNo }}</td><td>{{ job.name }} V{{ job.version }}</td><td>{{ jobStatus(job) }}</td>
          <td><RouterLink class="button compact" :to="{ path: '/modules/bim/convert', query: { project, area, format: 'rvt', job: job.id } }">查看转换详情</RouterLink></td>
        </tr></tbody>
      </table></div>
      <article v-for="job in jobId ? shownJobs : []" :key="job.id" class="intake-job">
        <div class="intake-job-header"><div><h3>{{ job.name }} · V{{ job.version }}</h3><p><span class="document-serial">{{ job.serialNo }}</span> · {{ job.code }} · {{ job.discipline }} · {{ job.phase }}</p></div>
          <span class="state" :class="{ published: job.status === 'READY', pending: job.status !== 'READY', rejected: job.status === 'FAILED' }">{{ jobStatus(job) }}</span>
        </div>
        <p class="file-label">{{ job.sourceName }} · {{ (job.bytes / 1048576).toFixed(1) }} MiB</p>
        <p v-if="job.ifcSizeBytes != null" class="file-label">{{ job.failureStage === 'IFC_LIMIT' ? 'IFC' : '上次 IFC 超限 ·' }} {{ job.ifcSizeIsExact ? '产物大小' : '已收到至少' }} {{ job.ifcSizeBytes.toLocaleString('zh-CN') }} 字节 · 当前回传上限 {{ maxConvertedIfcBytes / mib }} MiB</p>
        <p v-if="job.message && (job.failureStage !== 'IFC_LIMIT' || job.ifcSizeBytes == null)" class="form-message">{{ job.message }}</p>
        <div class="actions">
          <RouterLink v-if="job.modelVersionId" class="button primary compact" :to="{ path: '/modules/bim/viewer', query: { project, area, model: job.modelVersionId } }">打开三维</RouterLink>
          <button v-else-if="job.status === 'CONVERTING'" type="button" class="button compact" :disabled="Boolean(busy)" @click="update(job,'refresh')">刷新转换结果</button>
          <button v-else type="button" class="button compact" :disabled="Boolean(busy)" @click="cleanActions(); batchMode = job.id">补交对应 IFC</button>
          <button v-if="localAvailable && ['RECEIVED','FAILED'].includes(job.status)" type="button" class="button compact" :disabled="Boolean(busy)" @click="update(job,'local')">开始本地转换</button>
          <button v-if="apsAvailable && ['RECEIVED','FAILED'].includes(job.status)" type="button" class="button compact" :disabled="Boolean(busy)" @click="cleanActions(); cloud = job.id">Autodesk 云端转换</button>
          <a class="button compact" :href="'/api/v1/' + resource + '/' + job.id + '/source'">下载 RVT 原件</a>
        </div>
        <form v-if="batchMode === job.id" class="intake-extra" @submit.prevent="update(job,'ifc')">
          <label>配套 IFC 文件（不超过 {{ maxConvertedIfcBytes / mib }} MiB）<input type="file" accept=".ifc" required @change="paired = ($event.target as HTMLInputElement).files?.[0]"></label>
          <button class="button primary compact" :disabled="Boolean(busy)">生成可用模型</button>
          <button type="button" class="button compact" :disabled="Boolean(busy)" @click="cleanActions">取消</button>
        </form>
        <form v-if="cloud === job.id" class="intake-extra" @submit.prevent="update(job,'aps')">
          <label><input v-model="authorized" type="checkbox" required> 我确认该项目允许将这份原件发送给 Autodesk 转换</label>
          <button class="button primary compact" :disabled="Boolean(busy) || !authorized">提交云端转换</button>
          <button type="button" class="button compact" :disabled="Boolean(busy)" @click="cleanActions">取消</button>
        </form>
      </article>
    </section>
  </div>
</template>

