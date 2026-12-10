<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { read, type ProjectSummary } from './api';
import { materialUsages } from './catalog';
import { reflectWorkspaceScope } from './design';
import { permitted,showPage } from './session';
import ModuleHeader from './ModuleHeader.vue';
import UiIcon from './UiIcon.vue';

type Area = {code:string;name:string};
type Release = { id:string; area:Area; title:string; code:string; serialNo:string|null; version:number; status:'PUBLISHED'|'SUPERSEDED';
  drawingName?:string; models:{id:string;modelCode:string;name:string;version:number}[]; coverage:{linked:number;confirmed:number} };
type Entry = {key:string;releaseId:string|null;area:Area;code:string;name:string;specification:string|null;unit:string;usage:string;
  design:string|null;purchase:string;received:string;issued:string;consumed:string;returned:string;warehouse:string;onSite:string;
  otherReceived:string;transferIn:string;transferOut:string;countDelta:string;rate:string|null;loss:string|null;lossRate:string|null;lossPending:boolean;alert:'NO_DESIGN'|'UNCONFIRMED'|'OVER_DESIGN'|null};
type Overview = {areas:Area[];releases:Release[];entries:Entry[]};
const warnings={OVER_DESIGN:'采购超设计',NO_DESIGN:'设计清单外采购',UNCONFIRMED:'设计量未确认'};
const route=useRoute();
const projects=ref<ProjectSummary[]>([]);
const project=ref('');
const zone=ref('');
const version=ref('current');
const usage=ref('');
const keyword=ref('');
const errorsOnly=ref(route.query.alerts==='1');
const selected=ref('');
const data=ref<Overview>();
const loadingProjects=ref(true);
const loading=ref(false);
const projectError=ref('');
const error=ref('');
const reload=ref(0);
const number=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6});
const numbers=(value:string|null)=>value===null?'—':number.format(Number(value));
const areas=computed(()=>data.value?.areas ?? []);
const releases=computed(()=>(data.value?.releases ?? []).filter(item=>!zone.value || item.area.code===zone.value));
const releaseMap=computed(()=>new Map((data.value?.releases ?? []).map(item=>[item.id,item])));
const visibleReleases=computed(()=>releases.value.filter(row=>version.value==='current'?row.status==='PUBLISHED'
  :version.value==='all' || row.id===version.value));
const releaseIds=computed(()=>new Set(visibleReleases.value.map(item=>item.id)));
const scopedEntries=computed(()=>(data.value?.entries ?? []).filter(row => (!zone.value || row.area.code===zone.value) &&
  (row.releaseId ? releaseIds.value.has(row.releaseId) : ['current','all','independent'].includes(version.value))));
const rows=computed(()=>{
  const term=keyword.value.trim().toLocaleLowerCase();
  return scopedEntries.value.filter(row=>(!usage.value || row.usage===usage.value) && (!errorsOnly.value || row.alert)
    && (!term || [row.code,row.name,row.specification,releaseMap.value.get(row.releaseId ?? '')?.title].join(' ').toLocaleLowerCase().includes(term)));
});
const quantities=computed(()=>rows.value.find(row=>row.key===selected.value) ?? rows.value.find(row=>row.alert) ?? rows.value[0]);
const versionRows=computed(()=>quantities.value ? (data.value?.entries ?? []).filter(row=>
  row.code===quantities.value!.code && row.unit===quantities.value!.unit && row.specification===quantities.value!.specification
  && (!zone.value || row.area.code===zone.value))
  .sort((a,b)=>(releaseMap.value.get(b.releaseId ?? '')?.version ?? 0)-(releaseMap.value.get(a.releaseId ?? '')?.version ?? 0)) : []);
