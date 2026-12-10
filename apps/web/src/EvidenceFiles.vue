<script setup lang="ts">
import type { SiteEvidence } from './api';
defineProps<{files?:SiteEvidence[];base:string}>();
const captureTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium'});
</script>
<template>
  <section v-if="files?.length" aria-label="照片与附件" class="evidence-list">
    <strong>照片与附件 · {{ files.length }}</strong>
    <ul><li v-for="item in files" :key="item.key"><a class="section-link" :href="'/api/v1/'+base+'/'+encodeURIComponent(item.key)">{{ item.name }}</a>
      <small>{{ Math.max(1,Math.ceil(item.bytes/1024)) }} KB</small><span v-if="item.capture" class="capture-meta">模拟截图 · {{item.capture.channel}} · {{captureTime.format(new Date(item.capture.capturedAt))}}<template v-if="item.capture.part"> · {{item.capture.part}}</template></span></li></ul>
  </section>
</template>
<style scoped>
.evidence-list{margin:8px 0;padding:8px 9px;border:1px solid var(--line);border-radius:7px}
.evidence-list ul{margin:3px 0 0;padding:0;list-style:none}
.evidence-list li{display:flex;align-items:baseline;gap:8px;overflow-wrap:anywhere;padding:2px 0}
.evidence-list small{white-space:nowrap}
.evidence-list li{flex-wrap:wrap}
.capture-meta{flex-basis:100%;color:var(--muted);font-size:11px}
</style>
