<script setup lang="ts">
import {computed,nextTick,ref,shallowRef,watch} from 'vue';
import UiIcon from './UiIcon.vue';
import {read} from './api';
import RecordDialog from './RecordDialog.vue';
import {stockKind,stockPage,type StageStock} from './dashboard-stage';
import type {DashboardComponent} from './construction-dashboard';
import type {AttributeResult,CatalogMaterial,TakeoffResult} from './bim-workbench';
import type { Floor } from './ifc-preview';
import {permitted} from './session';

type Rollup={key:string;material:CatalogMaterial;designQuantity:string|null;sources:{
  modelId:string;details:TakeoffResult['rows'][number]['details'];
}[]};
const props=defineProps<{project:string;area:string;release:string;model:string;version:number;floors:Floor[];floor:string;
  parts:DashboardComponent[];part?:DashboardComponent;stocks?:StageStock[];canMaterial:boolean;canBim:boolean}>();
const emit=defineEmits<{floor:[id:string];locate:[code:string];inspect:[view:'floor'|'interior'];clear:[]}>();
const detailTab=ref<'materials'|'attributes'>('materials'),exploded=ref(true),materialKey=ref(''),bomOpen=ref(false);
const search=ref(''),category=ref(''),page=ref(0);
const inspector=ref<HTMLElement>();
const partList=ref<HTMLUListElement>();
const pageSize=18;
const lines=shallowRef<Rollup[]>();
const materialError=ref('');
const details=shallowRef<AttributeResult>();
const detailError=ref('');
const scope=computed(()=>encodeURIComponent(props.project)+'/areas/'+encodeURIComponent(props.area));
const partFloor=computed(()=>{const code=props.part?.code;return code?props.floors.find(row=>row.parts.includes(code)):undefined;});
const selectedFloor=computed(()=>props.floors.find(floor=>floor.id===props.floor));
const available=computed(()=>{
  const keys=selectedFloor.value?new Set(selectedFloor.value.parts):null;
  return keys?props.parts.filter(part=>keys.has(part.code)):props.parts;
});
const types=computed(()=>[...new Set(available.value.flatMap(part=>part.ifcType?[part.ifcType]:[]))].sort());
const filtered=computed(()=>{
  const term=search.value.trim().toLowerCase();
  return available.value.filter(part=>(!category.value||category.value===part.ifcType)
    &&(!term||[part.name,part.code,part.ifcType,part.componentType?.name].join(' ').toLowerCase().includes(term)));
});
const visible=computed(()=>filtered.value.slice(page.value*pageSize,(page.value+1)*pageSize));
watch([search,category,()=>props.floor,()=>props.model],()=>page.value=0);
watch(types,value=>{if(!value.includes(category.value))category.value='';});
watch([()=>props.part?.code,()=>props.model],async([code])=>{
  materialKey.value='';
  const index=filtered.value.findIndex(row=>row.code===code);
  if(index<0)return;
  page.value=Math.floor(index/pageSize);
  await nextTick();
  const list=partList.value;
  const selected=list?.querySelector('[aria-pressed="true"]')?.getBoundingClientRect();
  if(!list || !selected)return;
  const viewport=list.getBoundingClientRect();
  if(selected.top<viewport.top)list.scrollTop+=selected.top-viewport.top;
  else if(selected.bottom>viewport.bottom)list.scrollTop+=selected.bottom-viewport.bottom;
});
watch([()=>props.release,()=>props.model,()=>props.canMaterial],()=>{bomOpen.value=false;});
watch([scope,()=>props.release,()=>props.canMaterial],async ([path,release,allowed],_,cleanup)=>{
  const controller=new AbortController();cleanup(()=>controller.abort());
  lines.value=undefined;materialError.value='';
  if(!allowed)return;
  try{
    const result=await read<{lines:Rollup[]}>('materials/'+path+'/releases/'+encodeURIComponent(release),controller.signal);
    if(!controller.signal.aborted)lines.value=result.lines;
  }catch(problem){if(!controller.signal.aborted)materialError.value=(problem as Error).message;}
},{immediate:true});
watch([scope,()=>props.model,()=>props.part?.code,()=>props.canBim],async ([path,model,part,allowed],_,cleanup)=>{
  const controller=new AbortController();cleanup(()=>controller.abort());
  details.value=undefined;detailError.value='';
  if(!part||!allowed)return;
  try{
    const result=await read<AttributeResult>('bim/'+path+'/models/'+encodeURIComponent(model)+'/attributes/'+encodeURIComponent(part),controller.signal);
    if(!controller.signal.aborted)details.value=result;
  }catch(problem){if(!controller.signal.aborted)detailError.value=(problem as Error).message;}
},{immediate:true});
const modelMaterials=computed(()=>(lines.value??[]).map(line=>({
  ...line,items:line.sources.filter(source=>source.modelId===props.model).flatMap(source=>source.details),
})));
function total(items:Rollup['sources'][number]['details']){
  const values=items.flatMap(row=>row.amount===null?[]:[row.amount]);
  return values.length?values.reduce((sum,value)=>sum+value,0):null;
}
const materialScope=computed(()=>{
  const knownCodes=new Set(available.value.map(row=>row.code));
  return modelMaterials.value.flatMap(line=>{
    const items=line.items.filter(row=>knownCodes.has(row.code));
    return items.length?[{...line,codes:[...new Set(items.map(row=>row.code))],amount:total(items)}]:[];
  });
});
const partMaterials=computed(()=>{
  const code=props.part?.code;
  return code?modelMaterials.value.flatMap(line=>{
    const items=line.items.filter(row=>row.code===code);
    return items.length?[{...line,partAmount:total(items)}]:[];
  }):[];
});
const activeMaterial=computed(()=>partMaterials.value.find(line=>line.key===materialKey.value)??partMaterials.value[0]);
type Batch = {code:string;rows:(StageStock & {exact:boolean})[]};
const batches=computed(()=>{
  const material=activeMaterial.value;
  const grouped=new Map<string,Batch>();
  if(!material)return [];
  for(const row of props.stocks??[]){
    if(row.releaseId!==props.release || row.lineKey!==material.key || !row.batchCode
      || !permitted('materials.read',props.project,props.area,stockPage(row.kind).slice(9)))continue;
    const batch=grouped.get(row.batchCode)??{code:row.batchCode,rows:[]};
    batch.rows.push({...row,exact:row.componentId===props.part?.id});
    grouped.set(batch.code,batch);
  }
  return [...grouped.values()].sort((a,b)=>Number(b.rows.some(row=>row.exact))-Number(a.rows.some(row=>row.exact)));
});
const format=(value:number|null)=>value===null?'待核对':Number(value.toFixed(6)).toLocaleString('zh-CN');
const tableScope=computed(()=>selectedFloor.value?.name??'所选模型全部楼层');
const viewScope=computed(()=>props.floor==='exterior'?'IFC 外部构件'
  :props.floor==='overview'?'楼层轮廓概览':props.floor==='legacy'?'已转换的 IFC 范围':tableScope.value);