const bars=computed(()=>{
  const row=quantities.value;
  if (!row) return [];
  const values=[
    {name:'设计量',value:row.design,color:'#7195de'}, {name:'采购量',value:row.purchase,color:'#385bb4'},
    {name:'采购验收',value:row.received,color:'#5479a6'}, {name:'其他入库',value:row.otherReceived,color:'#387b88'},
    {name:'调入量',value:row.transferIn,color:'#327865'}, {name:'调出量',value:row.transferOut,color:'#aa5f57'}, {name:'实际耗用',value:row.consumed,color:'#ad7044'},
    {name:'仓库余量',value:row.warehouse,color:'#288367'}, {name:'现场余量',value:row.onSite,color:'#7d61a0'},
  ];
  const max=Math.max(1,...values.map(item=>Number(item.value)));
  return values.map(item=>({...item,ratio:Number(item.value)/max*100}));
});
const totals=computed(()=>[
  {label:'成果版本',count:visibleReleases.value.length,icon:'workflow',tone:''},
  {label:'物料行',count:scopedEntries.value.length,icon:'materials',tone:''},
  {label:'采购超设计',count:scopedEntries.value.filter(item=>item.alert==='OVER_DESIGN').length,icon:'alert',tone:'warn'},
  {label:'基线外或未确认',count:scopedEntries.value.filter(item=>item.alert && item.alert!=='OVER_DESIGN').length,icon:'alert',tone:'risk'},
]);
function pickProject() {
  zone.value='';version.value='current';usage.value='';keyword.value='';selected.value='';
}
function applyLinkedScope(result:Overview) {
  if(route.query.project!==project.value) return;
  const linked = result.releases.find(row=>row.id===route.query.release);
  const requested = result.areas.find(row=>row.code===route.query.area)?.code;
  zone.value = linked?.area.code ?? requested ?? '';
  version.value = linked?.id ?? 'current';
  if (route.query.alerts==='1') errorsOnly.value=true;
  const materialRow=typeof route.query.materialLine==='string'?result.entries.find(row=>row.key===route.query.materialLine && (!linked||row.releaseId===linked.id) && (!requested||row.area.code===requested)):undefined;
  if(materialRow)selected.value=materialRow.key;
}
watch(zone,()=>{
  if(!['all','current','independent'].includes(version.value) && !releases.value.some(item=>item.id===version.value)) version.value='current';
});
reflectWorkspaceScope(()=>{
  const p=projects.value.find(row=>row.code===project.value);
  const a=areas.value.find(row=>row.code===zone.value);
  return p ? {project:p.code,projectName:p.name,area:a?.code,areaName:a?.name}:undefined;
});
onMounted(async()=>{
  try {
    projects.value=(await read<ProjectSummary[]>('projects')).filter(row=>showPage('materials','overview',row.code));
    const current=route.query.project ?? sessionStorage.getItem('design-project') ?? sessionStorage.getItem('workspace-project');
    project.value=projects.value.find(row=>row.code===current)?.code ?? projects.value[0]?.code ?? '';
  }catch(cause){projectError.value=(cause as Error).message;}
  finally{loadingProjects.value=false;}
});
watch([project,reload],async([code],previous,clean)=>{
  const controller=new AbortController();
  clean(()=>controller.abort());
  if(code!==previous?.[0]) data.value=undefined;
  loading.value=Boolean(code);error.value='';
  if(!code)return;
  sessionStorage.setItem('design-project',code);
  try{
    const result=await read<Overview>('materials-overview/'+encodeURIComponent(code),controller.signal);
    if(controller.signal.aborted)return;
    data.value=result;
    if(code!==previous?.[0]) applyLinkedScope(result);
    if(!['all','current','independent'].includes(version.value) && !result.releases.some(item=>item.id===version.value))version.value='current';
  }catch(cause){if(!controller.signal.aborted)error.value=(cause as Error).message;}
  finally{if(!controller.signal.aborted)loading.value=false;}
});
watch(()=>[route.query.project,route.query.area,route.query.release,route.query.materialLine,route.query.alerts],()=>{
  if(typeof route.query.project==='string' && projects.value.some(row=>row.code===route.query.project)) {
    if(project.value!==route.query.project) { pickProject(); project.value=route.query.project; }
    else if(data.value) applyLinkedScope(data.value);
  }
});
function launch(page:string,row:Release,extra:Record<string,string>={}) {
  return {path:'/modules/'+(page==='orders'?'procurement':'materials')+'/'+page,query:{project:project.value,area:row.area.code,release:row.id,...extra}};
}
function ledger(page: string, area = zone.value, material?: string) {
  return { path:'/modules/materials/'+page,query:{project:project.value,area:area || undefined,material} };
}
function title(record:Entry) {
  const release=releaseMap.value.get(record.releaseId ?? '');
  return release ? record.area.name+' / '+release.title+' V'+release.version : record.area.name+' / 独立库存';
}
</script>

