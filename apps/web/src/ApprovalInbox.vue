<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { read } from './api';
import { kindName, approvalState, type InboxApproval } from './approval';
import UiIcon from './UiIcon.vue';
import { account } from './session';

const categories = [
  { key: 'pending', label: '待我处理', icon: 'workflow', test: (row: InboxApproval) => row.canDecide },
  { key: 'handled', label: '我已处理', icon: 'check', test: (row: InboxApproval) => row.handled },
  { key: 'submitted', label: '我发起的', icon: 'projects', test: (row: InboxApproval) => row.submitted },
  { key:'copied',label:'抄送给我',icon:'link',test:(row:InboxApproval)=>Boolean(row.copied) },
] as const;
type Category = (typeof categories)[number]['key'];
const route = useRoute();
const active = ref<Category>('pending');
const current = computed(() => categories.find(entry => entry.key === active.value)!);
const search = ref('');
const kind = ref('');
const project = ref('');
const area = ref('');
const rows = ref<InboxApproval[]>([]);
const error = ref('');
const loading = ref(true);
const page = ref(1);
const pageSize = 16;
let request: AbortController | undefined;
type InboxPosition={view:Category;search:string;kind:string;project:string;area:string;page:number;scroll:number};
const inboxKey=()=> 'curtain-inbox-position:'+(account.value?.id??'');
let restore: InboxPosition|undefined;
function remember() {
  const position:InboxPosition={view:active.value,search:search.value,kind:kind.value,project:project.value,area:area.value,page:page.value,scroll:window.scrollY};
  try{sessionStorage.setItem(inboxKey(),JSON.stringify(position));}catch{/* The browser can still use its own history. */}
}
const list = computed(() => rows.value.filter(current.value.test));
const kinds = computed(() => [...new Set(list.value.map(row => row.kind))]);
const projects = computed(() => [...new Map(rows.value.map(row=>[row.project,row.projectName])).entries()]);
const areas = computed(() => [...new Map(rows.value.filter(row=>!project.value||row.project===project.value)
  .map(row=>[row.project+'/'+row.area,{label:project.value?row.areaName:row.projectName+' / '+row.areaName}])).entries()]);
const filtered = computed(() => {
  const term = search.value.trim().toLocaleLowerCase();
  return list.value.filter(row => (!kind.value || row.kind === kind.value)
    && (!project.value || row.project===project.value) && (!area.value || row.project+'/'+row.area===area.value) &&
    (!term || [row.title, row.serialNo, row.author, row.projectName, row.areaName]
      .some(value => value?.toLocaleLowerCase().includes(term))));
});
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)));
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize));
function selectCategory(value:Category) { active.value=value; kind.value=''; }
function selectProject(event:Event) { project.value=(event.target as HTMLSelectElement).value; area.value=''; }
watch(()=>route.query,query=>{
  restore=undefined;
  if(query.restore==='1'){
    try{restore=JSON.parse(sessionStorage.getItem(inboxKey())??'null')??undefined;}catch{/* open the default inbox */}
  }
  if(restore){
    active.value=restore.view;search.value=restore.search;kind.value=restore.kind;project.value=restore.project;area.value=restore.area;
    return;
  }
  search.value='';
  active.value=categories.find(row=>row.key===query.view)?.key ?? 'pending';
  kind.value=typeof query.kind==='string'?query.kind:'';
  project.value=typeof query.project==='string'?query.project:'';
  area.value=project.value && typeof query.area==='string' ? project.value+'/'+query.area : '';
},{immediate:true});
watch([active, search, kind, project, area], () => { page.value = 1; });
watch(pages, (max) => { page.value = Math.min(max, page.value); });

