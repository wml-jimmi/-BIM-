<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { read, write } from './api';
import RhinoScene from './RhinoScene.vue';
import type { PublishedIfc, Registration, RhinoIndex, RhinoLayer, RhinoRecord } from './rhino-model';
const props = defineProps<{collection:string; id:string; project:string; area:string; mayRegister:boolean}>();
const resource = computed(() => props.collection + '/' + props.id);
const index = shallowRef<RhinoIndex>();
const record = ref<RhinoRecord>();
const published = ref<PublishedIfc[]>([]);
const layerQuery = ref('');
const visible = shallowRef(new Set<number>());
const selected = shallowRef<{layer:RhinoLayer; span:RhinoLayer['spans'][number]}>();
const showRhino = ref(true);
const showIfc = ref(false);
const registration = computed(() => record.value?.registration);
const registered = computed(() => published.value.some(row => row.id === registration.value?.modelId));
const filter = computed(() => index.value?.layers.filter(layer => layer.name.toLowerCase().includes(layerQuery.value.trim().toLowerCase())) ?? []);
const form = ref<Registration>({modelId:'', east:0, north:0, up:0, rotation:0});
const confirmed = ref(false);
const saving = ref(false);
const busy = ref(false);
const error = ref('');
const registrationMessage = ref('');
const stagedIfc = computed(() => published.value.find(row => row.id === form.value.modelId) ?? published.value[0]);
watch(resource, async (_, __, cleanup) => {
  const request = new AbortController();
  cleanup(() => request.abort());
  const { signal } = request;
  busy.value = true;
  error.value = '';
  try {
    const [rows, asset, candidates] = await Promise.all([
      read<RhinoRecord[]>(props.collection, signal), read<RhinoIndex>(resource.value + '/preview', signal),
      read<PublishedIfc[]>(resource.value + '/published-ifc', signal),
    ]);
    if (signal.aborted) return;
    const item = rows.find(row => row.id === props.id);
    if (!item) throw Error('没有找到施工详模记录。');
    record.value = item;
    published.value = candidates;
    form.value = item.registration ?? {modelId:candidates[0]?.id ?? '', east:0, north:0, up:0, rotation:0};
    visible.value = new Set(asset.layers.filter(layer => layer.visible).map(layer => layer.id));
    if (!visible.value.size) visible.value = new Set(asset.layers.map(layer => layer.id));
    index.value = asset;
  } catch (reason) {
    if (!signal.aborted) error.value = (reason as Error).message;
  } finally {
    if (!signal.aborted) busy.value = false;
  }
}, {immediate:true});

function changeLayer(id:number, value:boolean) {
  const updated = new Set(visible.value);
  if (value) updated.add(id);
  else updated.delete(id);
  visible.value = updated;
}
function showAll(value:boolean) {
  const updated = new Set(visible.value);
  for (const row of filter.value) {
    if (value) updated.add(row.id);
    else updated.delete(row.id);
  }
  visible.value = updated;
}
async function saveRegistration() {
  if (saving.value || !confirmed.value) return;
  saving.value = true;
  registrationMessage.value = '';
  try {
    record.value = await write<RhinoRecord>(resource.value + '/registration', 'POST', {...form.value, confirmed:confirmed.value});
    confirmed.value = false;
    showIfc.value = true;
    registrationMessage.value = '已保存坐标参数。';
  } catch (reason) { registrationMessage.value = (reason as Error).message; }
  finally { saving.value = false; }
}
</script>