<template>
  <main class="main"><div class="content material-workspace">
    <ModuleHeader module="materials" title="物料总览" description="按项目、施工区域和发布成果核对设计量、采购、现场耗用和库存。" :project="project" :area="zone">
      <RouterLink v-if="project && showPage('materials','stock',project,zone)" class="button compact" :to="ledger('stock')">库存台账</RouterLink>
      <RouterLink v-if="project && showPage('materials','trace',project,zone)" class="button compact" :to="ledger('trace')">批次追溯</RouterLink>
      <button v-if="project" type="button" class="button compact" :disabled="loading" @click="reload++"><UiIcon name="refresh" :size="14"/> 刷新</button>
    </ModuleHeader>
    <p v-if="projectError || error" class="notice" role="alert">{{ projectError || error }}</p>
    <p v-if="loadingProjects" class="notice" role="status">正在读取项目…</p>
    <p v-else-if="!projects.length" class="empty">当前账号没有获准查看的物料总览项目。</p>
    <template v-else>
      <section class="panel material-filters" aria-label="物料对账范围">
        <label>项目<select v-model="project" @change="pickProject"><option v-for="row in projects" :key="row.code" :value="row.code">{{ row.name }} · {{ row.code }}</option></select></label>
        <label>区域<select v-model="zone"><option value="">全部可见区域</option><option v-for="row in areas" :key="row.code" :value="row.code">{{ row.name }}</option></select></label>
        <label>成果版本<select v-model="version"><option value="current">现行发布版与独立库存</option><option value="all">所有版本与独立库存</option><option value="independent">仅独立库存</option>
          <option v-for="row in releases" :key="row.id" :value="row.id">{{ row.area.name }} · {{ row.title }} V{{ row.version }}{{ row.status==='SUPERSEDED'?' · 历史':'' }}</option>
        </select></label>
      </section>
      <p v-if="loading && !data" class="notice" role="status">正在汇总发布成果及已生效物料单据…</p>
      <template v-if="data">
        <div class="material-kpis" aria-label="范围内统计">
          <div v-for="metric in totals" :key="metric.label" class="panel material-kpi" :class="metric.tone">
            <UiIcon :name="metric.icon" :size="22"/><div><span>{{ metric.label }}</span><strong>{{ metric.count }}</strong></div>
          </div>
        </div>
        <section v-if="version!=='independent'" class="panel">
          <div class="panel-heading"><h2>区域与版本依据</h2><span v-if="version==='current'">{{ releases.filter(row=>row.status==='SUPERSEDED').length }} 个历史版可切换查看</span></div>
          <p v-if="!visibleReleases.length" class="empty">此范围暂无发布成果。成果发布后可从这里核对模型、图纸版本和归档算量。</p>
          <div v-else class="release-cards">
            <article v-for="row in visibleReleases" :key="row.id" class="release-card">
              <div><small>{{ row.area.name }} · {{ row.serialNo || row.code }}</small>
                <h3>{{ row.title }} · V{{ row.version }}</h3>
                <span class="state" :class="row.status==='PUBLISHED'?'published':''">{{ row.status==='PUBLISHED'?'现行发布':'历史发布' }}</span>
                <span class="state" :class="row.coverage.confirmed?'published':'pending'">确认算量 {{ row.coverage.confirmed }} / {{ row.coverage.linked }} 个模型</span>
              </div>
              <div class="release-references">
                <span v-if="row.drawingName">图纸 {{ row.drawingName }}</span>
                <span v-for="model in row.models" :key="model.id">BIM {{ model.modelCode }} · V{{ model.version }}</span>
              </div>
              <div class="actions">
                <RouterLink v-if="showPage('materials','quantities',project,row.area.code)" class="button compact" :to="launch('quantities',row)">设计算量</RouterLink>
                <RouterLink v-if="row.status==='PUBLISHED' && (permitted('materials.write',project,row.area.code,'procurement/orders',true) || permitted('materials.write',project,row.area.code,'materials/orders',true))" class="button compact" :to="launch('orders',row,{mode:'submit',supplement:'1'})">补充采购</RouterLink>
              </div>
            </article>
          </div>
        </section>
        <section v-if="visibleReleases.length || scopedEntries.length || version==='independent'" class="panel">
          <div class="panel-heading"><h2>物料数量对比</h2><span>按区域、成果版本、物料编码、规格和单位对账</span></div>
          <div class="material-filters compare-filters">
            <label>用途<select v-model="usage"><option value="">全部用途</option><option v-for="(label,key) in materialUsages" :key="key" :value="key">{{ label }}</option></select></label>
            <label>关键词<input v-model="keyword" type="search" placeholder="物料编码、名称或规格"/></label>
            <label class="alert-filter"><input v-model="errorsOnly" type="checkbox"/>仅看采购异常</label>
          </div>
          <p v-if="!rows.length" class="empty">该筛选范围暂无可对比的物料。</p>
          <template v-else>
            <div v-if="quantities" class="chart-grid">
              <section class="chart-card" aria-label="单项物料数量对比">
                <div class="chart-title"><h3>设计与实际</h3><select aria-label="选取对比物料" :value="quantities.key" @change="selected=($event.target as HTMLSelectElement).value">
                  <option v-for="row in rows" :key="row.key" :value="row.key">{{ row.name }} · {{ title(row) }}</option>
                </select></div>
                <div v-for="bar in bars" :key="bar.name" class="quantity-bar">
                  <span>{{ bar.name }}</span><div class="bar-track"><i :style="{width:bar.ratio+'%',background:bar.color}"/></div><strong>{{ numbers(bar.value) }}<small v-if="bar.value!==null"> {{ quantities.unit }}</small></strong>
                </div>
              </section>
              <section class="chart-card" aria-label="同物料历版对比">
                <div class="chart-title"><h3>同物料分区 / 历版</h3><span>{{ quantities.code }} · {{ quantities.unit }}</span></div>
                <div class="table-scroll"><table><thead><tr><th>成果</th><th>设计</th><th>采购</th><th>实耗</th><th>仓库</th></tr></thead>
                  <tbody><tr v-for="row in versionRows" :key="row.key" :class="{chosen:row.key===quantities.key}"><td>{{ title(row) }}</td>
                    <td>{{ numbers(row.design) }}</td><td>{{ numbers(row.purchase) }}</td><td>{{ numbers(row.consumed) }}</td><td>{{ numbers(row.warehouse) }}</td></tr></tbody></table></div>
              </section>
            </div>
            <div class="table-scroll" aria-label="物料对账明细" tabindex="0">
              <table class="material-ledger">
                <thead><tr><th>材料 / 用途</th><th>区域与成果</th><th>设计量</th><th>采购</th><th>采购验收</th><th>其他入库</th><th>调入 / 调出</th><th>盘点差额</th><th>领用</th><th>实耗</th><th>退回</th><th>仓库</th><th>现场</th><th>使用 / 在用率</th><th>损耗率</th></tr></thead>
                <tbody><tr v-for="row in rows" :key="row.key" :class="{chosen:row.key===quantities?.key}">
                  <td><button type="button" class="material-name" @click="selected=row.key">{{ row.name }}</button><small>{{ row.code }} · {{ row.unit }} · {{ materialUsages[row.usage] ?? '待分类' }}</small>
                    <small v-if="row.specification">{{ row.specification }}</small><span v-if="row.alert" class="state pending">{{ warnings[row.alert] }}</span></td>
                  <td>{{ title(row) }}<RouterLink v-if="showPage('materials','trace',project,row.area.code)" class="section-link" :to="ledger('trace',row.area.code,row.code)">追溯批次</RouterLink></td><td>{{ numbers(row.design) }}</td><td :class="{over:row.alert==='OVER_DESIGN'}">{{ numbers(row.purchase) }}</td>
                  <td>{{ numbers(row.received) }}</td><td>{{ numbers(row.otherReceived) }}</td>
                  <td>{{ numbers(row.transferIn) }} / {{ numbers(row.transferOut) }}</td><td>{{ numbers(row.countDelta) }}</td>
                  <td>{{ numbers(row.issued) }}</td><td>{{ numbers(row.consumed) }}</td><td>{{ numbers(row.returned) }}</td>
                  <td>{{ numbers(row.warehouse) }}</td><td>{{ numbers(row.onSite) }}</td>
                  <td>{{ row.rate===null ? '—' : row.rate+'%' }}<small v-if="row.usage==='TOOL'">工具在用</small></td>
                  <td><span v-if="row.lossPending" class="state pending">待登记</span><span v-else>{{ row.lossRate===null?'—':row.lossRate+'%' }}</span></td>
                </tr></tbody>
              </table>
            </div>
          </template>
          <details class="material-notes"><summary>统计口径</summary>
            <p>设计量取自送审锁定的已确认 BIM 算量。实际只汇总已生效单据。仓库余量＝采购验收＋其他入库＋调入－调出＋盘点净差额－领用＋退回，现场余量＝领用－实耗－退回。</p>
            <p>材料使用率＝实耗 ÷ 净领用，周转工具在用率＝现场占用 ÷ 调整后的库存来源数量。已登记损耗 ÷ 实耗得到损耗率，存在漏填则显示待登记。不同单位及成果版本分行核对。</p>
          </details>
        </section>
      </template>
    </template>
  </div></main>
