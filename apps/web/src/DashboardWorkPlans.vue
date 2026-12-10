<script setup lang="ts">
import { computed,ref,watch } from 'vue';
import { write,siteWrite } from './api';
import { account,permitted,fieldMode } from './session';
import type { DashboardTask } from './construction-dashboard';
import { quantityAt,reportDay,type WorkPackage } from './smart-dashboard';
import DashboardTrend from './DashboardTrend.vue';
import SubmissionDialog from './SubmissionDialog.vue';

const props=defineProps<{project:string;area:string;release:string;current:boolean;day:string;today:string;work:WorkPackage[];tasks:DashboardTask[]}>();
const emit=defineEmits<{changed:[];day:[value:string]}>();
const resource=computed(()=>'smart-dashboard/'+encodeURIComponent(props.project)+'/areas/'+encodeURIComponent(props.area)+'/work-plans');
const workIds=computed(()=>new Set(props.work.map(row=>row.taskId)));
const choices=computed(()=>props.tasks.filter(task=>!workIds.value.has(task.id)
  && (account.value?.admin||account.value?.id===task.creatorId||account.value?.id===task.assigneeId)));
const canPlan=computed(()=>props.current && permitted('site.write',props.project,props.area,'construction/tasks',true));
const canReport=computed(()=>props.current && permitted('site.write',props.project,props.area,'construction/progress',true));
const groups=computed(()=>[...new Set(props.work.map(row=>JSON.stringify([row.workStep,row.unit])))]);
const group=ref('');
const grouped=computed(()=>props.work.filter(row=>JSON.stringify([row.workStep,row.unit])===(group.value||groups.value[0])));
const visible=computed(()=>grouped.value.filter(row=>reportDay(row.createdAt)<=props.day));
const totals=computed(()=>visible.value.reduce((result,row)=>{
  const value=quantityAt(row,props.day);
  return {total:result.total+Number(row.total),planned:result.planned+value.planned,actual:result.actual+value.actual};
},{total:0,planned:0,actual:0}));
const timeline=computed(()=>[...new Set([props.day,...visible.value.flatMap(row=>[
  ...row.plan.filter(item=>item.day<=props.day).map(item=>item.day),
  ...row.reports.flatMap(item=>[item.workDate.slice(0,10),...(item.workApprovedAt?[reportDay(item.workApprovedAt)]:[])]).filter(day=>day<=props.day),
])])].sort().slice(-9));
const series=computed(()=>[
  {name:'累计计划',color:'#84baff',values:timeline.value.map(date=>visible.value.reduce((n,p)=>n+quantityAt(p,date).planned,0))},
  {name:'已复核实际',color:'#4eddc2',values:timeline.value.map(date=>visible.value.reduce((n,p)=>n+quantityAt(p,date).actual,0))},
]);
const format=(value:number)=>Number(value.toFixed(6)).toLocaleString('zh-CN',{maximumFractionDigits:6});
const kind=ref<'plan'|'report'|''>('');
const active=ref<WorkPackage>();
const taskId=ref(''),step=ref(''),unit=ref('m²'),total=ref('');
const milestones=ref<{day:string;quantity:string}[]>([]);
const workDate=ref(''),amount=ref(''),memo=ref(''),files=ref<File[]>([]);
const busy=ref(false),error=ref('');
const latestId=ref('');
const canAttach=computed(()=>fieldMode('site.evidence',props.project,props.area)==='edit');
const noteMode=computed(()=>fieldMode('site.progressNote',props.project,props.area));
watch(()=>props.release,()=>{kind.value='';group.value='';latestId.value='';});
function newPlan(){
  error.value='';taskId.value=choices.value[0]?.id??'';step.value='';unit.value='m²';total.value='';
  milestones.value=[{day:choices.value[0]?.dueDate?.slice(0,10)??props.today,quantity:''}];kind.value='plan';
}
function newReport(row:WorkPackage){
  active.value=row;error.value='';amount.value='';workDate.value=props.today;memo.value='';files.value=[];kind.value='report';
}
const recordRoute=(record:string)=>({path:'/modules/construction/activity',query:{project:props.project,area:props.area,release:props.release,record}});
async function save(){
  if(busy.value)return;
  const path=resource.value,release=props.release;
  busy.value=true;error.value='';
  try {
    if(kind.value==='plan'){
      await write(path,'POST',{taskId:taskId.value,workStep:step.value,unit:unit.value,total:total.value,plan:milestones.value});
    } else if(active.value) {
      const result=await siteWrite<{id:string}>(path+'/'+active.value.id+'/reports','POST',{workDate:workDate.value,quantity:amount.value,note:memo.value},files.value);
      if(props.release===release)latestId.value=result.id;
    }
    if(props.release===release){kind.value='';emit('changed');}
  }catch(problem){if(props.release===release)error.value=(problem as Error).message;}
  finally{busy.value=false;}
}
</script>
<template>
  <section class="dash-card smart-work" aria-label="施工工程量与趋势">
    <header><div><h2>工程量计划与实际</h2><p>按同工序、同单位比较。已审核通过的报量进入累计实际。</p></div>
      <button v-if="canPlan" type="button" class="dash-button" :disabled="!choices.length" @click="newPlan">登记工作包</button>
    </header>
    <p v-if="latestId" class="smart-callout">工程量已送审。 <RouterLink :to="recordRoute(latestId)">查看施工记录与复核 ↗</RouterLink></p>
    <template v-if="groups.length">
      <label class="smart-inline-control">工序与单位<select v-model="group"><option value="">默认工序</option>
        <option v-for="key in groups" :key="key" :value="key">{{JSON.parse(key).join(' · ')}}</option></select></label>
      <div v-if="visible.length" class="smart-work-grid">
        <div><p class="smart-quantity"><strong>{{format(totals.planned)}} / {{format(totals.actual)}} {{visible[0].unit}}</strong>
          <span>计划 / 已复核实际 · 基线总量 {{format(totals.total)}} {{visible[0].unit}}</span></p>
          <DashboardTrend :labels="timeline.map(date=>date.slice(5))" :series="series" :unit="visible[0].unit" @choose="emit('day',timeline[$event])" />
        </div>
        <ul class="dash-records">
          <li v-for="row in visible" :key="row.id">
            <strong>{{row.task.title}}</strong><small>{{row.task.serialNo}} · {{format(quantityAt(row,day).actual)}} / {{row.total}} {{row.unit}} · {{quantityAt(row,day).pending}} 条待复核</small>
            <button v-if="canReport" class="dash-text-button" type="button" @click="newReport(row)">登记实际工程量</button>
            <RouterLink v-for="item in row.reports.slice(-2)" :key="item.id" :to="recordRoute(item.id)">查看报量 {{item.serialNo}} ↗</RouterLink>
          </li>
        </ul>
      </div>
      <p v-else class="dash-muted">截至统计日暂无该工序的基线。</p>
    </template>
    <p v-else class="dash-muted">暂无工程量基线。先分派施工任务，再登记工作包及累计计划节点。</p>
    <SubmissionDialog :open="Boolean(kind)" :title="kind==='plan'?'登记施工工作包':'登记实际工程量'" :project="project" :area="area" :busy="busy" :error="error" @close="kind=''">
      <form class="record-form" @submit.prevent="save">
        <div v-if="kind==='plan'" class="form-fields">
          <label>施工任务<select v-model="taskId" required><option v-for="task in choices" :key="task.id" :value="task.id">{{task.title}}</option></select></label>
          <label>工序<input v-model.trim="step" required maxlength="80" placeholder="例如 幕墙面板安装"></label>
          <label>计量单位<input v-model.trim="unit" required maxlength="80"></label>
          <label>基线总工程量<input v-model.trim="total" inputmode="decimal" required></label>
          <fieldset class="smart-form-full"><legend>累计计划节点</legend>
            <div v-for="(item,index) in milestones" :key="index" class="smart-form-row">
              <label>计划日期<input v-model="item.day" type="date" required></label>
              <label>累计计划量<input v-model.trim="item.quantity" inputmode="decimal" required></label>
              <button v-if="milestones.length>1" class="button compact" type="button" @click="milestones.splice(index,1)">移除</button>
            </div>
            <button type="button" class="button compact" :disabled="milestones.length>=60" @click="milestones.push({day:'',quantity:''})">添加计划节点</button>
          </fieldset>
        </div>
        <div v-else-if="active" class="form-fields">
          <p class="smart-form-full">{{active.task.title}} · {{active.workStep}} · 单位 {{active.unit}}</p>
          <label>施工日期<input v-model="workDate" type="date" :max="today" required></label>
          <label>本次完成量<input v-model.trim="amount" inputmode="decimal" required></label>
          <label v-if="noteMode==='edit'">说明<textarea v-model.trim="memo" maxlength="800"></textarea></label>
          <label v-if="canAttach">现场附件<input type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf" @change="files=Array.from(($event.target as HTMLInputElement).files??[])"></label>
        </div>
        <button type="submit" class="button primary" :disabled="busy">{{kind==='plan'?'保存基线':'提交复核'}}</button>
      </form>
    </SubmissionDialog>
  </section>
</template>
