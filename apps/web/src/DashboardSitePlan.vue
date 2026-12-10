<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue';
import { read, write } from './api';
import { planResource, type BindingOption, type PlanBinding, type PlanBuilding, type SitePlan, type SitePlanResponse } from './site-plan';
import { portfolioRiskCategories, readPortfolioRisks, type PortfolioRiskItem } from './dashboard-portfolio';
import type { SmartProject } from './smart-dashboard';
import RecordDialog from './RecordDialog.vue';
import UiIcon from './UiIcon.vue';
import type {DrillData} from './project-drill';

const props=defineProps<{plan:SitePlan;project:string;summary?:SmartProject;day:string;mayEdit:boolean;active:boolean;drill?:DrillData}>();
const emit=defineEmits<{enter:[building:PlanBuilding];risk:[item:PortfolioRiskItem];updated:[result:SitePlanResponse];area:[code:string]}>();
const selected=ref('');
const PlanMassing=defineAsyncComponent(()=>import('./PlanMassing.vue'));
const mode=ref<'plan'|'massing'>('plan');
const massingVisited=ref(false);
function setMode(value:typeof mode.value){mode.value=value;if(value==='massing')massingVisited.value=true;}
const auxiliary=computed(()=>props.summary?.areas.filter(row=>['NO-14-B1','NO-14-PODIUM'].includes(row.code))??[]);
const selectedBuilding=computed(()=>props.plan.buildings.find(row=>row.id===selected.value));
watch(()=>props.active,active=>{
  if(active && selectedBuilding.value?.bindings.length)selected.value='';
});
const map=ref<SVGSVGElement>();
const viewport=ref(props.plan.viewBox.slice() as SitePlan['viewBox']);
const zoomLevel=computed(()=>props.plan.viewBox[2]/viewport.value[2]);
const riskKind=ref<(typeof portfolioRiskCategories)[number]['id']>('job');
const riskRows=ref<PortfolioRiskItem[]>([]);
const riskLoading=ref(false),riskError=ref('');
const options=ref<BindingOption[]>([]),editing=ref(''),chosen=ref<PlanBinding[]>([]);
const configError=ref(''),configBusy=ref(false);
const summaryAreas=computed(()=>selectedBuilding.value?
  props.summary?.areas.filter(row=>selectedBuilding.value?.bindings.some(binding=>row.code===binding.area))??[]:props.summary?.areas??[]);
