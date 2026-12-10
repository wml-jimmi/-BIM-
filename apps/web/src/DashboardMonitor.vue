<script setup lang="ts">
import { computed,ref,watch } from 'vue';
import { topicMetric,type DashboardTopic,type SmartContext } from './smart-dashboard';
import type { DashboardComponent } from './construction-dashboard';
import DashboardTrend from './DashboardTrend.vue';
import UiIcon from './UiIcon.vue';

const props=defineProps<{topic:DashboardTopic;context:SmartContext;components:DashboardComponent[];floorCodes:string[]|null;part:string}>();
const emit=defineEmits<{locate:[code:string];paint:[value:ReadonlyMap<string,string>|undefined];video:[] }>();
const metric=ref('');
const when=ref(7);
const meters=computed(()=>props.context.mock.meters.filter(item=>topicMetric[props.topic]?.includes(item.key)));
const selected=computed(()=>meters.value.find(item=>item.key===metric.value)??meters.value[0]);
const parts=computed(()=>{
  const allowed=props.floorCodes?new Set(props.floorCodes):null;
  const rows=props.components.filter(item=>!allowed||allowed.has(item.code));
  const typical=rows.filter(item=>/Ifc(Window|CurtainWall|Plate|Member|Wall)/i.test(item.ifcType??''));
  return (typical.length?typical:rows).slice(0,7);
});
const selectedPart=computed(()=>props.components.find(item=>item.code===props.part));
const samples=computed(()=>parts.value.map((part,index)=>{
  const item=selected.value;
  const value=item?.values[(when.value+index+1)%(item.values.length||1)]??0;
  const high=item?.limit!=null && value>item.limit;
  return {part,index,value,high,color:high?'#fd7066':props.topic==='thermal'?['#4a9dfb','#5fced0','#f3bd66','#d88855'][Math.min(3,Math.floor((value/(Math.max(1,...(item?.values??[]))))*4))]:'#56d1c3'};
}));
const points=computed(()=>selected.value?.values.map((_,index)=>String(8+index).padStart(2,'0')+':00')??[]);
const time=computed(()=>points.value[when.value]??'—');
watch(()=>props.topic,()=>{metric.value='';when.value=7;});
watch([samples,selected],([rows,indicator])=>{
  emit('paint',indicator?new Map(rows.map(row=>[row.part.code,row.color])):undefined);
},{immediate:true});
</script>
<template>
  <section class="dash-card smart-monitor">
    <header><div><h2>{{topic==='health'?'构件健康监测':topic==='thermal'?'热工、辐照与能耗':'环境响应与渗漏'}}</h2>
      <p>样本日期 {{context.mock.observedAt.slice(0,10)}} · {{time}} · 本地生成</p></div><span class="smart-source mock">本地模拟 · 未接入</span></header>
    <div class="smart-meters">
      <button v-for="item in meters" :key="item.key" class="dash-button" type="button" :aria-pressed="item.key===selected?.key"
        @click="metric=item.key"><span>{{item.label}}</span><strong>{{item.values[when]}} {{item.unit}}</strong>
        <small class="smart-mon-status" :data-limit="item.limit!==null&&item.values[when]>item.limit">{{item.limit!==null&&item.values[when]>item.limit?'模拟超限':item.limit!==null?'范围内':'采样读数'}}</small></button>
    </div>
    <template v-if="selected">
      <p v-if="topic==='environment'" class="smart-callout"><UiIcon name="arrow" :size="16" /> 模拟风向 {{context.mock.wind}}风</p>
      <DashboardTrend :labels="points" :series="[{name:selected.label,values:selected.values,color:'#82bdff'},
        ...(selected.limit===null?[]:[{name:'演示阈值',values:points.map(()=>selected!.limit as number),color:'#fa937a'}])]"
        :unit="selected.unit" @choose="when=$event" />
      <div class="smart-monitor-list">
        <div><h3>模拟测点与构件</h3><p class="dash-muted">色阶只覆盖以下演示绑定的构件。</p></div>
        <ul class="dash-records">
          <li v-for="row in samples" :key="row.part.code">
            <button type="button" @click="emit('locate',row.part.code)">
              <span><strong><i class="smart-dot" :style="{background:row.color}"></i>{{row.part.name}}</strong><small>{{row.part.code}}</small></span>
              <em :style="{color:row.color}">{{row.value}} {{selected.unit}}<span v-if="row.high"> · 演示超限</span></em>
            </button>
          </li>
        </ul>
        <p v-if="!samples.length" class="dash-muted">当前区域视图显示测点趋势。打开楼栋三维可查看有对应关系的构件。</p>
      </div>
      <div v-if="selectedPart" class="smart-callout">已选构件 {{selectedPart.name}} · {{selectedPart.code}}
        <button type="button" class="dash-text-button" @click="emit('video')">查看覆盖画面</button>
      </div>
    </template>
  </section>
</template>