async function load() {
  request?.abort();
  const currentRequest = new AbortController();
  request = currentRequest;
  error.value = '';
  loading.value = true;
  try {
    rows.value = await read<InboxApproval[]>('approvals', currentRequest.signal);
  } catch (cause) {
    if (!currentRequest.signal.aborted) error.value = (cause as Error).message;
  } finally {
    if (!currentRequest.signal.aborted) {
      loading.value = false;
      const position=restore;restore=undefined;
      if(position){ await nextTick(); page.value=Math.max(1,Math.min(pages.value,position.page)); await nextTick(); window.scrollTo(0,position.scroll); }
    }
  }
}
onMounted(load);
onUnmounted(() => request?.abort());

function rowRoute(row:InboxApproval) {
  return row.kind==='DESIGN_TASK'
    ? {path:'/modules/workflow/tasks',query:{project:row.project,area:row.area,task:row.id,fromInbox:'1'}}
    : {name:'approval-detail',params:{id:row.id},query:{project:row.project,area:row.area,fromInbox:'1'}};
}
function rowStatus(row:InboxApproval) {
  if (row.kind==='DESIGN_TASK') return row.canDecide ? '待提交成果' : '已分派';
  if (row.canDecide) return '待我处理';
  if (row.kind==='PUBLISH' && row.status==='APPROVED') return '已发布';
  return row.status==='APPROVED'?'已通过':approvalState[row.status];
}
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
</script>

<template>
  <main class="main">
    <div class="content">
      <div class="headline inbox-heading"><div><h1>我的审批</h1><p class="page-description">查看分派给我的设计任务、业务待办、已办记录和抄送。</p></div>
        <button class="button compact" type="button" :disabled="loading" @click="load">刷新</button>
      </div>
      <div class="inbox-layout">
        <nav class="panel inbox-folders" aria-label="审批类别">
          <button v-for="group in categories" :key="group.key" type="button" :aria-pressed="active === group.key" @click="selectCategory(group.key)">
            <UiIcon :name="group.icon" :size="18" /><span>{{ group.label }}</span>
            <strong v-if="!loading">{{ rows.filter(group.test).length }}</strong>
          </button>
        </nav>
        <section class="panel inbox-list" :aria-label="current.label">
          <div class="inbox-toolbar">
            <h2>{{ current.label }}</h2>
            <label><span class="visually-hidden">审批业务类型</span>
              <select v-model="kind" aria-label="审批业务类型"><option value="">全部业务类型</option><option v-if="kind && !kinds.includes(kind)" :value="kind">{{ kindName[kind] ?? kind }}</option><option v-for="key in kinds" :key="key" :value="key">{{ kindName[key] ?? key }}</option></select>
            </label>
            <label><span class="visually-hidden">项目</span><select :value="project" aria-label="项目" @change="selectProject"><option value="">全部项目</option>
              <option v-if="project && !projects.some(([code])=>code===project)" :value="project">{{ project }}</option>
              <option v-for="[code,name] in projects" :key="code" :value="code">{{ name }}</option></select></label>
            <label><span class="visually-hidden">区域</span><select v-model="area" aria-label="区域"><option value="">全部区域</option>
              <option v-if="area && !areas.some(([code])=>code===area)" :value="area">{{ area.split('/')[1] }}</option>
              <option v-for="[code,entry] in areas" :key="code" :value="code">{{ entry.label }}</option></select></label>
            <input v-model="search" type="search" aria-label="搜索审批" placeholder="搜索名称、流水号或发起人" />
          </div>
          <p v-if="error" class="notice" role="alert">{{ error }} <button @click="load">重试</button></p>
          <p v-else-if="loading" class="empty" role="status">正在查询审批…</p>
          <p v-else-if="!visible.length" class="empty">{{ search || kind || project || area ? '没有匹配的记录。' : '此分类暂无记录。' }}</p>
          <ul v-else class="inbox-rows">
            <li v-for="row in visible" :key="row.kind+':'+row.id">
              <span class="inbox-icon"><UiIcon :name="row.kind==='DESIGN_TASK'?'projects':'workflow'" :size="18" /></span>
              <div class="inbox-record">
                <div class="inbox-record-title"><strong>{{ row.title }}</strong>
                  <span class="state" :class="{pending: row.status === 'PENDING', published: row.status === 'APPROVED', rejected: row.status === 'REJECTED' || row.status === 'DENIED'}">
                    {{ rowStatus(row) }}
                  </span>
                </div>
                <div class="inbox-meta">
                  <span>{{ kindName[row.kind] ?? row.kind }}</span><span v-if="row.serialNo">{{ row.serialNo }}</span>
                  <span>{{ row.projectName }} / {{ row.areaName }}</span>
                  <span v-if="row.author">{{ row.kind==='DESIGN_TASK' ? '分派人' : '发起人' }} {{ row.author }}</span>
                  <span v-if="row.status === 'PENDING' && row.stageName">{{ row.stageName }}</span>
                  <time v-if="row.createdAt" :datetime="row.createdAt">{{ date.format(new Date(row.createdAt)) }}</time>
                </div>
              </div>
              <RouterLink class="button compact" :class="{primary:row.canDecide}" :to="rowRoute(row)" @click="remember">{{ row.kind==='DESIGN_TASK' ? '查看任务' : row.canDecide ? '去处理' : '查看单据' }}</RouterLink>
            </li>
          </ul>
          <footer v-if="!loading && !error && filtered.length" class="inbox-page">
            <span>{{ filtered.length }} 条记录</span>
            <template v-if="pages > 1"><button class="button compact" :disabled="page === 1" @click="page--">上一页</button>
              <span>{{ page }} / {{ pages }}</span><button class="button compact" :disabled="page === pages" @click="page++">下一页</button></template>
          </footer>
        </section>
      </div>
    </div>
  </main>