const count=new Intl.NumberFormat('zh-CN');
const metrics=computed(()=>[
  {label:'住宅楼栋',value:props.plan.buildings.length},
  {label:'已绑定模型',value:props.plan.buildings.filter(row=>row.bound).length},
  {label:'有现行发布',value:props.plan.buildings.filter(row=>row.published.length).length},
]);
const exerciseSite=computed(()=>props.drill?.records.filter(row=>row.group==='site' && (!selectedBuilding.value||selectedBuilding.value.bindings.some(binding=>binding.area===row.area)))??[]);
const exerciseAreas=computed(()=>props.drill?.areas.filter(row=>!selectedBuilding.value||selectedBuilding.value.bindings.some(binding=>binding.area===row.area))??[]);
const exerciseIssues=computed(()=>exerciseSite.value.filter(row=>row.kind==='现场反馈'||row.kind==='整改复核').sort((a,b)=>b.day.localeCompare(a.day)));
const selectedStats=computed(()=>props.drill?[
  {label:'计划施工任务',value:exerciseSite.value.filter(row=>row.kind==='施工任务').length},
  {label:'逾期施工任务',value:exerciseAreas.value.reduce((n,row)=>n+row.taskTotals.late,0)},
  {label:'现场反馈／整改复核',value:exerciseIssues.value.length},
  {label:'待验收采购',value:props.drill.records.filter(row=>row.state==='待验收' && (!selectedBuilding.value||selectedBuilding.value.bindings.some(binding=>binding.area===row.area))).length},
]:[
  {label:'应完／已完任务',value:hasPublished.value?sum('due')+' / '+sum('completed'):'待发布'},
  {label:'逾期施工任务',value:sum('overdue')},
  {label:'现场问题',value:sum('issues')},
  {label:'物料异常',value:sum('materialAlerts')},
]);
const statIcons=['workflow','clock','alert','procurement'] as const;
const visibleRiskRows=computed(()=>riskRows.value.filter(item=>!selectedBuilding.value || selectedBuilding.value.bindings.some(binding=>binding.area===item.area)));
const hasPublished=computed(()=>summaryAreas.value.some(row=>row.releases.length));
function sum(key:'due'|'completed'|'overdue'|'issues'|'materialAlerts'){
  if(!hasPublished.value)return '待发布';
  const numbers=summaryAreas.value.flatMap(row=>row[key]===null?[]:[row[key]]);
  return numbers.length?count.format(numbers.reduce((a,b)=>a+b,0)):'—';
}
const points=(pairs:number[][])=>pairs.map(row=>row.join(',')).join(' ');
function state(building:PlanBuilding){
  if(building.published.length)return '现行发布';
  if(!building.bound)return '未绑定模型';
  return {ready:'可预览 · 未发布',processing:'预览处理中',failed:'预览失败',received:'原件已收 · 待转换',bound:'已绑定模型'}[building.previewState??'bound'];
}
function totalRisk(building:PlanBuilding) {
  return props.summary?.areas.filter(row=>building.published.some(link=>link.area===row.code))
    .reduce((n,row)=>n+(row.overdue??0)+(row.issues??0)+(row.pending??0)+(row.materialAlerts??0),0)??0;
}
function choose(row:PlanBuilding){
  if(Date.now()<ignoreClicksUntil)return;
  selected.value=row.id;
  if(row.bindings.length)emit('enter',row);
}
function zoom(factor:number, x=.5, y=.5) {
  const [left,top,width,height]=viewport.value;
  const ratio=Math.max(.27,Math.min(1.3,width*factor/props.plan.viewBox[2]));
  const nextWidth=props.plan.viewBox[2]*ratio,nextHeight=props.plan.viewBox[3]*ratio;
  viewport.value=[left+(width-nextWidth)*x,top+(height-nextHeight)*y,nextWidth,nextHeight];
}
function wheel(event:WheelEvent){
  const svg=map.value, transform=svg?.getScreenCTM();
  if(!transform)return;
  const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(transform.inverse());
  zoom(event.deltaY<0?.87:1.15,(p.x-viewport.value[0])/viewport.value[2],(p.y-viewport.value[1])/viewport.value[3]);
}
let drag:{id:number;x:number;y:number;left:number;top:number;scale:number;moved:boolean}|undefined;
let ignoreClicksUntil=0;
function down(event:PointerEvent){
  const ratio=map.value?.getScreenCTM()?.a;
  if(!ratio||event.button!==0)return;
  drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:viewport.value[0],top:viewport.value[1],scale:ratio,moved:false};
}
function move(event:PointerEvent){
  if(!drag||drag.id!==event.pointerId)return;
  const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
  if(!drag.moved&&Math.hypot(dx,dy)<5)return;
  if(!drag.moved)map.value?.setPointerCapture(event.pointerId);
  drag.moved=true;
  viewport.value=[drag.left-dx/drag.scale,drag.top-dy/drag.scale,viewport.value[2],viewport.value[3]];
}
function up(){
  if(drag?.moved)ignoreClicksUntil=Date.now()+200;
  drag=undefined;
}
function reset(){viewport.value=props.plan.viewBox.slice() as SitePlan['viewBox'];}
function activateRisk(row:PortfolioRiskItem){
  const building=props.plan.buildings.find(item=>item.bindings.some(link=>link.area===row.area));
  if(building)selected.value=building.id;
  emit('risk',row);
}
watch([()=>props.active,()=>props.summary,riskKind],async([active,data,kind],_,clean)=>{
  const controller=new AbortController();clean(()=>controller.abort());
  riskRows.value=[];riskError.value='';riskLoading.value=false;
  if(!data||!active)return;
  riskLoading.value=true;
  try{
    const result=await readPortfolioRisks(data,props.day,kind,controller.signal);
    if(!controller.signal.aborted)riskRows.value=result.slice(0,16);
  }catch(error){if(!controller.signal.aborted)riskError.value=(error as Error).message;}
  finally{if(!controller.signal.aborted)riskLoading.value=false;}
},{immediate:true});
async function configure(){
  editing.value=selected.value||props.plan.buildings[0]?.id||'';
  loadBindings();configBusy.value=true;
  try{options.value=await read<BindingOption[]>(planResource(props.project)+'/options');}
  catch(error){configError.value=(error as Error).message;}
  finally{configBusy.value=false;}
}
function loadBindings(){
  chosen.value=props.plan.buildings.find(row=>row.id===editing.value)?.bindings.map(row=>({...row}))??[];
  configError.value='';
}
function isChosen(row:PlanBinding){
  return chosen.value.some(item=>item.area===row.area&&item.modelCode===row.modelCode);
}
function toggleChoice(row:PlanBinding){
  chosen.value=isChosen(row)?chosen.value.filter(item=>item.area!==row.area||item.modelCode!==row.modelCode):[...chosen.value,{area:row.area,modelCode:row.modelCode}];
}
async function save(){
  if(configBusy.value||!editing.value)return;
  configBusy.value=true;configError.value='';
  try{
    emit('updated',await write<SitePlanResponse>(planResource(props.project)+'/buildings/'+encodeURIComponent(editing.value),'PATCH',{bindings:chosen.value}));
    editing.value='';
  }catch(error){configError.value=(error as Error).message;}
  finally{configBusy.value=false;}
}
</script>