</template>

<style scoped>
.material-filters { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); align-items:end; gap:9px; padding:10px 14px; }
.material-filters label { display:grid; min-width:0; gap:4px; color:var(--muted); font-size:12px; font-weight:650; }
.material-filters :is(select,input:not([type=checkbox])),.chart-title select {
  min-width:0; padding:5px 8px; min-height:34px; border:1px solid var(--line-strong); border-radius:7px; background:#fff; color:var(--ink);
}
.material-kpis { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:9px; }
.material-kpi { display:flex; align-items:center; gap:10px; padding:9px 12px; color:#3158a2; border-color:#dce6f3; }
.material-kpi span { display:block; font-size:12px; color:var(--muted); }
.material-kpi strong { display:block; font-size:22px; line-height:1.18; font-variant-numeric:tabular-nums; }
.material-kpi.warn { color:#8c4c19; }
.material-kpi.risk { color:#a33142; }
.release-cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr)); gap:7px; padding:10px; }
.release-card { border:1px solid #dfe7f4; border-radius:8px; background:#f9fbff; padding:9px; }
.release-card h3 { margin:2px 0 5px; }
.release-card .state { margin-right:4px; font-size:11px; }
.release-references { display:flex; flex-wrap:wrap; gap:4px; margin:6px 0; }
.release-references span { padding:2px 5px; border-radius:4px; color:#2b4a79; background:#edf2fc; font-size:11px; overflow-wrap:anywhere; }
.compare-filters { grid-template-columns:minmax(135px,.4fr) minmax(150px,1fr) auto; background:#fbfcff; border-bottom:1px solid var(--line); }
.compare-filters .alert-filter { display:flex; gap:6px; min-height:34px; align-items:center; }
.chart-grid { display:grid; grid-template-columns:1fr 1fr; gap:10px; padding:10px 12px; }
.chart-card { min-width:0; padding:8px; border:1px solid var(--line); border-radius:7px; }
.chart-title { display:flex; gap:5px; flex-wrap:wrap; align-items:center; justify-content:space-between; margin-bottom:7px; }
.chart-title select { min-height:30px; max-width:100%; font-size:12px; }
.chart-title span { color:var(--muted); font-size:12px; }
.quantity-bar { display:grid; grid-template-columns:66px minmax(0,1fr) 83px; align-items:center; gap:6px; padding:3px 0; font-size:12px; }
.quantity-bar strong { text-align:right; color:var(--ink); font-size:12px; font-variant-numeric:tabular-nums; }
.bar-track { height:8px; background:#edf1f8; border-radius:8px; overflow:hidden; }
.bar-track i { display:block; height:100%; border-radius:inherit; }
.chart-grid table { font-size:12px; }
.material-ledger { min-width:1030px; }
.material-ledger :is(th,td) { padding:8px; font-variant-numeric:tabular-nums; }
.material-ledger th:nth-child(n+3) { white-space:nowrap; }
.material-ledger small { display:block; }
.material-name { padding:0; background:none; border:0; color:var(--blue); font-weight:670; text-align:left; }
.material-name:hover { text-decoration:underline; }
.chosen { background:#edf3ff!important; }
.over { color:var(--danger); font-weight:700; }
.material-notes { margin:7px 12px; color:var(--muted); font-size:12px; }
.material-notes p { margin:4px 0; }
@media(max-width:820px) { .chart-grid { grid-template-columns:1fr; } }
@media(max-width:590px) { .material-kpis,.material-filters { grid-template-columns:1fr 1fr; } .material-filters label:last-child { grid-column:1/-1; } }
</style>
