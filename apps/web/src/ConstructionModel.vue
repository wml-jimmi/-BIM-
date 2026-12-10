<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { read } from './api';
import IfcViewer from './IfcViewer.vue';
import type { ModelView } from './dashboard-cockpit';
import type { DashboardComponent, DashboardModel } from './construction-dashboard';
import { parseCamera, type CameraPreset, type Floor, type MeshPreview, type PreviewIndex } from './ifc-preview';

const props=defineProps<{
  resource:string; model:DashboardModel; components:DashboardComponent[];
  colors?:ReadonlyMap<string,string>; selection:string; locate:{code:string;request:number}|null;
  initialFloor?:string;initialCamera?:string;initialMode?:ModelView;floorTarget?:{id:string;request:number}|null;
  compact?:boolean;presentation?:boolean;toolsOpen?:boolean;fullscreen?:boolean;
}>();
const emit=defineEmits<{select:[code:string];floor:[codes:string[]|null,id:string];floors:[floors:Floor[]];view:[mode:ModelView];fullscreen:[]}>();
const viewer=ref<InstanceType<typeof IfcViewer>>();
defineExpose({camera:()=>viewer.value?.capture(),go:(value:ModelView,id?:string)=>changeView(value,id)});
const camera=ref(parseCamera(props.initialCamera));
const index=shallowRef<PreviewIndex>();
const previews=shallowRef<MeshPreview[]>([]);
const floor=ref('');
const unavailableRanges=new Set<string>();
const mode=ref<ModelView>('model');
const targetFloor=ref('');
const preset=shallowRef<CameraPreset>();
const views=[['model','模型总览'],['xray','结构透视'],['section','楼层剖切'],['floor','楼层独览'],['interior','进入内部']] as const;
const focus=ref('');
const loading=ref(false), loadingIndex=ref(false), indexError=ref(''), previewError=ref(''), retry=ref(0);
const floors=computed(()=>index.value?.mode==='floors'?index.value.floors:[]);
const exterior=computed(()=>index.value?.mode==='floors'?index.value.exteriorParts??[]:[]);
const drawable=computed(()=>floors.value.filter(item=>item.bounds));
const levels=computed(()=>drawable.value.filter(row=>row.id!=='shared'));
const instanceCount=computed(()=>drawable.value.reduce((n,item)=>n+item.instanceCount,0));
const whole=computed(()=>drawable.value.length<=18 && instanceCount.value<=5500);
const currentFloor=computed(()=>floors.value.find(item=>item.id===floor.value));
const outline=computed(()=>floor.value==='overview'?drawable.value.filter(({id})=>id!=='shared'):[]);
const search=ref('');
const matches=computed(()=>{
  const term=search.value.trim().toLowerCase();
  return term?props.components.filter(item=>(item.name+' '+item.code).toLowerCase().includes(term)).slice(0,12):[];
});