<template>
  <div v-show="active" class="site-plan-layout">
    <dl class="campus-metrics" aria-label="总平面关键指标">
      <div v-for="(row,index) in selectedStats" :key="row.label" class="dash-card campus-metric"
        :class="{'campus-metric-alert':(index===1||index===2) && Number(row.value)>0}">
        <span class="campus-metric-icon"><UiIcon :name="statIcons[index]" :size="19"/></span>
        <div><dt>{{row.label}}</dt><dd>{{row.value}}<small v-if="typeof row.value==='number'">{{index===2?'条':'项'}}</small></dd></div>
      </div>
    </dl>
    <section class="dash-card plan-center">
      <header><div><h2>{{mode==='plan'?plan.title:'地块三维总览'}}</h2><small>{{plan.reference}}</small></div>
        <div class="plan-actions">
          <div class="plan-view-switch" role="group" aria-label="总平面视图">
            <button type="button" :aria-pressed="mode==='plan'" @click="setMode('plan')">二维平面</button>
            <button type="button" :aria-pressed="mode==='massing'" @click="setMode('massing')">三维总览</button>
          </div>
          <a class="dash-button" :href="'/api/v1/'+planResource(project)+'/source'" target="_blank" rel="noopener">查看原图 ↗</a>
          <button v-if="mayEdit" type="button" class="dash-button plan-bind-button" aria-label="总平面与模型绑定" @click="configure"><span>总平面与</span>模型绑定</button>
        </div>
      </header>
      <div class="plan-canvas" v-show="mode==='plan'">
        <svg ref="map" :viewBox="viewport.join(' ')" aria-label="地块总平面楼栋图" @wheel.prevent="wheel" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @pointerleave="up">
          <polygon class="plan-boundary" :points="points(plan.boundary)"/>
          <polyline v-for="(road,i) in plan.roads" :key="i" class="plan-road" :points="points(road.points)"/>
          <g v-for="(gate,i) in plan.entrances" :key="'gate-'+i"><title>{{gate.label}}</title><circle :cx="gate.point[0]" :cy="gate.point[1]" r="2" class="plan-gate"/></g>
          <g v-for="row in plan.buildings" :key="row.id" class="plan-footprint" role="button" tabindex="0" :aria-label="row.label+' '+state(row)"
            :class="{bound:row.bound,current:row.published.length,selected:row.id===selected}" @click="choose(row)" @keydown.enter.prevent="choose(row)" @keydown.space.prevent="choose(row)">
            <title>{{row.label}} · {{state(row)}}</title>
            <polygon :points="points(row.outline)"/><circle class="plan-hit" :cx="row.center[0]" :cy="row.center[1]" r="4"/>
            <text :x="row.center[0]" :y="row.center[1]+1.8" text-anchor="middle">{{row.label}}</text>
            <g v-if="totalRisk(row)" class="plan-alert"><circle :cx="row.center[0]+13" :cy="row.center[1]-6" r="3.5"/><text :x="row.center[0]+13" :y="row.center[1]-4.6" text-anchor="middle">{{totalRisk(row)}}</text></g>
          </g>
        </svg>
        <div class="plan-north" aria-label="北向">↑<span>北</span></div>
        <div class="plan-controls"><button type="button" class="dash-button" aria-label="放大总平面" @click="zoom(.8)">＋</button>
          <button type="button" class="dash-button" aria-label="缩小总平面" @click="zoom(1.25)">−</button>
          <button type="button" class="dash-button" @click="reset">复位 {{Math.round(zoomLevel*100)}}%</button></div>
      </div>
      <div v-if="massingVisited" v-show="mode==='massing'" class="plan-canvas">
        <PlanMassing :plan="plan" :selected="selected" :active="active && mode==='massing'" @select="choose"/>
      </div>
      <footer class="plan-legend"><span><i></i>未绑定</span><span><i class="bound"></i>已绑定</span><span><i class="current"></i>现行发布</span><span><i class="alert"></i>风险</span><span><i class="gate"></i>出入口</span></footer>
    </section>
    <aside class="plan-rail">
      <section class="dash-card plan-alerts">
        <header><h2><UiIcon name="alert" :size="16"/>风险与待办</h2><small>{{selectedBuilding?.label??'当前地块'}}</small></header>
        <p v-if="selectedBuilding" class="plan-selection">{{state(selectedBuilding)}}</p>
      <template v-if="drill">
        <ul class="plan-buildings plan-risks" v-if="exerciseIssues.length">
          <li v-for="row in exerciseIssues.slice(0,4)" :key="row.id">
            <RouterLink :to="{path:'/modules/construction/tasks',query:{project,area:row.area},hash:'#project-drill'}">
              <strong>{{row.title}}</strong><small><em>{{row.state}}</em>{{drill.areas.find(a=>a.area===row.area)?.name??row.area}}</small>
            </RouterLink>
          </li>
        </ul>
        <p v-else class="plan-message">当前范围暂无现场反馈。</p>
      </template>
      <template v-else>
      <div class="plan-actions risk-tabs"><button v-for="kind in portfolioRiskCategories" :key="kind.id" type="button" class="dash-button" :aria-pressed="riskKind===kind.id" @click="riskKind=kind.id">{{kind.label}}</button></div>
      <p v-if="riskError||riskLoading||!visibleRiskRows.length" class="plan-message">{{riskError||(riskLoading?'读取中…':(hasPublished?'当前范围无可见风险记录。':'正式施工数据待发布。'))}}</p>
      <ul v-else class="plan-buildings plan-risks"><li v-for="row in visibleRiskRows" :key="row.id"><button type="button" @click="activateRisk(row)">{{row.title}}<small>{{row.areaName}}</small></button></li></ul>
      </template>
      </section>
      <section class="dash-card plan-directory">
        <header><h2>楼栋与模型</h2></header>
        <div class="plan-metrics"><div v-for="item in metrics" :key="item.label"><strong>{{item.value}}</strong><small>{{item.label}}</small></div></div>
        <ul class="plan-buildings" aria-label="楼栋清单">
          <li v-for="row in plan.buildings" :key="row.id"><button type="button" :aria-pressed="row.id===selected" @click="choose(row)">
            <strong>{{row.label}}</strong><span :data-state="row.published.length?'current':row.previewState">{{state(row)}}</span>
          </button></li>
        </ul>
        <div v-if="auxiliary.length" class="plan-auxiliary"><h3>其他模型区域</h3><button v-for="row in auxiliary" :key="row.code" class="dash-button" type="button" :title="row.name" @click="emit('area',row.code)">{{row.name}}</button></div>
      </section>
    </aside>
  </div>
  <RecordDialog :open="Boolean(editing)" title="总平面与模型绑定" class="overview-business-dialog" @close="!configBusy && (editing='')">
    <div class="plan-config">
      <label>图上楼栋<select v-model="editing" @change="loadBindings"><option v-for="row in plan.buildings" :value="row.id" :key="row.id">{{row.label}}</option></select></label>
      <p>选择这个楼栋对应的区域和模型，可选择多个专业模型。</p>
      <div class="plan-options">
        <label v-for="row in options" :key="row.area+'/'+row.modelCode"><input type="checkbox" :checked="isChosen(row)" :disabled="configBusy" @change="toggleChoice(row)"> {{row.areaName}} · {{row.name}}（{{row.modelCode}}）</label>
      </div>
      <p v-if="configError" role="alert">{{configError}}</p>
      <button type="button" class="button primary" :disabled="configBusy" @click="save">保存绑定</button>
    </div>
  </RecordDialog>
