<script setup lang="ts">
import { computed } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import type { Project } from './api';
import { designStatus } from './design';

const props = defineProps<{
  project: Project;
  progressLink?: RouteLocationRaw;
}>();
const statusColors = {
  PUBLISHED:'#347d76', IN_REVIEW:'#4466ba', APPROVED:'#b5873b', REJECTED:'#b75b67',
  DRAFT:'#9ba9c2', SUPERSEDED:'#d4dce9',
};
const allVersions = computed(() => props.project.areas.flatMap(area => area.deliverables));
const distribution = computed(() => (Object.keys(statusColors) as (keyof typeof statusColors)[])
  .map(status=>({ status, label:designStatus[status], color:statusColors[status], count:allVersions.value.filter(item=>item.status===status).length })));
const ring = computed(() => {
  if (!allVersions.value.length) return '#e9edf5';
  let start = 0;
  const segments = distribution.value.filter(({count})=>count > 0).map(({color,count}) => {
    const end = start + count / allVersions.value.length * 100;
    const segment = color + ' ' + start + '% ' + end + '%';
    start = end;
    return segment;
  });
  return 'conic-gradient(' + segments.join(',') + ')';
});
const regionData = computed(() => props.project.areas.map(area=>({
  code:area.code, name:area.name, models:area._count?.models ?? 0,
  releases:area.deliverables.filter(({status})=>status==='PUBLISHED').length,
})));
const regionMax = computed(() => Math.max(1,...regionData.value.flatMap(region=>[region.models,region.releases])));
const issueLabels = { OPEN:'待处理', IN_PROGRESS:'处理中', VERIFYING:'待复核', RESOLVED:'已处理' };
const issueData = computed(() => {
  const counts = props.project.overview.issues;
  return counts ? (Object.keys(issueLabels) as (keyof typeof issueLabels)[]).map(state=>({state, label:issueLabels[state], count:counts[state]})) : [];
});
const issueMax = computed(() => Math.max(1,...issueData.value.map(({count})=>count)));
const issueTotal = computed(() => issueData.value.reduce((sum,item)=>sum+item.count,0));
const progress = computed(() => props.project.overview.progress);
</script>

<template>
  <section class="workspace-analysis" aria-label="项目数据分析">
    <div class="workspace-section-heading"><h2>项目数据分析</h2><span>当前项目 · 可见区域</span></div>
    <div class="workspace-chart-grid" :class="{ 'with-issues': issueData.length || progress }">
      <section class="panel chart-card" aria-label="成果版本状态">
        <div class="chart-heading"><h3>成果版本状态</h3></div>
        <div class="release-distribution">
          <div class="distribution-ring" :style="{ background:ring }" aria-hidden="true"><span><strong>{{ allVersions.length }}</strong><small>成果版本</small></span></div>
          <ul class="release-legend">
            <li v-for="row in distribution" :key="row.status">
              <span class="legend-dot" :style="{ background:row.color }"></span><span>{{ row.label }}</span><strong>{{ row.count }}</strong>
            </li>
          </ul>
        </div>
        <p v-if="!allVersions.length" class="chart-footnote">当前可见区域暂无成果版本。</p>
      </section>
      <section class="panel chart-card" aria-label="区域交付对比">
        <div class="chart-heading"><h3>区域交付对比</h3></div>
        <div class="area-legend"><span><i></i>模型版本</span><span><i></i>已发布成果</span></div>
        <div v-if="regionData.length" class="chart-region-list">
          <RouterLink v-for="region in regionData" :key="region.code" class="chart-region"
            :to="{ name:'project-areas', params:{code:project.code}, query:{area:region.code}, hash:'#area-workspace' }" :title="region.name">
            <span class="chart-region-name"><strong>{{ region.name }}</strong><small>{{ region.code }}</small></span>
            <span class="chart-region-bars">
              <span class="region-measure"><span class="region-track" aria-hidden="true"><i :style="{width:region.models/regionMax*100+'%'}"></i></span>
                <strong :title="'模型版本：'+region.models">{{ region.models }}</strong></span>
              <span class="region-measure"><span class="region-track" aria-hidden="true"><i :style="{width:region.releases/regionMax*100+'%'}"></i></span>
                <strong :title="'已发布成果：'+region.releases">{{ region.releases }}</strong></span>
            </span>
          </RouterLink>
        </div>
        <p v-else class="chart-footnote">当前项目暂无区域。</p>
      </section>
      <section v-if="issueData.length || progress" class="panel chart-card" :aria-label="issueData.length ? '现场问题状态' : '现场进度'">
        <div class="chart-heading"><h3>{{ issueData.length ? '现场问题状态' : '现场进度' }}</h3></div>
        <ul v-if="issueData.length" class="issue-bars">
          <li v-for="row in issueData" :key="row.state" :data-state="row.state">
            <div class="issue-column"><i :style="{height:row.count/issueMax*100+'%'}" aria-hidden="true"></i></div>
            <strong>{{ row.count }}</strong><span>{{ row.label }}</span>
          </li>
        </ul>
        <p v-if="issueData.length && !issueTotal" class="chart-footnote">当前可见区域暂无现场问题。</p>
        <div v-if="progress" class="chart-progress">
          <div><small>最近一次已核准进度 · {{ progress.deliverable.area.name }}</small>
            <p :title="progress.deliverable.title">{{ progress.deliverable.title }} V{{ progress.deliverable.version }}</p></div>
          <RouterLink v-if="progressLink" class="section-link" :to="progressLink">{{ progress.percent }}%</RouterLink><strong v-else>{{ progress.percent }}%</strong>
        </div>
      </section>
    </div>
  </section>
</template>
