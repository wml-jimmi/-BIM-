<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { read, upload, write } from './api';
import { account, canWorkDesignTask, fieldMode, permitted, showPage } from './session';
import { approvalIssueText, nextApproval, type Approval, type SubmissionReadiness } from './approval';
import { designStatus, taskState, useDesignScope, type DesignAttachment, type DesignModel, type DesignPerson, type DesignSubmission, type DesignTask, type ReleaseRequest } from './design';
import ModuleHeader from './ModuleHeader.vue';
import DesignScopeBar from './DesignScopeBar.vue';
import DesignFilesInput from './DesignFilesInput.vue';
import DesignVersionFacts from './DesignVersionFacts.vue';
import SubmissionDialog from './SubmissionDialog.vue';
import RecordDialog from './RecordDialog.vue';
import DocumentContext from './DocumentContext.vue';
import BimTakeoffResults from './BimTakeoffResults.vue';
import type { PublishedTakeoff, TakeoffOptions } from './bim-workbench';
import './design.css';

const props=defineProps<{pageKey:string}>();
const route=useRoute();
const router=useRouter();
const page=computed(()=>props.pageKey==='release'?'release':props.pageKey==='submission'?'submission':'tasks');
const headings={tasks:'设计任务与进度',submission:'设计成果与提交',release:'成果发布与归档'};
const descriptions={tasks:'按项目和区域分派设计任务，核对交付要求和进度。',submission:'选定任务和 BIM 版本，附上图纸及资料后发起送审。',release:'对已通过的设计成果发起独立发布审批，回查生效版和历史归档。'};
const {projects,areas,project,area,isScopeLoading,scopeError,modelsPath,designPath,changeProject,changeArea,loadScope}=useDesignScope();
const scope=computed(()=>({project:project.value,area:area.value}));

const tasks=ref<DesignTask[]>([]);
const models=ref<DesignModel[]>([]);
const assignees=ref<DesignPerson[]>([]);
const loading=ref(false);
const loadError=ref('');
const candidateError=ref('');
const busy=ref(false);
const formError=ref('');
const saved=ref('');
const reload=ref(0);
const keyword=ref('');
const status=ref('');
const dialog=ref<''|'task'|'assign'|'submit'|'release'>('');
const entryDrawer=computed(()=>dialog.value==='task' || dialog.value==='submit');
const entryTitle=computed(()=>dialog.value==='task'?'新建设计任务':dialog.value==='assign'?'调整设计任务负责人':dialog.value==='release'?'发起发布申请':'提交设计成果');
const primaryAction=computed(()=>dialog.value==='task'?'保存并分派':dialog.value==='assign'?'保存负责人':dialog.value==='submit'?'确认送审':'提交发布申请');
const emptyTask=()=>({code:'',title:'',assigneeId:'',scope:'',requirements:'',dueDate:'',deliverableRequirements:''});
const taskDraft=ref(emptyTask());
const taskDetail=ref<DesignTask>();
const detailError=ref('');
const activeTaskId=ref('');
const selectedVersion=ref('');
const title=ref('');
const note=ref('');
const assigneeId=ref('');
const selectedModels=ref<string[]>([]);
const modelChecks=ref<Record<string,'checking'|'confirmed'|'pending'|'unavailable'>>({});
const drawing=ref<File>();
const attachments=ref<File[]>([]);
const approvalPlan=ref<SubmissionReadiness>();
const planLoading=ref(false);
const planError=ref('');
const snapshotId=ref('');
const snapshot=ref<PublishedTakeoff[]>();
const snapshotError=ref('');

const canWrite=computed(()=>permitted('design.write',project.value,area.value,'workflow/tasks',true));
const canWriteSubmission=computed(()=>permitted('design.write',project.value,area.value,'workflow/submission',true) || canWorkDesignTask(project.value,area.value));
const canPublish=computed(()=>permitted('design.publish',project.value,area.value,'workflow/release',true));
const assigneeMode=computed(()=>fieldMode('design.assignee',project.value,area.value));
const drawingMode=computed(()=>canWorkDesignTask(project.value,area.value) && !permitted('design.write',project.value,area.value,'workflow/submission',true) ? 'edit' : fieldMode('design.drawing',project.value,area.value));
const canAssign=computed(()=>canWrite.value && assigneeMode.value==='edit');
const versions=computed(()=>tasks.value.flatMap(task=>task.submissions.map(version=>({task,version}))));
const activeTask=computed(()=>tasks.value.find(row=>row.id===activeTaskId.value));
const shownTask=computed(()=>taskDetail.value ?? tasks.value.find(row=>row.id===route.query.task));
const shownVersion=computed(()=>versions.value.find(({version})=>version.id===route.query.release));
const requestRows=computed(()=>versions.value.flatMap(({task,version})=>(version.releaseRequests??[]).map(request=>({task,version,request}))));
const releaseSelection=computed(()=>versions.value.find(({version})=>version.id===selectedVersion.value));
const latestPublished=computed(()=>{
  const task=releaseSelection.value?.task;
  if (!task) return undefined;
  return task.submissions.find(row=>row.status==='PUBLISHED')
    ?? versions.value.find(({version})=>version.id===task.baseReleaseId && version.status==='PUBLISHED')?.version;
});
const requestDetail=computed(()=>requestRows.value.find(({request})=>request.id===route.query.request));
const submittable=computed(()=>tasks.value.filter(task=>task.canSubmit ?? legacySubmit(task)));
const formBlocked=computed(()=>busy.value || dialog.value==='task' && !assignees.value.length
  || dialog.value==='submit' && (!activeTask.value || !selectedModels.value.length || planLoading.value || approvalPlan.value?.ready===false)
  || dialog.value==='release' && (!releaseSelection.value || planLoading.value || approvalPlan.value?.ready!==true));
const releaseCandidates=computed(()=>versions.value.filter(({task,version})=>version.status==='APPROVED'
  && (version.canRequestRelease ?? (canPublish.value || canWriteSubmission.value && task.assigneeId===account.value?.id))
  && !version.releaseRequests?.some(row=>row.status==='PENDING')));
const stateOptions=computed(()=>page.value==='tasks'?[...new Set(tasks.value.map(taskState))]
  : page.value==='submission'?[...new Set(versions.value.map(({version})=>designStatus[version.status]))]
    : ['待发布审批','发布审批中','已生效','已驳回','已拒绝','历史归档']);
