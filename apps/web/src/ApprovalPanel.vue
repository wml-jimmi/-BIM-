<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { account } from './session';
import { actionNames, approvalState, decisions, type Approval, type ApprovalField, type ApprovalPerson, type Decision, type FlowCopyView } from './approval';
const props = defineProps<{ item: Approval; busy?: boolean; readonly?: boolean; fields?:ApprovalField[]; transfer?:ApprovalPerson[]; flowCopies?:FlowCopyView[] }>();
const emit = defineEmits<{ decide: [value: Decision] }>();
const note = ref('');
const recipient = ref('');
const draft = ref<Record<string,string|number>>({});
const actions = computed(()=>props.item.actions ?? decisions);
const done = computed(()=>{
  const completed=new Set<number>();
  for (const event of props.item.events) {
    if (event.action==='APPROVED') completed.add(event.stage);
    if (event.action==='REJECTED' && event.targetStage!=null) {
      for (const stage of completed) if (stage>=event.targetStage) completed.delete(stage);
    }
  }
  return completed;
});
const active=computed(()=>props.item.activeStages??(props.item.status==='PENDING'?[props.item.stage]:[]));
const end = computed(()=>props.item.status==='APPROVED' && props.item.kind==='PUBLISH' ? '已发布' : approvalState[props.item.status]);
function date(value:string) {
  return new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'short'}).format(new Date(value));
}
function roleLabel(step: Approval['steps'][number]) {
  if (step.direct) return '指定审批人';
  const name = step.roleName ?? account.value?.grants.find(({role})=>role.code===step.role)?.role.name;
  return name && name!==step.role ? name+' · '+step.role : step.role;
}
watch(()=>[props.item.id,props.item.stage,props.item.cursor,props.fields],()=>{
  note.value='';
  recipient.value='';
  draft.value=Object.fromEntries((props.fields ?? []).filter(field=>field.mode==='edit')
    .map(field=>[field.key, typeof field.value==='number' || typeof field.value==='string' ? field.value : '']));
},{immediate:true});
function decide(action:Decision['action']) {
  const edits=action==='APPROVED' ? Object.fromEntries((props.fields??[]).filter(field=>field.mode==='edit'
    && draft.value[field.key] !== (field.value ?? '')).map(field=>[field.key,draft.value[field.key]])) : undefined;
  emit('decide',{action,note:note.value,caseId:props.item.id,stage:props.item.stage,cursor:props.item.cursor,
    ...(action==='TRANSFERRED'?{targetId:recipient.value}:{}),edits});
}
</script>

