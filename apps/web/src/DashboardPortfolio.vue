<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute,useRouter } from 'vue-router';
import { filterPortfolio,portfolioIndicators,portfolioRiskTotal as risk,usePortfolioDirectory } from './dashboard-portfolio';
import { dateKey } from './construction-dashboard';
import { brandMark } from './appearance';
import { dayQuery,stringQuery,type SmartProject } from './smart-dashboard';
import UiIcon from './UiIcon.vue';
import './construction-dashboard.css';
import './smart-dashboard.css';
import './dashboard-stage.css';
import DashboardStageRing from './DashboardStageRing.vue';
import { stageColors } from './dashboard-stage';

const route=useRoute(),router=useRouter();
const today=dateKey(new Date());
const day=ref(dayQuery(route.query.day)||today);
const search=ref(stringQuery(route.query.search));
const sort=ref<'risk'|'name'>(stringQuery(route.query.sort)==='name'?'name':'risk');
const scope=ref<'all'|'risk'>(stringQuery(route.query.risk)==='1'?'risk':'all');
const page=ref(Math.max(1,Math.min(999,parseInt(stringQuery(route.query.p),10)||1)));
const limit=8;
const {rows,loading,error,refresh}=usePortfolioDirectory(day);
const fullscreenError=ref('');
const screen=ref<HTMLElement>(),fullscreen=ref(false);
function syncFull(){fullscreen.value=document.fullscreenElement===screen.value;}
async function toggleFull(){
  try{
    if(fullscreen.value)await document.exitFullscreen();
    else await screen.value?.requestFullscreen();
  }catch{fullscreenError.value='浏览器当前无法进入全屏。';}
}
onMounted(()=>document.addEventListener('fullscreenchange',syncFull));
onUnmounted(()=>document.removeEventListener('fullscreenchange',syncFull));
const filtered=computed(()=>filterPortfolio(rows.value,search.value,scope.value,sort.value));
const totalPages=computed(()=>Math.max(1,Math.ceil(filtered.value.length/limit)));
const visible=computed(()=>filtered.value.slice((page.value-1)*limit,page.value*limit));
const counts=computed(()=>portfolioIndicators(rows.value));
function sum(key:'tasks'|'scheduled'|'due'|'completed'|'overdue'|'issues'|'pending'|'materialAlerts'){
  const numbers=rows.value.flatMap(row=>row[key]===null?[]:[row[key]]);
  return numbers.length?numbers.reduce((a,b)=>a+b,0):null;
}
const releases=computed(()=>rows.value.flatMap(row=>row.areas.flatMap(area=>area.releases.map(release=>({row,area:area.code,release})))));
const modelReferences=computed(()=>releases.value.reduce((total,item)=>total+item.release.models,0));
const latestReleases=computed(()=>[...releases.value].sort((a,b)=>(b.release.updatedAt??'').localeCompare(a.release.updatedAt??'')).slice(0,4));
const recentlyReviewed=computed(()=>rows.value.filter(row=>row.latest).sort((a,b)=>b.latest!.localeCompare(a.latest!)).slice(0,5));
const materialRisks=computed(()=>rows.value.filter(row=>row.materialAlerts).sort((a,b)=>(b.materialAlerts??0)-(a.materialAlerts??0)).slice(0,5));
const risky=computed(()=>rows.value.filter(row=>risk(row)).sort((a,b)=>risk(b)-risk(a)).slice(0,6));
const publishedStatus=computed(()=>[
  {label:'全部区域已发布',value:rows.value.filter(row=>row.coverage===row.areas.length).length,color:stageColors.cyan},
  {label:'部分区域已发布',value:rows.value.filter(row=>row.coverage>0 && row.coverage<row.areas.length).length,color:stageColors.blue},
  {label:'暂无发布',value:rows.value.filter(row=>!row.coverage).length,color:stageColors.amber},
]);
const riskTypes=computed(()=>[
  {label:'逾期任务',value:sum('overdue'),color:stageColors.coral},
  {label:'现场问题',value:sum('issues'),color:stageColors.amber},
  {label:'待复核',value:sum('pending'),color:stageColors.blue},
  {label:'物料异常',value:sum('materialAlerts'),color:stageColors.cyan},
]);
watch([search,sort,scope],()=>page.value=1);
watch(totalPages,value=>{if(!loading.value && page.value>value)page.value=value;});
watch([day,search,sort,scope,page],()=>{
  void router.replace({query:{day:day.value,search:search.value||undefined,sort:sort.value,p:page.value>1?String(page.value):undefined,risk:scope.value==='risk'?'1':undefined}});
});
watch(loading,working=>{if(!working && page.value>totalPages.value)page.value=totalPages.value;});
function projectLink(row:SmartProject, alerts=false) {
  return {path:'/modules/construction/project-cockpit',query:{project:row.code,range:'project',day:day.value,
    dashFilter:alerts?'risk':undefined,portfolioDay:day.value,portfolioSearch:search.value||undefined,portfolioSort:sort.value,
    portfolioPage:String(page.value),portfolioRisk:scope.value==='risk'?'1':undefined}};
}
function releaseLink(row:SmartProject,area:string,release:string){
  const destination=projectLink(row);
  return {...destination,query:{...destination.query,area,release}};
}
</script>

