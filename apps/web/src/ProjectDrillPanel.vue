<script setup lang="ts">
import { computed,nextTick,ref,watch } from 'vue';
import { useRoute } from 'vue-router';
import { drillGroups,useProjectDrill,type DrillGroup } from './project-drill';
const props=defineProps<{project:string;area?:string;group:DrillGroup}>();
const route=useRoute();
const {drill,problem}=useProjectDrill(computed(()=>props.project));
const area=ref(''),kind=ref(''),text=ref(''),page=ref(1);
const root=ref<HTMLElement>();
const choices=computed(()=>[...new Set(drill.value?.records.filter(row=>row.group===props.group).map(row=>row.area)??[])]);
const groupRows=computed(()=>drill.value?.records.filter(row=>row.group===props.group)??[]);
const kinds=computed(()=>[...new Set(groupRows.value.map(row=>row.kind))]);
const matching=computed(()=>{
  const query=text.value.trim().toLowerCase();
  return groupRows.value.filter(row=>(!area.value||row.area===area.value)&&(!kind.value||row.kind===kind.value)
    && (!query||[row.title,row.id,row.kind,row.state,row.detail].some(value=>value.toLowerCase().includes(query))));
});
const pageCount=computed(()=>Math.max(1,Math.ceil(matching.value.length/12)));
const rows=computed(()=>matching.value.slice((page.value-1)*12,page.value*12));
watch([()=>props.area,choices],([value,list])=>{if(value&&list.includes(value))area.value=value;else if(!list.includes(area.value))area.value='';},{immediate:true});
watch([area,kind,text,()=>props.group],()=>{page.value=1;});
watch(()=>props.group,()=>{kind.value='';});
watch([root,()=>route.hash],async([element,hash])=>{if(element&&hash==='#project-drill'){await nextTick();element.scrollIntoView({block:'start'});}});
const areaName=(code:string)=>drill.value?.areas.find(row=>row.area===code)?.name??code;
</script>
<template>
  <div v-if="groupRows.length || problem" class="drill-module">
    <section id="project-drill" ref="root" class="panel drill-ledger" :aria-label="drillGroups[group].title+'演练'">
      <header><div><h2>{{drillGroups[group].title}} · 项目演练</h2><p>白云机场三期扩建项目 · 地块十四</p></div><span class="drill-flag">演练数据</span></header>
      <p class="drill-context">下表用于演示项目流程。正式业务单据和库存采用上方台账。</p>
      <div class="drill-filters">
        <label>区域<select v-model="area"><option value="">全部区域</option><option v-for="code in choices" :key="code" :value="code">{{areaName(code)}}</option></select></label>
        <label>记录类型<select v-model="kind"><option value="">全部类型</option><option v-for="name in kinds" :key="name">{{name}}</option></select></label>
        <label>搜索<input v-model="text" type="search" placeholder="名称、单号或状态"></label>
      </div>
      <p v-if="problem" role="alert">{{problem}}</p>
      <div v-else class="table-scroll">
        <table><thead><tr><th>记录</th><th>区域</th><th>状态</th><th>数量</th><th>日期</th><th>业务关联</th></tr></thead>
          <tbody><tr v-for="row in rows" :key="row.id"><td><strong>{{row.title}}</strong><small>{{row.id}} · {{row.kind}}</small></td><td>{{areaName(row.area)}}</td>
            <td><span class="drill-state">{{row.state}}</span></td><td>{{row.amount===undefined?'—':row.amount+' '+row.unit}}</td><td>{{row.day}}</td><td>{{row.detail}}</td>
          </tr></tbody>
        </table>
        <p v-if="!rows.length">当前筛选无演练记录。</p>
      </div>
      <footer><span>共 {{matching.length}} 条 · {{page}} / {{pageCount}} 页</span><button type="button" class="button compact" :disabled="page<=1" @click="page--">上一页</button><button type="button" class="button compact" :disabled="page>=pageCount" @click="page++">下一页</button></footer>
    </section>
  </div>
</template>
<style scoped>
.drill-module{width:min(100%,1510px);padding:0 24px 28px;margin-inline:auto;min-width:0}
.drill-ledger{scroll-margin-top:104px}.drill-ledger header,.drill-filters,.drill-ledger footer{display:flex;align-items:end;gap:12px;flex-wrap:wrap;padding:12px 16px}
.drill-ledger header{justify-content:space-between;border-bottom:1px solid var(--line,#dbe4ee)}
.drill-ledger h2,.drill-ledger header p{margin:0}.drill-ledger h2{font-size:1rem}.drill-ledger header p,.drill-context{color:var(--muted,#60758c);font-size:.84rem}.drill-context{margin:10px 16px 0}
.drill-flag{display:inline-block;padding:3px 8px;background:#e7f2fe;color:#234e78;border-radius:6px;font-size:.75rem}
.drill-filters label{display:grid;gap:4px;min-width:135px}.drill-filters input,.drill-filters select{min-width:0;min-height:32px;padding:4px 8px;border:1px solid #aabbce;border-radius:6px;background:var(--paper,#fff);color:inherit}
.drill-ledger td{overflow-wrap:anywhere}.drill-ledger td small{display:block;opacity:.75}.drill-ledger td:nth-child(1){min-width:150px}
.drill-state{font-size:.77rem;white-space:nowrap;border-radius:5px;padding:3px 7px;background:#edf4fc;color:#254f73}.drill-ledger footer{justify-content:flex-end}
@media(max-width:650px){.drill-module{padding-inline:10px}.drill-filters label{flex:1 1 120px}}
</style>
