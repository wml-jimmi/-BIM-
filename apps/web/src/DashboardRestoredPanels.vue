<script setup lang="ts">
import {computed} from 'vue';
import DashboardResizeTile from './DashboardResizeTile.vue';
import DashboardTrend from './DashboardTrend.vue';
import DashboardStageRing from './DashboardStageRing.vue';
import { drillGroups,type DrillData,type DrillGroup } from './project-drill';
import type {SmartArea} from './smart-dashboard';

const props=defineProps<{
  project:string;reset:number;area:string;day:string;isDrill:boolean;data?:DrillData;areas?:SmartArea[];
  liveTrend:{day:string;plan:number;actual:number}[];liveUnit:string;
  liveFloors:{id:string;name:string;due:number;done:number}[];
  taskItems:{label:string;value:number|null;color:string}[];
}>();
const emit=defineEmits<{date:[day:string];floor:[id:string];area:[code:string]}>();
const fileAreas=computed(()=>props.data?.areas.filter(row=>!props.area||row.area===props.area)??[]);
const scopeAreas=computed(()=>props.areas?.filter(row=>!props.area||row.code===props.area)??[]);
const trend=computed(()=>{
  if(!props.isDrill)return props.liveTrend;
  const days=new Map<string,{day:string;plan:number;actual:number}>();
  for(const row of fileAreas.value)for(const point of row.trend){
    const total=days.get(point.day)??{day:point.day,plan:0,actual:0};
    total.plan+=point.plan;total.actual+=point.actual;days.set(point.day,total);
  }
  return [...days.values()].sort((a,b)=>a.day.localeCompare(b.day)).filter(row=>row.day<=props.day);
});
const levelRows=computed(()=>{
  if(props.isDrill)return fileAreas.value.flatMap(row=>props.area?row.floors.map(f=>({id:'',name:f.name,due:f.due,done:f.done})):
    [{id:row.area,name:row.name,due:row.floors.reduce((n,f)=>n+f.due,0),done:row.floors.reduce((n,f)=>n+f.done,0)}]);
  if(props.area && props.liveFloors.length)return props.liveFloors;
  return scopeAreas.value.filter(row=>row.releases.length).map(row=>({id:row.code,name:row.name,due:row.due,done:row.completed}));
});
const taskRows=computed(()=>props.isDrill?[
  ['已完成','done','#46d3a9'],['进行中','doing','#50adff'],['待开始','planned','#96b5d2'],['已逾期','late','#ff9476'],
].map(([label,key,color])=>({label,color,value:fileAreas.value.reduce((n,row)=>n+row.taskTotals[key as keyof typeof row.taskTotals],0)})):props.taskItems);
const unit=computed(()=>props.isDrill?'项 · 累计任务':props.liveUnit);
const jump=(id:string)=>id.startsWith('floor-')?emit('floor',id):id&&emit('area',id);
function groupPath(group:DrillGroup){return {path:drillGroups[group].path,query:{project:props.project,area:props.area||undefined},hash:'#project-drill'};}
</script>

<template>
  <div class="restored-grid" aria-label="驾驶舱进度模块">
    <DashboardResizeTile tile="计划与实际趋势" :scope="project" :default-width="4" :default-height="228" :reset="reset">
      <section class="dash-card restored-card"><header><h2>计划与实际趋势</h2><small>{{day}}</small></header>
        <DashboardTrend v-if="trend.length" :labels="trend.map(row=>row.day.slice(5))" :unit="unit" :series="[
          {name:'计划',color:'#54aff8',values:trend.map(row=>row.plan)},{name:'实际',color:'#46d3a9',values:trend.map(row=>row.actual)}]"
          @choose="emit('date',trend[$event].day)"/>
        <p v-else class="restored-empty">{{isDrill?'所选日期暂无样本数据。':'当前范围暂无可计算的正式进度趋势。'}}</p>
      </section>
    </DashboardResizeTile>
    <DashboardResizeTile tile="楼层 / 区域进度" :scope="project" :default-width="4" :default-height="228" :reset="reset">
      <section class="dash-card restored-card"><header><h2>楼层 / 区域进度</h2><small>已完／应完</small></header>
        <ul class="restored-levels"><li v-for="row in levelRows" :key="row.name">
          <button v-if="row.id" type="button" :title="row.name" @click="jump(row.id)">{{row.name}}</button><span v-else>{{row.name}}</span>
          <progress :value="row.done??0" :max="Math.max(1,row.due??1)"/><b>{{row.done??'—'}} / {{row.due??'—'}}</b>
        </li></ul><p v-if="!levelRows.length" class="restored-empty">当前范围暂无可见进度。</p>
      </section>
    </DashboardResizeTile>
    <DashboardResizeTile tile="施工任务状态" :scope="project" :default-width="4" :default-height="228" :reset="reset">
      <section class="dash-card restored-card"><header><h2>施工任务状态</h2><small>当前范围</small></header>
        <DashboardStageRing :items="taskRows" label="施工任务"/>
        <RouterLink v-if="isDrill && data?.groups.includes('site')" class="restored-link" :to="groupPath('site')">查看施工与反馈台账 ↗</RouterLink>
      </section>
    </DashboardResizeTile>
  </div>
</template>
<style scoped>
.restored-grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:10px;margin-bottom:12px;align-items:start}
.restored-card{color:#e3f0fb;background:#102439}.restored-card header{padding:10px 13px;flex-wrap:wrap;gap:5px}
.restored-card header h2{font-size:.92rem}.restored-card header small{font-size:.7rem;color:#a5c5db}
.restored-card :deep(.screen-ring){padding:11px 13px}.restored-card :deep(.smart-trend){padding:8px 12px}.restored-card :deep(.smart-trend svg){max-height:100px}
.restored-link,.restored-empty{display:block;padding:7px 11px;color:#9fd8f7}
.restored-levels{margin:0;padding:5px 12px;list-style:none}
.restored-levels li{display:grid;grid-template-columns:minmax(70px,1fr) minmax(34px,.8fr) auto;gap:8px;align-items:center;min-height:27px;border-bottom:1px solid #223b50}
.restored-levels button,.restored-levels li>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;background:none;color:inherit;border:0;padding:4px 0;min-width:0}
.restored-levels b{color:#baddef;font-size:.77rem;white-space:nowrap}.restored-levels button{cursor:pointer}
.restored-levels progress{width:100%;height:6px;accent-color:#51b6ec}
</style>
