<script setup lang="ts">
import { computed } from 'vue';
import { showPage } from './session';
import UiIcon from './UiIcon.vue';
const props=defineProps<{project:string;area:string;current?:string}>();
const scope=computed(()=>({project:props.project||undefined,area:props.area||undefined}));
const steps=[
  {id:'model',title:'BIM 准备',note:'核对拟采用的模型版本、构件与算量。',icon:'bim',module:'bim',page:'components'},
  {id:'tasks',title:'任务与进度',note:'在同一区域确定设计范围，查看各任务所处状态。',icon:'projects',module:'workflow',page:'tasks'},
  {id:'submission',title:'设计成果送审',note:'把任务、模型版本、图纸及确认算量保存成送审版本。',icon:'workflow',module:'workflow',page:'submission'},
  {id:'reviews',title:'逐级审批',note:'通过后待发布。驳回后按审批意见修改。',icon:'check',module:'workflow',page:'reviews'},
  {id:'release',title:'发布与归档',note:'确认发布后，施工读取模型图纸，物料读取同版算量。',icon:'link',module:'workflow',page:'release'},
];
function to(item:typeof steps[number]) {
  return props.project && showPage(item.module,item.page,props.project,props.area)
    ? { name:'module',params:{moduleKey:item.module,pageKey:item.page},query:scope.value }:undefined;
}
</script>
<template>
  <section class="panel workflow-bridge" aria-label="从 BIM 送审到下游">
    <div class="bridge-header"><h2>从 BIM 送审到现场使用</h2>
      <span>发布版会把设计、施工和物料关联到同一份成果。</span></div>
    <ol>
      <li v-for="(step,index) in steps" :key="step.id">
        <component :is="to(step)?'RouterLink':'div'" v-bind="to(step)?{to:to(step)}:{}" :class="{active:current===step.id}">
          <span><UiIcon :name="step.icon" :size="15"/><strong>{{ step.title }}</strong></span>
          <small>{{ step.note }}</small>
        </component>
        <UiIcon v-if="index+1<steps.length" class="bridge-arrow" name="arrow" :size="14"/>
      </li>
    </ol>
    <div v-if="project && area" class="bridge-links">
      <RouterLink v-if="showPage('construction','model',project,area)" class="section-link" :to="{path:'/modules/construction/model',query:scope}">施工发布模型 <UiIcon name="upRight" :size="13"/></RouterLink>
      <RouterLink v-if="showPage('materials','overview',project,area)" class="section-link" :to="{path:'/modules/materials/overview',query:scope}">物料总览对账 <UiIcon name="upRight" :size="13"/></RouterLink>
    </div>
  </section>
</template>
<style scoped>
.workflow-bridge{padding:10px 12px;border-color:#dce5f4;margin-bottom:10px;background:#fbfcff}
.bridge-header{display:flex;flex-wrap:wrap;gap:3px 9px;align-items:baseline;margin-bottom:7px}
.bridge-header h2{font-size:15px}.bridge-header span{font-size:12px;color:var(--muted)}
.workflow-bridge ol{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:18px}
.workflow-bridge li{position:relative;min-width:0;display:flex}
.workflow-bridge li > :is(a,div){width:100%;padding:7px 8px;border:1px solid var(--line);border-radius:7px;background:white}
.workflow-bridge li > .active,.workflow-bridge li>a:hover{background:var(--blue-soft);border-color:#b8c9ea}
.workflow-bridge li span{display:flex;align-items:center;gap:4px;color:var(--ink);font-size:12px}
.workflow-bridge li small{display:block;margin-top:4px;font-size:11px}
.bridge-arrow{position:absolute;right:-16px;top:calc(50% - 7px);color:#5c78ab}
.bridge-links{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:5px;font-size:12px}
@media(max-width:720px){.workflow-bridge ol{grid-template-columns:1fr}.bridge-arrow{right:calc(50% - 7px);top:auto;bottom:-15px;transform:rotate(90deg)}}
</style>
