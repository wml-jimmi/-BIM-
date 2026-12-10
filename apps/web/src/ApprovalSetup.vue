<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { write } from './api';
import { approvalIssueText, decisions, type ApprovalSetupCheck, type ApprovalSetupData, type ApprovalStep,
  type CopyStep, type FlowSettings, type DecisionAction, type FieldMode } from './approval';
import { account, type Role, type User } from './session';
import UiIcon from './UiIcon.vue';
import RecordDialog from './RecordDialog.vue';
import ApprovalPeoplePicker from './ApprovalPeoplePicker.vue';

const props=defineProps<{data:ApprovalSetupData}>();
const emit=defineEmits<{updated:[]}>();
type FlowEdit = {steps:ApprovalStep[];start:NonNullable<FlowSettings['initiator']>;copies:CopyStep[]};
type SavedDraft = {revision:number;area:string;updated:string;flow:FlowEdit};
type Editor = {type:'start'} | {type:'step';index:number;node:ApprovalStep} | {type:'copy';index:number;node:CopyStep} | {type:'publish'};
const route=useRoute();
const requested=route.query.project ?? sessionStorage.getItem('design-project') ?? sessionStorage.getItem('workspace-project');
const projectCode=ref(props.data.projects.find(row=>row.code===requested)?.code ?? props.data.projects[0]?.code ?? '');
const project=computed(()=>props.data.projects.find(row=>row.code===projectCode.value));
const area=ref('');
const kind=ref(props.data.kinds.find(row=>row.key===route.query.kind)?.key ?? 'DESIGN');
const business=computed(()=>props.data.kinds.find(row=>row.key===kind.value));
const template=computed(()=>props.data.templates.find(row=>row.project.code===projectCode.value && row.kind===kind.value));
const steps=ref<ApprovalStep[]>([]);
const start=ref<NonNullable<FlowSettings['initiator']>>({roles:[],accountIds:[]});
const copies=ref<CopyStep[]>([]);
const baseline=ref('');
const submitter=ref(typeof route.query.submitter==='string'?route.query.submitter:'');
const insertAt=ref<number>();
const editor=ref<Editor>();
const draftStart=ref<NonNullable<FlowSettings['initiator']>>({});
const tab=ref<'people'|'actions'|'fields'>('people');
const sampleDrawing=ref(false);
const sampleQty=ref('');
const checking=ref(false);
const saving=ref(false);
const check=ref<ApprovalSetupCheck>();
const checkIssue=ref('');
const error=ref('');
const status=ref('');
const retry=ref(0);
const section=ref<'design'|'base'|'preview'>('design');
const zoom=ref(100);
const editorPane=ref<HTMLElement>();
const paneMessage=ref('');
const past=ref<FlowEdit[]>([]);
const future=ref<FlowEdit[]>([]);
const savedDraft=ref<SavedDraft>();
const confirmPublish=ref(false);
const revision=computed(()=>template.value?.revision ?? 0);
const storageKey=computed(()=>['curtain-approval-draft-v1',account.value?.id,projectCode.value,kind.value].join(':'));
const roles=computed(()=>new Map(props.data.roles.map(role=>[role.code,role])));
const people=computed(()=>props.data.accounts.filter(account=>account.enabled));
const draftNode=computed(()=>editor.value?.type==='step' || editor.value?.type==='copy' ? editor.value.node : undefined);
const approvalDraft=computed(()=>editor.value?.type==='step' ? editor.value.node : undefined);
const actionList=Object.keys(decisions) as DecisionAction[];
const roleName=(code:string)=>roles.value.get(code)?.name ?? code;
const clone = <T,>(value:T):T => JSON.parse(JSON.stringify(value));

function snapshot():FlowEdit {
  return clone({steps:steps.value,start:start.value,copies:copies.value});
}
function formState() { return JSON.stringify(snapshot()); }
function restore(value:FlowEdit) {
  const {steps:nextSteps,start:nextStart,copies:nextCopies}=clone(value);
  steps.value=nextSteps;start.value=nextStart;copies.value=nextCopies;
  closeEditor();insertAt.value=undefined;
}
function remember() {
  past.value=[...past.value.slice(-29),snapshot()];
  future.value=[];
}
function undo() {
  const state=past.value.pop();
  if(!state)return;
  future.value.push(snapshot());
  restore(state);
}
function redo() {
  const state=future.value.pop();
  if(!state)return;
  past.value.push(snapshot());
  restore(state);
}
function readDraft() {
  try {
    const raw=localStorage.getItem(storageKey.value);
    return raw?JSON.parse(raw) as SavedDraft:undefined;
  } catch { return undefined; }
}
function reset(restoreDraft=false) {
  steps.value=clone(template.value?.steps ?? business.value?.steps ?? []);
  start.value=clone(template.value?.settings?.initiator ?? {roles:[],accountIds:[]});
  copies.value=clone(template.value?.settings?.copies ?? []);
  baseline.value=formState();
  past.value=[];future.value=[];savedDraft.value=undefined;
  closeEditor();insertAt.value=undefined;
  if(!restoreDraft)return;
  const stored=readDraft();
  if(!stored || stored.revision!==revision.value)return;
  if(!stored.area || project.value?.areas.some(row=>row.code===stored.area)) {
    area.value=stored.area;
    restore(stored.flow);
    savedDraft.value=stored;
  }
}
function closeEditor() {
  editor.value=undefined;
  paneMessage.value='';
}
function discardDraft() {
  try { localStorage.removeItem(storageKey.value); }
  catch { error.value='当前浏览器无法清除本机草稿。';return; }
  reset();
  error.value='';
  status.value='已恢复启用版本。';
}
function saveDraft() {
  if (editorDirty.value) applyNode();
  const draft:SavedDraft={revision:revision.value,area:area.value,updated:new Date().toISOString(),flow:snapshot()};
  try {
    localStorage.setItem(storageKey.value,JSON.stringify(draft));
    savedDraft.value=draft;
    status.value='草稿已保存到当前浏览器。';
    error.value='';
  } catch { error.value='当前浏览器无法保存草稿。'; }
}
watch(projectCode,()=>{
  area.value=project.value?.areas.find(row=>row.code===route.query.area)?.code
    ?? project.value?.areas.find(row=>row.code===sessionStorage.getItem('design-area:'+projectCode.value))?.code
    ?? project.value?.areas[0]?.code ?? '';
  error.value='';status.value='';
},{immediate:true});
watch(()=>route.query.kind,key=>{
  if(typeof key==='string' && props.data.kinds.some(row=>row.key===key) && key!==kind.value)kind.value=key;
});
watch(kind,()=>{error.value='';status.value='';sampleQty.value='';sampleDrawing.value=false;});
watch([projectCode,kind,revision,()=>account.value?.id],()=>reset(true),{immediate:true});

