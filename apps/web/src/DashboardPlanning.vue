<script setup lang="ts">
import { computed } from 'vue';
import UiIcon from './UiIcon.vue';
import DashboardTrend from './DashboardTrend.vue';
import DashboardStageRing from './DashboardStageRing.vue';
import { designTimeline,floorTasks,offsetDay } from './dashboard-cockpit';
import { stageColors } from './dashboard-stage';
import { finished,type DashboardComponent,type DashboardTask } from './construction-dashboard';
import type { DesignTask } from './design';
import type { Floor } from './ifc-preview';
const props=defineProps<{day:string;design?:DesignTask[];tasks?:DashboardTask[]|null;floors:Floor[];selectedFloor:string;model:string;parts:DashboardComponent[];floorCollapsed?:boolean;panels?:('design'|'floor'|'classes')[]}>();
const emit=defineEmits<{floor:[id:string];day:[day:string];floorToggle:[]}>();
const plan=computed(()=>designTimeline(props.design??[],props.day));
const floors=computed(()=>floorTasks(props.floors,props.tasks??[],props.model,props.day)
  .sort((a,b)=>Number(b.total>0)-Number(a.total>0)));
const floorSummary=computed(()=>{
  const codes=new Set(props.floors.flatMap(floor=>floor.parts));
  const linked=props.tasks?.filter(task=>task.components.some(({component})=>component.modelVersionId===props.model && codes.has(component.code)))??[];
  return {total:linked.length, done:linked.filter(task=>finished(task,props.day)).length};
});
const upcoming=computed(()=>props.design?.filter(row=>row.dueDate && row.dueDate.slice(0,10)>props.day && row.dueDate.slice(0,10)<=offsetDay(props.day,7)).length??0);
const palette=Object.values(stageColors);
const classes=computed(()=>{
  const named:Record<string,string>={IfcWall:'墙体',IfcWindow:'窗',IfcDoor:'门',IfcSlab:'楼板',IfcPlate:'板件',
    IfcBeam:'梁',IfcColumn:'柱',IfcMember:'杆件',IfcCurtainWall:'幕墙',IfcRoof:'屋面',IfcRailing:'栏杆',IfcStair:'楼梯'};
  const counts=new Map<string,number>();
  for(const part of props.parts){
    const label=named[part.ifcType??'']??part.ifcType??'未分类';
    counts.set(label,(counts.get(label)??0)+1);
  }
  const rows=[...counts].sort((a,b)=>b[1]-a[1]);
  const top=rows.slice(0,4);
  if(rows.length>4)top.push(['其他',rows.slice(4).reduce((n,row)=>n+row[1],0)]);
  return top.map(([label,value],index)=>({label,value,color:palette[index]}));
});
</script>
<template>
  <section v-if="design && (!panels || panels.includes('design'))" class="dash-card cockpit-insight" aria-label="深化设计趋势">
    <header><h2>深化设计进度</h2></header>
    <DashboardTrend v-if="design.length" :labels="plan.dates.map(day=>day.slice(5))" :series="[
      {name:'累计计划到期',values:plan.planned,color:stageColors.blue},
      {name:'累计通过审核',values:plan.actual,color:stageColors.mint},
    ]" unit="项" @choose="emit('day',plan.dates[$event])"/>
    <p v-else class="dash-muted">当前区域暂无设计任务。</p>
    <p v-if="upcoming" class="dash-muted">未来 7 天有 {{upcoming}} 项计划到期</p>
  </section>
  <section v-if="!panels || panels.includes('floor')" class="dash-card cockpit-insight overview-floor-panel">
    <header><h2>楼层／区域进度</h2><div class="overview-fold-tools">
      <span v-if="!floorCollapsed" class="dash-muted">完成／关联任务</span>
      <button v-if="floorCollapsed!==undefined" class="overview-fold" type="button" :aria-expanded="!floorCollapsed"
        :aria-label="(floorCollapsed?'展开':'收起')+'楼层／区域进度'" @click="emit('floorToggle')"><UiIcon name="down" :size="17"/></button>
    </div></header>
    <p v-if="floorCollapsed" class="overview-fold-summary">
      <template v-if="floors.length"><b>{{floors.length}}</b> 个楼层<template v-if="tasks"> · 任务完成 <b>{{floorSummary.done}} / {{floorSummary.total}}</b></template></template>
      <template v-else>暂无可定位楼层</template>
    </p>
    <div v-if="floors.length" v-show="!floorCollapsed" class="cockpit-floor-list" aria-label="楼层任务列表">
      <button v-for="row in floors" :key="row.id" type="button" class="cockpit-floor-row" :aria-pressed="row.id===selectedFloor" @click="emit('floor',row.id)">
        <span>{{row.name}}</span><progress :value="row.done" :max="row.total||1"></progress>
        <b>{{tasks&&row.total?row.done+' / '+row.total:'—'}}</b>
      </button>
    </div>
    <p v-else-if="!floorCollapsed" class="dash-muted">当前范围暂无可定位的 IFC 楼层。</p>
  </section>
  <section v-if="(!panels || panels.includes('classes'))" class="dash-card cockpit-insight">
    <header><h2>IFC 构件分类</h2><span class="dash-muted">所选模型</span></header>
    <DashboardStageRing v-if="classes.length" label="构件" :items="classes"/>
    <p v-else class="dash-muted">当前所选模型暂无构件分类。</p>
  </section>
</template>