<template>
  <main ref="screen" class="construction-dashboard smart-portfolio screen-board" aria-label="公司项目总览">
    <header class="screen-header">
      <div class="screen-header-side">
        <span class="screen-project-badge"><img :src="brandMark" alt=""></span>
        <RouterLink class="dash-button" to="/workspace"><UiIcon name="chevron" :size="15"/>项目工作台</RouterLink>
      </div>
      <div class="screen-heading"><h1>公司项目总览</h1><p>幕墙智慧大屏</p></div>
      <div class="screen-header-side screen-header-right">
        <button class="dash-button" type="button" :disabled="loading" @click="refresh"><UiIcon name="refresh" :size="16"/>刷新</button>
        <button class="dash-button" type="button" @click="toggleFull"><UiIcon name="panel" :size="16"/>{{fullscreen?'退出全屏':'全屏展示'}}</button>
      </div>
    </header>
    <div class="dash-kpis screen-kpis" aria-label="公司项目指标">
      <article v-for="item in counts" :key="item.label"><span><UiIcon :name="item.icon" :size="16"/> {{item.label}}</span><strong>{{item.value}}</strong></article>
    </div>
    <p v-if="error || fullscreenError" role="alert" class="dash-notice">{{error || fullscreenError}}</p>
    <p v-else-if="loading" class="dash-notice" role="status">正在读取已授权项目…</p>
    <div class="smart-portfolio-grid screen-portfolio-grid">
      <aside class="dash-side">
        <section class="dash-card screen-coverage">
          <header><h2>成果发布覆盖</h2><UiIcon name="workflow" :size="16"/></header>
          <DashboardStageRing label="项目" :items="publishedStatus"/>
          <div v-for="row in rows.slice(0,6)" :key="row.code" class="smart-coverage">
            <div><RouterLink :to="projectLink(row)">{{row.name}}</RouterLink><small>{{row.coverage}} / {{row.areas.length}} 区域</small></div>
            <progress :value="row.coverage" :max="row.areas.length"></progress>
          </div>
          <p v-if="!rows.length" class="dash-muted">暂无可见区域。</p>
        </section>
        <section class="dash-card">
          <header><h2>现行发布引用</h2><UiIcon name="bim" :size="16"/></header>
          <dl class="screen-mini-stats">
            <div><dt>发布成果</dt><dd>{{releases.length}}</dd></div>
            <div><dt>引用 BIM 版本次数</dt><dd>{{modelReferences}}</dd></div>
          </dl>
          <ul class="dash-records"><li v-for="item in latestReleases" :key="item.release.id">
            <RouterLink :to="releaseLink(item.row,item.area,item.release.id)"><strong>{{item.release.title}}</strong><em>V{{item.release.version}}</em></RouterLink>
            <small>{{item.row.name}} · {{item.release.models}} 个模型</small>
          </li></ul>
          <p v-if="!releases.length" class="dash-muted">暂无现行发布引用。</p>
        </section>
      </aside>
      <div class="screen-center">
        <section class="dash-card smart-project-list screen-project-table">
          <header><h2>项目清单</h2><span class="dash-muted">{{filtered.length}} 个项目 · 汇总有权查看的区域</span></header>
          <div class="smart-filters screen-filters">
            <label>搜项目<input v-model="search" type="search" placeholder="名称、编码或任务负责人"></label>
            <label>统计日期<input type="date" v-model="day" :max="today"></label>
            <label>排序<select v-model="sort"><option value="risk">风险优先</option><option value="name">按名称</option></select></label>
            <label>范围<select v-model="scope"><option value="all">全部可见项目</option><option value="risk">仅需关注</option></select></label>
          </div>
          <div class="smart-table">
            <table>
              <thead><tr><th>项目</th><th>负责人</th><th>发布覆盖</th><th>应完／已完</th><th>需关注</th><th>百分比复核</th></tr></thead>
              <tbody><tr v-for="row in visible" :key="row.code">
                <td><RouterLink :to="projectLink(row)">{{row.name}}</RouterLink><small>{{row.code}}</small></td>
                <td>{{row.lead??'未登记'}}</td><td>{{row.coverage}} / {{row.areas.length}} 区域</td>
                <td>{{row.scheduled?row.due+' / '+row.completed:'—'}}</td>
                <td><RouterLink v-if="risk(row)" :to="projectLink(row,true)" class="screen-alert-pill">{{risk(row)}} 项</RouterLink><span v-else>—</span></td>
                <td>{{row.latest?dateKey(row.latest):'—'}}</td>
              </tr></tbody>
            </table>
            <p v-if="!visible.length && !loading" class="dash-muted">当前筛选没有可见项目。</p>
          </div>
          <footer v-if="totalPages>1" class="smart-pager"><button class="dash-button" :disabled="page<=1" @click="page--">上一页</button>{{page}} / {{totalPages}}<button class="dash-button" :disabled="page>=totalPages" @click="page++">下一页</button></footer>
        </section>
        <div class="screen-bottom screen-company-bottom">
          <section class="dash-card">
            <header><h2>计划与施工任务</h2></header><dl class="screen-mini-stats">
              <div><dt>施工任务</dt><dd>{{sum('tasks')??'—'}}</dd></div><div><dt>已排计划</dt><dd>{{sum('scheduled')??'—'}}</dd></div>
              <div><dt>截至当日应完</dt><dd>{{sum('due')??'—'}}</dd></div><div><dt>计划任务已完</dt><dd>{{sum('completed')??'—'}}</dd></div>
            </dl>
            <div class="screen-portfolio-compare" v-for="row in rows.slice(0,4).filter(item=>item.scheduled)" :key="row.code">
              <RouterLink :to="projectLink(row)">{{row.name}}</RouterLink>
              <div><span>应完 {{row.due}}</span><progress :value="row.due??0" :max="row.scheduled??1"></progress></div>
              <div><span>已完 {{row.completed}}</span><progress :value="row.completed??0" :max="row.scheduled??1"></progress></div>
            </div>
          </section>
          <section class="dash-card">
            <header><h2>异常与待复核</h2></header><DashboardStageRing label="需关注" :items="riskTypes"/>
          </section>
        </div>
      </div>
      <aside class="dash-side">
        <section class="dash-card">
          <header><h2>项目预警</h2><button type="button" class="dash-text-button" @click="scope=scope==='risk'?'all':'risk'">{{scope==='risk'?'清除风险筛选':'只看风险项目'}}</button></header>
          <ul class="dash-records">
            <li v-for="row in risky" :key="row.code">
              <RouterLink :to="projectLink(row,true)"><strong>{{row.name}}</strong><em class="screen-alert-pill">{{risk(row)}} 项</em></RouterLink>
              <small>逾期 {{row.overdue??'—'}} · 现场 {{row.issues??'—'}} · 待复核 {{row.pending??'—'}} · 物料 {{row.materialAlerts??'—'}}</small>
            </li>
          </ul>
          <p v-if="!risky.length" class="dash-muted">当前暂无需关注事项。</p>
        </section>
        <section class="dash-card">
          <header><h2>物料异常分布</h2><UiIcon name="materials" :size="16"/></header>
          <div v-for="row in materialRisks" :key="row.code" class="smart-coverage">
            <div><RouterLink :to="projectLink(row,true)">{{row.name}}</RouterLink><small>{{row.materialAlerts}} 项异常</small></div>
            <progress :value="row.materialAlerts??0" :max="materialRisks[0]?.materialAlerts??1"></progress>
          </div>
          <p v-if="!materialRisks.length" class="dash-muted">当前可见范围暂无物料异常。</p>
        </section>
        <section class="dash-card">
          <header><h2>近期百分比复核</h2><UiIcon name="check" :size="16"/></header>
          <ul class="dash-records"><li v-for="row in recentlyReviewed" :key="row.code">
            <RouterLink :to="projectLink(row)"><strong>{{row.name}}</strong><small>{{row.latest?dateKey(row.latest):'—'}}</small></RouterLink>
          </li></ul>
          <p v-if="!recentlyReviewed.length" class="dash-muted">截至统计日暂无复核记录。</p>
        </section>
      </aside>
    </div>
  </main>
</template>
