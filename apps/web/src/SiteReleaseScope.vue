<script setup lang="ts">
defineProps<{
  project: string;
  area: string;
  release?: {id:string;serialNo?:string|null;title:string;version:number;status?:string;drawingName?:string|null;
    models?:{modelVersion:{id:string;name:string;modelCode:string;version:number}}[]};
}>();
</script>
<template>
  <section class="panel site-release" aria-label="施工引用的发布成果">
    <template v-if="release">
      <div><strong>{{ release.title }} · V{{ release.version }}</strong>
        <span :class="['state', release.status==='SUPERSEDED'?'pending':'published']">{{ release.status==='SUPERSEDED'?'历史发布版':'现行发布版' }}</span>
        <small>{{ release.serialNo ?? '' }}</small>
      </div>
      <div class="actions">
        <RouterLink v-for="{modelVersion} in release.models" :key="modelVersion.id" class="button compact"
          :to="{path:'/modules/bim/viewer',query:{project,area,model:modelVersion.id,release:release.id}}">{{ modelVersion.modelCode }} · 模型 V{{ modelVersion.version }}</RouterLink>
        <a v-if="release.drawingName" class="button compact" :href="'/api/v1/design/'+encodeURIComponent(project)+'/areas/'+encodeURIComponent(area)+'/submissions/'+release.id+'/drawing'">查看发布图纸</a>
        <RouterLink class="button compact" :to="{path:'/modules/construction/model',query:{project,area,release:release.id}}">发布成果详情</RouterLink>
      </div>
    </template>
    <p v-else class="muted">该区域暂无有效发布成果。待发布审批通过后，可选用归档的模型和图纸。</p>
  </section>
</template>
<style scoped>
.site-release{display:flex;justify-content:space-between;gap:7px 14px;align-items:center;flex-wrap:wrap;padding:9px 12px;margin:0 0 9px}
.site-release>div:first-child{display:flex;gap:6px 9px;align-items:center;flex-wrap:wrap}
.site-release p{margin:0}
</style>
