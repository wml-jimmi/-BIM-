<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import { read, write } from './api';
import type { PreviewComponent } from './design';
import { amountText, type AttributeResult, type CatalogType, type Comparison } from './bim-workbench';
import { parseCamera, type MeshPreview, type PreviewIndex } from './ifc-preview';
import IfcViewer from './IfcViewer.vue';
import BimTakeoffPanel from './BimTakeoffPanel.vue';

const props = defineProps<{ resource: string; components: PreviewComponent[]; requestedPart?: string; workbench?: boolean; mayMap?: boolean; mayRebuild?: boolean }>();
const route = useRoute();
const index = shallowRef<PreviewIndex>();
const previews = shallowRef<MeshPreview[]>([]);
const viewer = ref<InstanceType<typeof IfcViewer>>();
const workspace = ref<HTMLElement>();
const scope = ref('');
const selection = ref('');
const search = ref('');
const category = ref('');
const mappingOnly = ref(false);
const activeTab = ref<'attributes' | 'mapping' | 'takeoff'>(props.workbench ? 'mapping' : 'attributes');
const loadingIndex = ref(true);
const loadingGeometry = ref(false);
const rebuilding = ref(false);
const indexError = ref('');
const geometryError = ref('');
const rebuildError = ref('');
const indexRetry = ref(0);
const geometryRetry = ref(0);
const attributeRevision = ref(0);
const busy = ref(false);
const attributes = shallowRef<AttributeResult>();
const detailPending = ref(false);
const detailError = ref('');
const catalog = shallowRef<CatalogType[]>([]);
const mapping = ref<{ typeCode: string; extent: 'selected' | 'filter' }>({ typeCode: '', extent: 'selected' });
const mappingOverrides = shallowRef(new Map<string, CatalogType | null>());
const notice = ref('');
const actionError = ref('');
const link = ref('');
const comparing = ref(false);
const comparison = shallowRef<Comparison>();
const compareOpen = ref(false);

const modelPath = computed(() => props.resource.slice(0, -'/ifc-preview'.length));
const floors = computed(() => index.value?.mode === 'floors' ? index.value.floors : []);
const floorCount = computed(() => floors.value.filter(({ id }) => id !== 'shared').length);
const exterior = computed(() => index.value?.mode === 'floors' ? index.value.exteriorParts ?? [] : []);
const coverage = computed(() => index.value?.mode === 'floors' ? index.value.coverage : undefined);
const canShowAll = computed(() => floors.value.length <= 18
  && floors.value.reduce((total, floor) => total + floor.instanceCount, 0) <= 5500);
const batchWhole= computed(()=>scope.value==='all' && (floors.value.length>6 ||
  floors.value.reduce((total,floor)=>total+floor.instanceCount,0)>1200));
const outline = computed(() => scope.value === 'overview' ? floors.value.filter(({ id, bounds }) => id !== 'shared' && bounds) : []);
const currentFloor = computed(() => floors.value.find(({ id }) => id === scope.value));
const selectedPart = computed(() => props.components.find(({ code }) => code === selection.value));
const selectedFloor = computed(() => floors.value.find(({ parts }) => parts.includes(selection.value)));
const currentType = computed(() => attributes.value ? attributes.value.componentType
  : mappingOverrides.value.has(selection.value) ? mappingOverrides.value.get(selection.value) : selectedPart.value?.componentType);
const canEdit = computed(() => !!coverage.value);
const requestedScope = computed(() => typeof route.query.scope === 'string' ? route.query.scope : undefined);
const initialView = computed(() => scope.value === requestedScope.value && typeof route.query.view === 'string' ? parseCamera(route.query.view) : undefined);
const available = computed(() => {
  if (scope.value === 'legacy' || scope.value === 'all') return props.components;
  const codes = new Set(scope.value === 'exterior' ? exterior.value : currentFloor.value?.parts ?? []);
  return props.components.filter(({ code }) => codes.has(code));
});
const types = computed(() => [...new Set(available.value.flatMap(({ ifcType }) => ifcType ? [ifcType] : []))].sort());
function typeCode(part: PreviewComponent) {
  return mappingOverrides.value.has(part.code) ? mappingOverrides.value.get(part.code)?.code : part.componentType?.code;
}
const filtered = computed(() => {
  const term = search.value.toLocaleLowerCase().trim();
  return available.value.filter((part) => (!category.value || category.value === part.ifcType)
    && (!mappingOnly.value || !typeCode(part))
    && (!term || (part.code + ' ' + part.name + ' ' + (part.ifcType ?? '')).toLocaleLowerCase().includes(term)));
});
const listed = computed(() => selectedPart.value && !filtered.value.some(({ code }) => code === selection.value)
  ? [selectedPart.value, ...filtered.value] : filtered.value);