const term=computed(()=>keyword.value.trim().toLocaleLowerCase());
const match=(state:string,...fields:(string|undefined|null)[])=>(!status.value || state===status.value)
  && (!term.value || fields.some(value=>value?.toLocaleLowerCase().includes(term.value)));
const filteredTasks=computed(()=>tasks.value.filter(row=>match(taskState(row),row.title,row.code,row.serialNo,row.assignee)));
const filteredSubmissions=computed(()=>versions.value.filter(({task,version})=>match(designStatus[version.status],version.title,version.serialNo,task.title,task.serialNo)));
const releaseArchive=computed(()=>versions.value.filter(({task,version})=>['APPROVED','PUBLISHED','SUPERSEDED'].includes(version.status)
  && match(archiveState(version),version.title,version.serialNo,task.title)));
const releaseRequests=computed(()=>requestRows.value.filter(({task,version,request})=>match(releaseState(request.status),request.title,request.serialNo,task.title,version.title)));
const eventNames={SUBMITTED:'送审',REJECTED:'驳回',DENIED:'拒绝',APPROVED:'设计成果审核通过',PUBLISHED:'发布生效'};

function legacySubmit(task:DesignTask) {
  return canWriteSubmission.value && (!task.submissions[0] || ['REJECTED','DENIED','PUBLISHED','SUPERSEDED'].includes(task.submissions[0].status));
}
function approvalLink(id:string) { return {name:'approval-detail',params:{id}}; }
function workflowLink(destination:string,query:Record<string,string>={}) {
  return {path:'/modules/workflow/'+destination,query:{...scope.value,...query}};
}
function displayTime(value?:string|null) {
  return value ? new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'short'}).format(new Date(value)) : '—';
}
function updatedAt(version:DesignSubmission) {
  return [version.updatedAt,version.approval?.updatedAt,version.events.at(-1)?.createdAt,version.submittedAt]
    .filter((value):value is string=>Boolean(value)).sort().at(-1);
}
function releaseState(value:string) {
  const states:Record<string,string>={PENDING:'发布审批中',APPROVED:'已生效',PUBLISHED:'已生效',REJECTED:'已驳回',DENIED:'已拒绝'};
  return states[value] ?? value;
}
function archiveState(value:DesignSubmission) {
  if (value.status==='SUPERSEDED') return '历史归档';
  if (value.status==='PUBLISHED') return '已生效';
  return value.releaseRequests?.some(row=>row.status==='PENDING')?'发布审批中':'待发布审批';
}
function holder(item?:Approval) {
  if (!item || item.status!=='PENDING') return '—';
  return nextApproval(item) || '待处理';
}
function fileUrl(path:string,file:DesignAttachment) { return file.href || '/api/v1/'+designPath.value+path+'/attachments/'+encodeURIComponent(file.key); }
function formData(fields:Record<string,string>,files:File[]) {
  const data=new FormData();
  for (const [key,value] of Object.entries(fields)) data.set(key,value);
  for (const file of files) data.append('attachments',file);
  return data;
}
function moveQuery(query:Record<string,string|undefined>) {
  return router.replace({query:{...route.query,...query}});
}
function clearFields() {
  title.value='';
  note.value='';
  selectedModels.value=[];
  modelChecks.value={};
  drawing.value=undefined;
  attachments.value=[];
  formError.value='';
}
function closeForm() {
  if (busy.value) return;
  dialog.value='';
  clearFields();
  if (route.query.mode) void moveQuery({mode:undefined});
}
function closeDetail() {
  snapshotId.value='';
  void moveQuery({task:undefined,release:undefined,request:undefined});
}
function beginTask() {
  clearFields();
  taskDraft.value=emptyTask();
  dialog.value='task';
}
function beginAssignment(item:DesignTask) {
  clearFields();
  activeTaskId.value=item.id;
  assigneeId.value=item.assigneeId ?? '';
  dialog.value='assign';
}
function changeTask(id:string) {
  activeTaskId.value=id;
  title.value=activeTask.value?.submissions[0]?.title ?? activeTask.value?.title ?? '';
  formError.value='';
}
function beginSubmission(id?:string) {
  clearFields();
  changeTask(submittable.value.find(row=>row.id===id)?.id ?? (submittable.value.length===1?submittable.value[0].id:''));
  const requested=Array.isArray(route.query.model)?route.query.model:[route.query.model];
  selectedModels.value=models.value.filter(row=>requested.includes(row.id)).map(row=>row.id);
  dialog.value='submit';
}
function changeRelease(id:string) {
  selectedVersion.value=id;
  title.value=releaseSelection.value?.version.title ?? '';
  formError.value='';
}
function beginRelease(id?:string) {
  clearFields();
  changeRelease(releaseCandidates.value.find(row=>row.version.id===id)?.version.id ?? (releaseCandidates.value.length===1?releaseCandidates.value[0].version.id:''));
  dialog.value='release';
}
function showEntryDialog() {
  if (route.query.mode!=='submit' || loading.value || !designPath.value || dialog.value) return;
  if (page.value==='tasks' && canAssign.value) beginTask();
  if (page.value==='submission' && canWriteSubmission.value) beginSubmission(typeof route.query.task==='string'?route.query.task:undefined);
  if (page.value==='release' && (canPublish.value || canWriteSubmission.value)) beginRelease(typeof route.query.release==='string'?route.query.release:undefined);
}

