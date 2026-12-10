<script setup lang="ts">
import { designStatus, type DesignSubmission } from './design';
defineProps<{
  version?: Pick<DesignSubmission,'id'|'title'|'version'|'serialNo'|'models'> & Partial<Pick<DesignSubmission,'status'|'bimCoverage'|'drawingName'>>;
  designPath: string;
}>();
</script>

<template>
  <dl v-if="version" class="design-version-facts">
    <div><dt>成果</dt><dd>{{ version.title }} · V{{ version.version }} <span v-if="version.status">{{ designStatus[version.status] }}</span></dd></div>
    <div><dt>引用 BIM</dt><dd>{{ version.models.map(({modelVersion})=>modelVersion.modelCode + ' · V' + modelVersion.version).join('、') || '—' }}</dd></div>
    <div><dt>图纸</dt><dd><a v-if="version.drawingName" class="section-link" :href="'/api/v1/' + designPath + '/submissions/' + version.id + '/drawing'">{{ version.drawingName }}</a><span v-else>未附图纸</span></dd></div>
    <div v-if="version.bimCoverage"><dt>确认算量</dt><dd>{{ version.bimCoverage.confirmed }} / {{ version.bimCoverage.linked }} 个模型已确认</dd></div>
  </dl>
  <p v-else class="muted">本任务暂无生效版。</p>
</template>

<style scoped>
.design-version-facts { display:grid; gap:6px; margin:0; }
.design-version-facts div { display:grid; grid-template-columns:65px minmax(0,1fr); gap:8px; }
.design-version-facts dt { color:var(--muted); }
.design-version-facts dd { margin:0; overflow-wrap:anywhere; }
.design-version-facts dd span:not(:only-child) { margin-left:5px; color:var(--muted); }
</style>
