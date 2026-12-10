<script setup lang="ts">
import { computed } from 'vue';
const props=defineProps<{labels:string[];series:{name:string;values:number[];color:string}[];unit:string;limits?:number}>();
const emit=defineEmits<{choose:[index:number]}>();
const maximum=computed(()=>Math.max(1,props.limits??0,...props.series.flatMap(s=>s.values)));
const coord=(index:number,value:number)=>(props.labels.length===1?320:50+index*540/Math.max(1,props.labels.length-1))+','+(113-90*value/maximum.value);
</script>
<template>
  <div v-if="labels.length" class="smart-trend">
    <div class="smart-legend"><span v-for="line in series" :key="line.name"><i :style="{background:line.color}"></i>{{line.name}}</span><span>{{unit}}</span></div>
    <svg viewBox="0 0 640 130" preserveAspectRatio="none" aria-hidden="true">
      <path d="M50 23H590 M50 68H590 M50 113H590" stroke="#4d6a86" stroke-dasharray="4 6" opacity=".65"/>
      <text x="6" y="27" fill="#a9c0d9" font-size="10">{{Number(maximum.toFixed(2))}}</text>
      <text x="10" y="115" fill="#a9c0d9" font-size="10">0</text>
      <template v-for="line in series" :key="line.name">
        <polyline :points="line.values.map((value,index)=>coord(index,value)).join(' ')" fill="none" :stroke="line.color" stroke-width="2.4" vector-effect="non-scaling-stroke"/>
        <circle v-for="(value,index) in line.values" :key="index" :cx="coord(index,value).split(',')[0]" :cy="coord(index,value).split(',')[1]" r="4" :fill="line.color"/>
      </template>
    </svg>
    <div class="smart-trend-dates" role="group" aria-label="图表数据点">
      <button v-for="(label,index) in labels" :key="label+'-'+index" type="button" class="dash-text-button"
        :title="series.map(line=>line.name+' '+(line.values[index]??'—')+unit).join('／')" @click="emit('choose',index)">{{label}}</button>
    </div>
  </div>
  <p v-else class="dash-muted">当前范围暂无趋势数据。</p>
</template>