watch([designPath,page,reload],async([path,current],_,cleanup)=>{
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  loadError.value='';
  candidateError.value='';
  loading.value=Boolean(path);
  tasks.value=[];
  models.value=[];
  assignees.value=[];
  if (!path) return;
  try {
    const [items,bim,candidates]=await Promise.all([
      read<DesignTask[]>(path+'/tasks',controller.signal),
      current==='submission' && canWriteSubmission.value ? read<DesignModel[]>(modelsPath.value,controller.signal) : [],
      current==='tasks' && canAssign.value ? read<DesignPerson[]>(path+'/assignees',controller.signal).catch(cause=>{
        if (!controller.signal.aborted) candidateError.value=(cause as Error).message;
        return [];
      }) : [],
    ]);
    if (controller.signal.aborted) return;
    tasks.value=items;
    models.value=bim;
    assignees.value=candidates;
  } catch(cause) {
    if (!controller.signal.aborted) loadError.value=(cause as Error).message;
  } finally {
    if (!controller.signal.aborted) { loading.value=false; showEntryDialog(); }
  }
},{immediate:true});
watch(page,()=>{
  keyword.value='';
  status.value='';
  if (!busy.value) dialog.value='';
});
watch(()=>route.query.mode,showEntryDialog);
watch([designPath,page,()=>route.query.task,dialog,reload],async([path,current,id,form],_,cleanup)=>{
  taskDetail.value=undefined;
  detailError.value='';
  if (!path || current!=='tasks' || typeof id!=='string' || form) return;
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  try {
    const item=await read<DesignTask>(path+'/tasks/'+encodeURIComponent(id),controller.signal);
    if (!controller.signal.aborted) taskDetail.value=item;
  } catch(cause) {
    if (!controller.signal.aborted) detailError.value=(cause as Error).message;
  }
});
watch([designPath,dialog,drawing,selectedVersion],async([path,form,pdf,selected],_,cleanup)=>{
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  approvalPlan.value=undefined;
  planError.value='';
  planLoading.value=Boolean(path && (form==='submit' || form==='release' && selected));
  if (!planLoading.value) return;
  try {
    const target=form==='release'?'/release-readiness/'+encodeURIComponent(selected):'/approval-readiness?drawing='+(pdf?'1':'0');
    const plan=await read<SubmissionReadiness>(path+target,controller.signal);
    if (!controller.signal.aborted) approvalPlan.value=plan;
  } catch(cause) {
    if (!controller.signal.aborted) planError.value=(cause as Error).message;
  } finally { if (!controller.signal.aborted) planLoading.value=false; }
});
watch([modelsPath,()=>selectedModels.value.join(',')],async([path,chosen],_,cleanup)=>{
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  if (!path || !chosen) return;
  const ids=chosen.split(',').filter(id=>!['confirmed','pending'].includes(modelChecks.value[id]));
  for (const id of ids) modelChecks.value[id]='checking';
  await Promise.all(ids.map(async id=>{
    try {
      const result=await read<TakeoffOptions>(path+'/'+id+'/takeoff',controller.signal);
      if (!controller.signal.aborted) modelChecks.value[id]=result.confirmed?.confirmedAt?'confirmed':'pending';
    } catch {
      if (!controller.signal.aborted) modelChecks.value[id]='unavailable';
    }
  }));
});
watch([snapshotId,designPath],async([id,path],_,cleanup)=>{
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  snapshot.value=undefined;
  snapshotError.value='';
  if (!id || !path) return;
  try {
    const rows=await read<PublishedTakeoff[]>(path+'/submissions/'+id+'/bim-takeoff',controller.signal);
    if (!controller.signal.aborted) snapshot.value=rows;
  } catch(cause) {
    if (!controller.signal.aborted) snapshotError.value=(cause as Error).message;
  }
});

async function saveForm() {
  if (busy.value || !designPath.value) return;
  const form=dialog.value;
  const path=designPath.value;
  busy.value=true;
  formError.value='';
  saved.value='';
  try {
    if (form==='task') {
      const created=await upload<DesignTask>(path+'/tasks',formData(taskDraft.value,attachments.value));
      await moveQuery({task:created.id,mode:undefined});
      saved.value='任务已分派，负责人可在「我的审批」中查看。';
    } else if (form==='assign' && activeTask.value) {
      await write(path+'/tasks/'+activeTask.value.id+'/assignment','PATCH',{assigneeId:assigneeId.value});
      saved.value='负责人已更新。';
    } else if (form==='submit' && activeTask.value && selectedModels.value.length) {
      const chosen=models.value.filter(model=>selectedModels.value.includes(model.id));
      if (new Set(chosen.map(model=>model.modelCode)).size!==chosen.length) {
        formError.value='每个 BIM 模型编码请选择一个版本。';
        return;
      }
      const body=formData({title:title.value,note:note.value,modelIds:JSON.stringify(selectedModels.value)},attachments.value);
      if (drawing.value) body.set('file',drawing.value);
      const created=await upload<DesignSubmission>(path+'/tasks/'+activeTask.value.id+'/submissions',body);
      await moveQuery({release:created.id,task:undefined,mode:undefined});
      saved.value='成果 V'+created.version+' 已送审。'+(nextApproval(created.approval)?' 当前办理 · '+nextApproval(created.approval):'');
    } else if (form==='release' && releaseSelection.value) {
      const {task,version}=releaseSelection.value;
      const created=await upload<ReleaseRequest>(path+'/tasks/'+task.id+'/submissions/'+version.id+'/release-requests',
        formData({title:title.value,note:note.value},attachments.value));
      await moveQuery({release:undefined,request:created.id,mode:undefined});
      saved.value='已发起发布申请。'+(nextApproval(created.approval)?' 当前办理 · '+nextApproval(created.approval):'');
    } else return;
    dialog.value='';
    clearFields();
    reload.value++;
  } catch(cause) { formError.value=(cause as Error).message; }
  finally { busy.value=false; }
}
</script>


