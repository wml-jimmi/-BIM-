<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { read, write } from './api';
import { approvalState, kindName, type ApprovalDetail, type Decision } from './approval';
import ApprovalPanel from './ApprovalPanel.vue';
import DocumentContext from './DocumentContext.vue';
import './operations.css';

const route=useRoute();
const data=ref<ApprovalDetail>();
const error=ref('');
const loading=ref(true);
const busy=ref(false);
const status=ref('');
const nextFields=new Set(['release','models','drawing','takeoff']);
const sections=computed(()=>{
  if (!data.value) return [];
  const fields=data.value.fields;
  if (data.value.item.kind!=='PUBLISH') return [{id:'general',name:'',fields}];
  return [
    {id:'general',name:'申请信息',fields:fields.filter(field=>!field.key.startsWith('prior') && !nextFields.has(field.key))},
    {id:'prior',name:'申请时生效版本',fields:fields.filter(field=>field.key.startsWith('prior'))},
    {id:'next',name:'拟发布版本',fields:fields.filter(field=>nextFields.has(field.key))},
  ].filter(section=>section.fields.length);
});
async function load(id:string, signal?:AbortSignal) {
  const item=await read<ApprovalDetail>('approvals/cases/'+encodeURIComponent(id),signal);
  if (!signal?.aborted) data.value=item;
}
watch(()=>String(route.params.id ?? ''),async(id,_,clean)=>{
  const controller=new AbortController();
  clean(()=>controller.abort());
  data.value=undefined; error.value=''; status.value=''; loading.value=true;
  try { await load(id,controller.signal); }
  catch (cause) { if(!controller.signal.aborted) error.value=(cause as Error).message; }
  finally { if(!controller.signal.aborted) loading.value=false; }
},{immediate:true});
async function decide(decision:Decision) {
  if (!data.value?.actionPath || busy.value) return;
  busy.value=true; error.value=''; status.value='';
  const id=data.value.item.id;
  try {
    await write(data.value.actionPath,'POST',decision);
    await load(id);
    status.value='操作已记录。';
  } catch(cause) { error.value=(cause as Error).message; }
  finally { busy.value=false; }
}
</script>

<template>
  <main class="main"><div class="content operation-page">
    <header class="panel panel-heading"><div><h1>{{ data ? kindName[data.item.kind] || '审批表单' : '审批表单' }}</h1><span v-if="data" class="muted">{{ data.projectName }} / {{ data.areaName }}</span></div>
      <RouterLink class="button compact" :to="{name:'approvals',query:route.query.fromInbox==='1'?{restore:'1'}:{}}">返回我的审批</RouterLink>
    </header>
    <p v-if="loading" class="notice" role="status">正在读取审批表单…</p>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-if="status" class="saved" role="status">{{ status }}</p>
    <div v-if="data" class="approval-detail-layout">
      <section class="panel">
        <div class="panel-heading"><h2>{{ data.item.title }}</h2><span class="state" :class="{pending:data.item.status==='PENDING',published:data.item.status==='APPROVED',rejected:['DENIED','REJECTED'].includes(data.item.status)}">{{ data.item.kind==='PUBLISH' && data.item.status==='APPROVED' ? '已发布' : approvalState[data.item.status] }}</span></div>
        <DocumentContext :project="data.project" :area="data.area" :serial="data.item.serialNo"/>
        <div class="approval-document" :class="{ compare: data.item.kind==='PUBLISH' }">
          <section v-for="section in sections" :key="section.id" :class="['approval-section', section.id]">
            <h3 v-if="section.name">{{ section.name }}</h3>
            <dl class="approval-view-fields">
              <div v-for="field in section.fields" :key="field.key"><dt>{{ field.label }} <small v-if="field.mode==='edit'">· 可编辑</small></dt>
                <dd v-if="Array.isArray(field.value)">
                  <template v-if="field.value.length"><a v-for="file in field.value" :key="file.href" class="section-link" :href="file.href">{{ file.label }}</a></template>
                  <span v-else>—</span>
                </dd>
                <dd v-else>{{ field.value ?? '—' }}</dd>
              </div>
            </dl>
          </section>
        </div>
        <p v-if="data.copies.length" class="empty">抄送来源 {{ data.copies.map(row=>row.name).join('、') }}</p>
      </section>
      <ApprovalPanel :item="data.item" :fields="data.fields" :transfer="data.transfer" :flow-copies="data.flowCopies" :busy="busy" @decide="decide"/>
    </div>
  </div></main>
</template>
<style scoped>
.approval-detail-layout { display:grid; grid-template-columns:minmax(0,1.6fr) minmax(290px,1fr); align-items:start; gap:12px; margin-top:12px; }
.approval-detail-layout > :deep(.approval-panel) { margin:0; min-width:0; }
.approval-document { padding:12px; }
.approval-document.compare { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.approval-section { min-width:0; }
.approval-section h3 { margin:0 0 8px; font-size:15px; }
.approval-section.general { grid-column:1/-1; }
.approval-section:is(.prior,.next) { padding:10px; border:1px solid var(--line); border-radius:8px; background:#f7faff; }
.approval-view-fields { display:grid; gap:7px 14px; grid-template-columns:repeat(2,minmax(0,1fr)); margin:0; }
.approval-section:is(.prior,.next) .approval-view-fields { grid-template-columns:1fr; }
.approval-view-fields dt { color:var(--muted); }
.approval-view-fields dd { margin:2px 0 0; white-space:pre-wrap; overflow-wrap:anywhere; }
.approval-view-fields .section-link { display:block; }
@media(max-width:900px){.approval-detail-layout{grid-template-columns:1fr}}
@media(max-width:480px){.approval-document.compare,.approval-view-fields{grid-template-columns:1fr}}
</style>
