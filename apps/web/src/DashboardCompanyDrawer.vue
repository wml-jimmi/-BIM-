<script setup lang="ts">
import { computed,ref,shallowRef,toRef,watch } from 'vue';
import { useRoute } from 'vue-router';
import { dateKey } from './construction-dashboard';
import { dayQuery,stringQuery,type SmartProject } from './smart-dashboard';
import {
  filterPortfolio,portfolioIndicators,portfolioRiskCategories,portfolioRiskTotal,readPortfolioModels,readPortfolioRisks,usePortfolioDirectory,
  type PortfolioReleaseModels,type PortfolioRiskItem,type PortfolioRiskKind,type PortfolioSelection,
} from './dashboard-portfolio';
import RecordDialog from './RecordDialog.vue';
import UiIcon from './UiIcon.vue';
import './dashboard-company.css';

const props=defineProps<{open:boolean;project:string;initialDay:string;today:string}>();
const emit=defineEmits<{close:[];select:[selection:PortfolioSelection]}>();
const route=useRoute();
const day=ref(props.initialDay);
const search=ref(stringQuery(route.query.portfolioSearch));
const sort=ref<'risk'|'name'>(route.query.portfolioSort==='name'?'name':'risk');
const scope=ref<'all'|'risk'>(route.query.portfolioRisk==='1'?'risk':'all');
const opened=ref(false);
watch(()=>props.open,open=>{
  if(open && !opened.value){
    day.value=dayQuery(route.query.portfolioDay)||props.initialDay;
    opened.value=true;
  }
});
const {rows,loading,error,refresh}=usePortfolioDirectory(day,toRef(props,'open'));
const visible=computed(()=>filterPortfolio(rows.value,search.value,scope.value,sort.value));
const indicators=computed(()=>portfolioIndicators(visible.value));
const expanded=ref('');
const riskGroup=ref<PortfolioRiskKind>();
const expandedProject=computed(()=>visible.value.find(row=>row.code===expanded.value));
const modelRefs=shallowRef<PortfolioReleaseModels>();
const riskRows=shallowRef<PortfolioRiskItem[]>();
const modelError=ref(''),riskError=ref('');
const modelLoading=ref(false),riskLoading=ref(false);
const selectedCategory=computed(()=>portfolioRiskCategories.find(row=>row.id===riskGroup.value));

function toggleProject(row:SmartProject){
  expanded.value=expanded.value===row.code?'':row.code;
  riskGroup.value=undefined;
}
function showRisks(row:SmartProject){
  if(expanded.value!==row.code){
    expanded.value=row.code;
    riskGroup.value=undefined;
  }
  riskGroup.value=riskGroup.value?undefined:portfolioRiskCategories.find(type=>Boolean(row[type.key]))?.id;
}
function enter(row:SmartProject,selected?:PortfolioRiskItem){
  const risk=selected?{selected,rows:riskRows.value?.filter(item=>item.area===selected.area && item.release===selected.release)??[]}:undefined;
  emit('select',{project:row,day:day.value,risk});
}
function changeDay(event:Event){
  const input=event.target as HTMLInputElement;
  const requested=dayQuery(input.value);
  if(requested && requested<=props.today)day.value=requested;
  else input.value=day.value;
}

watch([expandedProject,()=>props.open],async([row,open],_,cleanup)=>{
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  modelRefs.value=undefined;modelError.value='';modelLoading.value=Boolean(row && open);
  if(!row || !open)return;
  try {
    const models=await readPortfolioModels(row,controller.signal);
    if(!controller.signal.aborted)modelRefs.value=models;
  }catch(problem){
    if(!controller.signal.aborted)modelError.value=(problem as Error).message;
  }finally{
    if(!controller.signal.aborted)modelLoading.value=false;
  }
});
watch([expandedProject,riskGroup,day,()=>props.open],async([row,group,date,open],_,cleanup)=>{
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  riskRows.value=undefined;riskError.value='';riskLoading.value=Boolean(row&&group&&open);
  if(!row || !group || !open)return;
  try {
    const records=await readPortfolioRisks(row,date,group,controller.signal);
    if(!controller.signal.aborted)riskRows.value=records;
  }catch(problem){
    if(!controller.signal.aborted)riskError.value=(problem as Error).message;
  }finally{
    if(!controller.signal.aborted)riskLoading.value=false;
  }
});
</script>