<template>
  <main class="main"><div class="content workflow-content">
    <ModuleHeader module="workflow" :title="headings[page]" :description="descriptions[page]" :project="project" :area="area" submit>
      <button v-if="page==='tasks' && designPath && canAssign" class="button primary compact" :disabled="busy || loading" @click="beginTask">新建设计任务</button>
      <button v-if="page==='submission' && designPath && canWriteSubmission" class="button primary compact" :disabled="busy || loading" @click="beginSubmission()">提交设计成果</button>
      <button v-if="page==='release' && designPath && (canPublish || canWriteSubmission)" class="button primary compact" :disabled="busy || loading" @click="beginRelease()">发起发布申请</button>
    </ModuleHeader>
    <DesignScopeBar toolbar :projects="projects" :areas="areas" :project="project" :area="area" :busy="busy || isScopeLoading" @project="changeProject" @area="changeArea">
      <label>状态<select v-model="status"><option value="">全部状态</option><option v-for="entry in stateOptions" :key="entry">{{ entry }}</option></select></label>
      <label>关键字<input v-model="keyword" class="workflow-search" type="search" placeholder="名称或流水号"></label>
    </DesignScopeBar>
    <p v-if="saved" class="saved" role="status">{{ saved }}</p>
    <p v-if="scopeError || loadError" class="notice" role="alert">{{ scopeError || loadError }} <button @click="scopeError ? loadScope() : reload++">重试</button></p>
    <p v-else-if="loading || isScopeLoading" class="notice" role="status">正在读取{{ headings[page] }}…</p>
    <p v-else-if="!designPath" class="notice">请先选择已有区域的项目。 <RouterLink to="/projects">前往项目与区域</RouterLink></p>
    <template v-else>
      <section v-if="page==='tasks'" class="panel">
        <div class="panel-heading"><h2>设计任务</h2><span class="muted">{{ filteredTasks.length }} 条记录</span></div>
        <p v-if="!filteredTasks.length" class="empty">当前筛选下暂无任务。</p>
        <div v-else class="table-scroll"><table role="table" class="phone-records"><thead role="rowgroup"><tr role="row"><th role="columnheader">任务 / 流水号</th><th role="columnheader" v-if="assigneeMode!=='hidden'">负责人</th><th role="columnheader">到期日期</th><th role="columnheader">状态</th><th role="columnheader">操作</th></tr></thead>
          <tbody role="rowgroup"><tr role="row" v-for="item in filteredTasks" :key="item.id">
            <td role="cell"><strong>{{ item.title }}</strong><small class="workflow-sub document-serial">{{ item.serialNo ?? item.code }}</small></td>
            <td role="cell" data-phone-label="负责人" v-if="assigneeMode!=='hidden'">{{ item.assignee || '待分派' }}</td><td role="cell" data-phone-label="到期日期">{{ item.dueDate?.slice(0,10) || '—' }}</td>
            <td role="cell" data-phone-label="状态"><span class="state workflow-status" :class="{pending:item.assignmentPending,approved:!item.assignmentPending && item.submissions[0]?.status==='APPROVED',published:item.submissions[0]?.status==='PUBLISHED'}">{{ taskState(item) }}</span></td>
            <td role="cell"><RouterLink class="button compact" :to="workflowLink('tasks',{task:item.id})">查看任务</RouterLink></td>
          </tr></tbody></table></div>
      </section>
      <section v-if="page==='submission'" class="panel">
        <div class="panel-heading"><h2>成果提交记录</h2><span class="muted">{{ filteredSubmissions.length }} 条记录</span></div>
        <p v-if="!filteredSubmissions.length" class="empty">当前筛选下暂无成果提交记录。</p>
        <div v-else class="table-scroll"><table role="table" class="phone-records"><thead role="rowgroup"><tr role="row"><th role="columnheader">成果 / 流水号</th><th role="columnheader">任务</th><th role="columnheader">状态</th><th role="columnheader">当前处理人</th><th role="columnheader">更新时间</th><th role="columnheader">操作</th></tr></thead>
          <tbody role="rowgroup"><tr role="row" v-for="{task,version} in filteredSubmissions" :key="version.id">
            <td role="cell"><strong>{{ version.title }} · V{{ version.version }}</strong><small class="workflow-sub document-serial">{{ version.serialNo }}</small></td>
            <td role="cell" data-phone-label="所属任务">{{ task.title }}</td><td role="cell" data-phone-label="状态"><span class="state workflow-status" :class="{pending:version.status==='IN_REVIEW' || version.status==='APPROVED',published:version.status==='PUBLISHED',rejected:['REJECTED','DENIED'].includes(version.status)}">{{ designStatus[version.status] }}</span></td>
            <td role="cell" data-phone-label="当前处理人">{{ holder(version.approval) }}</td><td role="cell" data-phone-label="更新时间">{{ displayTime(updatedAt(version)) }}</td>
            <td role="cell"><div class="actions"><RouterLink class="button compact" :to="workflowLink('submission',{release:version.id})">查看详情</RouterLink>
              <RouterLink v-if="releaseCandidates.some(item=>item.version.id===version.id)" class="button primary compact" :to="workflowLink('release',{release:version.id,mode:'submit'})">去发布</RouterLink></div></td>
          </tr></tbody></table></div>
      </section>
      <template v-if="page==='release'">
        <section class="panel"><div class="panel-heading"><h2>发布申请</h2><span class="muted">{{ releaseRequests.length }} 条记录</span></div>
          <p v-if="!releaseRequests.length" class="empty">当前筛选下暂无发布申请。</p>
          <div v-else class="table-scroll"><table role="table" class="phone-records"><thead role="rowgroup"><tr role="row"><th role="columnheader">申请 / 流水号</th><th role="columnheader">拟发布成果</th><th role="columnheader">发布审批</th><th role="columnheader">当前处理人</th><th role="columnheader">操作</th></tr></thead>
            <tbody role="rowgroup"><tr role="row" v-for="{version,request} in releaseRequests" :key="request.id">
              <td role="cell"><strong>{{ request.title }}</strong><small class="workflow-sub document-serial">{{ request.serialNo }}</small></td><td role="cell" data-phone-label="拟发布成果">{{ version.title }} · V{{ version.version }}</td>
              <td role="cell" data-phone-label="发布审批"><span class="state workflow-status" :class="{pending:request.status==='PENDING',published:request.status==='APPROVED',rejected:['REJECTED','DENIED'].includes(request.status)}">{{ releaseState(request.status) }}</span></td>
              <td role="cell" data-phone-label="当前处理人">{{ holder(request.approval) }}</td><td role="cell"><RouterLink class="button compact" :to="workflowLink('release',{request:request.id})">查看申请</RouterLink></td>
            </tr></tbody></table></div>
        </section>
        <section class="panel"><div class="panel-heading"><h2>成果归档</h2><span class="muted">{{ releaseArchive.length }} 个版本</span></div>
          <p v-if="!releaseArchive.length" class="empty">当前筛选下暂无待发布或已发布成果。</p>
          <div v-else class="table-scroll"><table role="table" class="phone-records"><thead role="rowgroup"><tr role="row"><th role="columnheader">成果 / 流水号</th><th role="columnheader">所属任务</th><th role="columnheader">状态</th><th role="columnheader">操作</th></tr></thead>
            <tbody role="rowgroup"><tr role="row" v-for="{task,version} in releaseArchive" :key="version.id">
              <td role="cell"><strong>{{ version.title }} · V{{ version.version }}</strong><small class="workflow-sub document-serial">{{ version.serialNo }}</small></td><td role="cell" data-phone-label="所属任务">{{ task.title }}</td>
              <td role="cell" data-phone-label="状态"><span class="state workflow-status" :class="{published:version.status==='PUBLISHED',pending:version.status==='APPROVED',superseded:version.status==='SUPERSEDED'}">{{ archiveState(version) }}</span></td>
              <td role="cell"><div class="actions"><RouterLink class="button compact" :to="workflowLink('release',{release:version.id})">查看版本</RouterLink>
                <button v-if="releaseCandidates.some(row=>row.version.id===version.id)" type="button" class="button compact" @click="beginRelease(version.id)">发起发布申请</button></div></td>
            </tr></tbody></table></div>
        </section>
      </template>
    </template>

    <RecordDialog :open="page==='tasks' && typeof route.query.task==='string' && !dialog" title="设计任务详情" @close="closeDetail">
      <div class="workflow-detail">
        <p v-if="detailError" class="notice" role="alert">{{ detailError }}</p>
        <p v-else-if="!shownTask" class="muted">正在读取设计任务…</p>
        <template v-else>
          <div class="workflow-title"><h3>{{ shownTask.title }}</h3><span class="state">{{ taskState(shownTask) }}</span></div>
          <DocumentContext :project="project" :area="area" :serial="shownTask.serialNo ?? shownTask.code"/>
          <dl class="workflow-fields">
            <div v-if="assigneeMode!=='hidden'"><dt>负责人</dt><dd>{{ shownTask.assignee || '待分派' }}</dd></div>
            <div><dt>分派人</dt><dd>{{ shownTask.assignedByName ?? shownTask.createdByName ?? '—' }}</dd></div>
            <div><dt>分派日期</dt><dd>{{ displayTime(shownTask.assignedAt) }}</dd></div>
            <div><dt>到期日期</dt><dd>{{ shownTask.dueDate?.slice(0,10) || '—' }}</dd></div>
            <div><dt>设计范围</dt><dd>{{ shownTask.scope || '—' }}</dd></div>
            <div><dt>任务要求</dt><dd>{{ shownTask.requirements || '—' }}</dd></div>
            <div><dt>交付要求</dt><dd>{{ shownTask.deliverableRequirements || '—' }}</dd></div>
            <div><dt>参考附件</dt><dd><template v-if="shownTask.attachments?.length">
              <a v-for="file in shownTask.attachments" :key="file.key" class="workflow-sub section-link" :href="fileUrl('/tasks/'+shownTask.id,file)">{{ file.name }}</a>
            </template><span v-else>—</span></dd></div>
          </dl>
          <section v-if="shownTask.revisionIssues?.length" class="workflow-history">
            <h4>来源现场问题</h4><ul><li v-for="issue in shownTask.revisionIssues" :key="issue.id">
              <RouterLink v-if="showPage('construction','issues',project,area)" :to="{path:'/modules/construction/issues',query:{...scope,issue:issue.id}}">{{ issue.title }}</RouterLink>
              <span v-else>{{ issue.title }}</span><span v-if="issue.serialNo" class="muted">{{ issue.serialNo }}</span>
            </li></ul>
          </section>
          <section v-if="shownTask.submissions.length" class="workflow-history">
            <h4>成果与送审记录</h4><ul><li v-for="item in shownTask.submissions" :key="item.id">
              <RouterLink :to="workflowLink('submission',{release:item.id})">{{ item.title }} · V{{ item.version }}</RouterLink>
              <span class="muted">{{ designStatus[item.status] }}</span>
            </li></ul>
          </section>
          <div class="actions">
            <RouterLink v-if="shownTask.canSubmit ?? legacySubmit(shownTask)" class="button primary compact" :to="workflowLink('submission',{task:shownTask.id,mode:'submit'})">{{ ['REJECTED','DENIED'].includes(shownTask.submissions[0]?.status ?? '') ? '修改并重新送审' : '进入成果提交' }}</RouterLink>
            <button v-if="canAssign && assignees.length" class="button compact" @click="beginAssignment(shownTask)">调整负责人</button>
            <RouterLink v-if="route.query.fromInbox==='1'" class="button compact" :to="{name:'approvals',query:{restore:'1'}}">返回我的审批</RouterLink>
          </div>
        </template>
      </div>
    </RecordDialog>
    <RecordDialog :open="page!=='tasks' && Boolean(shownVersion) && !dialog" title="设计成果版本" @close="closeDetail">
      <div v-if="shownVersion" class="workflow-detail">
        <DocumentContext :project="project" :area="area" :serial="shownVersion.version.serialNo"/>
        <p>所属任务 {{ shownVersion.task.title }}</p>
        <DesignVersionFacts :version="shownVersion.version" :design-path="designPath"/>
        <div v-if="shownVersion.version.attachments?.length" class="workflow-files"><strong>成果附件</strong>
          <a v-for="file in shownVersion.version.attachments" :key="file.key" class="section-link" :href="fileUrl('/submissions/'+shownVersion.version.id,file)">{{ file.name }}</a>
        </div>
        <section v-if="shownVersion.version.events.length" class="workflow-history">
          <h4>历史记录</h4><ol><li v-for="event in shownVersion.version.events" :key="event.id">
            <strong>{{ eventNames[event.action] }}</strong> · {{ displayTime(event.createdAt) }} <span v-if="event.note">{{ event.note }}</span>
          </li></ol>
        </section>
        <div class="actions">
          <RouterLink v-if="shownVersion.version.approval" class="button compact" :to="approvalLink(shownVersion.version.approval.id)">查看设计成果审批</RouterLink>
          <RouterLink v-if="shownVersion.version.status==='APPROVED' && page!=='release' && showPage('workflow','release',project,area)" class="button compact" :to="workflowLink('release',{release:shownVersion.version.id})">进入发布归档</RouterLink>
          <template v-if="['PUBLISHED','SUPERSEDED'].includes(shownVersion.version.status)">
            <button class="button compact" :aria-expanded="snapshotId===shownVersion.version.id" @click="snapshotId=snapshotId?'':shownVersion.version.id">查看算量归档</button>
            <RouterLink v-if="showPage('construction','model',project,area)" class="button compact" :to="{path:'/modules/construction/model',query:{...scope,release:shownVersion.version.id}}">查看施工模型</RouterLink>
            <RouterLink v-if="showPage('materials','overview',project,area)" class="button compact" :to="{path:'/modules/materials/overview',query:{...scope,release:shownVersion.version.id}}">核对发布版物料</RouterLink>
          </template>
        </div>
        <section v-if="snapshotId===shownVersion.version.id" class="workflow-history">
          <p v-if="snapshotError" role="alert">{{ snapshotError }}</p><p v-else-if="!snapshot">正在读取发布版算量…</p><p v-else-if="!snapshot.length">这版成果暂无已确认的 BIM 算量。</p>
          <div v-for="row in snapshot" :key="row.id"><h4>{{ row.name }} · V{{ row.version }}</h4><BimTakeoffResults :result="row.estimate"/></div>
        </section>
      </div>
    </RecordDialog>
    <RecordDialog :open="page==='release' && Boolean(requestDetail) && !dialog" title="发布申请详情" @close="closeDetail">
      <div v-if="requestDetail" class="workflow-detail">
        <div class="workflow-title"><h3>{{ requestDetail.request.title }}</h3><span class="state">{{ releaseState(requestDetail.request.status) }}</span></div>
        <DocumentContext :project="project" :area="area" :serial="requestDetail.request.serialNo"/>
        <p>{{ requestDetail.request.note || '未填写发布说明' }}</p>
        <div v-if="requestDetail.request.attachments?.length" class="workflow-files"><strong>发布附件</strong>
          <a v-for="file in requestDetail.request.attachments" :key="file.key" class="section-link" :href="fileUrl('/release-requests/'+requestDetail.request.id,file)">{{ file.name }}</a>
        </div>
        <div class="workflow-compare"><article><h4>申请时生效版本</h4><DesignVersionFacts :version="requestDetail.task.submissions.find(row=>row.id===requestDetail?.request.priorRelease?.id) ?? requestDetail.request.priorRelease ?? undefined" :design-path="designPath"/></article>
          <article><h4>申请发布版本</h4><DesignVersionFacts :version="requestDetail.version" :design-path="designPath"/></article></div>
        <RouterLink v-if="requestDetail.request.approval" class="button compact" :to="approvalLink(requestDetail.request.approval.id)">查看发布审批</RouterLink>
      </div>
    </RecordDialog>
    