const mappedCount = computed(() => props.components.filter((part) => Boolean(typeCode(part))).length);
const targets = computed(() => mapping.value.extent === 'filter' ? filtered.value.map(({ code }) => code) : selection.value ? [selection.value] : []);
const suggested = computed(() => {
  const raw = attributes.value?.info?.typeName?.toLocaleLowerCase().trim();
  if (!raw) return;
  const candidates = catalog.value.filter(({ code, name }) => code.toLowerCase() === raw || name.toLocaleLowerCase() === raw);
  return candidates.length === 1 ? candidates[0] : undefined;
});

function applyIndex(next: PreviewIndex) {
  index.value = next;
  const target = props.requestedPart;
  const desired = requestedScope.value;
  const requestedFloor = target && floors.value.find(({ parts }) => parts.includes(target));
  const known = floors.value.some(({ id }) => id === desired) || (desired === 'all' && canShowAll.value && floorCount.value)
    || (desired === 'overview' && floorCount.value) || (desired === 'exterior' && exterior.value.length);
  if (next.mode === 'legacy') scope.value = 'legacy';
  else if (desired && known) scope.value = desired;
  else if (requestedFloor) scope.value = requestedFloor.id;
  else if (!floors.value.some(({ id, bounds }) => id !== 'shared' && bounds)) scope.value = 'shared';
  else scope.value = canShowAll.value ? 'all' : exterior.value.length ? 'exterior' : 'overview';
  selection.value = target ?? '';
}

watch([() => props.resource, indexRetry], async ([resource], _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  loadingIndex.value = true;
  indexError.value = '';
  try {
    const result = await read<PreviewIndex>(resource + '/index', controller.signal);
    if (!controller.signal.aborted) applyIndex(result);
  } catch (error) {
    if (!controller.signal.aborted) indexError.value = (error as Error).message;
  } finally {
    if (!controller.signal.aborted) loadingIndex.value = false;
  }
}, { immediate: true });

watch([scope, index, geometryRetry], async ([range], _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  previews.value = [];
  search.value = '';
  category.value = '';
  geometryError.value = '';
  if (!available.value.some(({ code }) => code === selection.value)) selection.value = '';
  const fetchFloors = range === 'all' ? floors.value.filter(({ bounds }) => bounds)
    : currentFloor.value?.bounds ? [currentFloor.value] : [];
  const paths = range === 'legacy' ? [props.resource]
    : range === 'exterior' ? [props.resource + '?floor=exterior']
    : fetchFloors.map(({ id }) => props.resource + '?floor=' + encodeURIComponent(id));
  loadingGeometry.value = paths.length > 0;
  if (!paths.length) return;
  try {
    const result = await Promise.all(paths.map((path) => read<MeshPreview>(path, controller.signal)));
    if (!controller.signal.aborted) previews.value = result;
  } catch (error) {
    if (!controller.signal.aborted) geometryError.value = (error as Error).message;
  } finally {
    if (!controller.signal.aborted) loadingGeometry.value = false;
  }
});

watch([selection, attributeRevision], async ([part], _, cleanup) => {
  const request = new AbortController();
  cleanup(() => request.abort());
  attributes.value = undefined;
  detailError.value = '';
  detailPending.value = Boolean(part);
  if (!part) return;
  try {
    const data = await read<AttributeResult>(modelPath.value + '/attributes/' + encodeURIComponent(part), request.signal);
    if (!request.signal.aborted) {
      attributes.value = data;
      if (mapping.value.extent === 'selected') mapping.value.typeCode = data.componentType?.code ?? '';
    }
  } catch (error) {
    if (!request.signal.aborted) detailError.value = (error as Error).message;
  } finally {
    if (!request.signal.aborted) detailPending.value = false;
  }
});

watch(activeTab, async (tab, _, cleanup) => {
  if (tab !== 'mapping' || catalog.value.length) return;
  const request = new AbortController();
  cleanup(() => request.abort());
  try {
    const data = await read<CatalogType[]>('catalog/components', request.signal);
    if (!request.signal.aborted) catalog.value = data;
  } catch (error) {
    if (!request.signal.aborted) actionError.value = (error as Error).message;
  }
}, { immediate: true });