</template>

<style scoped>
.plan-center{min-width:0}.site-plan-layout header{padding:11px 13px;gap:8px;flex-wrap:wrap}
.site-plan-layout header small,.plan-message{color:#a7bfd3}.plan-center header h2{margin:0 0 3px}
.plan-view-switch{display:flex;align-items:center;gap:3px;padding:3px;border:1px solid #34546d;border-radius:7px;background:#0d2032}.plan-view-switch button{height:27px;padding:0 7px;border:0;border-radius:4px;background:transparent;color:#bfd9eb;cursor:pointer;white-space:nowrap}.plan-view-switch button[aria-pressed=true]{background:#255473;color:#ecfaff}
.plan-actions{display:flex;flex-wrap:wrap;gap:6px}.plan-metrics{display:grid;grid-template-columns:repeat(3,1fr);padding:10px 8px;gap:3px;text-align:center;border-bottom:1px solid #2c465d}
.plan-metrics strong,.plan-metrics small{display:block}.plan-metrics strong{font-size:1.3rem}.plan-metrics small{font-size:.67rem;color:#aac8dc}
.plan-buildings{list-style:none;padding:0;margin:0;max-height:56vh;overflow:auto}.plan-buildings button{width:100%;border:0;border-bottom:1px solid #29455c;background:transparent;color:inherit;text-align:left;padding:9px 12px;display:flex;justify-content:space-between;align-items:center;gap:6px;cursor:pointer}.plan-buildings [aria-pressed=true]{background:#234862}
.plan-buildings button span{font-size:.71rem;color:#afc3d4}.plan-buildings [data-state=ready]{color:#9bdcf9}.plan-buildings [data-state=current]{color:#7ce6cf}
.plan-message,.risk-tabs{padding:7px 12px}.plan-risks button,.plan-risks a{display:grid}.plan-risks a{color:#d5ecfc;padding:8px 12px;border-bottom:1px solid #29455c;gap:3px;text-decoration:none;overflow-wrap:anywhere}.plan-risks a:hover{background:#173952}.plan-risks a small{color:#a8bdd2}.plan-canvas{position:relative;background:#0b1e31;height:clamp(405px,67vh,780px);overflow:hidden}
.plan-canvas svg{height:100%;width:100%;touch-action:none;cursor:grab}.plan-canvas svg:active{cursor:grabbing}
.plan-boundary{fill:#183950;fill-opacity:.67;stroke:#5c849d;stroke-width:.8;stroke-dasharray:3 2}
.plan-road{fill:none;stroke:#446379;stroke-width:1.3;stroke-linecap:round;opacity:.7}.plan-gate{fill:#73bdb7;stroke:#c8e8ed;stroke-width:.3}
.plan-footprint{cursor:pointer;outline:none}.plan-hit{fill:transparent}.plan-footprint:focus-visible polygon{stroke:#fff;stroke-width:1.45}.plan-footprint polygon{fill:#21485f;stroke:#90aebf;stroke-width:.6}.plan-footprint.bound polygon{fill:#235c80;stroke:#81d7fd;stroke-width:.95}.plan-footprint.current polygon{fill:#17675f;stroke:#8af2cb}.plan-footprint.selected polygon,.plan-footprint:hover polygon,.plan-footprint:focus polygon{fill:#3984ab;stroke:#e3f8ff;stroke-width:1.25}
.plan-footprint text{fill:#f1f8ff;font-size:5.1px;font-weight:700;paint-order:stroke;stroke:#102338;stroke-width:.5;pointer-events:none}.plan-alert circle{fill:#d77943;stroke:#ffbe88;stroke-width:.5}.plan-alert text{font-size:3.6px}
.plan-auxiliary{display:grid;gap:6px;padding:8px}.plan-auxiliary h3{font-size:.78rem;margin:0;color:#abc9dd}.plan-auxiliary button{justify-content:flex-start;text-align:left;white-space:normal}
.plan-north,.plan-controls{position:absolute;display:flex;gap:5px}.plan-north{left:13px;top:10px;align-items:center;color:#99c8e3;font-size:1.2rem}.plan-controls{bottom:11px;right:11px}
.plan-legend{display:flex;flex-wrap:wrap;gap:12px;padding:8px 12px;font-size:.75rem;color:#aec8da}.plan-legend i{display:inline-block;width:8px;height:8px;border-radius:2px;background:#90aebf;margin-right:5px}.plan-legend i.bound{background:#81d7fd}.plan-legend i.current{background:#8af2cb}.plan-legend i.alert{background:#ffae82}.plan-legend i.gate{background:#73bdb7}
.plan-config{padding:14px}.plan-config label{display:flex;gap:8px;align-items:center}.plan-options{display:grid;gap:8px;margin:12px 0}
</style>
