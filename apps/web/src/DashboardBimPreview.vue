<script setup lang="ts">
import { computed,ref,shallowRef,watch } from 'vue';
import { read } from './api';
import ConstructionModel from './ConstructionModel.vue';
import { previewStatus, type PreviewModel } from './site-plan';
import type { DashboardComponent,DashboardRelease } from './construction-dashboard';
const props=defineProps<{entry:PreviewModel;modelsPath:string;office?:DashboardRelease;monitorColors?:ReadonlyMap<string,string>;monitorTarget?:{code:string;request:number}|null;metrics:{progress:string;overdue:number|null;issues:number|null;materials:number|null}}>();
const emit=defineEmits<{official:[];components:[rows:DashboardComponent[]]}>();
const selection=ref('');
const parts=shallowRef<DashboardComponent[]>([]);
const selected=computed(()=>parts.value.find(row=>row.code===selection.value));
const resource=computed(()=>props.modelsPath+'/'+props.entry.id);
const problem=ref('');
watch([resource,()=>props.entry.hasPreview],async([path,ready],_,close)=>{
  const request=new AbortController();close(()=>request.abort());
  parts.value=[];emit('components',[]);selection.value='';problem.value='';
  if(!ready)return;
  try {const rows=await read<DashboardComponent[]>(path+'/preview-components',request.signal);if(!request.signal.aborted){parts.value=rows;emit('components',rows);}}
  catch(error){if(!request.signal.aborted)problem.value=(error as Error).message;}
},{immediate:true});
</script>
<template>
  <div class="pre-release-layout">
    <section class="dash-card pre-model">
      <header><h2>BIM 三维</h2><span class="pre-status">{{previewStatus(entry)}}</span></header>
      <ConstructionModel v-if="entry.hasPreview" :key="resource" :model="entry" :resource="resource+'/ifc-preview'" :components="parts"
        :selection="selection" :locate="monitorTarget??null" :colors="monitorColors" @select="selection=$event"/>
      <div v-else class="pre-empty">{{entry.message||previewStatus(entry)}}</div>
      <p v-if="problem" class="pre-note" role="alert">{{problem}}</p>
    </section>
    <aside class="pre-rail" aria-label="模型与施工信息">
      <section class="dash-card pre-meta">
        <header><h2>模型版本</h2></header>
        <h3>{{entry.name}}</h3><p>{{entry.modelCode}} · V{{entry.version}}</p>
        <p>施工依据</p>
        <strong>{{office?office.title+' · V'+office.version:'待发布'}}</strong>
        <p v-if="office" class="pre-note">施工进度、风险和物料归属于上方正式版本，可返回正式版查看。</p>
      </section>
      <section class="dash-card pre-meta">
        <header><h2>构件详情</h2></header>
        <template v-if="selected"><h3>{{selected.name}}</h3><p>{{selected.code}}</p><p>{{selected.ifcType??'构件'}}</p></template>
        <template v-else>
          <p v-if="parts.length" class="preview-object-count"><strong>{{parts.length.toLocaleString('zh-CN')}}</strong> 个可选构件</p>
          <p class="pre-note">{{entry.hasPreview?'点选模型构件查看名称、编号和 IFC 类型。':'预览可用后可查看构件。'}}</p>
        </template>
      </section>
      <section class="dash-card pre-meta">
        <header><h2>施工进度、风险与物料</h2></header>
        <template v-if="office">
          <p class="pre-note">统计版本 {{office.title}} · V{{office.version}}</p>
          <dl class="pre-metrics"><div><dt>计划／实际</dt><dd>{{metrics.progress}}</dd></div><div><dt>逾期任务</dt><dd>{{metrics.overdue??'—'}}</dd></div><div><dt>现场问题</dt><dd>{{metrics.issues??'—'}}</dd></div><div><dt>物料异常</dt><dd>{{metrics.materials??'—'}}</dd></div></dl>
          <button class="dash-button pre-back" type="button" @click="emit('official')">返回施工版本</button>
        </template>
        <p v-else class="pre-status">待发布</p>
      </section>
    </aside>
  </div>
</template>
<style scoped>
.pre-meta,.pre-model{min-width:0}.pre-meta header,.pre-model header{padding:10px 12px}
.pre-meta>p,.pre-meta>h3,.pre-meta>strong,.pre-model>.pre-note{margin:.85rem 12px}.pre-meta>strong{display:block}.pre-status{color:#a7dcf7;font-weight:650}.pre-note{color:#a8bfd0}.pre-empty{display:grid;place-items:center;min-height:300px;color:#a8bfd0}
.pre-metrics{padding:0 12px;margin:6px 0 12px}.pre-metrics div{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid #29465c}.pre-metrics dd{margin:0}.pre-back{margin:0 12px 12px}
</style>
