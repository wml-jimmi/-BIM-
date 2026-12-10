<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { read, siteWrite, write, type SiteEvidence } from './api';
import { materialUsages } from './catalog';
import { useDesignScope } from './design';
import { fieldMode, permitted, showPage } from './session';
import { nextApproval, approvalState, type Approval, type Decision } from './approval';
import ApprovalPanel from './ApprovalPanel.vue';
import DesignScopeBar from './DesignScopeBar.vue';
import ModuleHeader from './ModuleHeader.vue';
import RecordDialog from './RecordDialog.vue';
import SubmissionDialog from './SubmissionDialog.vue';
import DocumentContext from './DocumentContext.vue';
import SiteEvidenceInput from './SiteEvidenceInput.vue';
import EvidenceFiles from './EvidenceFiles.vue';
import './operations.css';

const titles = {
  ORDER: '采购申请', RECEIPT: '采购验收', OTHER_RECEIPT: '其他入库', ISSUE: '领用', CONSUME: '消耗登记',
  RETURN: '退回', COUNT: '库存盘点', TRANSFER: '调度', TRANSFER_RECEIPT: '调度入库',
};
type Kind = keyof typeof titles;
type ApprovalKind = Exclude<Kind, 'TRANSFER_RECEIPT'>;
type Target = { code: string; name: string; project: { code: string; name: string } };
type Doc = {
  id: string; serialNo?: string | null; releaseId: string | null; draftId: string | null; parentId: string | null; kind: Kind;
  number: string; batchCode: string | null; materialCode: string; materialName: string; specification: string | null; unit: string; qty: string;
  lossQty?: string | null; procurementReason?: string | null; bookQty: string | null; stockReason: string | null; sourceName: string | null;
  arrivalOutcome: 'ACCEPTED' | 'REJECTED' | null; evidence: SiteEvidence[] | null; destinationArea: Target | null;
  inbound?: { id: string; serialNo: string | null; project: string; area: string };
  note: string | null; location: string | null; status: Approval['status']; createdAt: string;
  component: { code: string; name: string; modelVersionId: string } | null;
  release: { id: string; title: string; version: number } | null;
};
type DraftLine = { key: string; requestedQuantity: string; available: string; pending: string; material: { name: string; code: string; unit: string; specification?: string } };
type Draft = { id: string; serialNo?: string | null; deliverableVersion: { id: string; title: string; version: number }; lines: DraftLine[] };
type Balance = Doc & { available: string; onSite: string; consumed: string; countDelta: string; transferred: string };
type Data = {
  records: Doc[]; drafts: Draft[]; balances: Balance[]; approvals: Approval[];
  releases: { id: string; title: string; version: number }[];
  catalog: { code: string; name: string; unit: string; specification: string | null; usage: string }[];
  targets: Target[]; available: Record<string,{qty: string;pending: string}>;
};

const props = defineProps<{ pageKey: string }>();
const pages = { orders: 'ORDER', receipts: 'RECEIPT', 'other-receipt': 'OTHER_RECEIPT', issue: 'ISSUE',
  consume: 'CONSUME', return: 'RETURN', count: 'COUNT', transfer: 'TRANSFER' } as const;