async function rebuild() {
  rebuilding.value = true;
  rebuildError.value = '';
  const selected = selection.value;
  try {
    applyIndex(await write<PreviewIndex>(props.resource + '/rebuild', 'POST', {}));
    if (selected && available.value.some(({ code }) => code === selected)) selection.value = selected;
    attributeRevision.value += 1;
  } catch (error) {
    rebuildError.value = (error as Error).message;
  } finally {
    rebuilding.value = false;
  }
}

async function saveMapping(remove = false) {
  if (busy.value || targets.value.length < 1 || targets.value.length > 500) return;
  busy.value = true;
  notice.value = '';
  actionError.value = '';
  try {
    const result = await write<{ codes: string[]; changed: number; componentType: CatalogType | null }>(modelPath.value + '/mapping', 'PATCH', {
      partCodes: targets.value, typeCode: remove ? null : mapping.value.typeCode,
    });
    const next = new Map(mappingOverrides.value);
    for (const code of result.codes) next.set(code, result.componentType);
    mappingOverrides.value = next;
    attributeRevision.value += 1;
    notice.value = result.changed ? '已更新 ' + result.changed + ' 个构件的关联。' : '所选构件的关联已一致。';
  } catch (error) {
    actionError.value = (error as Error).message;
  } finally {
    busy.value = false;
  }
}

function selectFromModel(code: string) {
  if (scope.value === 'exterior' || batchWhole.value) {
    const floor = floors.value.find(({ parts }) => parts.includes(code));
    if (floor) scope.value = floor.id;
  }
  selection.value = code;
}

async function compare() {
  compareOpen.value = !compareOpen.value;
  if (!compareOpen.value || comparison.value !== undefined) return;
  comparing.value = true;
  actionError.value = '';
  try {
    comparison.value = await read<Comparison>(modelPath.value + '/compare');
  } catch (error) {
    actionError.value = (error as Error).message;
  } finally {
    comparing.value = false;
  }
}

async function fullScreen() {
  actionError.value = '';
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await workspace.value?.requestFullscreen();
  } catch {
    actionError.value = '当前浏览器无法切换全屏。';
  }
}

async function shareView() {
  const pose = viewer.value?.capture();
  if (!pose) return;
  const [, project, , area, , model] = modelPath.value.split('/');
  const url = new URL('/modules/bim/viewer', window.location.origin);
  url.searchParams.set('project', decodeURIComponent(project));
  url.searchParams.set('area', decodeURIComponent(area));
  url.searchParams.set('model', model);
  url.searchParams.set('scope', scope.value);
  if (selection.value) url.searchParams.set('part', selection.value);
  url.searchParams.set('view', JSON.stringify(pose));
  link.value = url.href;
  notice.value = '已生成当前视角链接。';
  try {
    await navigator.clipboard?.writeText(url.href);
    if (navigator.clipboard) notice.value = '当前视角链接已复制。';
  } catch {
    // The link remains available as a text field.
  }
}
</script>