<template>
  <RecordDialog :open="open" title="公司项目总览" class="company-drawer" @close="emit('close')">
    <div class="company-drawer-top">
      <p class="company-scope-note">按当前筛选及有权查看的区域汇总。现行发布、现场问题和物料异常读取当前台账。</p>
      <div class="company-indicators" aria-label="公司项目指标">
        <article v-for="item in indicators" :key="item.label">
          <UiIcon :name="item.icon" :size="17"/>
          <div><span>{{item.label}}</span><p><strong>{{loading&&!rows.length || error&&!rows.length?'—':item.value}}</strong> <small>{{item.unit}}</small></p></div>
        </article>
      </div>
      <div class="company-filters" aria-label="项目筛选">
        <label>搜索项目<input v-model="search" type="search" aria-label="搜索项目" placeholder="名称、编码或任务负责人"></label>
        <label>统计日期<input :value="day" :max="today" type="date" aria-label="统计日期" @change="changeDay"></label>
        <label>排序<select v-model="sort" aria-label="排序"><option value="risk">风险优先</option><option value="name">按名称</option></select></label>
        <label>范围<select v-model="scope" aria-label="范围"><option value="all">全部可见项目</option><option value="risk">仅看风险项目</option></select></label>
      </div>
    </div>
    <div class="company-drawer-list" aria-label="公司项目清单">
      <div class="company-list-title"><h3>项目清单</h3><span>{{visible.length}} 个项目</span></div>
      <p v-if="error" class="company-empty" role="alert">{{error}} <button class="dash-button" type="button" @click="refresh">重试</button></p>
      <p v-else-if="loading && !rows.length" class="company-empty" role="status">正在读取已授权项目…</p>
      <p v-else-if="!visible.length" class="company-empty" role="status">当前筛选没有项目。</p>
      <table v-else class="company-table">
        <thead><tr><th scope="col">项目</th><th scope="col">发布覆盖</th><th scope="col">应完／已完</th><th scope="col">需关注</th></tr></thead>
        <tbody>
          <template v-for="row in visible" :key="row.code">
            <tr class="company-project-row" :class="{'company-expanded':row.code===expanded}" @click="toggleProject(row)">
              <th scope="row">
                <button type="button" class="company-project-toggle" :aria-expanded="row.code===expanded" :aria-controls="'company-project-'+row.code" @click.stop="toggleProject(row)">
                  <UiIcon :name="row.code===expanded?'down':'chevron'" :size="16"/>
                  <span><b>{{row.name}}</b><small>{{row.code}}<em v-if="row.code===project">当前项目</em></small></span>
                </button>
              </th>
              <td>{{row.coverage}} / {{row.areas.length}} <small>区域</small></td>
              <td>{{row.due??'—'}} / {{row.completed??'—'}} <small>项</small></td>
              <td>
                <button v-if="portfolioRiskTotal(row)" type="button" class="company-risk-count" :aria-label="row.name+' '+portfolioRiskTotal(row)+' 项风险'"
                  :aria-expanded="row.code===expanded && Boolean(riskGroup)" @click.stop="showRisks(row)">{{portfolioRiskTotal(row)}} 项</button>
                <span v-else-if="portfolioRiskCategories.some(type=>row[type.key]!==null)" class="company-muted">0 项</span>
                <span v-else class="company-muted">—</span>
              </td>
            </tr>
            <tr v-if="row.code===expanded" :id="'company-project-'+row.code" class="company-detail-row">
              <td colspan="4">
                <section class="company-project-detail" :aria-label="row.name+'项目摘要'">
                  <header>
                    <div><h3>项目摘要</h3><p>任务负责人 {{row.lead??'未登记'}} · 最近百分比复核 {{row.latest?dateKey(row.latest):'暂无'}}</p></div>
                    <button type="button" class="company-enter" @click="enter(row)">进入大屏 <UiIcon name="arrow" :size="16"/></button>
                  </header>
                  <div class="company-detail-grid">
                    <section class="company-detail-section">
                      <h4><UiIcon name="bim" :size="16"/>发布覆盖与 BIM 版本 <small>{{row.coverage}} / {{row.areas.length}} 区域</small></h4>
                      <ul class="company-release-list">
                        <li v-for="area in row.areas" :key="area.code">
                          <b>{{area.name}}</b>
                          <template v-if="area.releases.length">
                            <div v-for="item in area.releases" :key="item.id">
                              <p>{{item.title}} · V{{item.version}}<span v-if="item.progress!==null"> · 已复核 {{item.progress}}%</span></p>
                              <ul v-if="modelRefs?.[item.id]?.length" class="company-model-list">
                                <li v-for="model in modelRefs[item.id]" :key="model.id">{{model.name}} · {{model.modelCode}} V{{model.version}}</li>
                              </ul>
                              <small v-else-if="!item.models">未引用 BIM 模型</small>
                              <small v-else-if="modelLoading">正在读取 {{item.models}} 个 BIM 版本…</small>
                              <small v-else>{{item.models}} 个 BIM 版本 · 版本明细暂不可读取</small>
                            </div>
                          </template>
                          <small v-else>暂无现行发布成果</small>
                        </li>
                      </ul>
                      <p v-if="modelError" class="company-muted" role="status">{{modelError}}</p>
                    </section>
                    <section class="company-detail-section">
                      <h4><UiIcon name="construction" :size="16"/>计划与施工任务</h4>
                      <dl class="company-task-totals">
                        <div><dt>施工任务</dt><dd>{{row.tasks??'—'}}</dd></div><div><dt>已排计划</dt><dd>{{row.scheduled??'—'}}</dd></div>
                        <div><dt>截至当日应完</dt><dd>{{row.due??'—'}}</dd></div><div><dt>计划任务已完</dt><dd>{{row.completed??'—'}}</dd></div>
                      </dl>
                      <p class="company-muted">应完／已完按有计划日期的任务统计。</p>
                    </section>
                  </div>
                  <section class="company-detail-section company-risk-section">
                    <h4><UiIcon name="alert" :size="16"/>异常与待复核</h4>
                    <div class="company-risk-types" role="group" aria-label="风险分类">
                      <button v-for="type in portfolioRiskCategories" :key="type.id" type="button" :disabled="!row[type.key]" :aria-pressed="riskGroup===type.id"
                        @click="riskGroup=riskGroup===type.id?undefined:type.id"><span>{{type.label}}</span><b>{{row[type.key]??'—'}} <small>{{type.unit}}</small></b></button>
                    </div>
                    <div v-if="selectedCategory" class="company-risk-records" :aria-label="selectedCategory.label+'明细'">
                      <p v-if="riskLoading" class="company-muted" role="status">正在读取{{selectedCategory.label}}明细…</p>
                      <p v-else-if="riskError" class="company-muted" role="alert">{{riskError}}</p>
                      <ul v-else-if="riskRows?.length">
                        <li v-for="item in riskRows" :key="item.id">
                          <button type="button" @click="enter(row,item)">
                            <span><b>{{item.title}}</b><small>{{item.areaName}} · {{item.type}}</small></span>
                            <span>查看风险 <UiIcon name="chevron" :size="15"/></span>
                          </button>
                        </li>
                      </ul>
                      <p v-else class="company-muted">当前范围暂无可打开的{{selectedCategory.label}}明细。</p>
                    </div>
                  </section>
                </section>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </RecordDialog>
</template>