const procure = ['ORDER', 'RECEIPT', 'OTHER_RECEIPT'];
const roots: Kind[] = ['RECEIPT', 'OTHER_RECEIPT', 'TRANSFER_RECEIPT'];
const parents: Record<ApprovalKind, Kind[]> = {
  ORDER: [], RECEIPT: ['ORDER'], OTHER_RECEIPT: [], ISSUE: roots, CONSUME: ['ISSUE'], RETURN: ['ISSUE'], COUNT: roots, TRANSFER: roots,
};
const batchActions: ApprovalKind[] = ['ISSUE', 'COUNT', 'TRANSFER'];
const children: Record<Kind, ApprovalKind[]> = {
  ORDER: ['RECEIPT'], RECEIPT: batchActions, OTHER_RECEIPT: batchActions, TRANSFER_RECEIPT: batchActions,
  ISSUE: ['CONSUME','RETURN'], CONSUME: [], RETURN: [], COUNT: [], TRANSFER: [],
};
const route = useRoute();
const router = useRouter();
const { project, area, projects, areas, changeProject, changeArea, isScopeLoading, scopeError } = useDesignScope();
const scope = computed(() => ({ project: project.value, area: area.value }));
const resource = computed(() => project.value && area.value ? 'stock/' + encodeURIComponent(project.value) + '/areas/' + encodeURIComponent(area.value) : '');
const kind = computed(() => pages[props.pageKey as keyof typeof pages]);
const title = computed(() => kind.value ? titles[kind.value] : props.pageKey === 'trace' ? '批次追溯' : '库存台账');
const module = computed(() => kind.value && procure.includes(kind.value) ? 'procurement' : 'materials');
const stockNoteMode = computed(() => fieldMode('materials.stockNote', project.value, area.value));
const pageFor = (type: ApprovalKind) => (Object.keys(pages) as (keyof typeof pages)[]).find(page => pages[page] === type)!;
function canWrite(type: ApprovalKind) {
  if (!project.value || !area.value) return false;
  const page = pageFor(type);
  const section = procure.includes(type) ? 'procurement' : 'materials';
  return permitted('materials.write', project.value, area.value, section + '/' + page, true)
    || (['orders','receipts'].includes(page) && permitted('materials.write', project.value, area.value, 'materials/' + page, true));
}
const writing = computed(() => Boolean(kind.value && canWrite(kind.value)));
const data = ref<Data>();
const busy = ref(false);
const loading = ref(false);
const error = ref('');
const saved = ref('');
const revision = ref(0);
const openForm = ref(route.query.mode === 'submit');
const sourceId = ref('');
const lineKey = ref('');
const number = ref('');
const batchCode = ref('');
const qty = ref('');
const location = ref('');
const componentCode = ref('');
const note = ref('');
const lossQty = ref('');
const supplemental = ref(route.query.supplement === '1');
const releaseId = ref(typeof route.query.release === 'string' ? route.query.release : '');
const materialCode = ref('');
const materialSearch = ref('');
const procurementReason = ref('');
const arrivalOutcome = ref<'ACCEPTED' | 'REJECTED'>('ACCEPTED');
const attachments = ref<File[]>([]);
const sourceName = ref('');
const reason = ref('');
const destinationKey = ref('');
const filter = ref(typeof route.query.material === 'string' ? route.query.material : '');
const docs = computed(() => data.value?.records ?? []);
const list = computed(() => docs.value.filter(row => row.kind === kind.value && matches(row)));
const balanceRows = computed(() => (data.value?.balances ?? []).filter(matches));
const selected = computed(() => docs.value.find(row => row.id === route.query.record));
const selectedApproval = computed(() => data.value?.approvals.find(item => item.subjectId === selected.value?.id));
const options = computed(() => kind.value ? docs.value.filter(row => row.status === 'APPROVED' && row.arrivalOutcome !== 'REJECTED'
  && parents[kind.value].includes(row.kind)) : []);
const lines = computed(() => data.value?.drafts.find(row => row.id === sourceId.value)?.lines ?? []);
const wantedLine = computed(() => lines.value.find(row => row.key === lineKey.value));
const sourceDocument = computed(() => docs.value.find(row => row.id === sourceId.value));
const balance = computed(() => sourceDocument.value ? data.value?.available[sourceDocument.value.id] : undefined);
const usesLibrary = computed(() => kind.value === 'OTHER_RECEIPT' || kind.value === 'ORDER' && supplemental.value);
const filteredMaterials = computed(() => data.value?.catalog.filter(item => item.code === materialCode.value
  || [item.code,item.name,item.specification].join(' ').toLocaleLowerCase().includes(materialSearch.value.trim().toLocaleLowerCase())) ?? []);
const unit = computed(() => usesLibrary.value ? data.value?.catalog.find(row => row.code === materialCode.value)?.unit
  : sourceDocument.value?.unit ?? wantedLine.value?.material.unit);
const quantityLabel = computed(() => kind.value === 'COUNT' ? '实盘数量' : kind.value === 'CONSUME' ? '实际耗用（含损耗）'
  : kind.value === 'RECEIPT' ? '实际到货量' : kind.value === 'TRANSFER' ? '调出数量' : '数量');
