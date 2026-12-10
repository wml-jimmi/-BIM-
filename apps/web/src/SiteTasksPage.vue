<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { read, write } from './api';
import { reflectWorkspaceScope, useDesignScope } from './design';
import { account, permitted } from './session';
import { dateKey } from './construction-dashboard';
import { dayQuery } from './smart-dashboard';
import DesignScopeBar from './DesignScopeBar.vue';
import DocumentContext from './DocumentContext.vue';
import ModuleHeader from './ModuleHeader.vue';
import RecordDialog from './RecordDialog.vue';
import SiteReleaseScope from './SiteReleaseScope.vue';
import SubmissionDialog from './SubmissionDialog.vue';

type Release={id:string;serialNo?:string;title:string;version:number;status:string;drawingName?:string;models?:{modelVersion:{id:string;name:string;modelCode:string;version:number}}[]};
type Task={id:string;serialNo?:string;title:string;requirements:string;dueDate?:string;assigneeId:string;assignee:string;creatorId:string;creator:string;status:string;release:Release;updatedAt:string;completedAt?:string|null};
const labels:Record<string,string>={OPEN:'待开始',IN_PROGRESS:'进行中',DONE:'已完成'};
const route=useRoute(), router=useRouter();
const {project,area,projects,areas,changeProject,changeArea,isScopeLoading,scopeError}=useDesignScope();
const scope=computed(()=>({project:project.value,area:area.value}));
const path=computed(()=>project.value&&area.value?'construction-tasks/'+encodeURIComponent(project.value)+'/areas/'+encodeURIComponent(area.value):'');
const canWrite=computed(()=>permitted('site.write',project.value,area.value,'construction/tasks',true));
const data=ref<{tasks:Task[];releases:Release[];people:{id:string;name:string;username:string}[]}>();
const revision=ref(0), filter=ref(''), state=ref(''), releaseId=ref('');
const title=ref(''), requirements=ref(''), dueDate=ref(''), assigneeId=ref('');
const open=ref(false), busy=ref(false), loading=ref(false), error=ref(''), formError=ref('');
const linkedRelease=computed(()=>route.query.project===project.value&&route.query.area===area.value?route.query.release:undefined);
const overdueOnly=ref(route.query.overdue==='1');
const deadline=computed(()=>dayQuery(route.query.day)||dateKey(new Date()));
function isLate(item:Task) {
  const by=deadline.value;
  return Boolean(item.dueDate && item.dueDate.slice(0,10)<by && (item.status!=='DONE'||dateKey(item.completedAt??item.updatedAt)>by));
}
const rows=computed(()=> (data.value?.tasks??[]).filter(t=>(!linkedRelease.value || t.release.id===linkedRelease.value) &&
  (!overdueOnly.value || isLate(t)) && (!state.value || t.status===state.value)&&
  (!filter.value.trim() || [t.title,t.serialNo,t.assignee].join(' ').toLocaleLowerCase().includes(filter.value.trim().toLocaleLowerCase()))));