function eligible(role:Role|undefined) {
  const def=business.value;
  return !!role && !!def && role.permissions.includes(def.permission)
    && (!role.policy || role.policy.approveKinds.includes(def.key) && def.pages.some(page=>role.policy?.readPages.includes(page)));
}
function scoped(person:User, role:string, inArea=area.value) {
  return person.grants.some(grant=>grant.role.code===role && grant.project.code===projectCode.value
    && (!grant.area || grant.area.code===inArea));
}
function candidates(role:string) {
  return people.value.filter(person=>scoped(person,role));
}
function peopleLabel(node:ApprovalStep|CopyStep) {
  return ('roles' in node && node.roles?.length ? node.roles : [node.role]).map(roleName).join('、');
}
function names(node:ApprovalStep|CopyStep) {
  if (node.direct) return people.value.filter(person=>node.accountIds?.includes(person.id)).map(person=>person.name).join('、');
  const scopedRoles='roles' in node && node.roles?.length?node.roles:[node.role];
  const roster=[...new Map(scopedRoles.flatMap(candidates).map(person=>[person.id,person])).values()].filter(person=>!node.accountIds?.length || node.accountIds.includes(person.id));
  return roster.map(person=>person.name).join('、');
}
const hasSelectedAccounts=(node:ApprovalStep|CopyStep)=>Boolean(node.accountIds?.length && node.accountIds.every(id=>people.value.some(person=>person.id===id)));
const stockCondition=computed(()=>['ORDER','RECEIPT','ISSUE','CONSUME','RETURN','OTHER_RECEIPT','COUNT','TRANSFER'].includes(kind.value));
function validLeaf(node:ApprovalStep) {
  return Boolean(node.name.trim() && (node.direct ? hasSelectedAccounts(node) : (node.roles??[node.role]).every(code=>eligible(roles.value.get(code)))));
}
function validNode(node:ApprovalStep) {
  if(!node.name.trim())return false;
  if(node.branches)return node.branches.every(validLeaf);
  if(node.routes)return node.routes.every(row=>row.label.trim() && (row.field==='default' || row.value) && validLeaf(row.step));
  return validLeaf(node);
}
const isGateway=computed(()=>Boolean(approvalDraft.value?.branches || approvalDraft.value?.routes));
const valid=computed(()=>Boolean(business.value && project.value && steps.value.length && steps.value.every(validNode)
  && copies.value.every(node=>node.name.trim() && (node.direct ? hasSelectedAccounts(node) : roles.value.get(node.role)?.permissions.includes(kind.value==='PUBLISH'?'design.read':business.value!.permission.replace('.approve','.read'))))));
const dirty=computed(()=>formState()!==baseline.value);
const editorDirty=computed(()=>{
  const current=editor.value;
  if(current?.type==='start')return JSON.stringify(draftStart.value)!==JSON.stringify(start.value);
  if(current?.type==='step')return JSON.stringify(current.node)!==JSON.stringify(steps.value[current.index]);
  if(current?.type==='copy')return JSON.stringify(current.node)!==JSON.stringify(copies.value[current.index]);
  return false;
});
const draftSynced=computed(()=>savedDraft.value?.area===area.value && JSON.stringify(savedDraft.value?.flow)===formState());
const navigationLocked=computed(()=>editorDirty.value || dirty.value && !draftSynced.value || saving.value);
const draftTime=computed(()=>savedDraft.value && new Date(savedDraft.value.updated).toLocaleString('zh-CN',{dateStyle:'short',timeStyle:'short'}));
const areaName=computed(()=>project.value?.areas.find(row=>row.code===area.value)?.name ?? '整个项目');
const startMatches=computed(()=>{
  const person=people.value.find(row=>row.id===submitter.value);
  if(!person)return true;
  const rule=start.value;
  return (!rule.accountIds?.length || rule.accountIds.includes(person.id))
    && (!rule.roles?.length || rule.roles.some(role=>scoped(person,role)));
});
const readyToPublish=computed(()=>valid.value && dirty.value && !editorDirty.value && !checking.value && !checkIssue.value && !saving.value);
const payload=computed(()=>({
  project:projectCode.value, area:area.value, kind:kind.value, submitterId:submitter.value || undefined,
  revision:template.value?.revision ?? 0, facts:{hasDrawing:sampleDrawing.value,qty:sampleQty.value},
  steps:clone(steps.value), settings:clone({initiator:start.value,copies:copies.value}),
}));
watch(()=>props.data.accounts,()=>retry.value++);
watch([payload,valid,retry],([value,canCheck],_,cleanup)=>{
  let current=true;
  check.value=undefined;checkIssue.value='';checking.value=canCheck;
  const timer=setTimeout(async()=>{
    if (!canCheck) return;
    try { const result=await write<ApprovalSetupCheck>('access/templates/check','POST',value);if(current)check.value=result; }
    catch(cause) { if(current)checkIssue.value=(cause as Error).message; }
    finally { if(current)checking.value=false; }
  },230);
  cleanup(()=>{current=false;clearTimeout(timer);});
},{immediate:true});
const returnLink=computed(()=>route.query.from==='submission'?{
  path:'/modules/workflow/submission',query:{project:route.query.project,area:route.query.area,mode:'submit',task:route.query.task,model:route.query.model},
}:route.query.from==='release'?{path:'/modules/workflow/release',query:{project:route.query.project,area:route.query.area,release:route.query.release,mode:'submit'}}:undefined);
const starterNames=computed(()=>start.value.accountIds?.length
  ? people.value.filter(person=>start.value.accountIds?.includes(person.id)).map(person=>person.name).join('、')
  : start.value.roles?.map(roleName).join('、') || '具有此业务提交权限的账号');
