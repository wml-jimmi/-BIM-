<script setup lang="ts">
import {computed} from 'vue';
import DashboardTrend from './DashboardTrend.vue';
import {approvalTotals,clashTimeline} from './dashboard-cockpit';
import {stageColors,type StageActivity,type StageStock} from './dashboard-stage';
import type {DesignTask} from './design';
const props=defineProps<{day:string;project:string;area:string;release:string;design?:DesignTask[];activities?:StageActivity[];stocks?:StageStock[];canClash:boolean;section?:'approval'|'clash'}>();
const totals=computed(()=>approvalTotals(props.design??[],props.activities??[],props.stocks??[],props.day));
const slices=computed(()=>[
  {label:'处理中',value:totals.value.pending,color:stageColors.blue},
  {label:'已通过',value:totals.value.approved,color:stageColors.mint},
  {label:'退回／拒绝／撤回',value:totals.value.returned,color:stageColors.coral},
]);
const all=computed(()=>slices.value.reduce((sum,item)=>sum+item.value,0));
const percent=computed(()=>{
  const decided=totals.value.approved+totals.value.returned;
  return decided?((totals.value.approved/decided)*100).toFixed(1)+'%':'—';
});
const clashes=computed(()=>clashTimeline(props.activities??[],props.day));
</script>
<template>
  <section v-if="section!=='clash'&&(design||activities||stocks)" class="dash-card cockpit-insight" aria-label="审批单据状态">
    <header><h2>审批流程状态</h2><RouterLink :to="{name:'approvals',query:{project,area}}">我的审批 ↗</RouterLink></header>
    <dl class="screen-mini-stats"><div><dt>可见单据</dt><dd>{{all}}</dd></div><div><dt>已结束单据通过率</dt><dd>{{percent}}</dd></div></dl>
    <div class="cockpit-stacked" aria-hidden="true"><i v-for="item in slices" :key="item.label"
      :style="{background:item.color,flexGrow:item.value}"></i></div>
    <div class="cockpit-approval-legend"><span v-for="item in slices" :key="item.label"><i :style="{background:item.color}"></i>{{item.label}} {{item.value}}</span></div>
    <p class="dash-muted">设计／发布按区域，施工／物料按所选发布版及可见权限。</p>
  </section>
  <section v-if="section!=='approval' && canClash && activities" class="dash-card cockpit-insight">
    <header><h2>模型协同与碰撞</h2><RouterLink :to="{path:'/modules/construction/activity',query:{project,area,release}}">施工记录 ↗</RouterLink></header>
    <DashboardTrend v-if="clashes.added.some(Boolean)" :labels="clashes.dates.map(day=>day.slice(5))" :series="[
      {name:'新增检测',values:clashes.added,color:stageColors.blue},
      {name:'已通过复核',values:clashes.approved,color:stageColors.mint},
    ]" unit="条"/>
    <p v-else class="dash-muted">近六周暂无碰撞检测记录。</p>
    <p v-if="clashes.added.some(Boolean)" class="dash-muted">同一批记录按提交周统计复核状态。</p>
  </section>
</template>
