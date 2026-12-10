<script setup lang="ts">
import { computed,ref,watch } from 'vue';
const props=defineProps<{tile:string;scope:string;defaultWidth:number;defaultHeight:number;reset:number;fluid?:boolean}>();
const width=ref(props.defaultWidth),height=ref(props.defaultHeight);
const host=ref<HTMLElement>();
const key=computed(()=>['curtain-dashboard-panel',props.scope,props.tile].join(':'));
const limits=(w:number,h:number)=>[Math.min(12,Math.max(3,Math.round(w))),Math.min(1300,Math.max(154,Math.round(h)))];
function load(){
  width.value=props.defaultWidth;height.value=props.defaultHeight;
  try{
    const row=JSON.parse(localStorage.getItem(key.value)??'null') as unknown;
    if(Array.isArray(row)&&row.length===2&&row.every(Number.isFinite))[width.value,height.value]=limits(row[0],row[1]);
  }catch{}
}
function save(){try{localStorage.setItem(key.value,JSON.stringify([width.value,height.value]));}catch{}}
watch(key,load,{immediate:true});
watch(()=>props.reset,()=>{width.value=props.defaultWidth;height.value=props.defaultHeight;save();});
let drag:{id:number;x:number;y:number;w:number;h:number;column:number}|undefined;
function down(event:PointerEvent){
  const parent=host.value?.parentElement;
  if(!parent||event.button!==0)return;
  const unit=parent.clientWidth/12;
  if(unit<1)return;
  drag={id:event.pointerId,x:event.clientX,y:event.clientY,w:width.value,h:height.value,column:unit};
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function move(event:PointerEvent){
  if(drag?.id!==event.pointerId)return;
  [width.value,height.value]=limits(props.fluid?12:drag.w+(event.clientX-drag.x)/drag.column,drag.h+event.clientY-drag.y);
}
function finish(){if(drag){drag=undefined;save();}}
function keyboard(event:KeyboardEvent){
  const changes:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-24],ArrowDown:[0,24]};
  const change=changes[event.key];
  if(!change)return;
  event.preventDefault();
  [width.value,height.value]=limits(props.fluid?12:width.value+change[0],height.value+change[1]);save();
}
</script>
<template>
  <section ref="host" class="resize-tile" :class="{'resize-tile-fluid':fluid}"
    :data-tile="tile" :style="{'--resize-span':width,'--resize-height':height+'px'}">
    <div class="resize-content"><slot/></div>
    <button type="button" class="resize-grip" :aria-label="'调整'+tile+'大小'" :title="fluid?'拖动调整高度':'拖动调整模块宽高，或使用方向键'"
      @pointerdown.prevent="down" @pointermove="move" @pointerup="finish" @pointercancel="finish" @lostpointercapture="finish" @keydown="keyboard">
      <span aria-hidden="true">◢</span>
    </button>
  </section>
</template>
<style scoped>
.resize-tile{min-width:0;position:relative;grid-column:span var(--resize-span);height:var(--resize-height);min-height:0;align-self:start}
.resize-content{height:100%;min-width:0;overflow:auto;overscroll-behavior:contain;border-radius:10px}
.resize-content:deep(>.dash-card){min-height:100%;box-sizing:border-box}
.resize-grip{position:absolute;right:5px;bottom:5px;display:grid;place-items:center;padding:0;width:25px;height:25px;color:#92c0dc;background:#152b3f;border:1px solid #45637b;border-radius:6px;cursor:nwse-resize;touch-action:none;z-index:3}
.resize-grip:hover,.resize-grip:focus-visible{border-color:#81d7fd;color:white;background:#1f506f}
.resize-tile-fluid{grid-column:auto}.resize-tile-fluid .resize-grip{cursor:ns-resize}
@media(max-width:950px){.resize-tile:not(.resize-tile-fluid){grid-column:span max(6,var(--resize-span))}}
@media(max-width:610px){.resize-tile:not(.resize-tile-fluid){grid-column:1/-1}}
</style>