<template>
  <div v-if="loadingIndex" class="workbench-message" role="status">正在读取模型索引…</div>
  <div v-else-if="indexError" class="workbench-message" role="alert">{{ indexError }} <button @click="indexRetry++">重试</button></div>
  <div v-else ref="workspace" class="ifc-workspace">
    <div class="workbench-actions">
      <div>
        <strong class="wb-title">模型工作台</strong>
        <span v-if="coverage" class="wb-muted"> {{ mappedCount }}/{{ components.length }} 已关联</span>
      </div>
      <div class="wb-buttons">
        <button v-if="!coverage && mayRebuild" type="button" class="button compact" :disabled="rebuilding" @click="rebuild">{{ rebuilding ? '正在生成…' : (index?.mode === 'legacy' ? '生成楼层视图' : '生成外观与属性') }}</button>
        <button type="button" class="button compact" :aria-expanded="compareOpen" @click="compare">比较上一版</button>
        <button type="button" class="button compact" :disabled="!viewer" @click="shareView">复制当前视角</button>
        <button type="button" class="button compact" @click="fullScreen">全屏切换</button>
      </div>
    </div>
    <p v-if="rebuildError || actionError" class="form-message" role="alert">{{ rebuildError || actionError }}</p>
    <p v-if="notice" class="saved" role="status">{{ notice }}</p>
    <label v-if="link" class="wb-field">当前视角链接<input readonly :value="link" @focus="($event.target as HTMLInputElement).select()"></label>

    <section v-if="compareOpen" class="comparison" aria-label="版本对比">
      <p v-if="comparing" role="status">正在读取上一版本…</p>
      <p v-else-if="comparison === null">同一模型编码下暂无上一版 IFC。</p>
      <template v-else-if="comparison">
        <strong>V{{ comparison.previous }} → V{{ comparison.current }} · {{ comparison.changes.length }} 项变化 · {{ comparison.ambiguous }} 个标识待核</strong>
        <p class="wb-muted">{{ comparison.compareAttributes ? '按 GlobalId 核对名称、类型、材料、属性和工程量。' : '现有索引可核对名称与 IFC 类型。补齐两版属性索引后可以对比参数。' }}</p>
        <ol v-if="comparison.changes.length">
          <li v-for="change in comparison.changes.slice(0, 50)" :key="change.id">
            {{ change.status }} · {{ change.name }}
            <button v-if="change.part" type="button" class="button compact" @click="scope = floors.find(({ parts }) => parts.includes(change.part!))?.id ?? scope; selection = change.part">{{ change.part }}</button>
          </li>
        </ol>
        <p v-if="comparison.changes.length > 50" class="wb-muted">列表显示前 50 项变化。</p>
      </template>
    </section>

    <div class="wb-grid">
      <aside class="wb-column navigator" aria-label="模型导航">
        <h3>模型导航</h3>
        <template v-if="index?.mode === 'floors' && floorCount">
          <label class="wb-field" for="ifc-floor">楼层</label>
          <select id="ifc-floor" v-model="scope">
            <option v-if="canShowAll" value="all">整栋模型（真实几何）</option>
            <option v-if="exterior.length" value="exterior">仅 IFC 外部构件（{{ exterior.length }} 件）</option>
            <option value="overview">楼层轮廓导航</option>
            <option v-for="floor in floors" :key="floor.id" :value="floor.id">{{ floor.name }}（{{ floor.parts.length }} 构件）</option>
          </select>
          <span class="wb-muted">共 {{ floorCount }} 层</span>
        </template>
        <span v-else-if="index?.mode === 'floors'" class="wb-muted">整模构件</span>
        <span v-else class="wb-muted">整模预览</span>
        <p v-if="scope === 'all'" class="wb-muted">{{ batchWhole?'显示所有楼层的实体几何，点选构件可进入所在楼层。':'显示所有楼层的实体几何，可以选中构件查看属性。' }}</p>
        <p v-else-if="scope === 'exterior'" class="wb-muted">此视图只显示源 IFC 标记的外部构件。点选构件可进入所在楼层。</p>
        <p v-else-if="scope === 'overview'" class="wb-muted">点选轮廓加载楼层细节。</p>
        <template v-if="available.length">
          <label class="wb-field" for="ifc-category">构件分类</label>
          <select id="ifc-category" v-model="category">
            <option value="">全部分类</option><option v-for="type in types" :key="type">{{ type }}</option>
          </select>
          <label class="wb-field" for="ifc-search">搜索构件</label>
          <input id="ifc-search" v-model="search" type="search" placeholder="名称、类型或编码">
          <label class="wb-checked"><input v-model="mappingOnly" type="checkbox"> 仅未关联</label>
          <label class="wb-field" for="ifc-part">选择构件</label>
          <select id="ifc-part" v-model="selection" @change="batchWhole && selection && selectFromModel(selection)">
            <option value="">选择当前范围的构件</option>
            <option v-for="part in listed" :key="part.code" :value="part.code">{{ part.name }} · {{ part.code }}</option>
          </select>
          <span class="wb-muted">{{ filtered.length }} 个符合筛选</span>
        </template>
        <details v-if="coverage" class="wb-coverage">
          <summary>模型数据检查</summary>
          <span>属性 {{ coverage.withProperties }}/{{ coverage.parts }}</span>
          <span>材料 {{ coverage.withMaterials }}/{{ coverage.parts }}</span>
          <span>工程量 {{ coverage.withQuantities }}/{{ coverage.parts }}</span>
        </details>
      </aside>

      <div class="wb-canvas">
        <p v-if="loadingGeometry" role="status" class="workbench-message">正在加载{{ currentFloor ? currentFloor.name : '模型' }}的三维构件…</p>
        <p v-else-if="geometryError" role="alert" class="workbench-message">{{ geometryError }} <button @click="geometryRetry++">重试</button></p>
        <IfcViewer v-else-if="previews.length || outline.length" ref="viewer" :previews="previews" :outline="outline"
          :selection="selection" :exterior="scope === 'exterior'" :batch-geometry="batchWhole" :initial-view="initialView"
          :focus-on-load="requestedPart && requestedPart === selection ? requestedPart : undefined"
          @select="selectFromModel" @open-floor="scope = $event" />
        <p v-else class="workbench-message">当前范围没有可显示的三维构件。</p>
      </div>

      <aside class="wb-column inspector" aria-label="构件属性">
        <div class="wb-buttons" role="group" aria-label="构件面板">
          <button type="button" class="button compact" :aria-pressed="activeTab === 'attributes'" @click="activeTab = 'attributes'">模型属性</button>
          <button type="button" class="button compact" :aria-pressed="activeTab === 'mapping'" @click="activeTab = 'mapping'">平台关联</button>
        </div>
        <button type="button" class="button compact takeoff-jump" :aria-expanded="activeTab === 'takeoff'"
          @click="activeTab = activeTab === 'takeoff' ? 'attributes' : 'takeoff'">设计算量试算</button>
        <template v-if="activeTab !== 'mapping'">
          <p v-if="!selectedPart" class="wb-muted">选择构件查看属性及工程量。</p>
          <template v-else>
            <dl class="part-properties">
              <dt>构件编码</dt><dd>{{ selectedPart.code }}</dd>
              <dt>构件名称</dt><dd>{{ selectedPart.name }}</dd>
              <dt v-if="selectedFloor">楼层</dt><dd v-if="selectedFloor">{{ selectedFloor.name }}</dd>
              <dt v-if="selectedPart.ifcType">IFC 类型</dt><dd v-if="selectedPart.ifcType">{{ selectedPart.ifcType }}</dd>
              <dt v-if="selectedPart.ifcGlobalId">GlobalId</dt><dd v-if="selectedPart.ifcGlobalId">{{ selectedPart.ifcGlobalId }}</dd>
              <dt>关联构件类型</dt><dd>{{ currentType?.name ?? '未关联' }}</dd>
            </dl>
            <p v-if="detailPending" role="status" class="wb-muted">正在读取 IFC 属性…</p>
            <p v-else-if="detailError" class="form-message" role="alert">{{ detailError }}</p>
            <template v-else-if="attributes?.info">
              <p v-if="attributes.info.typeName" class="wb-muted">原模型类型 {{ attributes.info.typeName }}</p>
              <details open class="wb-detail">
                <summary>IFC 材料（{{ attributes.info.materials.length }}）</summary>
                <p class="wb-muted">{{ attributes.info.materials.join('、') || '此构件缺少材料记录。' }}</p>
              </details>
              <details open class="wb-detail">
                <summary>IFC 工程量（{{ attributes.info.quantities.length }}）</summary>
                <ul><li v-for="row in attributes.info.quantities" :key="row.key"><strong>{{ row.name }}</strong> {{ amountText(row.value) }} {{ row.unit ?? '单位缺失' }}<small>{{ row.group }} · {{ row.source }}<span v-if="row.method"> · {{ row.method }}</span></small></li></ul>
                <p v-if="!attributes.info.quantities.length" class="wb-muted">此构件缺少工程量记录。</p>
              </details>
              <details class="wb-detail">
                <summary>原始属性（{{ attributes.info.properties.length }}）</summary>
                <ul><li v-for="row in attributes.info.properties" :key="row.group + '/' + row.name"><strong>{{ row.name }}</strong> {{ row.value }} {{ row.unit }}<small>{{ row.group }} · {{ row.source }}</small></li></ul>
              </details>
            </template>
            <p v-else class="wb-muted">生成外观与属性后可读取原始 IFC 数据。</p>
          </template>
        </template>

        <template v-else>
          <div v-if="attributes?.componentType" class="wb-type-card">
            <strong>{{ attributes.componentType.name }}</strong>
            <p>材料 {{ attributes.componentType.materials.map(({ name }) => name).join('、') || '待维护' }}</p>
            <p>规范 {{ attributes.componentType.standards.map(({ code, revision }) => code + ' ' + revision).join('、') || '待维护' }}</p>
          </div>
          <RouterLink to="/modules/foundation/components">打开基础构件类型库</RouterLink>
          <fieldset class="design-fieldset wb-mapping" :disabled="busy || !canEdit">
            <label for="bim-map-extent">关联范围</label>
            <select id="bim-map-extent" v-model="mapping.extent">
              <option value="selected">仅当前构件</option><option value="filter">当前筛选结果</option>
            </select>
            <label for="bim-map-type">标准构件类型</label>
            <select id="bim-map-type" v-model="mapping.typeCode">
              <option value="">选择基础库类型</option><option v-for="type in catalog" :key="type.code" :value="type.code">{{ type.name }} · {{ type.code }}</option>
            </select>
            <button v-if="suggested" type="button" class="button compact" @click="mapping.typeCode = suggested.code">选用匹配 {{ suggested.name }}</button>
            <span class="wb-muted">将处理 {{ targets.length }} 个构件<span v-if="targets.length > 500">，请缩小筛选至 500 个以内</span></span>
            <div class="wb-buttons">
              <button type="button" class="button primary compact" :disabled="!mayMap || !mapping.typeCode || !targets.length || targets.length > 500" @click="saveMapping()">保存关联</button>
              <button type="button" class="button compact" :disabled="mapping.extent !== 'selected' || !attributes?.componentType" @click="saveMapping(true)">解除关联</button>
            </div>
          </fieldset>
          <p v-if="!canEdit" class="wb-muted">请先从原件生成外观与属性。</p>
        </template>
      </aside>
    </div>
    <BimTakeoffPanel v-if="activeTab === 'takeoff'" :resource="modelPath" :revision="attributeRevision" :writable="mayMap" />
  </div>