const needsSource = computed(() => !usesLibrary.value);
const destination = computed(() => data.value?.targets.find(row => row.project.code + '/' + row.code === destinationKey.value));
const traceRows = computed(() => {
  let item = selected.value;
  if (!item) return [];
  let branch = roots.includes(item.kind) ? item.id : '';
  while (item.parentId) {
    const found = docs.value.find(row => row.id === item?.parentId);
    if (!found) break;
    item = found;
    if (roots.includes(item.kind)) branch = item.id;
  }
  const byParent = new Map<string, Doc[]>();
  for (const row of docs.value) {
    if (!row.parentId) continue;
    const rows = byParent.get(row.parentId) ?? [];
    rows.push(row);
    byParent.set(row.parentId, rows);
  }
  function subtree(doc: Doc): Doc[] {
    return [doc, ...(byParent.get(doc.id) ?? []).flatMap(subtree)];
  }
  const relatives = (byParent.get(item.id) ?? []).filter(entry => !branch || branch === item?.id || entry.id === branch);
  return [item, ...relatives.flatMap(subtree)].sort((a,b) => a.createdAt.localeCompare(b.createdAt));
});
function matches(row: Doc) {
  return [row.serialNo,row.number,row.materialName,row.materialCode,row.batchCode].join(' ').toLowerCase().includes(filter.value.trim().toLowerCase());
}
function countDifference(actual: string, book: string) {
  const decimal = /^\d+(?:\.\d{1,6})?$/;
  if (!decimal.test(actual) || !decimal.test(book)) return null;
  function scaled(value: string) {
    const [whole,fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(6,'0'));
  }
  const delta = scaled(actual) - scaled(book), sign = delta < 0n ? '-' : '';
  const digits = String(delta < 0n ? -delta : delta).padStart(7,'0');
  const decimals = digits.slice(-6).replace(/0+$/, '');
  return sign + digits.slice(0,-6) + (decimals ? '.' + decimals : '');
}
const difference = computed(() => kind.value === 'COUNT' && balance.value ? countDifference(qty.value,balance.value.qty) : null);
function countResult(value: string | null) { return value === null ? '等待录入' : value === '0' ? '账实相符' : value.startsWith('-') ? '盘亏' : '盘盈'; }
function sourceLabel() {
  if (kind.value === 'ORDER') return '物料计划';
  if (kind.value === 'RECEIPT') return '已生效采购申请';
  return kind.value === 'CONSUME' || kind.value === 'RETURN' ? '原领用单' : '有效入库批次';
}
function prefillSource() {
  const requested = route.query.source;
  if (typeof requested !== 'string') return;
  const valid = kind.value === 'ORDER' ? data.value?.drafts : options.value;
  sourceId.value = valid?.some(row => row.id === requested) ? requested : '';
}
watch([resource, revision], async ([path], _, cleanup) => {
  const request = new AbortController();
  cleanup(() => request.abort());
  loading.value = Boolean(path);
  error.value = '';
  if (!path) { data.value = undefined; return; }
  try {
    const result = await read<Data>(path, request.signal);
    if (request.signal.aborted) return;
    data.value = result;
    if (route.query.mode === 'submit') prefillSource();
  } catch (cause) { if (!request.signal.aborted) error.value = (cause as Error).message; }
  finally { if (!request.signal.aborted) loading.value = false; }
}, { immediate: true });
watch(resource, () => { data.value = undefined; sourceId.value = ''; lineKey.value = ''; destinationKey.value = ''; });
watch(() => route.query.material, value => { if (typeof value === 'string') filter.value = value; });
watch(() => [props.pageKey, route.query.mode, route.query.source, route.query.release, route.query.supplement], () => {
  if (route.query.mode !== 'submit') return;
  supplemental.value = route.query.supplement === '1';
  releaseId.value = typeof route.query.release === 'string' ? route.query.release : '';
  lineKey.value = '';
  openForm.value = true;
  prefillSource();
});
function open(id?: string) {
  return router.replace({ query: { ...route.query, ...scope.value, record: id, mode: undefined } });
}
function closeForm() {
  openForm.value = false; error.value = '';
  if (route.query.mode === 'submit') void router.replace({ query: { ...route.query, mode: undefined } });
}
function jump(type: ApprovalKind, source: string) {
  return { path: '/modules/' + (procure.includes(type) ? 'procurement' : 'materials') + '/' + pageFor(type),
    query: { ...scope.value, mode: 'submit', source } };
}
function sourceChanged() {
  lineKey.value = '';
  if (kind.value === 'COUNT') qty.value = '';
  if (kind.value === 'TRANSFER') batchCode.value = '';
}
async function submit() {
  if (busy.value || !kind.value) return;
  busy.value = true; error.value = ''; saved.value = '';
  try {
    const doc = await siteWrite<Doc & {approval?:Approval}>(resource.value, 'POST', {
      kind: kind.value, sourceId: sourceId.value, lineKey: lineKey.value, number: number.value, batchCode: batchCode.value,
      qty: qty.value, location: location.value, componentCode: componentCode.value, note: note.value, stockReason: reason.value,
      ...(kind.value === 'CONSUME' ? { lossQty: lossQty.value } : {}),
      ...(kind.value === 'ORDER' && supplemental.value ? {supplemental:true,releaseId:releaseId.value,materialCode:materialCode.value,procurementReason:procurementReason.value} : {}),
      ...(kind.value === 'RECEIPT' ? { arrivalOutcome: arrivalOutcome.value } : {}),
      ...(kind.value === 'OTHER_RECEIPT' ? { sourceName: sourceName.value, materialCode: materialCode.value } : {}),
      ...(kind.value === 'COUNT' ? { bookQty: balance.value?.qty } : {}),
      ...(kind.value === 'TRANSFER' ? { destinationProject: destination.value?.project.code, destinationArea: destination.value?.code } : {}),
    }, kind.value === 'RECEIPT' ? attachments.value : []);
    openForm.value = false;
    lossQty.value = ''; procurementReason.value = ''; number.value = ''; batchCode.value = ''; location.value = '';
    note.value = ''; qty.value = ''; componentCode.value = ''; sourceName.value = ''; reason.value = '';
    arrivalOutcome.value = 'ACCEPTED'; attachments.value = []; destinationKey.value = '';
    await open(doc.id);
    revision.value++;
    saved.value = '单据已送审。'+(nextApproval(doc.approval)?' 当前办理 · '+nextApproval(doc.approval):'');
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}
async function decide(value: Decision) {
  if (!selected.value || busy.value) return;
  busy.value = true; error.value = '';
  try { await write(resource.value + '/' + selected.value.id + '/decision', 'POST', value); revision.value++; }
  catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}
</script>

<template>
  <main class="main"><div class="content operation-page">
    <ModuleHeader :module="module" :title="title"
      :description="module==='procurement' ? '从物料计划申请采购，验收通过后登记批次库存。' : '按有效入库批次开展领用、退回、盘点和调度。'"
      :project="project" :area="area" :submit="openForm">
      <RouterLink v-if="module==='materials' && !kind && props.pageKey==='stock' && showPage('materials','trace',project,area)" class="button compact"
        :to="{ path:'/modules/materials/trace',query:scope }">批次追溯</RouterLink>
      <RouterLink v-if="module==='materials' && !kind && props.pageKey==='trace' && showPage('materials','stock',project,area)" class="button compact"
        :to="{ path:'/modules/materials/stock',query:scope }">库存台账</RouterLink>
      <button v-if="writing && kind && !openForm" class="button primary compact" @click="openForm = true">新增{{ title }}</button>
    </ModuleHeader>
    <DesignScopeBar :projects="projects" :areas="areas" :project="project" :area="area" :busy="busy || isScopeLoading" @project="changeProject" @area="changeArea" />
    <p v-if="scopeError || error" class="notice" role="alert">{{ scopeError || error }}</p>
    <p v-if="saved" class="saved" role="status">{{ saved }}</p>
    <p v-if="loading" class="notice" role="status">正在读取物料数据…</p>
    <SubmissionDialog :open="Boolean(openForm && writing && data && kind)" :title="'新建' + title" :project="project" :area="area" :busy="busy" :error="error" @close="closeForm">
      <form v-if="data && kind" class="record-form" @submit.prevent="submit">
        <div class="form-fields">
          <label v-if="kind==='ORDER'">采购来源<select v-model="supplemental"><option :value="false">物料计划</option><option :value="true">从材料库补充采购</option></select></label>
          <label v-if="kind==='ORDER' && supplemental">所属发布成果<select v-model="releaseId" required><option value="">选择成果</option>
            <option v-for="release in data.releases" :key="release.id" :value="release.id">{{ release.title }} · V{{ release.version }}</option></select></label>
          <label v-if="usesLibrary">查找材料<input v-model="materialSearch" type="search" placeholder="按名称、规格或编码"></label>
          <label v-if="usesLibrary">材料<select v-model="materialCode" required><option value="">选择材料库记录</option>
            <option v-for="row in filteredMaterials" :key="row.code" :value="row.code">{{ row.code }} · {{ row.name }} · {{ row.specification || '通用规格' }} · {{ row.unit }} · {{ materialUsages[row.usage] }}</option></select></label>
          <label v-if="kind==='ORDER' && supplemental">补充采购原因<input v-model.trim="procurementReason" required maxlength="500"></label>
          <label v-if="kind==='OTHER_RECEIPT'">实际来源<input v-model.trim="sourceName" required maxlength="120" placeholder="例如客户返还、历史结余、其他调入"></label>
          <label v-if="needsSource">{{ sourceLabel() }}<select v-model="sourceId" required @change="sourceChanged">
            <option value="" disabled>请选择上游记录</option>
            <template v-if="kind === 'ORDER'"><option v-for="entry in data.drafts" :key="entry.id" :value="entry.id">{{ entry.serialNo }} · {{ entry.deliverableVersion.title }} V{{ entry.deliverableVersion.version }}</option></template>
            <template v-else><option v-for="entry in options" :key="entry.id" :value="entry.id">{{ entry.serialNo ?? entry.number }} · {{ entry.materialName }}{{ entry.batchCode ? ' · ' + entry.batchCode : '' }}<template v-if="data.available[entry.id]"> · 可用 {{ data.available[entry.id].qty }} {{ entry.unit }}</template></option></template>
          </select></label>
          <label v-if="kind === 'ORDER' && !supplemental">计划材料<select v-model="lineKey" required><option value="" disabled>选择材料</option>
            <option v-for="line in lines" :key="line.key" :value="line.key">{{ line.material.name }} {{ line.material.specification || '' }} · 可申请 {{ line.available }} {{ line.material.unit }}</option></select></label>
          <label v-if="kind==='TRANSFER'">调入项目及区域<select v-model="destinationKey" required><option value="">选择调入范围</option>
            <option v-for="row in data.targets" :key="row.project.code+'/'+row.code" :value="row.project.code+'/'+row.code">{{ row.project.name }} / {{ row.name }}</option></select></label>
          <label>外部单号（选填）<input v-model.trim="number" maxlength="40" placeholder="如已有供应商单号"></label>
          <label v-if="kind === 'RECEIPT' || kind==='OTHER_RECEIPT' || kind==='TRANSFER'">{{ kind==='TRANSFER' ? '调入批次号（选填）' : '入库批次号' }}
            <input v-model.trim="batchCode" :required="kind!=='TRANSFER'" maxlength="40" :placeholder="kind==='TRANSFER' ? sourceDocument?.batchCode ?? '' : ''"></label>
          <label v-if="kind==='RECEIPT'">验收结果<select v-model="arrivalOutcome"><option value="ACCEPTED">合格 · 审批通过后入库</option><option value="REJECTED">不合格 · 仅保留验收记录</option></select></label>
          <label>{{ quantityLabel }}{{ unit ? '（' + unit + '）' : '' }}<input v-model.trim="qty" required inputmode="decimal" maxlength="19"></label>
          <label v-if="kind==='CONSUME'">其中损耗量<input v-model.trim="lossQty" inputmode="decimal" maxlength="19" placeholder="无损耗填 0，空表示待登记"></label>
          <label v-if="['ISSUE','CONSUME','RETURN'].includes(kind)">施工位置<input v-model.trim="location" :required="kind === 'CONSUME'" maxlength="120"></label>
          <label v-if="kind === 'CONSUME' && sourceDocument?.releaseId">构件编码（选填）<input v-model.trim="componentCode" maxlength="80"></label>
          <label v-if="kind==='OTHER_RECEIPT' || kind==='COUNT' || kind==='TRANSFER' || kind==='RECEIPT'">业务原因
            <input v-model.trim="reason" maxlength="500" :required="kind==='OTHER_RECEIPT' || kind==='TRANSFER' || (kind==='RECEIPT' && arrivalOutcome==='REJECTED') || (kind==='COUNT' && difference!==null && difference!=='0')"></label>
          <label v-if="stockNoteMode === 'edit'">备注（选填）<input v-model.trim="note" maxlength="500"></label>
        </div>
        <div v-if="sourceDocument && balance" class="notice">
          <strong>{{ sourceDocument.materialName }}</strong> · {{ sourceDocument.specification || '通用规格' }}
          <span v-if="sourceDocument.batchCode"> · 批次 {{ sourceDocument.batchCode }}</span>
          <span v-if="kind==='COUNT'"> · 账面数量 {{ balance.qty }} {{ unit }} · {{ countResult(difference) }}<template v-if="difference!==null"> {{ difference }} {{ unit }}</template></span>
          <span v-else> · 生效可用量 {{ balance.qty }} {{ unit }}</span>
          <span> · 在审未过账 {{ balance.pending }} {{ unit }}</span>
        </div>
        <p v-if="wantedLine" class="notice">计划量 {{ wantedLine.requestedQuantity }} {{ unit }} · 生效可申请量 {{ wantedLine.available }} {{ unit }} · 在审 {{ wantedLine.pending }} {{ unit }}</p>
        <SiteEvidenceInput v-if="kind==='RECEIPT'" v-model="attachments" :busy="busy" />
        <p v-if="kind === 'ORDER' && !supplemental && !data.drafts.length" class="muted">先从发布成果的已确认算量建立物料计划。</p>
        <p v-else-if="needsSource && kind !== 'ORDER' && !options.length" class="muted">审批通过的上游记录会出现在这里。</p>
        <p v-if="kind==='TRANSFER' && !data.targets.length" class="muted">请选择有调度写入权限的调入区域。</p>
        <div class="actions"><button class="button primary" :disabled="busy">提交审批</button><button type="button" class="button" @click="closeForm">取消</button></div>
      </form>
    </SubmissionDialog>
    <section v-if="data" class="panel">
      <div class="panel-heading"><h2>{{ kind ? title + '记录' : title }}</h2><input v-model="filter" type="search" aria-label="搜索物料" placeholder="编号、材料或批次"></div>
      <div class="table-scroll"><table role="table" v-if="kind && list.length" class="phone-records">
        <thead role="rowgroup"><tr role="row"><th role="columnheader">流水号</th><th role="columnheader">材料</th><th role="columnheader">数量</th><th role="columnheader" v-if="kind==='RECEIPT' || kind==='COUNT' || kind==='TRANSFER'">结果与去向</th><th role="columnheader">状态</th><th role="columnheader">操作</th></tr></thead>
        <tbody role="rowgroup"><tr role="row" v-for="entry in list" :key="entry.id">
          <td role="cell"><span class="document-serial">{{ entry.serialNo ?? entry.number }}</span><small v-if="entry.batchCode"> · {{ entry.batchCode }}</small></td><td role="cell" data-phone-title>{{ entry.materialName }}</td>
          <td role="cell" data-phone-label="数量">{{ entry.qty }} {{ entry.unit }}</td>
          <td role="cell" data-phone-label="结果与去向" v-if="kind==='RECEIPT'">{{ entry.arrivalOutcome==='REJECTED' ? '验收不合格' : '验收合格' }}</td>
          <td role="cell" data-phone-label="结果与去向" v-if="kind==='COUNT' && entry.bookQty!==null">{{ countResult(countDifference(entry.qty,entry.bookQty)) }} · {{ countDifference(entry.qty,entry.bookQty) }} {{ entry.unit }}</td>
          <td role="cell" data-phone-label="结果与去向" v-if="kind==='TRANSFER'">{{ entry.destinationArea?.project.name }} / {{ entry.destinationArea?.name }}</td>
          <td role="cell" data-phone-label="状态"><span class="state">{{ approvalState[entry.status] }}</span></td>
          <td role="cell"><button class="button compact" @click="open(entry.id)">查看详情</button></td>
        </tr></tbody>
      </table>
      <table role="table" v-else-if="!kind && balanceRows.length" class="phone-records">
        <thead role="rowgroup"><tr role="row"><th role="columnheader">批次 / 来源</th><th role="columnheader">材料</th><th role="columnheader">仓库可用</th><th role="columnheader">在审出库</th><th role="columnheader">现场余量</th><th role="columnheader">累计消耗</th><th role="columnheader">操作</th></tr></thead>
        <tbody role="rowgroup"><tr role="row" v-for="entry in balanceRows" :key="entry.id">
          <td role="cell">{{ entry.batchCode }} <small>· {{ titles[entry.kind] }}</small></td><td role="cell" data-phone-title>{{ entry.materialName }}</td>
          <td role="cell" data-phone-label="仓库可用">{{ entry.available }} {{ entry.unit }}</td><td role="cell" data-phone-label="在审出库">{{ data.available[entry.id]?.pending ?? '0' }} {{ entry.unit }}</td>
          <td role="cell" data-phone-label="现场余量">{{ entry.onSite }} {{ entry.unit }}</td><td role="cell" data-phone-label="累计消耗">{{ entry.consumed }} {{ entry.unit }}</td>
          <td role="cell"><button class="button compact" @click="open(entry.id)">查看批次流水</button></td>
        </tr></tbody>
      </table></div>
      <p v-if="kind ? !list.length : !balanceRows.length" class="empty">当前范围内暂无记录。</p>
    </section>
    <RecordDialog :open="Boolean(selected) && !openForm" title="物料单据详情" @close="open()">
      <div v-if="selected" class="record-detail">
        <DocumentContext :project="project" :area="area" :serial="selected.serialNo" />
        <h3>{{ titles[selected.kind] }}</h3>
        <p v-if="selected.number !== selected.serialNo">外部单号 {{ selected.number }}</p>
        <p>{{ selected.materialName }} · {{ selected.qty }} {{ selected.unit }} · {{ approvalState[selected.status] }}</p>
        <p v-if="selected.kind==='RECEIPT'">{{ selected.arrivalOutcome==='REJECTED' ? '不合格验收记录' : '合格验收' }}
          <span v-if="selected.status==='APPROVED' && selected.arrivalOutcome!=='REJECTED'"> · 已形成有效入库批次</span></p>
        <p v-if="selected.batchCode">{{ selected.kind==='TRANSFER' ? '调入批次' : '批次' }} {{ selected.batchCode }}</p>
        <p v-if="selected.sourceName">实际来源 {{ selected.sourceName }}</p>
        <p v-if="selected.destinationArea">调入范围 {{ selected.destinationArea.project.name }} / {{ selected.destinationArea.name }}</p>
        <p v-if="selected.bookQty!==null">账面数量 {{ selected.bookQty }} {{ selected.unit }} · {{ countResult(countDifference(selected.qty,selected.bookQty)) }} {{ countDifference(selected.qty,selected.bookQty) }} {{ selected.unit }}</p>
        <p v-if="selected.location">施工位置 {{ selected.location }}</p>
        <p v-if="selected.procurementReason"><strong>补充采购</strong> {{ selected.procurementReason }}</p>
        <p v-if="selected.stockReason">业务原因 {{ selected.stockReason }}</p>
        <p v-if="selected.kind==='CONSUME'">其中损耗 {{ selected.lossQty == null ? '未登记' : selected.lossQty+' '+selected.unit }}</p>
        <p v-if="selected.note">{{ selected.note }}</p>
        <EvidenceFiles v-if="selected.evidence?.length" :files="selected.evidence" :base="resource+'/'+selected.id+'/evidence'" />
        <div class="actions">
          <RouterLink v-if="selected.releaseId && (showPage('procurement','plan',project,area) || showPage('materials','purchases',project,area))" class="button compact"
            :to="{ path:'/modules/procurement/plan',query:{ ...scope, release:selected.releaseId } }">来源物料计划</RouterLink>
          <RouterLink v-if="selected.inbound" class="button compact"
            :to="{ path:'/modules/materials/trace',query:{project:selected.inbound.project,area:selected.inbound.area,record:selected.inbound.id} }">查看调入流水 {{ selected.inbound.serialNo }}</RouterLink>
          <RouterLink v-if="selected.component" class="button compact" :to="{ path:'/modules/bim/viewer',query:{ ...scope, model:selected.component.modelVersionId, part:selected.component.code } }">{{ selected.component.name }}</RouterLink>
          <RouterLink v-for="next in selected.status==='APPROVED' && selected.arrivalOutcome!=='REJECTED' ? children[selected.kind].filter(canWrite) : []"
            :key="next" class="button compact" :to="jump(next,selected.id)">继续{{ titles[next] }}</RouterLink>
        </div>
        <ApprovalPanel v-if="selectedApproval" :item="selectedApproval" :busy="busy" @decide="decide" />
        <p v-if="error" class="form-message" role="alert">{{ error }}</p>
        <div v-if="traceRows.length > 1" class="record-detail-group">
          <h4>关联单据与批次流水</h4>
          <ol class="event-list"><li v-for="row in traceRows" :key="row.id">
            {{ titles[row.kind] }} · {{ row.qty }} {{ row.unit }} · {{ approvalState[row.status] }}
            <button class="record-title" @click="open(row.id)">{{ row.serialNo ?? row.number }}</button><small v-if="row.location"> · {{ row.location }}</small>
          </li></ol>
        </div>
      </div>
    </RecordDialog>
  </div></main>
</template>