function locate(code:string) {
  if (!index.value || !props.components.some(item=>item.code===code)) return;
  const section=floors.value.find(item=>item.id!=='shared' && item.parts.includes(code)) ?? floors.value.find(item=>item.parts.includes(code));
  focus.value=code;
  if (section?.bounds) {
    camera.value=undefined;mode.value='floor';targetFloor.value=section.id;
    preset.value=undefined;floor.value=section.id;
  }
  emit('select',code);
}
function wholeScope(){
  if(whole.value && drawable.value.length && !unavailableRanges.has('all'))return 'all';
  if(exterior.value.length && !unavailableRanges.has('exterior'))return 'exterior';
  return levels.value.length?'overview':drawable.value[0]?.id??'';
}
function changeView(value:ModelView,id=targetFloor.value){
  if(index.value?.mode!=='floors'){if(value==='model')viewer.value?.reset();return;}
  const level=levels.value.find(item=>item.id===id)??levels.value[0];
  if(['section','floor','interior'].includes(value) && !level?.bounds)return;
  focus.value='';camera.value=undefined;mode.value=value;
  if(level)targetFloor.value=level.id;
  const bounds=level?.bounds;
  const prior=preset.value?.request??0;
  preset.value=bounds && (value==='section'||value==='interior')?{kind:value,floor:bounds,request:prior+1}:undefined;
  if(value==='model'){
    const next=wholeScope();
    if(next===floor.value)viewer.value?.reset();
    else floor.value=next;
  }
  else if(value==='xray')floor.value=whole.value?wholeScope():level?.id??wholeScope();
  else floor.value=level!.id;
}
function chooseFloor(value:string) {
  if(levels.value.some(row=>row.id===value)) {
    changeView(mode.value==='section'||mode.value==='interior'?mode.value:'floor',value);
    return;
  }
  focus.value='';camera.value=undefined;preset.value=undefined;mode.value='model';floor.value=value;
}
watch([()=>props.floorTarget,index],([target,state])=>{
  if(target && state && levels.value.some(row=>row.id===target.id))changeView('floor',target.id);
},{immediate:true});
watch([()=>props.locate,()=>props.components,index],([target,,state])=>{if(target && state)locate(target.code);},{immediate:true});
watch([floor,currentFloor],()=>emit('floor',currentFloor.value?.parts??null,floor.value),{immediate:true});
watch(levels,rows=>emit('floors',rows),{immediate:true});
watch(mode,value=>emit('view',value),{immediate:true});

watch([()=>props.resource,retry],async ([url],_,cleanup)=>{
  const controller=new AbortController(); cleanup(()=>controller.abort());
  index.value=undefined; previews.value=[]; indexError.value=''; floor.value=''; focus.value='';
  unavailableRanges.clear();
  mode.value='model';targetFloor.value='';preset.value=undefined;
  if (!props.model.hasPreview) { loadingIndex.value=false; return; }
  loadingIndex.value=true;
  try {
    const result=await read<PreviewIndex>(url+'/index',controller.signal);
    if(controller.signal.aborted)return;
    index.value=result;
    floor.value=result.mode==='legacy'?'legacy':wholeScope();
    const target=props.initialFloor;
    if(result.mode==='floors') {
      targetFloor.value=levels.value.find(item=>item.id===target)?.id??levels.value[0]?.id??'';
      if(target && (drawable.value.some(item=>item.id===target) || (target==='all' && whole.value) || target==='overview' || (target==='exterior' && exterior.value.length)))floor.value=target;
      if(props.presentation && levels.value.some(item=>item.id===target))mode.value='floor';
      if(props.initialMode && props.initialMode!=='model') {
        const savedView=camera.value;
        changeView(props.initialMode,targetFloor.value);
        if(props.initialMode==='floor'||props.initialMode==='xray')camera.value=savedView;
      }
    }
  } catch(problem) {
    if(!controller.signal.aborted)indexError.value=(problem as Error).message;
  } finally { if(!controller.signal.aborted)loadingIndex.value=false; }
},{immediate:true});

watch([index,floor],async ([state,range],_,cleanup)=>{
  const controller=new AbortController();cleanup(()=>controller.abort());
  previews.value=[];previewError.value='';loading.value=false;
  if(!state||!range||range==='overview')return;
  const params=range==='legacy'?['']:range==='all'?drawable.value.map(item=>item.id):[range];
  loading.value=true;
  try {
    const result=await Promise.all(params.map(item=>read<MeshPreview>(props.resource+(item?'?floor='+encodeURIComponent(item):''),controller.signal)));
    if(!controller.signal.aborted)previews.value=result;
  } catch(problem) {
    if(controller.signal.aborted)return;
    if(props.presentation && (range==='all'||range==='exterior')){
      unavailableRanges.add(range);
      const fallback=wholeScope();
      if(fallback && fallback!==range){floor.value=fallback;return;}
    }
    previewError.value=(problem as Error).message;
  } finally {if(!controller.signal.aborted)loading.value=false;}
},{immediate:true});
</script>