<template>
  <section class="panel">
    <div class="panel-heading">
      <div><h2>{{record ? record.name+' · V'+record.version : '幕墙施工详模'}}</h2>
        <p v-if="index" class="muted">3DM · {{index.parts.toLocaleString()}} 个可浏览对象 · {{index.layers.length}} 个几何图层
          <span v-if="index.unmeshed"> · {{index.unmeshed}} 个曲面或网格对象没有渲染网格</span>
        </p>
      </div>
      <div class="actions">
        <RouterLink v-if="stagedIfc" class="button compact" :to="{path:'/modules/bim/viewer',query:{project,area:stagedIfc.area,model:stagedIfc.id,rhinoBack:id,rhinoArea:area}}">查看现行发布 BIM</RouterLink>
        <RouterLink class="button compact" :to="{path:'/modules/bim/models',query:{project,area}}">项目模型库</RouterLink>
      </div>
    </div>
    <p v-if="busy || error" class="notice" :role="error ? 'alert' : 'status'">{{error || '正在读取施工详模…'}}</p>
    <template v-if="index">
      <div class="rhino-view-tools">
        <label><input v-model="showRhino" type="checkbox">3DM 详模</label>
        <label><input v-model="showIfc" type="checkbox" :disabled="!registered">叠加发布版 IFC</label>
        <span class="rhino-calibration">{{registered?'已配准':'待配准'}}</span>
        <details v-if="mayRegister && published.length">
          <summary>坐标配准</summary>
          <form class="record-form calibration-form" @submit.prevent="saveRegistration">
            <p class="muted">以发布模型预览坐标为基准，填写 Rhino 原点在其中的东、北、标高及朝北旋转角。</p>
            <label>发布模型<select v-model="form.modelId" required><option v-for="row in published" :key="row.id" :value="row.id">{{row.name}} · V{{row.version}} · {{row.area}}</option></select></label>
            <div class="calibration-grid">
              <label>东向（m）<input v-model.number="form.east" required type="number" step="any"></label>
              <label>北向（m）<input v-model.number="form.north" required type="number" step="any"></label>
              <label>标高（m）<input v-model.number="form.up" required type="number" step="any"></label>
              <label>旋转（°）<input v-model.number="form.rotation" required type="number" step="any" min="-360" max="360"></label>
            </div>
            <label><input v-model="confirmed" type="checkbox">已核对项目基准点与方向</label>
            <button class="button compact primary" type="submit" :disabled="saving || !confirmed">保存配准</button>
            <span v-if="registrationMessage" role="status">{{registrationMessage}}</span>
          </form>
        </details>
        <span v-else-if="!published.length" class="muted">同楼栋暂无可用的现行发布 IFC</span>
      </div>
      <div class="rhino-view-layout">
        <aside class="rhino-layers">
          <h3>模型图层</h3>
          <input v-model="layerQuery" placeholder="搜索钢构、龙骨、铝板" type="search" aria-label="搜索 3DM 图层">
          <div class="actions"><button type="button" class="button compact" @click="showAll(true)">显示结果</button><button type="button" class="button compact" @click="showAll(false)">隐藏结果</button></div>
          <div class="layer-list">
            <label v-for="layer in filter" :key="layer.id" :title="layer.name">
              <input type="checkbox" :checked="visible.has(layer.id)" @change="changeLayer(layer.id,($event.target as HTMLInputElement).checked)">
              <span>{{layer.name.split('::').at(-1)}} <small>{{layer.name}}</small></span>
            </label>
            <p v-if="!filter.length" class="muted">没有匹配的图层。</p>
          </div>
        </aside>
        <RhinoScene :resource="resource" :index="index" :visible="visible" :show-rhino="showRhino" :show-ifc="showIfc" :registration="registered?registration:undefined" @pick="(layer,span)=>selected={layer,span}" />
        <aside class="rhino-attributes" aria-label="3DM 对象属性">
          <h3>对象属性</h3>
          <template v-if="selected">
            <strong>{{selected.span.object.name || selected.span.object.type}}</strong>
            <dl>
              <dt>图层</dt><dd>{{selected.layer.name}}</dd>
              <dt>原始对象 ID</dt><dd>{{selected.span.object.id}}</dd>
              <dt>材质索引</dt><dd>{{selected.span.object.materialIndex}}</dd>
              <dt>对象颜色</dt><dd>{{Object.values(selected.span.object.objectColor).slice(0,3).join(', ')}}</dd>
              <template v-for="(value,key) in selected.span.object.userStrings" :key="key"><dt>{{key}}</dt><dd>{{value}}</dd></template>
              <template v-if="selected.span.member"><dt>块内对象 ID</dt><dd>{{selected.span.member.id}}</dd>
                <template v-for="(value,key) in selected.span.member.userStrings" :key="key"><dt>{{key}}</dt><dd>{{value}}</dd></template>
              </template>
            </dl>
          </template>
          <p v-else class="muted">点选模型以查看原始属性。</p>
        </aside>
      </div>
    </template>
  </section>
</template>

<style scoped>
.rhino-view-tools {display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid var(--line,#dae1e9)}
.rhino-view-tools label {display:flex;align-items:center;gap:6px}
.rhino-calibration {padding:3px 7px;border-radius:5px;background:#ecf3fb;color:#154371}
.calibration-form {display:grid;gap:10px;margin-top:10px;max-width:600px}
.calibration-grid {display:flex;flex-wrap:wrap;gap:8px}
.calibration-grid input {width:6.5rem}
.rhino-view-layout {display:grid;grid-template-columns:minmax(150px,1fr) minmax(0,3.6fr) minmax(150px,1fr);gap:12px;padding:12px}
.rhino-layers,.rhino-attributes {min-width:0;overflow-wrap:anywhere;padding:10px;border:1px solid var(--line,#dae1e9);border-radius:8px}
.rhino-layers h3,.rhino-attributes h3 {margin:0 0 10px}
.rhino-layers input[type=search] {width:100%;margin-bottom:8px}
.layer-list {max-height:clamp(245px,calc(100dvh - 660px),750px);overflow:auto;margin-top:8px}
.layer-list label {display:flex;align-items:flex-start;gap:6px;padding:8px 2px;border-bottom:1px solid var(--line,#dae1e9);cursor:pointer}
.layer-list small {display:block;opacity:.72;font-size:.72rem}
.rhino-attributes dt {font-weight:600;margin-top:10px}
.rhino-attributes dd {margin:2px 0}
@media(max-width:1000px){.rhino-view-layout{grid-template-columns:180px minmax(0,1fr)}.rhino-attributes{grid-column:1/-1}}
@media(max-width:650px){.rhino-view-layout{grid-template-columns:minmax(0,1fr)}.layer-list{max-height:11rem}}
</style>