function open(target:Editor) {
  if(editorDirty.value) {paneMessage.value='请先应用或取消右侧节点的修改。';return;}
  paneMessage.value='';
  editor.value=target;
  tab.value='people';
  if (target.type==='start') draftStart.value=clone(start.value);
  if(window.matchMedia('(max-width:700px)').matches){
    void nextTick(()=>editorPane.value?.scrollIntoView({block:'start'}));
  }
}
function newLeaf(name:string):ApprovalStep {return {name,role:'',direct:true,accountIds:[]};}
function addStep(index:number,kind:'approval'|'parallel'|'condition'='approval') {
  if(editorDirty.value) {paneMessage.value='请先应用或取消右侧节点的修改。';return;}
  remember();
  const node=newLeaf(kind==='parallel'?'并行审批':kind==='condition'?'条件分支':'审批节点');
  if(kind==='parallel')node.branches=[newLeaf('分支一审批'),newLeaf('分支二审批')];
  if(kind==='condition')node.routes=[{label:'符合条件',field:'area',value:area.value,step:newLeaf('条件分支审批')},{label:'其他情况',field:'default',step:newLeaf('默认分支审批')}];
  steps.value.splice(index,0,node);
  for(const node of copies.value) if(node.after>index) node.after++;
  insertAt.value=undefined;
  open({type:'step',index,node:clone(steps.value[index])});
}
function addCopy(after:number) {
  if(editorDirty.value) {paneMessage.value='请先应用或取消右侧节点的修改。';return;}
  remember();
  copies.value.push({after,name:'抄送通知',role:'',direct:true,accountIds:[]});
  insertAt.value=undefined;
  const index=copies.value.length-1;
  open({type:'copy',index,node:clone(copies.value[index])});
}
function move(index:number,direction:number) {
  if(editorDirty.value) {paneMessage.value='请先应用或取消右侧节点的修改。';return;}
  closeEditor();remember();
  const [item]=steps.value.splice(index,1);
  steps.value.splice(index+direction,0,item);
  if (steps.value[0].returnTo==='previous') delete steps.value[0].returnTo;
}
function remove() {
  remember();
  if(editor.value?.type==='step' && steps.value.length>1) {
    const index=editor.value.index;
    steps.value.splice(index,1);
    for(const node of copies.value) if(node.after>index) node.after--;
    if(steps.value[0].returnTo==='previous') delete steps.value[0].returnTo;
  }
  if(editor.value?.type==='copy') copies.value.splice(editor.value.index,1);
  closeEditor();
}
function modeFor(key:string) { return draftNode.value?.fields?.[key] ?? 'read'; }
function setMode(key:string,mode:FieldMode) {
  if(draftNode.value) draftNode.value.fields={...draftNode.value.fields,[key]:mode};
}
function actionFor(action:DecisionAction) { return approvalDraft.value?.actions?.[action] ?? decisions[action]; }
function editAction(action:DecisionAction,part:Partial<typeof decisions[DecisionAction]>) {
  if(approvalDraft.value) approvalDraft.value.actions={...approvalDraft.value.actions,[action]:{...actionFor(action),...part}};
}
function applyNode() {
  if(editorDirty.value)remember();
  if (editor.value?.type==='step') steps.value[editor.value.index]=clone(editor.value.node);
  if (editor.value?.type==='copy') copies.value[editor.value.index]=clone(editor.value.node);
  if (editor.value?.type==='start') start.value=clone(draftStart.value);
  closeEditor();
}
function openPreview() {
  if (editorDirty.value) applyNode();
  section.value='preview';
}
function reviewPublication() {
  if (editorDirty.value) applyNode();
  confirmPublish.value=true;
}
function changeZoom(delta:number) {zoom.value=Math.max(60,Math.min(140,zoom.value+delta));}
async function save() {
  if (!readyToPublish.value) return;
  confirmPublish.value=false;
  error.value='';status.value='';saving.value=true;
  try {
    const result=await write<{revision:number;grantsAdded:number;check:ApprovalSetupCheck}>('access/templates','POST',payload.value);
    baseline.value=formState();check.value=result.check;
    past.value=[];future.value=[];savedDraft.value=undefined;
    try { localStorage.removeItem(storageKey.value); } catch { /* Revision checks also prevent stale draft recovery. */ }
    status.value='流程 V'+result.revision+' 已启用'+(result.grantsAdded?'，新增 '+result.grantsAdded+' 条账号授权':'')+'。';
    emit('updated');
  } catch(cause) { error.value=(cause as Error).message; }
  finally { saving.value=false; }
}
</script>

