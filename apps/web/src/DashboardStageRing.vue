<script setup lang="ts">
import {computed,type CSSProperties} from 'vue';
const props=defineProps<{label:string;items:{label:string;value:number|null;color:string}[]}>();
const total=computed(()=>props.items.reduce((sum,item)=>sum+(item.value??0),0));
const style=computed<CSSProperties>(()=>{
  let start=0;
  const stops=props.items.filter(item=>item.value).map(item=>{
    const end=start+item.value!/total.value*100;
    const segment=item.color+' '+start+'% '+end+'%';
    start=end;
    return segment;
  });
  return {'--ring-fill':stops.length?'conic-gradient('+stops.join(',')+')':'var(--screen-track)'} as CSSProperties;
});
</script>
<template>
  <div class="screen-ring" :style="style">
    <div class="screen-ring-dial" aria-hidden="true"><span><b>{{items.every(item=>item.value===null)?'—':total}}</b><small>{{label}}</small></span></div>
    <dl class="screen-ring-legend">
      <div v-for="item in items" :key="item.label"><dt><i :style="{background:item.color}"></i>{{item.label}}</dt><dd>{{item.value??'—'}}</dd></div>
    </dl>
  </div>
</template>