function csvText(value:unknown) {
  let text=String(value??'');
  if(typeof value==='string' && /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text))text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
}
function exportCsv(){
  const rows=[['项目','区域','发布成果 ID','BIM 版本','范围','材料编码','材料名称','规格','单位','发布版确认量','构件数'],
    ...materialScope.value.map(row=>[props.project,props.area,props.release,'V'+props.version,tableScope.value,
      row.material.code,row.material.name,row.material.specification??'',row.material.unit,row.amount,row.codes.length])];
  const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(row=>row.map(csvText).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;link.download=props.project+'-V'+props.version+'-确认材料.csv';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
</script>
<template>
  <div class="cockpit-workbench focused-workbench" aria-label="BIM 与材料工作台">
    <section class="dash-card cockpit-work-center" aria-label="三维模型">
      <header>
        <div class="workbench-model-title"><h2>三维模型</h2><small>{{viewScope}}</small></div>
        <div class="workbench-model-actions">
          <button v-if="part" class="dash-button workbench-inspect-jump" type="button" @click="inspector?.scrollIntoView({block:'start'})">查看构件</button>
          <button v-if="canMaterial" class="dash-button workbench-material-button" type="button" @click="bomOpen=true">材料清单</button>
        </div>
      </header>
      <div class="workbench-scene">
        <slot/>
        <div v-if="part" class="workbench-picked" role="status">
          <UiIcon name="check" :size="17"/>
          <span><b>{{part.name}}</b><small>已选中 · {{part.code}}</small></span>
        </div>
      </div>
    </section>
    <aside class="dash-card workbench-sidebar" aria-label="构件工作区">
      <section class="cockpit-tree">
      <header><h2>构件</h2><small>{{filtered.length}} 个</small></header>
      <input v-model="search" type="search" aria-label="搜索构件" placeholder="搜索名称、编码或类型">
      <div class="workbench-part-filters">
        <select aria-label="工作台楼层" :value="selectedFloor?.id??''" @change="emit('floor',($event.target as HTMLSelectElement).value)">
          <option value="">全部楼层</option>
          <option v-for="level in [...floors].reverse()" :key="level.id" :value="level.id">{{level.name}}</option>
        </select>
        <details v-if="types.length" class="workbench-type-filter">
          <summary class="dash-button">{{category?'类型已筛选':'类型'}}</summary>
          <label>构件类型<select v-model="category">
            <option value="">全部类型</option><option v-for="name in types" :key="name">{{name}}</option>
          </select></label>
        </details>
      </div>
      <ul v-if="visible.length" ref="partList" class="dash-records workbench-parts">
        <li v-for="row in visible" :key="row.id">
          <button type="button" :aria-pressed="part?.code===row.code" @click="emit('locate',row.code)">
            <span><strong>{{row.name}}</strong><small>{{row.code}}</small></span>
          </button>
        </li>
      </ul>
      <p v-else class="dash-muted">{{parts.length?'没有匹配的构件。':'当前模型暂无构件。'}}</p>
      <div v-if="filtered.length>pageSize" class="cockpit-pages">
        <button class="dash-button" type="button" :disabled="!page" @click="page--">上一页</button>
        <small>{{page+1}} / {{Math.ceil(filtered.length/pageSize)}}</small>
        <button class="dash-button" type="button" :disabled="(page+1)*pageSize>=filtered.length" @click="page++">下一页</button>
      </div>
    </section>
    <section ref="inspector" class="cockpit-part" aria-label="构件检查">
      <header><h2>{{part?'选中构件':'当前范围'}}</h2><button v-if="part" class="dash-text-button" type="button" @click="emit('clear')">清除选择</button></header>
      <div class="workbench-inspector-body">
      <template v-if="part">
        <h3 class="workbench-part-name">{{part.name}}</h3>
        <p class="workbench-part-code">{{part.code}}<template v-if="partFloor"> · {{partFloor.name}}</template></p>
        <div v-if="partFloor" class="cockpit-part-actions">
          <button class="dash-button" type="button" @click="emit('inspect','floor')">定位楼层</button>
          <button class="dash-button" type="button" @click="emit('inspect','interior')">进入楼层内部</button>
        </div>
        <div v-if="canMaterial" class="dash-tabs workbench-detail-tabs" role="group" aria-label="构件详情">
          <button type="button" :aria-pressed="detailTab==='materials'" @click="detailTab='materials'">材料 <span v-if="partMaterials.length">{{partMaterials.length}}</span></button>
          <button type="button" :aria-pressed="detailTab==='attributes'" @click="detailTab='attributes'">属性</button>
        </div>
        <template v-if="!canMaterial || detailTab==='attributes'">
          <dl class="cockpit-attribute-list">
            <div><dt>IFC 类型</dt><dd>{{part.ifcType??'—'}}</dd></div>
            <div v-if="part.componentType"><dt>平台类型</dt><dd>{{part.componentType.name}}</dd></div>
            <div v-if="details?.info?.typeName"><dt>IFC 类型名称</dt><dd>{{details.info.typeName}}</dd></div>
            <div v-for="item in details?.info?.quantities.slice(0,4)" :key="item.key"><dt>{{item.name}}</dt><dd>{{format(item.value)}} {{item.unit}}</dd></div>
          </dl>
          <p v-if="detailError" class="dash-muted">{{detailError}}</p>
        </template>
        <template v-else>
          <p v-if="materialError" class="dash-muted" role="alert">{{materialError}}</p>
          <template v-else-if="partMaterials.length && activeMaterial">
            <ul class="workbench-materials" aria-label="构件确认材料用量">
              <li v-for="row in partMaterials" :key="row.key">
                <button type="button" :aria-pressed="row.key===activeMaterial.key" @click="materialKey=row.key">
                  <span>{{row.material.name}}</span><strong>{{format(row.partAmount)}} <small>{{row.material.unit}}</small></strong>
                </button>
              </li>
            </ul>
            <details :key="'batches-'+part.code+activeMaterial.key" class="workbench-disclosure">
              <summary>批次追溯 <small>{{batches.length}} 个</small></summary>
              <div v-if="batches.length" class="workbench-batch-groups">
                <details v-for="batch in batches" :key="batch.code" class="workbench-disclosure">
                  <summary>{{batch.code}} <small>{{batch.rows.length}} 张单据</small></summary>
                  <ul class="dash-records">
                    <li v-for="row in batch.rows" :key="row.id">
                      <RouterLink :to="{path:stockPage(row.kind),query:{project,area,release,record:row.id}}">
                        <strong>{{stockKind[row.kind]??row.kind}}</strong><small>{{row.serialNo??row.number}}</small>
                      </RouterLink>
                      <small>{{row.exact?'直接关联构件':'该发布版同材料'}} · {{row.status==='APPROVED'?(row.arrivalOutcome==='REJECTED'?'验收不合格':'已生效'):row.status==='PENDING'?'待审':'已结束'}}</small>
                    </li>
                  </ul>
                </details>
              </div>
              <p v-else class="dash-muted">暂无有权查看的关联批次。</p>
            </details>
            <details class="workbench-disclosure">
              <summary>材料资料与示意</summary>
              <p class="dash-muted">{{activeMaterial.material.code}} · {{activeMaterial.material.specification||'规格未登记'}}</p>
              <p class="dash-muted">构件材料关系示意</p>
              <div class="cockpit-layers" :class="{'is-spread':exploded}">
                <button v-for="(row,index) in partMaterials" :key="row.key" type="button" :aria-pressed="row.key===activeMaterial.key" @click="materialKey=row.key">
                  <span>{{index+1}}</span>{{row.material.name}}
                </button>
              </div>
              <button v-if="partMaterials.length>1" class="dash-text-button" type="button" @click="exploded=!exploded">{{exploded?'合拢示意':'分开展示'}}</button>
            </details>
            <RouterLink class="dash-text-button workbench-ledger" :to="{path:'/modules/materials/overview',query:{project,area,release,materialLine:activeMaterial.key}}">查看物料对账 ↗</RouterLink>
          </template>
          <p v-else class="dash-muted">{{lines?'该构件暂无发布确认算量。':'正在读取发布算量…'}}</p>
        </template>
      </template>
      <div v-else class="workbench-empty">
        <p>{{tableScope}}</p>
        <dl class="workbench-scope-counts">
          <div><dt>构件</dt><dd>{{available.length.toLocaleString('zh-CN')}} 个</dd></div>
          <div v-if="canMaterial && lines"><dt>发布版材料</dt><dd>{{materialScope.length}} 项</dd></div>
        </dl>
        <small>点击模型或构件列表，查看材料与属性。</small>
      </div>
      </div>
    </section>
    </aside>
    <RecordDialog :open="bomOpen" title="材料清单" @close="bomOpen=false">
      <section class="workbench-bom record-detail">
        <div class="workbench-bom-top">
          <div><strong>{{tableScope}}</strong><p>发布版确认算量 · BIM V{{version}}</p></div>
          <button class="button compact" type="button" :disabled="!materialScope.length" @click="exportCsv">导出 CSV</button>
        </div>
        <p v-if="materialError" role="alert">{{materialError}}</p>
        <p v-else-if="!lines" role="status">正在读取发布版确认算量…</p>
        <div v-else-if="materialScope.length" class="workbench-bom-list">
          <article v-for="row in materialScope" :key="row.key">
            <div><strong>{{row.material.name}}</strong><b>{{format(row.amount)}} {{row.material.unit}}</b></div>
            <p>{{row.material.code}}<template v-if="row.material.specification"> · {{row.material.specification}}</template></p>
            <div class="workbench-bom-actions">
              <button class="button compact" type="button" @click="bomOpen=false;emit('locate',row.codes[0])">定位构件（{{row.codes.length}}）</button>
              <RouterLink class="button compact" :to="{path:'/modules/materials/overview',query:{project,area,release,materialLine:row.key}}">物料对账</RouterLink>
            </div>
          </article>
        </div>
        <p v-else>当前模型或楼层暂无发布确认算量。</p>
      </section>
    </RecordDialog>
  </div>
</template>