<template>
  <section class="panel approval-designer">
    <div class="designer-header">
      <div class="designer-title"><span class="title-mark"><UiIcon name="flow" :size="22"/></span><div><h2>表单流程设计</h2>
        <p>选择项目和表单，可配置发起、审批、抄送与成果发布。</p></div></div>
      <div class="actions">
        <RouterLink v-if="returnLink" class="button compact" :to="returnLink">{{route.query.from==='release'?'返回发布申请':'返回设计送审'}}</RouterLink>
        <button type="button" class="button compact" :disabled="!project" @click="openPreview"><UiIcon name="eye" :size="14"/> 预览测试</button>
        <button type="button" class="button compact" :disabled="(!dirty && !editorDirty) || saving" @click="saveDraft">保存草稿</button>
        <button type="button" class="button primary compact" :disabled="saving || !editorDirty && !readyToPublish" @click="reviewPublication">{{ saving?'正在发布…':'发布流程' }}</button>
      </div>
    </div>
    <div class="designer-context">
      <div class="designer-controls">
        <label>项目<select v-model="projectCode" :disabled="navigationLocked"><option v-for="row in data.projects" :key="row.code" :value="row.code">{{ row.name }}</option></select></label>
        <label>表单<select v-model="kind" :disabled="navigationLocked"><option v-for="row in data.kinds" :key="row.key" :value="row.key">{{ row.name }}</option></select></label>
        <label>核查范围<select v-model="area" :disabled="saving"><option value="">整个项目</option><option v-for="row in project?.areas" :key="row.code" :value="row.code">{{ row.name }}</option></select></label>
        <div class="version-context"><span>版本与状态</span><strong>{{ template ? '已启用 V'+template.revision : '默认流程' }}</strong>
          <small v-if="dirty">{{ draftSynced?'本机草稿已保存':'有未保存修改' }}</small></div>
      </div>
      <p v-if="editorDirty" class="context-feedback designer-warning" role="status">正在编辑节点。保存草稿和发布流程会一并采用当前设置。</p>
      <p v-else-if="dirty && !valid" class="context-feedback designer-warning" role="status">发布前请补齐节点名称、办理人和分支条件。草稿仍可保存。</p>
      <p v-else-if="status" class="context-feedback designer-ready" role="status">{{ status }}</p>
      <p v-if="error" class="context-feedback designer-warning" role="alert">{{ error }}</p>
    </div>
    <p v-if="project && section!=='preview' && checkIssue" class="context-feedback designer-warning" role="alert">{{ checkIssue }}</p>
    <div v-if="!project" class="empty">请先建立项目。</div>
    <template v-else>
      <div class="designer-workbar">
        <nav class="designer-sections" aria-label="审批配置视图">
          <button type="button" :aria-pressed="section==='base'" @click="section='base'"><UiIcon name="system" :size="15"/> 基础设置</button>
          <button type="button" :aria-pressed="section==='design'" @click="section='design'"><UiIcon name="flow" :size="15"/> 流程设计</button>
          <button type="button" :aria-pressed="section==='preview'" @click="openPreview"><UiIcon name="eye" :size="15"/> 预览测试</button>
        </nav>
        <div v-if="section==='design'" class="actions">
          <button type="button" class="button compact" :disabled="!past.length || editorDirty" @click="undo">撤销</button>
          <button type="button" class="button compact" :disabled="!future.length || editorDirty" @click="redo">重做</button>
          <button v-if="dirty || editorDirty" type="button" class="button compact" :disabled="saving || editorDirty" @click="discardDraft">恢复启用版本</button>
        </div>
      </div>
      <div v-if="section==='design'" class="designer-studio">
        <div class="canvas-pane">
          <div class="canvas-heading"><h3>流程画布</h3><small>{{ steps.length }} 个审批节点 · {{ copies.length }} 个抄送节点</small></div>
          <div class="canvas-viewport">
            <div class="designer-canvas" aria-label="纵向审批流程" :style="{zoom:zoom/100}">
              <button type="button" class="design-node node-start" :class="{selected:editor?.type==='start'}" @click="open({type:'start'})">
                <span class="node-icon"><UiIcon name="projects" :size="19"/></span>
                <span><b>发起申请</b><small>{{ starterNames }}</small></span><UiIcon name="chevron" :size="16"/>
              </button>
              <template v-for="index in Array.from({length:steps.length+1},(_,i)=>i)" :key="index">
                <div class="node-connector">
                  <button type="button" class="node-add" :aria-label="'在位置 '+(index+1)+' 添加节点'" :aria-expanded="insertAt===index" @click="insertAt=insertAt===index?undefined:index">+</button>
                  <div v-if="insertAt===index" class="node-insert-menu">
                    <button class="button compact" type="button" :disabled="steps.length>=8" @click="addStep(index)">审批节点</button>
                    <button class="button compact" type="button" :disabled="steps.length>=8" @click="addStep(index,'parallel')">并行节点</button>
                    <button class="button compact" type="button" :disabled="steps.length>=8" @click="addStep(index,'condition')">条件节点</button>
                    <button class="button compact" type="button" :disabled="copies.length>=16" @click="addCopy(index)">抄送节点</button>
                  </div>
                </div>
                <template v-for="(node, copyIndex) in copies" :key="copyIndex">
                  <div v-if="node.after===index" class="copy-slot">
                    <button type="button" class="design-node node-copy" :class="{selected:editor?.type==='copy' && editor.index===copyIndex}" @click="open({type:'copy',index:copyIndex,node:clone(node)})">
                      <span class="node-icon"><UiIcon name="link" :size="19"/></span>
                      <span><b>{{ node.name }}</b><small>{{ names(node) || (node.direct?'待选接收人':peopleLabel(node)) }}</small></span><UiIcon name="chevron" :size="16"/>
                    </button>
                    <span class="node-line" aria-hidden="true"></span>
                  </div>
                </template>
                <div v-if="steps[index]" class="approval-node-row">
                  <button type="button" class="design-node node-approve" :class="{selected:editor?.type==='step' && editor.index===index}" @click="open({type:'step',index,node:clone(steps[index])})">
                    <span class="node-icon"><UiIcon name="workflow" :size="19"/></span>
                    <span><b>{{ steps[index].name }}</b><small>{{ steps[index].branches ? '并行 · '+steps[index].branches.length+' 条分支' : steps[index].routes ? '条件 · '+steps[index].routes.length+' 条分支' : (names(steps[index]) || (steps[index].direct?'待选审批人':peopleLabel(steps[index])))+' · '+(steps[index].sign==='all'?'会签':'或签') }}</small>
                      <small v-if="check?.nodes[index]?.reason" class="designer-warning">{{ approvalIssueText(check.nodes[index].reason,check.nodes[index].direct) }}</small>
                    </span><UiIcon name="chevron" :size="16"/>
                  </button>
                  <div class="node-reorder">
                    <button type="button" class="button compact" :disabled="index===0" :aria-label="'上移 '+steps[index].name" @click="move(index,-1)">↑</button>
                    <button type="button" class="button compact" :disabled="index+1===steps.length" :aria-label="'下移 '+steps[index].name" @click="move(index,1)">↓</button>
                  </div>
                </div>
                <div v-if="steps[index]?.branches || steps[index]?.routes" class="branch-preview" :aria-label="steps[index].name+'分支'">
                  <button v-for="(branch,branchIndex) in (steps[index].branches??steps[index].routes?.map(route=>route.step)??[])" :key="branchIndex" type="button" @click="open({type:'step',index,node:clone(steps[index])})">
                    <b>{{steps[index].routes?.[branchIndex]?.label??branch.name}}</b><small>{{names(branch) || (branch.direct?'待选审批人':peopleLabel(branch))}} · {{branch.sign==='all'?'会签':'或签'}}</small>
                  </button>
                </div>
              </template>
              <RouterLink v-if="kind==='DESIGN'" class="design-node node-end" :to="{path:'/modules/system/config',query:{project:projectCode,area,kind:'PUBLISH'}}">
                <span class="node-icon"><UiIcon name="check" :size="19"/></span><span><b>成果可申请发布</b><small>打开独立的成果发布审批配置</small></span>
              </RouterLink>
              <div v-else class="design-node node-end"><span class="node-icon"><UiIcon name="check" :size="19"/></span><span><b>{{ kind==='PUBLISH'?'发布并归档':'单据生效' }}</b><small>{{ kind==='PUBLISH'?'发布审批通过后生效并归档':'最后一位审批人通过后写入业务台账' }}</small></span></div>
            </div>
          </div>
          <div class="canvas-footer">
            <div class="canvas-controls" aria-label="画布缩放">
              <button type="button" :disabled="zoom<=60" aria-label="缩小画布" @click="changeZoom(-10)">−</button>
              <span>{{ zoom }}%</span>
              <button type="button" :disabled="zoom>=140" aria-label="放大画布" @click="changeZoom(10)">+</button>
              <button type="button" @click="zoom=100">重置</button>
            </div>
            <div class="canvas-legend"><span class="legend-start">发起</span><span class="legend-approval">审批</span>
              <span class="legend-copy">抄送</span><span class="legend-end">结束</span></div>
          </div>
        </div>
        <aside ref="editorPane" class="designer-side" aria-label="节点配置">
          <header class="canvas-heading"><h3>{{ editor?.type==='start'?'发起设置':editor?.type==='copy'?'抄送设置':editor?.type==='publish'?'发布人员':editor?.type==='step'?'审批节点设置':'流程概况' }}</h3>
            <button v-if="editor" type="button" class="icon-button" aria-label="关闭节点配置" @click="closeEditor"><UiIcon name="close" :size="16"/></button></header>
          <p v-if="paneMessage" class="context-feedback designer-warning" role="status">{{ paneMessage }}</p>
          <div v-if="editor" class="designer-drawer">
            <div v-if="draftNode" class="designer-tabs" aria-label="节点设置">
              <button type="button" class="button compact" :aria-pressed="tab==='people'" @click="tab='people'">人员与流向</button>
              <button v-if="approvalDraft && !isGateway" type="button" class="button compact" :aria-pressed="tab==='actions'" @click="tab='actions'">办理动作</button>
              <button v-if="!isGateway" type="button" class="button compact" :aria-pressed="tab==='fields'" @click="tab='fields'">字段权限</button>
            </div>
            <div v-if="editor.type==='start'" class="node-form">
              <p class="muted">默认由具有表单提交权限的账号发起，也可在此限定发起人员。</p>
              <div v-if="draftStart.roles?.length" class="node-accounts">
                <span>旧流程的发起岗位 {{ draftStart.roles.map(roleName).join('、') }}</span>
                <button type="button" class="button compact" @click="draftStart.roles=[]">移除岗位限制</button>
              </div>
              <label>限定发起账号（选填）<select v-model="draftStart.accountIds" multiple size="5" @change="draftStart.roles=[]"><option v-for="person in people" :key="person.id" :value="person.id">{{ person.name }} · {{ person.username }}</option></select></label>
            </div>
            <div v-if="draftNode && tab==='people'" class="node-form">
              <label>节点名称<input v-model.trim="draftNode.name" maxlength="80"/></label>
              <ApprovalPeoplePicker v-if="!isGateway" :key="editor.type" :step="draftNode" :people="data.accounts"
                :legacy-label="peopleLabel(draftNode)" :submitter="submitter"/>
              <template v-if="approvalDraft?.branches">
                <p class="muted">各分支同时进入待办，所有分支完成才汇合。各分支分别选人和设置通过规则。</p>
                <details v-for="(branch,index) in approvalDraft.branches" :key="index" class="branch-editor">
                  <summary>{{branch.name}}</summary>
                  <label>分支审批名称<input v-model.trim="branch.name" maxlength="80"></label>
                  <ApprovalPeoplePicker :step="branch" :people="data.accounts" :legacy-label="peopleLabel(branch)" :submitter="submitter"/>
                  <button v-if="approvalDraft.branches.length>2" type="button" class="button compact" @click="approvalDraft.branches.splice(index,1)">移除此分支</button>
                </details>
                <button v-if="approvalDraft.branches.length<5" type="button" class="button compact" @click="approvalDraft.branches.push(newLeaf('分支审批'))">添加并行分支</button>
              </template>
              <template v-if="approvalDraft?.routes">
                <p class="muted">从上到下匹配第一个符合条件的分支。末尾始终保留默认分支。</p>
                <details v-for="(item,index) in approvalDraft.routes" :key="index" class="branch-editor">
                  <summary>{{item.label}}{{item.field==='default'?' · 默认':' · 优先 '+(index+1)}}</summary>
                  <label>分支名称<input v-model.trim="item.label" maxlength="80"></label>
                  <template v-if="item.field!=='default'">
                    <label>条件<select v-model="item.field" @change="item.value=''">
                      <option value="area">区域等于</option>
                      <option v-if="['DESIGN','PUBLISH'].includes(kind)" value="hasDrawing">图纸已附</option>
                      <option v-if="stockCondition" value="qty">数量大于或等于</option>
                    </select></label>
                    <label v-if="item.field==='area'">区域<select v-model="item.value"><option value="">请选择区域</option><option v-for="zone in project?.areas" :key="zone.code" :value="zone.code">{{zone.name}}</option></select></label>
                    <label v-else-if="item.field==='hasDrawing'">比较值<select v-model="item.value"><option value="">请选择</option><option value="true">有图纸</option><option value="false">无图纸</option></select></label>
                    <label v-else>比较数量<input v-model.trim="item.value" inputmode="decimal" placeholder="填写本单数量的比较值"></label>
                  </template>
                  <label>分支审批名称<input v-model.trim="item.step.name" maxlength="80"></label>
                  <ApprovalPeoplePicker :step="item.step" :people="data.accounts" :legacy-label="peopleLabel(item.step)" :submitter="submitter"/>
                  <button v-if="item.field!=='default' && approvalDraft.routes.length>2" type="button" class="button compact" @click="approvalDraft.routes.splice(index,1)">移除此条件</button>
                </details>
                <button v-if="approvalDraft.routes.length<5" type="button" class="button compact" @click="approvalDraft.routes.splice(approvalDraft.routes.length-1,0,{label:'新增条件',field:'area',value:area,step:newLeaf('条件审批')})">添加条件分支</button>
              </template>
              <label v-if="editor.type==='step' && editor.index>0 && approvalDraft && !isGateway">驳回去向
                <select :value="approvalDraft.returnTo ?? 'submitter'" @change="approvalDraft.returnTo=($event.target as HTMLSelectElement).value as 'previous'|'submitter'">
                  <option value="submitter">交给发起人修改后重新提交</option><option value="previous">回到上一审批节点</option>
                </select>
              </label>
            </div>
            <div v-if="approvalDraft && tab==='actions' && !isGateway" class="node-form">
              <p class="muted">拒绝结束本单。驳回按设置回到发起人或上一审批节点。转交由当前节点的另一位可办理账号接手。</p>
              <table class="node-rules"><thead><tr><th>动作</th><th>显示名称</th><th>意见必填</th><th>启用</th></tr></thead><tbody>
                <tr v-for="action in actionList" :key="action"><th scope="row">{{ decisions[action].label }}</th>
                  <td><input :aria-label="decisions[action].label+'按钮名称'" :value="actionFor(action).label" maxlength="24" @input="editAction(action,{label:($event.target as HTMLInputElement).value})"/></td>
                  <td><input :aria-label="decisions[action].label+'意见必填'" type="checkbox" :checked="actionFor(action).required" @change="editAction(action,{required:($event.target as HTMLInputElement).checked})"/></td>
                  <td><input :aria-label="'启用'+decisions[action].label" type="checkbox" :checked="actionFor(action).enabled" :disabled="action==='APPROVED'" @change="editAction(action,{enabled:($event.target as HTMLInputElement).checked})"/></td>
                </tr>
              </tbody></table>
            </div>
            <div v-if="draftNode && tab==='fields'" class="node-form">
              <p class="muted">控制该节点审批表单里的字段。角色的字段权限仍生效，模型、金额数量及版本关联依原单据保留。抄送人员只读。</p>
              <table class="node-rules"><thead><tr><th>字段</th><th>可编辑</th><th>只读</th><th>隐藏</th></tr></thead><tbody>
                <tr v-for="field in business?.fields" :key="field.key"><th scope="row">{{ field.label }}</th>
                  <td v-for="(mode,i) in (['edit','read','hidden'] as FieldMode[])" :key="mode"><input type="radio" :name="'permission-'+field.key"
                    :aria-label="field.label+['可编辑','只读','隐藏'][i]" :checked="modeFor(field.key)===mode" :disabled="mode==='edit' && (!field.edit || !approvalDraft || approvalDraft.sign==='all')" @change="setMode(field.key,mode)"/></td>
                </tr>
              </tbody></table>
            </div>
            <footer class="actions drawer-foot">
              <button v-if="editor.type==='copy' || editor.type==='step' && steps.length>1" class="button compact" type="button" @click="remove">移除节点</button>
              <button class="button compact" type="button" @click="closeEditor">取消修改</button>
              <button v-if="editor.type!=='publish'" class="button primary compact" type="button" @click="applyNode">应用节点设置</button>
            </footer>
          </div>
          <div v-else class="flow-summary">
            <dl><dt>适用范围</dt><dd>项目内的 {{ business?.name }} 单据</dd><dt>当前核查范围</dt><dd>{{ areaName }}</dd>
              <dt>流程生效</dt><dd>{{ kind==='DESIGN'?'成果审批通过后，由发布人员确认归档。':'最后一个审批节点通过后，单据写入业务台账。' }}</dd></dl>
            <p>点击节点设置办理人员和权限，点击连线上的「＋」插入节点。</p>
          </div>
        </aside>
      </div>
      <section v-else-if="section==='base'" class="designer-config-view" aria-label="基础设置">
        <h3>配置适用范围</h3>
        <dl class="config-facts"><div><dt>项目</dt><dd>{{ project.name }}</dd></div><div><dt>业务表单</dt><dd>{{ business?.name }}</dd></div>
          <div><dt>生效范围</dt><dd>项目下各区域的新单据</dd></div><div><dt>本次核查或授权</dt><dd>{{ areaName }}</dd></div></dl>
        <p>上方项目与表单决定发布目标。「核查范围」用于匹配人员，不改变流程的适用范围。</p>
        <p>新送审使用启用版本，在办单据沿用送审时的节点配置。</p>
        <button type="button" class="button compact" @click="section='design';open({type:'start'})">配置发起范围</button>
      </section>
      <section v-else class="designer-config-view preview-view" aria-label="预览测试">
        <h3>模拟流转路径</h3>
        <div class="preview-filter"><label>模拟发起账号<select v-model="submitter"><option value="">任一合规发起人</option>
          <option v-for="person in people" :key="person.id" :value="person.id">{{ person.name }}（{{ person.username }}）</option></select></label>
          <label v-if="['DESIGN','PUBLISH'].includes(kind)">模拟图纸<select v-model="sampleDrawing"><option :value="false">无图纸</option><option :value="true">有图纸</option></select></label>
          <label v-if="stockCondition">模拟数量<input v-model.trim="sampleQty" inputmode="decimal"></label>
          <button v-if="valid" type="button" class="button compact" :disabled="checking" @click="retry++">重新核查</button></div>
        <div class="preview-check" aria-live="polite">
          <span v-if="checking">正在核查办理账号…</span>
          <span v-else-if="checkIssue" class="designer-warning">{{ checkIssue }}</span>
          <span v-else-if="!valid" class="designer-warning">请先补齐节点名称、办理人和分支条件。</span>
          <span v-else-if="check" :class="check.ready&&startMatches?'designer-ready':'designer-warning'">{{ !startMatches?'该账号不匹配发起节点规则':check.ready?'当前选定范围具备独立审批人':'有节点缺少独立审批人' }}</span>
        </div>
        <ol class="preview-route">
          <li><span class="node-icon preview-start"><UiIcon name="projects" :size="17"/></span><div><b>发起申请</b><small>{{ starterNames }}</small></div></li>
          <template v-for="index in Array.from({length:steps.length+1},(_,i)=>i)" :key="index">
            <template v-for="(copy,copyIndex) in copies" :key="copyIndex"><li v-if="copy.after===index">
              <span class="node-icon preview-copy"><UiIcon name="link" :size="17"/></span><div><b>{{ copy.name }}</b><small>{{ names(copy) || (copy.direct?'待选接收人':peopleLabel(copy)) }}</small></div>
            </li></template>
            <li v-if="steps[index]"><span class="node-icon"><UiIcon name="workflow" :size="17"/></span>
              <div><b>{{ steps[index].name }}</b><small>{{ check?.nodes[index]?.candidates.map(person=>person.name).join('、') || '待核查账号' }}</small>
                <small v-for="(branch,id) in check?.nodes[index]?.branchesChecked" :key="id">{{branch.gate ? branch.gate+' · ' : ''}}{{branch.name}} · {{branch.candidates.map(person=>person.name).join('、') || approvalIssueText(branch.reason,branch.direct)}}</small>
                <small v-if="check?.nodes[index]?.reason" class="designer-warning">{{ approvalIssueText(check.nodes[index].reason,check.nodes[index].direct) }}</small></div>
            </li>
          </template>
          <li><span class="node-icon preview-end"><UiIcon name="check" :size="17"/></span>
            <div><b>{{ kind==='DESIGN'?'成果发布与归档':kind==='PUBLISH'?'发布并归档':'单据生效' }}</b><small>{{ kind==='DESIGN'?'通过后转入独立发布审批':'单据写入业务台账' }}</small></div></li>
        </ol>
        <p>模拟路径按各节点均通过展示。选择发起账号可核查人员规则与审批人独立性。</p>
      </section>
      <footer class="designer-footer"><span>{{ draftTime?'本机草稿 · '+draftTime:'项目与表单决定流程版本' }}</span><span>发布流程后供新提交的单据使用</span></footer>
    </template>
  </section>
  <RecordDialog :open="confirmPublish" title="确认发布审批流程" @close="confirmPublish=false">
    <div class="designer-drawer">
      <p>{{ project?.name }} · {{ business?.name }}</p>
      <p>启用后，新单据按此流程分派给所选审批人。</p>
      <p v-if="!valid" class="designer-warning">请返回编辑，补齐节点名称、办理人和分支条件。</p>
      <p v-else-if="checking" role="status">正在核查审批人…</p>
      <p v-else-if="checkIssue" class="designer-warning">{{ checkIssue }}</p>
      <p v-else-if="check && !check.ready" class="designer-warning">本次模拟有节点缺少独立审批人。可返回节点上调整人员。</p>
      <footer class="actions drawer-foot"><button type="button" class="button compact" @click="confirmPublish=false">取消</button>
        <button type="button" class="button primary compact" :disabled="!readyToPublish" @click="save">确认发布</button></footer>
    </div>
  </RecordDialog>