<SubmissionDialog :open="Boolean(dialog)" :title="entryTitle" :placement="entryDrawer?'right':undefined" :project="project" :area="area" :busy="busy" @close="closeForm">
  <form id="workflow-entry-form" class="record-form" :class="{'workflow-entry':entryDrawer}" @submit.prevent="saveForm">
    <fieldset class="design-fieldset" :disabled="busy">
      <template v-if="dialog==='task'">
        <section class="entry-section" aria-labelledby="task-basics">
          <h3 id="task-basics">任务信息</h3>
          <div class="entry-grid">
            <label><span>任务名称 <b class="required-mark" aria-hidden="true">*</b></span>
              <input v-model.trim="taskDraft.title" maxlength="80" placeholder="例如 东立面幕墙节点深化" required>
            </label>
            <label><span>负责人 <b class="required-mark" aria-hidden="true">*</b></span>
              <select v-model="taskDraft.assigneeId" aria-label="负责人" required :disabled="!assignees.length">
                <option value="" disabled>{{ assignees.length?'请选择任务负责人':'当前区域暂无可选负责人' }}</option>
                <option v-for="person in assignees" :key="person.id" :value="person.id">{{ person.roleName || person.name }}{{ person.roleName && !person.roleName.includes(person.name) ? ' · '+person.username : '' }}</option>
              </select>
            </label>
            <p v-if="!assignees.length" class="entry-message entry-wide">{{ candidateError || '请先在用户管理启用至少一个工作账号。' }}</p>
            <label><span>到期日期 <small>选填</small></span><input v-model="taskDraft.dueDate" type="date"></label>
            <label><span>已有任务编码 <small>选填</small></span>
              <input v-model.trim="taskDraft.code" maxlength="40" placeholder="留空时使用系统流水号">
            </label>
            <label class="entry-wide"><span>设计范围 <b class="required-mark" aria-hidden="true">*</b></span>
              <input v-model.trim="taskDraft.scope" maxlength="500" placeholder="填写楼栋、立面、楼层或设计界面" required>
            </label>
          </div>
        </section>
        <section class="entry-section" aria-labelledby="task-requirements">
          <h3 id="task-requirements">设计与交付要求</h3>
          <div class="entry-grid">
            <label><span>任务要求 <b class="required-mark" aria-hidden="true">*</b></span>
              <textarea v-model.trim="taskDraft.requirements" rows="3" maxlength="1500" placeholder="填写需完成的设计内容和重点" required></textarea>
            </label>
            <label><span>交付要求 <b class="required-mark" aria-hidden="true">*</b></span>
              <textarea v-model.trim="taskDraft.deliverableRequirements" rows="3" maxlength="1200" placeholder="填写需提交的模型、图纸或清单" required></textarea>
            </label>
          </div>
          <DesignFilesInput :key="dialog" label="参考附件（选填）" :files="attachments" @change="attachments=$event"/>
        </section>
      </template>
      <template v-if="dialog==='assign'">
        <label>负责人<select v-model="assigneeId" aria-label="负责人" required><option value="" disabled>请选择负责人</option><option v-for="person in assignees" :key="person.id" :value="person.id">{{ person.roleName || person.name }}{{ person.roleName && !person.roleName.includes(person.name) ? ' · '+person.username : '' }}</option></select></label>
      </template>
      <template v-if="dialog==='submit'">
        <section class="entry-section" aria-labelledby="submission-basics">
          <h3 id="submission-basics">成果信息</h3>
          <div class="entry-grid">
            <label><span>所属设计任务 <b class="required-mark" aria-hidden="true">*</b></span>
              <select :value="activeTaskId" aria-label="所属设计任务" required :disabled="!submittable.length" @change="changeTask(($event.target as HTMLSelectElement).value)">
                <option value="" disabled>{{ submittable.length?'请选择任务':'暂无可送审任务' }}</option>
                <option v-for="item in submittable" :key="item.id" :value="item.id">{{ item.title }} · {{ item.serialNo ?? item.code }}</option>
              </select>
            </label>
            <label><span>成果名称 <b class="required-mark" aria-hidden="true">*</b></span>
              <input v-model.trim="title" maxlength="80" placeholder="填写本次送审成果名称" required>
            </label>
            <p v-if="!submittable.length" class="entry-message entry-wide">可送审任务须由当前账号负责，且处于可提交状态。已审核通过的成果可从列表进入发布。</p>
          </div>
        </section>
        <section class="entry-section" aria-labelledby="submission-models">
          <h3 id="submission-models">引用的 BIM 版本 <b class="required-mark" aria-hidden="true">*</b></h3>
          <div v-if="models.length" class="entry-model-list">
            <label v-for="model in models" :key="model.id" class="entry-model" :class="{checked:selectedModels.includes(model.id)}">
              <input v-model="selectedModels" :value="model.id" type="checkbox">
              <span class="entry-model-name"><strong>{{ model.name }}</strong><small>{{ model.modelCode }} · V{{ model.version }}</small></span>
              <small v-if="modelChecks[model.id]" class="state" :class="{published:modelChecks[model.id]==='confirmed',pending:modelChecks[model.id]==='pending'}">
                {{ {checking:'核查算量中',confirmed:'算量已确认',pending:'算量待确认',unavailable:'算量状态不可读取'}[modelChecks[model.id]] }}
              </small>
            </label>
          </div>
          <p v-else class="entry-message">此区域暂无可引用的 BIM 版本。</p>
        </section>
        <section class="entry-section" aria-labelledby="submission-files">
          <h3 id="submission-files">图纸、附件与说明</h3>
          <div class="entry-grid">
            <label v-if="drawingMode==='edit'"><span>图纸 PDF <small>选填</small></span>
              <input type="file" accept=".pdf,application/pdf" @change="drawing=($event.target as HTMLInputElement).files?.[0]">
            </label>
            <DesignFilesInput v-if="drawingMode==='edit'" :key="dialog" label="其他成果文件（选填）" :files="attachments" @change="attachments=$event"/>
            <label class="entry-wide"><span>提交说明 <small>选填</small></span>
              <textarea v-model.trim="note" rows="3" maxlength="500" placeholder="填写本次变更及需要审核人关注的内容"></textarea>
            </label>
          </div>
        </section>
        <section class="entry-section" aria-labelledby="submission-check">
          <div class="entry-section-heading"><h3 id="submission-check">设计审批预检</h3>
            <span v-if="approvalPlan && !planLoading && !planError" class="state" :class="{published:approvalPlan.ready,pending:!approvalPlan.ready}">
              {{ approvalPlan.ready?'已匹配审批人':'待完善' }}
            </span>
          </div>
          <p v-if="planLoading" class="entry-message" role="status">正在核查可办理人员…</p>
          <p v-else-if="planError" class="entry-message" role="alert">{{ planError }}</p>
          <template v-else-if="approvalPlan">
            <p v-if="approvalPlan.startAllowed===false" class="entry-message">当前身份不在表单发起范围内。</p>
            <ul class="entry-checks"><li v-for="(node,index) in approvalPlan.nodes" :key="index">
              <strong>{{ node.name }}</strong>
              <span :class="{missing:node.reason}">{{ node.reason ? approvalIssueText(node.reason,node.direct) : node.candidateCount+' 名可办理人员' }}</span>
            </li></ul>
          </template>
          <RouterLink v-if="account?.admin && (planError || approvalPlan && !approvalPlan.ready)" class="button compact"
            :to="{path:'/modules/system/config',query:{...scope,kind:'DESIGN',submitter:account.id,from:'submission',task:activeTaskId,model:selectedModels}}">配置当前区域的审批</RouterLink>
        </section>
      </template>
      <section v-if="dialog==='release'" class="publication-editor">
        <div class="publication-fields">
        <label>拟发布的设计成果<select :value="selectedVersion" aria-label="拟发布的设计成果" required @change="changeRelease(($event.target as HTMLSelectElement).value)">
          <option value="" disabled>选择已通过设计审批的成果</option><option v-for="{task,version} in releaseCandidates" :key="version.id" :value="version.id">{{ task.title }} · {{ version.title }} V{{ version.version }}</option>
        </select></label>
        <label>发布申请名称<input v-model.trim="title" maxlength="80" required></label>
        <label class="publication-wide">发布说明（选填）<textarea v-model.trim="note" rows="3" maxlength="500" placeholder="填写发布范围或需要施工、物料岗位留意的事项"></textarea></label>
        <div class="publication-wide"><DesignFilesInput :key="dialog" label="发布附件（选填）" :files="attachments" @change="attachments=$event"/></div>
        </div>
        <div v-if="releaseSelection" class="workflow-compare"><article><h4>当前生效版本</h4><DesignVersionFacts :version="latestPublished" :design-path="designPath"/></article>
          <article><h4>拟发布版本</h4><DesignVersionFacts :version="releaseSelection.version" :design-path="designPath"/></article></div>
        <p v-if="releaseSelection" class="muted">发布申请通过后，施工与物料切换到新版本。审批期间继续使用当前生效版。</p>
        <p v-else-if="!releaseCandidates.length" class="notice">这里会显示已通过设计审批且可发起发布的成果。</p>
        <section v-if="releaseSelection" class="publication-readiness" aria-label="发布审批检查">
          <div class="publication-check-head"><strong>发布审批检查</strong><span v-if="approvalPlan" class="state" :class="{published:approvalPlan.ready,pending:!approvalPlan.ready}">{{approvalPlan.ready?'可提交':'待完善'}}</span></div>
          <p v-if="planLoading" class="muted" role="status">正在核查当前区域、发起人和审批人…</p>
          <p v-else-if="planError" class="form-message" role="alert">{{planError}}</p>
          <template v-else-if="approvalPlan">
            <p v-if="approvalPlan.startAllowed===false" class="form-message">该账号不符合发布审批流程的发起规则。</p>
            <ul><li v-for="node in approvalPlan.nodes" :key="node.name">
              <b>{{node.name}}</b> · {{node.roleName || (node.roles??[node.role]).join('、')}} · {{node.reason?approvalIssueText(node.reason,node.direct):node.candidateCount+' 位合规候选'}}
            </li></ul>
          </template>
          <div v-if="account?.admin" class="actions">
            <RouterLink class="button compact" :to="{path:'/modules/system/config',query:{...scope,kind:'PUBLISH',submitter:account?.id,from:'release',release:selectedVersion}}">查看成果发布审批配置</RouterLink>
          </div>
        </section>
      </section>
      <p v-if="formError" class="form-message" role="alert">{{ formError }}</p>
      <div v-if="!entryDrawer" class="actions">
        <button type="submit" class="button primary" :disabled="formBlocked">{{ primaryAction }}</button>
        <button type="button" class="button" @click="closeForm">取消</button>
      </div>
    </fieldset>
  </form>
  <template v-if="entryDrawer" #footer>
    <button type="button" class="button" :disabled="busy" @click="closeForm">取消</button>
    <button type="submit" form="workflow-entry-form" class="button primary" :disabled="formBlocked">{{ primaryAction }}</button>
  </template>
