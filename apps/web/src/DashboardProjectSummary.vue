<script setup lang="ts">
import { computed } from 'vue';
import type { SmartProject, SmartArea } from './smart-dashboard';
const props=defineProps<{data:SmartProject;selected:string;risk:boolean}>();
const emit=defineEmits<{area:[code:string,release?:string];risk:[value:boolean]}>();
const score=(a:SmartArea)=>(a.overdue??0)+(a.issues??0)+(a.pending??0)+(a.materialAlerts??0);
const rows=computed(()=>props.risk?props.data.areas.filter(row=>score(row)>0):props.data.areas);
</script>
<template>
  <section class="dash-card smart-project-summary" aria-label="全项目区域汇总">
    <header><div><h2>全项目 · {{data.name}}</h2><p>按有权查看的区域汇总现行发布成果</p></div>
      <button type="button" class="dash-button" :aria-pressed="risk" @click="emit('risk',!risk)">{{risk?'查看全部区域':'仅看异常区域'}}</button>
    </header>
    <div class="dash-kpis">
      <article><span>现行发布覆盖</span><strong>{{data.coverage}} / {{data.areas.length}}</strong><small>有现行发布成果的区域</small></article>
      <article><span>应完 / 完成任务</span><strong>{{data.scheduled?data.due+' / '+data.completed:'—'}}</strong><small>采用有计划日期的任务数</small></article>
      <article><span>逾期 · 问题 · 待复核</span><strong>{{data.overdue??'—'}} / {{data.issues??'—'}} / {{data.pending??'—'}}</strong></article>
      <article><span>采购异常</span><strong>{{data.materialAlerts??'—'}}</strong><small>物料台账的异常行</small></article>
    </div>
    <details class="smart-area-details" :open="risk"><summary>查看 {{rows.length}} 个{{risk?'异常':''}}区域的版本与状态</summary>
    <div class="smart-table"><table>
      <thead><tr><th>楼栋、立面与区域</th><th>现行发布 / 已复核进度</th><th>计划 / 实际任务</th><th>逾期</th><th>问题</th><th>待复核</th><th>采购异常</th></tr></thead>
      <tbody><tr v-for="row in rows" :key="row.code" :class="{'smart-row-current':row.code===selected}">
        <td><button type="button" class="dash-text-button" @click="emit('area',row.code)">{{row.name}} · {{row.code}}</button>
          <small>{{[row.building,row.facade].filter(Boolean).join('／')}}</small></td>
        <td><button v-for="item in row.releases" :key="item.id" type="button" class="dash-text-button"
          @click="emit('area',row.code,item.id)">{{item.title}} V{{item.version}} · {{item.progress===null?'暂无复核':item.progress+'%'}}</button>
          <span v-if="!row.releases.length">暂无有效发布</span></td>
        <td>{{row.scheduled?row.due+' / '+row.completed:'—'}}</td><td>{{row.overdue??'—'}}</td><td>{{row.issues??'—'}}</td>
        <td>{{row.pending??'—'}}</td><td>{{row.materialAlerts??'—'}}</td>
      </tr></tbody></table><p v-if="!rows.length" class="dash-muted">当前筛选无区域。</p></div>
    </details>
  </section>
</template>