<template>
  <section class="approval-panel" aria-label="审批流">
    <div class="approval-head">
      <h3>审批流 · 第 {{ item.round }} 轮 · 配置 {{ item.revision || '默认' }}</h3>
      <span v-if="item.serialNo" class="document-serial">{{ item.serialNo }}</span>
    </div>
    <RouterLink v-if="item.canDecide && !readonly && !fields" class="button primary compact" :to="{name:'approval-detail',params:{id:item.id}}">打开审批表单</RouterLink>
    <section v-else-if="item.canDecide && !readonly" class="approval-actions" aria-label="办理审批">
      <h4>办理审批 · {{ item.steps[item.stage]?.name ?? '当前节点' }}</h4>
      <p v-if="fields?.some(field=>field.mode==='edit')" class="muted">修改的字段随通过操作保存。</p>
      <div v-if="fields?.some(field=>field.mode==='edit')" class="form-fields approval-edits">
        <label v-for="field in fields.filter(row=>row.mode==='edit')" :key="field.key">{{ field.label }}
          <input v-if="field.edit==='percent'" v-model.number="draft[field.key]" type="number" min="0" max="100" step="1" :disabled="busy" />
          <textarea v-else v-model="draft[field.key]" rows="2" maxlength="1000" :disabled="busy"></textarea>
        </label>
      </div>
      <label class="review-note">审批意见<textarea v-model.trim="note" rows="2" maxlength="800" :disabled="busy"></textarea></label>
      <label v-if="actions.TRANSFERRED.enabled && transfer?.length" class="approval-recipient">转交给
        <select v-model="recipient" :disabled="busy"><option value="">请选择可办理的账号</option>
          <option v-for="person in transfer" :key="person.id" :value="person.id">{{ person.name }} · {{ person.username }}</option>
        </select>
      </label>
      <p v-if="actions.TRANSFERRED.enabled && !transfer?.length" class="muted">本节点暂无可接收转交的其他账号。</p>
      <div class="actions">
        <template v-for="(rule,key) in actions" :key="key">
          <button v-if="rule.enabled" type="button" class="button compact" :class="{primary:key==='APPROVED'}"
            :disabled="busy || rule.required && !note || key==='TRANSFERRED' && !recipient" @click="decide(key)">
            {{ rule.label }}<template v-if="key==='REJECTED' && item.returnTo==='previous'">至上一节点</template>
          </button>
        </template>
      </div>
    </section>
    <ol class="approval-track">
      <li class="track-start">
        <strong>发起</strong><span v-if="item.initiator"> · {{ item.initiator.name }}</span><time v-if="item.createdAt"> · {{ date(item.createdAt) }}</time>
        <div v-for="copy in flowCopies?.filter(row=>row.after===0)" :key="copy.name" class="approval-copy">
          <span>{{ copy.planned ? '计划抄送' : '已抄送' }} · {{ copy.name }}</span>
          <small v-if="!copy.recipients.length">{{ copy.roleName }}</small>
          <small v-for="person in copy.recipients" :key="person.name+person.createdAt">{{ person.name }}<template v-if="person.createdAt"> · {{ date(person.createdAt) }}</template></small>
        </div>
      </li>
      <li v-for="(step,index) in item.steps" :key="index" :class="{current:active.includes(index)}">
        <strong>{{ step.name }}</strong> <small>{{ roleLabel(step) }}</small><small v-if="step.gate"> · {{step.gate}}</small><small v-if="step.frozenSign"> · 会签{{step.signerName?' · '+step.signerName:''}}</small>
        <span v-if="active.includes(index)" class="state pending">当前节点</span>
        <span v-else-if="done.has(index)" class="state published">已通过</span>
        <span v-else-if="item.status==='PENDING' && index>item.stage" class="state">待流转</span>
        <p v-if="active.includes(index) && item.currentApprovers?.length" class="approval-event">当前处理人 {{ item.currentApprovers.map(row=>row.position || row.name).join('、') }}</p>
        <div v-for="event in item.events.filter(row=>row.stage===index)" :key="event.id ?? event.createdAt" class="approval-event">
          <strong>{{ event.actorName }}</strong> · {{ actionNames[event.action] ?? event.action }}
          <span v-if="event.targetName">给 {{ event.targetName }}</span>
          <span v-if="event.targetStage != null">到 {{ item.steps[event.targetStage]?.name }}</span>
          <time> · {{ date(event.createdAt) }}</time>
          <p v-if="event.note">{{ event.note }}</p>
        </div>
        <div v-for="copy in flowCopies?.filter(row=>row.after===index+1)" :key="copy.name" class="approval-copy">
          <span>{{ copy.planned ? '计划抄送' : '已抄送' }} · {{ copy.name }}</span>
          <small v-if="!copy.recipients.length">{{ copy.roleName }}</small>
          <small v-for="person in copy.recipients" :key="person.name+person.createdAt">{{ person.name }}<template v-if="person.createdAt"> · {{ date(person.createdAt) }}</template></small>
        </div>
      </li>
      <li class="track-end">
        <strong>结束</strong> <span class="state" :class="{published:item.status==='APPROVED',rejected:['REJECTED','DENIED'].includes(item.status)}">{{ item.status==='PENDING'?'等待流程处理':end }}</span>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.approval-panel { border:1px solid var(--cream-line); border-radius:9px; background:#fffdf8; padding:12px; margin:10px 0; }
.approval-panel h3,.approval-actions h4 { margin:0; font-size:15px; }
.approval-head { display:flex; justify-content:space-between; gap:10px; align-items:center; flex-wrap:wrap; }
.approval-track { list-style:none; padding:0 0 0 24px; margin:12px 0 2px; border-left:2px solid #d7e1ef; margin-left:7px; }
.approval-track li { position:relative; padding:7px 8px; margin-bottom:5px; overflow-wrap:anywhere; }
.approval-track li::before { content:''; position:absolute; top:14px; left:-31px; width:9px; height:9px; border:2px solid #5376a5; border-radius:50%; background:white; }
.approval-track li.current { background:#f1f6ff; border-radius:6px; }
.approval-track li.current::before { background:#315e9c; }
.approval-track li small,.approval-track time { color:var(--muted); }
.approval-event,.approval-copy { margin:6px 0 0; color:var(--muted); overflow-wrap:anywhere; }
.approval-event p { margin:3px 0 0; white-space:pre-wrap; }
.approval-copy { font-size:12px; display:flex; gap:6px; flex-wrap:wrap; color:#5151a1; }
.approval-actions { border:1px solid #cbd9ef; background:#fff; border-radius:9px; padding:13px; margin-top:10px; }
.approval-head + .button { margin-top:10px; }
.approval-panel .actions, .approval-edits { margin-top:9px; }
.approval-recipient { display:grid; gap:4px; margin-top:5px; max-width:330px; }
.approval-recipient select { padding:6px 8px; border:1px solid var(--line-strong); border-radius:6px; }
</style>
