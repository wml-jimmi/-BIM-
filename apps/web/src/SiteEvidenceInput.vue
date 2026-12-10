<script setup lang="ts">
const files=defineModel<File[]>({required:true});
const props=defineProps<{busy?:boolean}>();
import { ref } from 'vue';
const error=ref('');
function append(event:Event) {
  const input=event.target as HTMLInputElement;
  const next=[...files.value,...Array.from(input.files ?? [])];
  input.value='';
  if(next.length>5) { error.value='每次最多上传 5 个附件。'; return; }
  if(next.some(file=>file.size>8*1024*1024)) { error.value='单个附件不能超过 8 MB。'; return; }
  files.value=next;error.value='';
}
</script>
<template>
  <fieldset class="evidence-input" :disabled="props.busy">
    <legend>照片与附件（选填）</legend>
    <div class="evidence-actions">
      <label class="button compact">拍照<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" @change="append"/></label>
      <label class="button compact">上传附件<input type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf,.docx,.xlsx" @change="append"/></label>
      <small>{{ files.length }} / 5，单个最多 8 MB</small>
    </div>
    <ul v-if="files.length"><li v-for="(file,index) in files" :key="index">{{ file.name }}
      <button type="button" class="button compact" :aria-label="'移除 '+file.name" @click="files=files.filter((_,i)=>i!==index)">移除</button></li></ul>
    <p v-if="error" class="form-message" role="alert">{{ error }}</p>
  </fieldset>
</template>
<style scoped>
.evidence-input{min-width:0;border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.evidence-actions{display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap}
.evidence-actions label{position:relative;overflow:hidden;cursor:pointer}
.evidence-actions label:focus-within{outline:2px solid var(--focus);outline-offset:1px}
.evidence-actions input{cursor:pointer;opacity:0;position:absolute;inset:0;width:100%;height:100%}
.evidence-input ul{padding-left:16px;margin:6px 0 0}
.evidence-input li{max-width:100%;overflow-wrap:anywhere;padding:2px 0}
</style>
