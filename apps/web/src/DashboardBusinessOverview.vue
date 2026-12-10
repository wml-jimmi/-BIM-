<script setup lang="ts">
import {computed,reactive,watch} from 'vue';
import DashboardResizeTile from './DashboardResizeTile.vue';
import UiIcon from './UiIcon.vue';
import type {DrillData,DrillGroup,DrillRow} from './project-drill';
import {drillGroups} from './project-drill';

const props=defineProps<{source:DrillData;area:string;project:string;reset:number}>();
const emit=defineEmits<{ledger:[]}>();
const order:DrillGroup[]=['design','site','procurement','materials'];
const groupLabel={design:'送审与审批',site:'任务与现场反馈',procurement:'订单与到货',materials:'入库与领用'};
const filters=reactive<Record<DrillGroup,string>>({design:'',site:'',procurement:'',materials:''});
const pages=reactive<Record<DrillGroup,number>>({design:1,site:1,procurement:1,materials:1});
const groupIcons={design:'workflow',site:'construction',procurement:'procurement',materials:'materials'};
const pageSize=5;
const scope=computed(()=>props.source.records.filter(row=>!props.area||row.area===props.area));
const byGroup=computed(()=>order.filter(group=>props.source.groups.includes(group)).map(group=>{
  const list=scope.value.filter(row=>row.group===group);
  const types=[...new Set(list.map(row=>row.kind))];
  const filtered=list.filter(row=>!filters[group]||row.kind===filters[group])
    .sort((a,b)=>b.day.localeCompare(a.day)||a.id.localeCompare(b.id));
  return {group,types,filtered,total:list.length,summary:groupLabel[group],...drillGroups[group]};
}));
watch(()=>props.area,()=>{for(const group of order){pages[group]=1;filters[group]='';}});
const areaName=(code:string)=>props.source.areas.find(row=>row.area===code)?.name??code;
const risk=(row:DrillRow)=>/逾期|整改/.test(row.state)?'warning':/待/.test(row.state)?'pending':'effective';
const count=new Intl.NumberFormat('zh-CN');
function pick(group:DrillGroup,value:string){filters[group]=value;pages[group]=1;}
</script>

<template>
  <section id="cockpit-business" class="cockpit-business" aria-label="项目业务概况">
    <div class="cockpit-business-head">
      <div><h2>项目业务概况</h2><p>{{area?areaName(area):'地块十四 · 全项目'}} · {{count.format(scope.length)}} 条</p></div>
      <button type="button" class="dash-button" @click="emit('ledger')">业务台账</button>
    </div>
    <div class="cockpit-business-grid">
      <DashboardResizeTile v-for="entry in byGroup" :key="entry.group" :tile="entry.title" :scope="project"
        :default-width="3" :default-height="372" :reset="reset">
        <article class="dash-card cockpit-business-card">
          <header><h3><UiIcon :name="groupIcons[entry.group]" :size="17"/>{{entry.title}}</h3><strong>{{entry.total}} <small>条</small></strong></header>
          <div class="cockpit-business-filters"><span>{{entry.summary}}</span>
            <select :value="filters[entry.group]" :aria-label="entry.title+'类型'" @change="pick(entry.group,($event.target as HTMLSelectElement).value)">
              <option value="">全部类型</option><option v-for="kind in entry.types" :key="kind">{{kind}}</option>
            </select>
          </div>
          <ol class="cockpit-business-rows">
            <li v-for="row in entry.filtered.slice((pages[entry.group]-1)*pageSize,pages[entry.group]*pageSize)" :key="row.id">
              <details>
                <summary>
                  <span :title="row.title">{{row.title}}</span><em :data-tone="risk(row)">{{row.state}}</em>
                  <small><span>{{area?row.kind:areaName(row.area)}} · {{row.day.slice(5)}}</span><b v-if="row.amount!==undefined">{{row.amount}} {{row.unit}}</b></small>
                </summary>
                <p>{{row.id}} · {{row.detail}}</p>
              </details>
            </li>
          </ol>
          <p v-if="!entry.filtered.length" class="dash-muted cockpit-business-empty">当前区域暂无记录。</p>
          <footer><span>{{entry.filtered.length}} 条</span><button type="button" class="dash-button" :disabled="pages[entry.group]===1" @click="pages[entry.group]--">上一页</button>
            <button type="button" class="dash-button" :disabled="pages[entry.group]*pageSize>=entry.filtered.length" @click="pages[entry.group]++">下一页</button>
          </footer>
        </article>
      </DashboardResizeTile>
    </div>
  </section>
</template>
<style scoped>
.cockpit-business{scroll-margin-top:16px;padding-block:10px;color:#e5f4fe}
.cockpit-business-head{display:flex;justify-content:space-between;gap:12px;align-items:end;margin:2px 0 10px}
.cockpit-business-head h2,.cockpit-business-head p{margin:0}.cockpit-business-head h2{font-size:1rem}.cockpit-business-head p{font-size:.75rem;color:#aac3d7;margin-top:3px}
.cockpit-business-grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:10px;align-items:start}
.cockpit-business-card{background:#10263a}.cockpit-business-card header{padding:10px 12px;align-items:center;gap:8px}
.cockpit-business-card h3{font-size:.92rem;margin:0}.cockpit-business-card header strong{color:#a2defd;font-size:1.15rem;white-space:nowrap}
.cockpit-business-card header small{font-size:.72rem;color:#a6bfd7}
.cockpit-business-filters{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:5px;padding:5px 10px;color:#a6c0d4;font-size:.74rem}
.cockpit-business-filters select{min-height:27px;padding-block:3px;max-width:100%;font-size:.76rem}
.cockpit-business-rows{list-style:none;margin:0;padding:0 10px}.cockpit-business-rows li{border-bottom:1px solid #2a4560}
.cockpit-business-rows summary{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:6px;row-gap:2px;align-items:center;cursor:pointer;text-align:left;padding:4px 1px;font-size:.78rem}
.cockpit-business-rows summary::-webkit-details-marker{display:none}.cockpit-business-rows summary>span,.cockpit-business-rows summary small>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cockpit-business-rows summary small{grid-column:1/-1;color:#a2b9ce;display:flex;justify-content:space-between;gap:8px}
.cockpit-business-rows b{color:#b3dff7;white-space:nowrap}.cockpit-business-rows em{font-style:normal;font-weight:550;padding:2px 5px;border-radius:4px;background:#173d3c;color:#9ce5d6;white-space:nowrap;font-size:.71rem}
.cockpit-business-rows em[data-tone=pending]{background:#493f2d;color:#f7d7a6}.cockpit-business-rows em[data-tone=warning]{background:#4a332e;color:#ffb49b}
.cockpit-business-rows details p{margin:0 0 6px;color:#b7d2e8;font-size:.72rem;overflow-wrap:anywhere}
.cockpit-business-empty,.cockpit-business-card footer{padding:7px 36px 8px 10px}.cockpit-business-card footer{display:flex;align-items:center;gap:5px;color:#adc3d4;font-size:.74rem}
.cockpit-business-card footer span{margin-right:auto}.cockpit-business-card footer button{min-height:25px;padding:3px 7px}
@media(max-width:1050px){.cockpit-business-grid :deep(.resize-tile){grid-column:span max(6,var(--resize-span))}}
@media(max-width:600px){.cockpit-business-grid :deep(.resize-tile){grid-column:1/-1}}
</style>