</template>

<style scoped>
.inbox-heading { margin-bottom: 16px; }
.inbox-layout { display: grid; grid-template-columns: 200px minmax(0, 1fr); align-items: start; gap: 16px; }
.inbox-folders { display: grid; gap: 5px; padding: 10px; }
.inbox-folders button { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 9px; align-items: center; padding: 10px; text-align: left; border-radius: 7px; border: 1px solid transparent; background: transparent; color: var(--muted); }
.inbox-folders button:hover, .inbox-folders button[aria-pressed="true"] { color: var(--blue); border-color: #dce4f4; background: var(--blue-soft); }
.inbox-folders strong { font-variant-numeric: tabular-nums; }
.inbox-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 13px 16px; border-bottom: 1px solid var(--line); }
.inbox-toolbar h2 { margin-right: auto; }
.inbox-toolbar :is(select, input) { min-height: 34px; border: 1px solid #c8d3e9; border-radius: 7px; padding: 5px 8px; background: white; color: var(--ink); font: inherit; }
.inbox-toolbar input { width: min(100%, 250px); }
.inbox-toolbar :is(select, input):focus-visible { outline: 2px solid #657fba; outline-offset: 1px; }
.inbox-rows { margin: 0; padding: 0; list-style: none; }
.inbox-rows li { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 14px 16px; border-bottom: 1px solid var(--line); }
.inbox-icon { height: 34px; display: grid; place-items: center; border-radius: 7px; color: var(--blue); background: var(--cream); }
.inbox-record-title, .inbox-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 11px; overflow-wrap: anywhere; }
.inbox-meta { margin-top: 6px; font-size: 12px; color: var(--muted); }
.inbox-page { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; justify-content: flex-end; padding: 9px 16px; color: var(--muted); font-size: 12px; }
@media (max-width: 760px) {
  .inbox-layout { grid-template-columns: 1fr; }
  .inbox-folders { display: flex; flex-wrap: wrap; }
  .inbox-folders button { grid-template-columns: auto auto auto; }
  .inbox-rows li { grid-template-columns: 28px minmax(0, 1fr); }
  .inbox-rows li .button { grid-column: 2; justify-self: start; }
}
</style>