<template>
  <div class="dash-model-body" :class="{'dashboard-ifc-body':presentation}">
    <div v-if="!compact && !presentation && index?.mode==='floors'" class="cockpit-model-tools">
      <div class="dash-tabs" role="group" aria-label="BIM 操作模式">
        <button v-for="[value,label] in views" :key="value" type="button" :aria-pressed="mode===value"
          :disabled="!levels.length && ['section','floor','interior'].includes(value)" @click="changeView(value)">{{label}}</button>
      </div>
      <label v-if="levels.length" class="cockpit-level-picker">楼层定位<select aria-label="楼层定位" :value="targetFloor"
        @change="chooseFloor(($event.target as HTMLSelectElement).value)">
        <option v-for="level in [...levels].reverse()" :key="level.id" :value="level.id">{{level.name}}</option>
      </select></label>
    </div>
    <div v-if="!compact && !presentation && model.hasPreview" class="dash-model-filters">
      <label v-if="floors.length">显示范围<select aria-label="显示范围" :value="floor" @change="chooseFloor(($event.target as HTMLSelectElement).value)">
        <option v-if="whole && drawable.length" value="all">整栋几何</option>
        <option v-if="drawable.some(item=>item.id!=='shared')" value="overview">楼层轮廓</option>
        <option v-if="exterior.length" value="exterior">IFC 标记的外部构件</option>
        <option v-for="item in drawable" :key="item.id" :value="item.id">{{item.name}}</option>
      </select></label>
      <div class="dash-component-search">
        <label>定位构件<input v-model="search" type="search" placeholder="输入名称或编码"></label>
        <div v-if="search.trim()" class="dash-search-results">
          <button v-for="item in matches" :key="item.id" type="button" @click="locate(item.code); search=''"><strong>{{item.name}}</strong><small>{{item.code}}</small></button>
          <p v-if="!matches.length">当前模型没有匹配的构件。</p>
        </div>
      </div>
    </div>
    <p v-if="loadingIndex || loading" class="dash-model-state" role="status">正在加载 IFC 三维…</p>
    <div v-else-if="indexError || previewError" class="dash-model-state" role="alert"><p>{{indexError || previewError}}</p><button class="dash-button" @click="retry++">重新加载模型</button></div>
    <IfcViewer v-else-if="previews.length || outline.length" ref="viewer" :initial-view="camera" :previews="previews" :outline="outline" :selection="selection" :focus-on-load="focus"
      :overlay-colors="colors" :xray="mode==='xray'" :preset="preset" :background="presentation?'#0d2237':'#122741'" :exterior="floor==='exterior'" :batch-geometry="floor==='all' && (!presentation || instanceCount>2200)"
      :compact-tools="compact" :presentation="presentation" :tools-open="toolsOpen" :fullscreen="fullscreen"
      @fullscreen="emit('fullscreen')" @select="emit('select',$event)" @open-floor="chooseFloor">
      <template v-if="compact || presentation" #view-options>
        <div v-if="levels.length" class="dash-tabs" role="group" aria-label="BIM 操作模式">
          <button v-for="[value,label] in (presentation?views.slice(1):views)" :key="value" type="button" :aria-pressed="mode===value" @click="changeView(value)">{{label}}</button>
        </div>
        <div v-if="levels.length" class="ifc-actions" role="group" aria-label="模型范围">
          <button type="button" class="button compact" :aria-pressed="floor==='overview'" @click="chooseFloor('overview')">楼层轮廓</button>
          <button v-if="exterior.length" type="button" class="button compact" :aria-pressed="floor==='exterior'" @click="chooseFloor('exterior')">外部构件</button>
        </div>
        <div v-if="presentation" class="dashboard-ifc-search">
          <label>搜索构件<input v-model="search" type="search" placeholder="构件名称或编码"></label>
          <div v-if="search.trim()" class="dash-search-results">
            <button v-for="item in matches" :key="item.id" type="button" @click="locate(item.code); search=''"><strong>{{item.name}}</strong><small>{{item.code}}</small></button>
            <p v-if="!matches.length">当前模型没有匹配的构件。</p>
          </div>
        </div>
        <slot name="view-options"/>
      </template>
    </IfcViewer>
    <p v-else class="dash-model-state">{{model.hasPreview?'当前范围暂无可显示的几何。':'这一版本暂无 IFC 三维预览。'}}</p>
  </div>
</template>