</SubmissionDialog>

  </div></main>
</template>

<style scoped>
.publication-editor{display:grid;gap:12px}.publication-editor p{margin:0}.publication-fields{display:grid;grid-template-columns:1.25fr 1fr;gap:11px 14px}.publication-fields>label{display:grid;gap:5px;color:var(--ink);font-weight:650}.publication-fields :is(input:not([type=file]),select,textarea){width:100%;min-width:0;background:#fff;border:1px solid var(--line-strong);border-radius:7px;padding:8px 10px;color:var(--ink);font:inherit}.publication-wide{grid-column:1/-1}.publication-readiness{padding:10px 11px;border:1px solid var(--line);border-radius:8px;background:#f7f9ff;display:grid;gap:6px}.publication-readiness ul{margin:0;padding-left:18px}.publication-check-head{display:flex;gap:7px;align-items:center}@media(max-width:620px){.publication-fields{grid-template-columns:1fr}}
.workflow-status::before { content:''; inline-size:6px; block-size:6px; border-radius:50%; background:currentColor; }
.workflow-content > .panel + .panel { margin-top:14px; }
.workflow-search { width:100%; padding:6px 8px; min-height:34px; border:1px solid var(--line-strong); border-radius:7px; color:var(--ink); background:var(--surface); }
.workflow-sub { display:block; }
.workflow-detail { display:grid; gap:12px; padding:15px 22px 24px; }
.workflow-title { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.workflow-fields { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:10px 14px; margin:0; }
.workflow-fields div { min-width:0; }
.workflow-fields dt { color:var(--muted); }
.workflow-fields dd { margin:3px 0 0; white-space:pre-wrap; overflow-wrap:anywhere; }
.workflow-history { padding:10px 12px; border:1px solid var(--line); border-radius:8px; overflow:auto; }
.workflow-history :is(h4,ol,ul) { margin:0; }
.workflow-history :is(ol,ul) { padding-left:18px; margin-top:6px; }
.workflow-history li + li { margin-top:4px; }
.workflow-history .muted { margin-left:8px; }
.workflow-files { display:grid; gap:4px; }
.workflow-compare { display:grid; gap:8px; grid-template-columns:repeat(2,minmax(0,1fr)); }
.workflow-compare article { padding:10px; border:1px solid var(--line); border-radius:8px; background:#f8faff; }
.workflow-compare h4 { margin:0 0 6px; }

.workflow-entry .design-fieldset { display:grid; gap:12px; }
.entry-section { min-width:0; display:grid; gap:13px; padding:15px 16px 16px; border:1px solid var(--line); border-radius:10px; background:var(--surface); }
.entry-section h3 { display:flex; align-items:center; gap:8px; margin:0; font-size:14px; line-height:1.4; color:var(--ink); }
.entry-section h3::before { content:''; width:3px; height:15px; border-radius:999px; background:var(--blue-mid); }
.entry-section-heading { display:flex; justify-content:space-between; align-items:center; gap:10px; }
.entry-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px 15px; align-items:start; }
.entry-wide { grid-column:1/-1; }
.entry-grid > label { min-width:0; display:grid; gap:6px; font-weight:650; }
.entry-grid > label > span > small { font-weight:400; margin-inline-start:4px; color:var(--muted); }
.required-mark { color:var(--danger); font-weight:650; }
.entry-section :is(input:not([type=checkbox]):not([type=file]),select,textarea) {
  width:100%; min-width:0; min-height:38px; padding:7px 9px; border:1px solid var(--line-strong);
  border-radius:7px; background:var(--surface); color:var(--ink); font:inherit; font-weight:400;
}
.entry-section :is(input,textarea)::placeholder { color:var(--muted); opacity:.84; }
.entry-section :is(select,input):disabled { background:#f1f3f8; color:var(--muted); }
.entry-section textarea { resize:vertical; min-height:80px; }
.entry-section :deep(input[type=file]) {
  display:block; width:100%; min-width:0; min-height:38px; padding:4px 6px; border:1px solid var(--line);
  border-radius:7px; background:#f8faff; color:var(--muted); font-size:12px;
}
.entry-section :deep(input[type=file]::file-selector-button) {
  padding:5px 8px; margin-inline-end:8px; border:1px solid var(--line-strong); border-radius:5px;
  background:var(--surface); color:var(--blue); font-weight:650; cursor:pointer;
}
.entry-section .button { justify-self:start; }
.entry-message { margin:0; padding:8px 10px; border-radius:6px; background:#f0f4fc; color:var(--muted); }
.entry-model-list { display:grid; gap:6px; max-height:235px; overflow-y:auto; }
.entry-model { display:flex; align-items:center; gap:10px; min-width:0; padding:9px 11px; border:1px solid var(--line); border-radius:8px; cursor:pointer; }
.entry-model input { flex:none; accent-color:var(--blue); }
.entry-model.checked { border-color:var(--blue-mid); background:#f1f5ff; }
.entry-model-name { display:grid; gap:2px; min-width:0; flex:1; overflow-wrap:anywhere; }
.entry-model-name small { color:var(--muted); }
.entry-model .state { max-width:42%; flex-shrink:1; }
.entry-checks { display:grid; list-style:none; margin:0; padding:0; }
.entry-checks li { display:flex; justify-content:space-between; gap:10px; padding:8px 0; border-top:1px solid var(--line); }
.entry-checks li:first-child { border-top:0; padding-top:0; }
.entry-checks span { color:var(--muted); text-align:right; }
.entry-checks .missing { color:var(--warning); }
@media(max-width:620px) {
  .entry-section { padding:12px; gap:10px; }
  .entry-grid { grid-template-columns:minmax(0,1fr); gap:10px; }
}
@media(max-width:540px){.workflow-fields,.workflow-compare{grid-template-columns:1fr}.workflow-detail{padding-inline:14px}}
</style>

