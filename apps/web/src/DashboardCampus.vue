<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { buildingStats, groupBuildings } from './campus';
import CampusScene from './CampusScene.vue';
import { permitted } from './session';
import { portfolioRiskCategories, readPortfolioRisks, readPortfolioModels, type PortfolioRiskItem, type PortfolioRiskKind, type PortfolioReleaseModels } from './dashboard-portfolio';
import type { SmartProject } from './smart-dashboard';
const props = defineProps<{data:SmartProject;day:string;area:string;active:boolean}>();
const emit = defineEmits<{enter:[area:string,release?:string];risk:[row:PortfolioRiskItem]}>();
const selected = ref('');
const buildings = computed(() => groupBuildings(props.data.areas));
const placed = computed(() => buildings.value.filter(row=>row.id!=='unassigned'));
const canReadStock = computed(() => props.data.areas.some(row=>permitted('materials.read',props.data.code,row.code,'materials/overview')));
const chosen = computed(() => buildings.value.find(row=>row.id===selected.value));
const span = computed(() => chosen.value?.areas ?? props.data.areas);
const stats = computed(() => buildingStats(span.value));
const riskScope = computed(() => ({...props.data,areas:span.value}));
const selectedArea = ref('');
const releases = computed(() => span.value.find(row=>row.code===selectedArea.value)?.releases??[]);
const release = ref('');
const risks = ref<PortfolioRiskItem[]>([]);
const riskKind = ref<PortfolioRiskKind>('job');
const busy = ref(false);
const riskError = ref('');
const references = ref<PortfolioReleaseModels>({});
const referenceError = ref('');
function selectRisk(row:PortfolioRiskItem) {
  const building=buildings.value.find(item=>item.areas.some(area=>area.code===row.area));
  if(building)selected.value=building.id;
  emit('risk',row);
}
watch(() => props.data.code, () => { selected.value = ''; });
watch(buildings, value => {
  if (!value.some(row=>row.id===selected.value)) selected.value='';
}, {immediate:true});
watch(chosen, row => {
  const list = row?.areas ?? [];
  if (!list.some(area=>area.code===selectedArea.value)) {
    selectedArea.value = list.find(area=>area.code===props.area)?.code
      ?? list.find(area=>area.releases.length)?.code ?? list[0]?.code ?? '';
  }
});
watch(releases, list => {
  if (!list.some(row=>row.id===release.value)) release.value=list[0]?.id??'';
});
watch([riskScope, () => props.day, riskKind, () => props.active], async ([project,day,kind,active],_,cleanup) => {
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  risks.value=[];
  riskError.value='';
  busy.value=active;
  if(!active)return;
  try {
    const rows=await readPortfolioRisks(project,day,kind,controller.signal);
    if(!controller.signal.aborted)risks.value=rows;
  } catch(error) {if(!controller.signal.aborted) riskError.value=(error as Error).message;}
  finally{if(!controller.signal.aborted)busy.value=false;}
}, {immediate:true});
watch([riskScope, () => props.active, selected], async ([project,active,id],_,cleanup) => {
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  references.value={};
  referenceError.value='';
  if (!active || !id) return;
  try {
    const result=await readPortfolioModels(project,controller.signal);
    if(!controller.signal.aborted)references.value=result;
  } catch(error) {if(!controller.signal.aborted)referenceError.value=(error as Error).message;}
});
</script>
<template>
  <div class="campus-board">
    <div class="campus-topline">
      <div><p>统计范围</p><h2>{{chosen ? chosen.name : '全小区'}} <small>{{span.length}} 个可见区域 · 统计日 {{day}}</small></h2></div>
      <button v-if="chosen" type="button" class="dash-button" @click="selected=''">查看全小区指标</button>
    </div>
    <div class="campus-kpis">
      <div><span>现行发布覆盖</span><strong>{{stats.releaseCount}} / {{span.length}} <small>区域</small></strong></div>
      <div><span>计划应完 / 已完任务</span><strong>{{stats.due??'—'}} / {{stats.completed??'—'}} <small>项</small></strong></div>
      <div><span>逾期任务 / 现场问题</span><strong>{{stats.overdue??'—'}} / {{stats.issues??'—'}} <small>项 / 条</small></strong></div>
      <div><span>待复核 / 物料异常</span><strong>{{stats.pending??'—'}} / {{stats.materialAlerts??'—'}} <small>条 / 项</small></strong></div>
    </div>
    <div class="campus-main">
      <section class="dash-card campus-list">
        <header><h2>楼栋清单</h2><small>{{placed.length}} 栋</small></header>
        <div class="campus-list-body">
          <button v-for="building in buildings" :key="building.id" :aria-pressed="building.id===selected" type="button" @click="selected=building.id">
            <strong>{{building.name}}</strong>
            <small>{{buildingStats(building.areas).releaseCount}} / {{building.areas.length}} 区域已发布</small>
            <em v-if="buildingStats(building.areas).risks">{{buildingStats(building.areas).risks}} 项关注</em>
          </button>
        </div>
      </section>
      <section class="dash-card campus-center">
        <header><h2>小区总平面</h2><small class="campus-source">示意布置 · 与实际楼栋坐标无关</small></header>
        <CampusScene :buildings="placed" :selected="selected" @select="selected=$event"/>
        <div class="campus-model-summary">
          <template v-if="chosen">
            <label>楼栋区域<select v-model="selectedArea" aria-label="楼栋区域"><option v-for="zone in span" :key="zone.code" :value="zone.code">{{zone.name}}</option></select></label>
            <label>现行发布<select v-model="release" aria-label="楼栋现行发布"><option v-if="!releases.length" value="">暂无有效发布</option>
              <option v-for="row in releases" :key="row.id" :value="row.id">{{row.title}} · V{{row.version}}</option>
            </select></label>
            <button class="dash-button campus-enter" type="button" :disabled="!selectedArea" @click="emit('enter',selectedArea,release||undefined)">{{releases.length?'进入楼栋 BIM':'查看楼栋详情'}}</button>
            <small class="campus-model-ref" v-if="release">
              {{referenceError || (references[release]?.map(row=>row.name+' · V'+row.version).join('、') || (references[release] ? '该成果未引用 BIM 模型' : '正在读取发布版模型'))}}
            </small>
          </template>
          <p v-else>选择建筑或楼栋名称，查看该栋的发布版本与业务数据。</p>
        </div>
      </section>
      <section class="dash-card campus-risks">
        <header><h2>风险与待办</h2><small>{{chosen?.name??'全小区'}}</small></header>
        <div class="campus-risk-tabs" aria-label="风险类型">
          <button v-for="option in portfolioRiskCategories" :key="option.id" type="button" class="dash-button" :aria-pressed="riskKind===option.id" @click="riskKind=option.id">{{option.label}} {{stats[option.key]??'—'}}</button>
        </div>
        <div class="campus-risk-rows">
          <p v-if="busy" class="dash-muted">正在读取风险…</p>
          <p v-else-if="riskError" class="dash-muted" role="alert">{{riskError}}</p>
          <p v-else-if="!risks.length" class="dash-muted">当前范围暂无可见记录。</p>
          <ul v-else class="dash-records"><li v-for="row in risks" :key="row.kind+row.id">
            <button type="button" @click="selectRisk(row)"><strong>{{row.title}}</strong><em>{{row.type}}</em>
              <small>{{row.areaName}} · {{row.detail}}</small></button>
          </li></ul>
        </div>
        <p class="campus-stock-note">物料异常按区域归集。<RouterLink v-if="canReadStock" :to="{path:'/modules/materials/overview',query:{project:data.code,day}}">查看项目共用库存 ↗</RouterLink></p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.campus-board{padding:0 0 16px;color:#eaf4fb}
.campus-topline{display:flex;align-items:end;justify-content:space-between;padding:6px 2px 12px}
.campus-topline p,.campus-topline h2{margin:0}
.campus-topline p,.campus-topline small,.campus-main header small{color:#a6bfd2;font-size:.78rem;font-weight:400}
.campus-topline h2 small{margin-left:8px}
.campus-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:12px}
.campus-kpis div{background:#142b40;border:1px solid #2b4860;border-radius:8px;padding:.65rem 1rem}
.campus-kpis span,.campus-kpis strong{display:block}
.campus-kpis span{font-size:.82rem;color:#a8c3d8}
.campus-kpis strong{font-size:clamp(1.13rem,2vw,1.9rem);line-height:1.45}
.campus-kpis small{font-size:.73rem;color:#a8c3d8}
.campus-main{display:grid;grid-template-columns:minmax(142px,1fr) minmax(0,3.7fr) minmax(210px,1.37fr);gap:12px}
.campus-main .dash-card{min-width:0}
.campus-main header{padding:10px 12px;flex-wrap:wrap;gap:4px}
.campus-list-body,.campus-risk-rows{max-height:45vh;overflow:auto}
.campus-list-body button{display:grid;width:100%;text-align:left;padding:10px 12px;gap:4px;color:#e3f4ff;background:transparent;border:0;border-bottom:1px solid #29445b;cursor:pointer}
.campus-list-body button[aria-pressed=true]{background:#204664;box-shadow:inset 3px 0 #74d3f6}
.campus-list-body small{color:#add0e3}
.campus-list-body em{color:#ffc298;font-style:normal;font-size:.72rem}
.campus-model-summary{display:flex;flex-wrap:wrap;gap:8px;align-items:end;padding:10px}
.campus-model-summary label{display:grid;gap:4px;min-width:0;color:#a8c3d8;font-size:.82rem;flex:1 1 145px}
.campus-model-summary select{background:#13283c;color:#e5f0fa;border:1px solid #47657b;padding:5px;min-width:0;border-radius:5px}
.campus-model-summary p,.campus-model-ref{color:#a8c3d8;margin:0;font-size:.82rem}
.campus-model-ref{flex-basis:100%}
.campus-risk-tabs{display:flex;gap:5px;padding:8px;flex-wrap:wrap}
.campus-risk-tabs [aria-pressed=true]{background:#255471;color:#e4f6ff}
.campus-risk-rows button{display:grid!important;grid-template-columns:minmax(0,1fr) auto;gap:4px!important;text-align:left;padding:9px 12px!important;width:100%}.campus-risk-rows button small{grid-column:1/-1;color:#a8c3d8}.campus-risk-rows button em{justify-self:end}.campus-stock-note a{color:#8adeff}
.campus-stock-note{color:#a8c3d8;font-size:.76rem;padding:0 12px 10px}
.campus-source{letter-spacing:.025em}
@media(max-width:1060px){.campus-main{grid-template-columns:156px minmax(0,1fr)}.campus-risks{grid-column:1/-1}}
@media(max-width:660px){.campus-main{grid-template-columns:minmax(0,1fr)}.campus-center{grid-row:1}.campus-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
