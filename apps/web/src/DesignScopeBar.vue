<script setup lang="ts">
import { computed, useId } from 'vue';
import type { AreaSummary, ProjectSummary } from './api';
import UiIcon from './UiIcon.vue';

const props = defineProps<{
  projects: ProjectSummary[];
  areas: AreaSummary[];
  project: string;
  area: string;
  busy: boolean;
  toolbar?: boolean;
}>();
const emit = defineEmits<{ project: [code: string]; area: [code: string] }>();
const projectId = useId();
const areaId = useId();
const selectedProject = computed(() => props.projects.find(({ code }) => code === props.project));
const selectedArea = computed(() => props.areas.find(({ code }) => code === props.area));
const changeProject = (event: Event) => emit('project', (event.target as HTMLSelectElement).value);
const changeArea = (event: Event) => emit('area', (event.target as HTMLSelectElement).value);
function areaLabel(entry: AreaSummary) {
  const position = [entry.building, entry.facade].filter(Boolean).join(' / ');
  return position ? entry.name + ' · ' + position : entry.name;
}
</script>

<template>
  <section class="scope-panel" :class="{'scope-toolbar':toolbar}" aria-label="项目筛选">
    <div class="scope-head">
      <h2><UiIcon name="projects" :size="16" />项目筛选</h2>
      <RouterLink v-if="selectedProject" class="scope-manage" :to="{ name: 'project-areas', params: { code: selectedProject.code }, query: { area: area || undefined }, hash: '#area-workspace' }">查看项目与区域 <UiIcon name="upRight" :size="13" /></RouterLink>
    </div>
    <div class="scope-layout">
      <div class="scope-controls">
        <div class="scope-field">
          <label :for="projectId">项目</label>
          <select :id="projectId" :value="project" :disabled="busy || !projects.length" @change="changeProject">
            <option v-if="!project || !projects.length" value="" disabled>{{ busy ? '正在读取项目' : '暂无可选项目' }}</option>
            <option v-for="entry in projects" :key="entry.code" :value="entry.code">{{ entry.name }}</option>
          </select>
        </div>
        <div class="scope-field">
          <label :for="areaId">区域</label>
          <select :id="areaId" :value="area" :disabled="busy || !areas.length" @change="changeArea">
            <option v-if="!area || !areas.length" value="" disabled>{{ busy ? '正在读取区域' : '暂无可选区域' }}</option>
            <option v-for="entry in areas" :key="entry.code" :value="entry.code">{{ areaLabel(entry) }}</option>
          </select>
        </div>
      </div>
      <dl class="scope-facts" aria-live="polite" aria-label="当前项目和区域信息">
        <div><dt>项目编码</dt><dd>{{ selectedProject?.code ?? '—' }}</dd></div>
        <div><dt>区域编码</dt><dd>{{ selectedArea?.code ?? '—' }}</dd></div>
        <div><dt>楼栋</dt><dd>{{ selectedArea ? (selectedArea.building || '未登记') : '—' }}</dd></div>
        <div><dt>立面</dt><dd>{{ selectedArea ? (selectedArea.facade || '未登记') : '—' }}</dd></div>
      </dl>
    </div>
    <div v-if="$slots.default" class="scope-extra"><slot /></div>
  </section>
</template>

<style scoped>
.scope-panel { min-width: 0; margin-bottom: 12px; padding: 10px 13px 12px; border: 1px solid var(--cream-line); border-radius: 10px; background: var(--surface); }
.scope-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; margin: 0 0 8px; }
.scope-head h2, .scope-manage { display: inline-flex; align-items: center; gap: 6px; color: var(--blue); }
.scope-head h2 { font-size: 14px; }
.scope-manage { font-size: 12px; }
.scope-manage:hover { text-decoration: underline; }
.scope-layout { display: grid; grid-template-columns: minmax(250px, .9fr) minmax(0, 1.1fr); align-items: end; gap: 8px 14px; }
.scope-controls { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; }
.scope-field, .scope-extra :deep(label) { display: grid; gap: 3px; color: var(--ink); font-size: 12px; font-weight: 630; min-width: 0; }
.scope-panel select { width: 100%; min-width: 0; padding: 6px 8px; min-height: 34px; border: 1px solid var(--line-strong); border-radius: 7px; color: var(--ink); background: var(--surface); overflow: hidden; text-overflow: ellipsis; }
.scope-facts { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 7px; margin: 0; padding: 6px 8px; border: 1px solid #eee7da; background: #fffcf5; border-radius: 7px; }
.scope-facts > div { min-width: 0; padding-inline: 3px; }
.scope-facts dt { font-size: 11px; color: var(--muted); }
.scope-facts dd { margin: 0; color: var(--ink); font-weight: 640; font-size: 12px; overflow-wrap: anywhere; }
.scope-extra { display: flex; align-items: end; gap: 8px; flex-wrap: wrap; }
.scope-extra:empty { display: none; }
.scope-extra:not(:empty) { margin-top: 8px; }
.scope-extra :deep(label) { flex: 1 1 170px; max-width: 300px; }
.scope-toolbar { display:grid; gap:10px; grid-template-columns:minmax(0,1fr) auto; align-items:start; padding:11px 14px 12px; border-color:var(--line); }
.scope-toolbar .scope-head { grid-column:1/-1; margin:0; }
.scope-toolbar .scope-layout { display:contents; }
.scope-toolbar .scope-controls { gap:10px; align-self:start; }
.scope-toolbar .scope-facts { grid-column:1/-1; grid-row:3; display:flex; flex-wrap:wrap; gap:6px 20px; border:0; padding:6px 10px; background:#f1f4fa; }
.scope-toolbar .scope-facts > div { display:flex; gap:5px; align-items:baseline; }
.scope-toolbar .scope-extra:not(:empty) { margin-top:0; gap:8px; min-width:0; }
.scope-toolbar .scope-extra :deep(label) { flex:1 1 110px; }
.scope-toolbar .scope-extra :deep(:is(input,select)) { min-width:0; height:34px; border:1px solid var(--line-strong); border-radius:7px; background:#fff; padding:6px 8px; color:var(--ink); }
@media(max-width:930px) {
  .scope-toolbar { grid-template-columns:minmax(0,1fr); }
  .scope-toolbar .scope-facts { grid-row:auto; order:4; }
}
@media (max-width: 750px), (min-width: 851px) and (max-width: 1030px) { .scope-layout { grid-template-columns: minmax(0,1fr); } }
@media (max-width: 460px) {
  .scope-panel { padding: 9px; }
  .scope-facts { grid-template-columns: repeat(2,minmax(0,1fr)); }
}
</style>