</template>

<style scoped>
.ifc-workspace { display: grid; gap: 12px; padding: 14px; min-width: 0; background: #fff; }
.ifc-workspace:fullscreen { overflow: auto; display: block; padding: 18px; }
.ifc-workspace:fullscreen .wb-grid { margin: 15px 0; }
.ifc-workspace:fullscreen .wb-canvas :deep(.ifc-canvas) { height: max(440px, 68vh); }
.wb-title { margin-right: 8px; } .workbench-actions { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; justify-content: space-between; }
.wb-buttons { display: flex; flex-wrap: wrap; gap: 6px; }
.wb-buttons button[aria-pressed="true"] { border-color: #aebeea; color: var(--blue); background: var(--blue-soft); }
.wb-grid { display: grid; grid-template-columns: minmax(140px, .95fr) minmax(0, 4fr) minmax(198px, 1.35fr); gap: 12px; align-items: start; min-width: 0; }
.wb-canvas { min-width: 0; }
.wb-column { min-width: 0; display: grid; align-content: start; gap: 7px; border: 1px solid var(--line); padding: 11px; border-radius: 8px; font-size: 13px; color: var(--ink); background: var(--surface-soft); }
.wb-column h3 { margin: 0 0 4px; font-size: 15px; }
.wb-column select, .wb-column input:not([type=checkbox]), .wb-field input { min-width: 0; width: 100%; padding: 7px; border: 1px solid var(--line-strong); border-radius: 6px; color: var(--ink); background: #fff; font: inherit; }
.wb-field { font-size: 13px; font-weight: 600; }
.wb-field input { display: block; margin-top: 4px; font-weight: 400; }
.wb-checked { display: flex; align-items: center; gap: 4px; }
.wb-muted { color: var(--muted); font-size: 12px; margin: 0; }
.wb-mapping { display: grid; gap: 7px; }
.wb-coverage { margin-top: 4px; font-size: 12px; }
.wb-coverage span, .wb-detail small { display: block; color: var(--muted); }
.wb-detail { border-top: 1px solid var(--line); padding: 7px 0 0; }
.wb-detail summary, .wb-coverage summary { cursor: pointer; font-weight: 600; }
.wb-detail ul { margin: 6px 0 0; padding-left: 16px; max-height: 240px; overflow: auto; }
.wb-detail li { margin: 0 0 6px; overflow-wrap: anywhere; }
.wb-type-card { padding: 7px; background: var(--blue-soft); border-radius: 6px; }
.wb-type-card p { margin: 3px 0 0; }
.workbench-message { padding: 16px; margin: 0; color: var(--muted); }
.comparison { padding: 10px 12px; background: #fbf7ee; border-radius: 7px; font-size: 13px; }
.comparison ol { max-height: 240px; overflow: auto; }
.inspector dd { overflow-wrap: anywhere; min-width: 0; }
.takeoff-jump { justify-self: start; }
@media (max-width: 1000px) { .wb-grid { grid-template-columns: minmax(135px, .85fr) minmax(0, 3fr); } .inspector { grid-column: 1 / -1; } }
@media (max-width: 630px) { .wb-grid { grid-template-columns: minmax(0, 1fr); } .ifc-workspace { padding: 9px; } .wb-canvas { grid-row: 1; } }
</style>