const task=computed(()=>data.value?.tasks.find(t=>t.id===route.query.record));
const release=computed(()=>data.value?.releases.find(item=>item.id===releaseId.value));
const mayAdvance=computed(()=>task.value && canWrite.value && (account.value?.admin || [task.value.assigneeId,task.value.creatorId].includes(account.value?.id??'')));
watch(path,()=>{data.value=undefined; open.value=false;});
watch([path,revision],async ([url],_,clean)=>{
  const controller=new AbortController();clean(()=>controller.abort());error.value='';loading.value=Boolean(url);
  if(!url)return;
  try {
    const result=await read<NonNullable<typeof data.value>>(url,controller.signal);
    if(controller.signal.aborted)return;
    data.value=result;
    releaseId.value=result.releases.find(item=>item.id===releaseId.value)?.id
      ??result.releases.find(item=>item.id===route.query.release)?.id??result.releases[0]?.id??'';
  }catch(problem){if(!controller.signal.aborted)error.value=(problem as Error).message;}
  finally{if(!controller.signal.aborted)loading.value=false;}
},{immediate:true});
function select(id?:string){void router.replace({query:{...route.query,...scope.value,record:id}});}
function begin(){title.value='';requirements.value='';dueDate.value='';assigneeId.value='';formError.value='';open.value=true;}
async function save(){
  if(busy.value)return;
  busy.value=true;formError.value='';
  try{
    const result=await write<Task>(path.value,'POST',{title:title.value,requirements:requirements.value,dueDate:dueDate.value,assigneeId:assigneeId.value,releaseId:releaseId.value});
    open.value=false;revision.value++;select(result.id);
  }catch(problem){formError.value=(problem as Error).message;}
  finally{busy.value=false;}
}
async function advance(){
  if(!task.value || busy.value)return;
  busy.value=true;formError.value='';
  try {
    await write(path.value+'/'+task.value.id,'PATCH',{status:task.value.status==='OPEN'?'IN_PROGRESS':'DONE'});
    revision.value++;
  }catch(problem){formError.value=(problem as Error).message;}
  finally{busy.value=false;}
}
</script>
<template>
  <main class="main"><div class="content">
    <ModuleHeader module="construction" title="施工任务" description="分派现场工作，跟踪负责人和完成状态。" :project="project" :area="area">
      <RouterLink v-if="permitted('site.read',project,area,'construction/model')" class="button compact" :to="{path:'/modules/construction/project-cockpit',query:{...scope,release:release?.id}}">项目数字驾驶舱</RouterLink>
      <button v-if="canWrite" class="button primary compact" :disabled="!release || loading" @click="begin">分派施工任务</button>
    </ModuleHeader>
    <DesignScopeBar :projects="projects" :areas="areas" :project="project" :area="area" :busy="busy || isScopeLoading" @project="changeProject" @area="changeArea" />
    <SiteReleaseScope v-if="!loading && !isScopeLoading" :project="project" :area="area" :release="task?.release ?? release" />
    <p v-if="scopeError || error" class="notice" role="alert">{{scopeError || error}}</p>
    <p v-else-if="isScopeLoading || loading" class="notice" role="status">正在读取施工任务…</p>
    <section v-else class="panel">
      <div class="panel-heading"><h2>施工任务</h2><div class="actions">
        <button v-if="overdueOnly" type="button" class="button compact" @click="overdueOnly=false">清除逾期筛选</button>
        <input v-model="filter" type="search" aria-label="搜索施工任务" placeholder="流水号、任务或负责人">
        <select v-model="state" aria-label="任务状态"><option value="">全部状态</option><option v-for="(label,key) in labels" :key="key" :value="key">{{label}}</option></select>
      </div></div>
      <div v-if="rows.length" class="table-scroll"><table role="table" class="phone-records"><thead role="rowgroup"><tr role="row"><th role="columnheader">任务 / 流水号</th><th role="columnheader">负责人</th><th role="columnheader">引用发布成果</th><th role="columnheader">计划日期</th><th role="columnheader">状态</th><th role="columnheader">操作</th></tr></thead><tbody role="rowgroup">
        <tr role="row" v-for="item in rows" :key="item.id"><td role="cell"><strong>{{item.title}}</strong><small>{{item.serialNo}}</small></td><td role="cell" data-phone-label="负责人">{{item.assignee}}</td><td role="cell" data-phone-label="引用发布成果">{{item.release.title}} V{{item.release.version}}{{item.release.status==='SUPERSEDED'?' · 历史版':''}}</td>
          <td role="cell" data-phone-label="计划日期">{{item.dueDate?.slice(0,10)??'—'}}</td><td role="cell" data-phone-label="状态"><span class="state">{{labels[item.status]}}</span></td><td role="cell"><button class="button compact" @click="select(item.id)">查看详情</button></td></tr>
      </tbody></table></div><p v-else class="empty">当前列表暂无施工任务。</p>
    </section>
    <SubmissionDialog :open="open" title="分派施工任务" :project="project" :area="area" :busy="busy" :error="formError" @close="open=false">
      <form class="record-form" @submit.prevent="save"><div class="form-fields">
        <label>发布成果<select v-model="releaseId" required><option v-for="item in data?.releases" :key="item.id" :value="item.id">{{item.title}} V{{item.version}}</option></select></label>
        <label>任务名称<input v-model.trim="title" required maxlength="80"></label>
        <label>负责人
          <select v-model="assigneeId" required :disabled="loading || !data?.people.length">
            <option value="" disabled>{{ loading?'正在核查施工人员':data?.people.length?'请选择施工人员':'暂无可分派人员' }}</option>
            <option v-for="person in data?.people" :key="person.id" :value="person.id">{{person.name}} · {{person.username}}</option>
          </select>
        </label>
        <div v-if="!loading && !data?.people.length" class="dispatch-hint notice" role="status">
          <p>当前项目和区域没有可办理施工任务的启用账号。整个项目的施工授权也可用于此区域。</p>
          <div class="actions">
            <RouterLink v-if="account?.admin" class="button compact" target="_blank" rel="noopener" :to="{path:'/modules/system/access',query:{project,area,role:'SITE'}}">查看施工员授权</RouterLink>
            <button type="button" class="button compact" @click="revision++">刷新人员名单</button>
          </div>
        </div>
        <label>计划完成日期<input v-model="dueDate" type="date"></label>
        <label>任务要求<textarea v-model.trim="requirements" required maxlength="1200" rows="3"></textarea></label>
      </div><button class="button primary" :disabled="busy || loading || !data?.people.length">保存并分派</button></form>
    </SubmissionDialog>
    <RecordDialog :open="Boolean(task)" title="施工任务详情" @close="!busy && select()">
      <div v-if="task" class="record-detail"><DocumentContext :project="project" :area="area" :serial="task.serialNo"/>
        <h3>{{task.title}}</h3><p>发起人 {{task.creator}} · 负责人 {{task.assignee}} · {{labels[task.status]}}</p>
        <p>计划完成 {{task.dueDate?.slice(0,10)??'未设置'}}</p><p>{{task.requirements}}</p>
        <SiteReleaseScope :project="project" :area="area" :release="task.release"/>
        <RouterLink v-if="permitted('site.read',project,area,'construction/model')" class="button compact" :to="{path:'/modules/construction/project-cockpit',query:{...scope,release:task.release.id,task:task.id}}">查看任务构件</RouterLink>
        <p v-if="formError" role="alert" class="notice">{{formError}}</p>
        <button v-if="mayAdvance && task.status!=='DONE'" class="button primary" :disabled="busy" @click="advance">{{task.status==='OPEN'?'开始施工':'确认完成'}}</button>
      </div>
    </RecordDialog>
  </div></main>
</template>

<style scoped>
.dispatch-hint { grid-column:1/-1; }
.dispatch-hint p { margin:0 0 8px; }
</style>