</template>

<style scoped>
.branch-preview{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;width:min(100%,550px);padding:7px 0}.branch-preview button{background:#fff;border:1px solid var(--line);border-top:2px solid #6076a4;border-radius:6px;padding:5px 8px;color:var(--ink);cursor:pointer}.branch-preview small{display:block;color:var(--muted)}
.branch-editor{min-width:0;padding:8px;border:1px solid var(--line);border-radius:7px;display:grid;gap:6px}.branch-editor > *{margin-bottom:6px}.branch-editor summary{cursor:pointer;font-weight:650}
.designer-header { display:flex; justify-content:space-between; flex-wrap:wrap; gap:9px 16px; align-items:center; padding:12px 15px; }
.designer-header p { margin:3px 0 0; font-size:12px; color:var(--muted); }
.designer-controls { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; padding:0 15px 10px; }
.designer-controls label,.node-form > label { display:grid; gap:4px; font-size:12px; font-weight:630; }
.designer-controls select,.node-form :is(select,input:not([type])) { width:100%; min-height:34px; padding:5px 8px; border:1px solid var(--line-strong); border-radius:7px; background:white; color:var(--ink); }
.designer-ready { color:#196049; }
.designer-warning { color:#8b4816; }
.designer-canvas { display:grid; justify-items:center; min-height:360px; padding:24px 10px 27px; border-top:1px solid #e1e8f3; border-radius:0 0 12px 12px; background:radial-gradient(#ccd9ef 1px,transparent 1px) 0 0/17px 17px,#f5f8ff; }
.design-node { width:min(322px,100%); display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:11px; align-items:center; text-align:left; padding:10px 12px;
  border:1px solid #cfdbef; border-left:4px solid #4269b8; border-radius:10px; background:#fff; color:#132856; box-shadow:0 3px 8px #20365a0a; }
.design-node:hover:is(button) { background:#f0f5ff; border-color:#9cb3e3; }
.design-node b,.design-node small { display:block; overflow-wrap:anywhere; }
.design-node b { font-size:14px; }
.design-node small { font-size:12px; margin-top:2px; }
.node-icon { display:grid; place-items:center; flex:none; width:34px; height:34px; border-radius:8px; background:#eaf1ff; color:#2752a1; }
.node-start,.node-end { border-left-color:#173a73; }
.node-copy { border-left-color:#735ca8; }
.node-copy .node-icon { color:#674b99; background:#f1ebfb; }
.node-end .node-icon { color:#236648; background:#e6f4ec; }
.node-connector,.node-line { position:relative; display:grid; place-items:center; background:#9eb2d3; width:1px; height:33px; }
.node-add { display:grid; place-items:center; width:23px; height:23px; transform:translateX(-11px); border:1px solid #acc1e4; border-radius:50%; background:#fff; color:#1d4e9f; font-size:17px; line-height:1; }
.node-add:hover,.node-add[aria-expanded=true] { background:var(--blue); color:#fff; }
.node-insert-menu { position:absolute; z-index:2; top:11px; left:18px; display:flex; padding:4px; gap:5px; border:1px solid #baccdf; border-radius:7px; background:#fff; box-shadow:var(--card-shadow); white-space:nowrap; }
.node-line { margin:0 auto; height:17px; }
.copy-slot,.approval-node-row { width:min(340px,100%); position:relative; }
.node-reorder { position:absolute; display:flex; flex-direction:column; gap:3px; top:3px; left:calc(100% + 7px); }
.node-reorder button { min-height:23px; padding:1px 6px; }
.designer-grants { padding:9px 14px; border-top:1px solid var(--line); }
.designer-grants > div { display:flex; align-items:center; gap:7px; margin-top:3px; font-size:12px; }
.designer-drawer { display:grid; gap:11px; padding:14px 18px; }
.designer-tabs,.drawer-foot { display:flex; flex-wrap:wrap; gap:7px; border-bottom:1px solid var(--line); padding-bottom:8px; }
.node-form { display:grid; gap:8px; }
.node-form p,.designer-drawer > p { margin:0; font-size:12px; }
.node-form > .button { justify-self:start; }
.node-accounts,.new-assignment { border:1px solid var(--line); border-radius:7px; padding:9px; }
.node-accounts > label { display:flex; align-items:center; gap:6px; padding:2px 0; }
.node-rules { table-layout:auto; }
.node-rules :is(th,td) { padding:7px; text-align:left; }
.node-rules td input:not([type]) { min-width:58px; }
.drawer-foot { border-top:1px solid var(--line); border-bottom:0; justify-content:flex-end; padding:9px 0 0; }
@media(max-width:900px) { .designer-controls { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:580px) { .approval-node-row,.copy-slot,.design-node { max-width:min(83%,340px); } .approval-node-row .design-node,.copy-slot .design-node{max-width:100%} .node-insert-menu{left:auto;right:-13px;top:29px} }

.approval-designer { overflow:hidden; background:#fff; border-color:#d9e2ef; }
.designer-title,.designer-title > span,.designer-header .button,.designer-sections button,.canvas-heading { display:flex; align-items:center; }
.designer-title { gap:12px; }
.designer-title > span { place-content:center; width:42px; height:42px; border-radius:11px; background:#153867; color:white; }
.designer-title h2 { margin:0; font-size:19px; color:#172c50; }
.designer-header { padding:16px; }
.designer-header .button { gap:5px; }
.designer-context { background:#f5f8fc; border-top:1px solid #e5ebf3; border-bottom:1px solid #e5ebf3; }
.designer-controls { padding:13px 15px; gap:12px; }
.version-context { display:flex; align-items:baseline; align-content:center; flex-wrap:wrap; gap:4px 10px; }
.version-context > span { width:100%; font-size:12px; font-weight:630; }
.version-context strong { font-size:13px; white-space:nowrap; color:#21477e; }
.version-context small { font-size:11px; color:#875215; }
.context-feedback { margin:0; padding:8px 15px; font-size:12px; }
.designer-workbar { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 12px; padding:0 14px; border-bottom:1px solid #dfe7f0; }
.designer-sections { display:flex; flex-wrap:wrap; gap:7px; }
.designer-sections button { gap:6px; position:relative; padding:11px 8px 10px; background:transparent; border:0; font-size:13px; color:#475773; }
.designer-sections button[aria-pressed=true] { color:#183f78; font-weight:700; }
.designer-sections button[aria-pressed=true]::after { content:''; position:absolute; bottom:0; left:6px; right:6px; height:2px; border-radius:2px; background:#396dc7; }
.designer-studio { display:grid; grid-template-columns:minmax(0,1.45fr) minmax(275px,1fr); align-items:start; background:#f4f7fc; }
.canvas-pane,.designer-side { min-width:0; display:flex; flex-direction:column; align-self:start; }
.canvas-heading { min-height:44px; gap:8px 12px; justify-content:space-between; padding:8px 14px; border-bottom:1px solid #e2e9f4; background:#fff; }
.canvas-heading h3,.designer-config-view h3,.designer-grants h3 { margin:0; font-size:14px; color:#172c50; }
.canvas-heading small { text-align:right; color:#566784; }
.canvas-viewport { min-width:0; min-height:345px; max-height:640px; overflow:auto; background:radial-gradient(#cad6ea 1px,transparent 1px) 0 0/16px 16px,#f4f7fc; }
.designer-canvas { width:100%; min-width:280px; min-height:100%; align-content:start; border:0; border-radius:0; padding:24px 30px 23px; background:transparent; }
.designer-canvas :is(.design-node,.approval-node-row,.copy-slot) { width:min(322px,100%); }
.approval-node-row .design-node,.copy-slot .design-node { width:100%; }
.design-node { color:#152e56; }
.design-node.selected { background:#eff6ff; border-color:#6894d3; outline:1px solid #6894d3; }
.design-node small { color:#4e5d77; }
.design-node .designer-warning { color:#8b4816; }
.node-start { border-left-color:#3d886b; }
.node-start .node-icon,.preview-start { color:#2a664e; background:#e7f2ec; }
.node-end { border-left-color:#748299; }
.node-end .node-icon,.preview-end { color:#3b516f; background:#edf0f6; }
.preview-copy { color:#674b99; background:#f1ebfb; }
.node-reorder { left:calc(100% + 4px); }
.node-reorder button { min-width:22px; }
.canvas-footer { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px; padding:7px 10px; border-top:1px solid #e2e9f4; background:#fdfdff; }
.canvas-controls,.canvas-legend { display:flex; gap:6px; align-items:center; font-size:11px; color:#455a7a; }
.canvas-controls button { min-height:27px; min-width:25px; padding:3px 6px; border:1px solid #d4deee; border-radius:5px; background:white; color:#193e72; }
.canvas-legend { gap:8px; }
.canvas-legend span { display:inline-flex; align-items:center; gap:4px; }
.canvas-legend span::before { content:''; width:7px; height:7px; background:#3562ad; border-radius:50%; }
.canvas-legend .legend-start::before { background:#3d886b; }
.canvas-legend .legend-copy::before { background:#735ca8; }
.canvas-legend .legend-end::before { background:#748299; }
.designer-side { min-height:100%; max-height:685px; overflow:auto; border-left:1px solid #e2e9f4; background:#fff; }
.designer-side > header { position:sticky; top:0; z-index:1; }
.flow-summary,.designer-config-view { padding:16px; color:#455872; font-size:13px; }
.flow-summary p { line-height:1.55; margin:0; }
.flow-summary dl,.config-facts { display:grid; gap:5px 12px; margin:0 0 13px; }
.flow-summary dl { grid-template-columns:max-content 1fr; }
.flow-summary dt,.config-facts dt { color:#53647c; }
.flow-summary dd,.config-facts dd { margin:0; color:#152e56; font-weight:650; }
.designer-tabs { padding-bottom:8px; }
.designer-tabs .button[aria-pressed=true] { border-color:#b8d0f6; color:#163d7c; background:#edf4ff; }
.designer-drawer { padding:13px 14px; }
.node-rules { font-size:12px; }
.node-rules th,.node-rules td { white-space:normal; }
.node-rules :is(td,th) { padding:6px 4px; }
.config-facts { grid-template-columns:repeat(4,minmax(0,1fr)); row-gap:12px; padding:13px; margin:11px 0; border:1px solid #e3eaf4; border-radius:8px; background:#f8fafc; }
.config-facts dd { margin-top:4px; }
.preview-filter { display:flex; align-items:end; gap:8px; margin-top:11px; }
.preview-filter label { display:grid; gap:5px; flex:0 1 275px; }
.preview-filter select { min-width:0; height:34px; padding:4px 8px; border:1px solid #d7e1ef; border-radius:6px; background:#fff; color:#193e72; }
.preview-check { padding:9px 0 4px; }
.preview-route { display:grid; gap:7px; max-width:720px; padding-left:0; margin:6px 0 10px; list-style:none; }
.preview-route li { display:flex; align-items:center; gap:9px; padding:8px 10px; border:1px solid #e2eaf4; border-radius:7px; }
.preview-route li small { display:block; margin-top:2px; }
.designer-footer { display:flex; justify-content:space-between; flex-wrap:wrap; gap:4px; padding:9px 14px; border-top:1px solid #e2e9f4; font-size:11px; color:#53647c; }
@media(max-width:1090px) { .designer-controls,.config-facts { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:920px) { .designer-studio { grid-template-columns:minmax(0,1fr); } .designer-side { border-left:0; border-top:1px solid #e2e9f4; min-height:0; max-height:none; } }
@media(max-width:620px) { .designer-canvas { padding:22px 32px; } .designer-canvas :is(.design-node,.approval-node-row,.copy-slot) { max-width:100%; } .designer-workbar { padding:4px 9px; } }


@media(max-width:700px) {
  .designer-side { scroll-margin-top: calc(var(--workspace-top) + 8px); }
  .designer-canvas { min-width: 0; }
  .canvas-controls { display: none; }
  .node-insert-menu { left: 50%; right: auto; transform: translateX(-50%); display: grid; grid-template-columns: repeat(2,max-content); }
}
</style>
