<script setup lang="ts">
import { computed, defineAsyncComponent, inject } from 'vue';
import { useRoute } from 'vue-router';
import { permitted, showPage } from './session';
import { constructionDashboardPage, modules } from './navigation';
import LibraryPage from './LibraryPage.vue';
import {workspaceScopeKey} from './design';
import ProjectDrillPanel from './ProjectDrillPanel.vue';
import type {DrillGroup} from './project-drill';
import BimPage from './BimPage.vue';
import BimOverview from './BimOverview.vue';
import WorkflowPage from './WorkflowPage.vue';
import SitePage from './SitePage.vue';
import SiteActivityPage from './SiteActivityPage.vue';
import SiteTasksPage from './SiteTasksPage.vue';
import IntegrationSamples from './IntegrationSamples.vue';
import StockPage from './StockPage.vue';
import AdminPage from './AdminPage.vue';
import MaterialsPage from './MaterialsPage.vue';
import MaterialsOverview from './MaterialsOverview.vue';
import UiIcon from './UiIcon.vue';
import ModuleWorkbench from './ModuleWorkbench.vue';
import { catalogKinds, type CatalogKind } from './catalog';

const DashboardPortfolio = defineAsyncComponent(() => import('./DashboardPortfolio.vue'));
const PlatformVersions = defineAsyncComponent(() => import('./PlatformVersions.vue'));
const ConstructionDashboard = defineAsyncComponent(() => import('./ConstructionDashboard.vue'));
const props = defineProps<{ moduleKey: string; pageKey?: string }>();
const route = useRoute();
const context=inject(workspaceScopeKey);
const drillScope=computed(()=>typeof route.query.project==='string'?route.query.project:context?.value?.project??'');
const drillArea=computed(()=>typeof route.query.area==='string'?route.query.area:context?.value?.area??'');
const drillGroup=computed<DrillGroup|undefined>(()=>({workflow:'design',construction:'site',materials:'materials',procurement:'procurement'} as Record<string,DrillGroup>)[props.moduleKey]);
const bimOverview = computed(() => props.moduleKey === 'bim' && (!props.pageKey || ['intake','records','overview','models'].includes(props.pageKey)));
const allowed = computed(() => {
  if (bimOverview.value) return showPage('bim','records') || showPage('bim','models');
  const project = typeof route.query.project === 'string' ? route.query.project : undefined;
  const area = typeof route.query.area === 'string' ? route.query.area : undefined;
  if (showPage(props.moduleKey,props.pageKey,project,area)) return true;
  if (props.moduleKey==='workflow' && props.pageKey==='tasks' && typeof route.query.task==='string' && showPage('workflow','submission',project,area)) return true;
  return props.moduleKey === 'bim' && props.pageKey === 'viewer' && Boolean(route.query.model)
    && ['construction/model','construction/issues','construction/progress','construction/activity','construction/daily','construction/tasks','materials/quantities','materials/trace'].some(page => {
      const permission = page.startsWith('construction') ? 'site.read' : 'materials.read';
      return permitted(permission,project,area,page);
    });
});
const item = computed(() => modules.find((entry) => entry.key === props.moduleKey));
const extraPages: Record<string, string[]> = {
  construction: ['model','clash','simulation','sync'],
  materials: ['quantities','stock','trace'],
};
const current = computed(() => item.value?.pages.find(([key]) => key === props.pageKey)
  ?? (props.pageKey && extraPages[props.moduleKey]?.includes(props.pageKey) ? [props.pageKey, ''] : undefined));
const catalogKind = computed(() => props.moduleKey === 'foundation' && props.pageKey && Object.hasOwn(catalogKinds, props.pageKey)
  ? props.pageKey as CatalogKind
  : undefined);
function available(key?: string) {
  if (props.moduleKey === 'foundation' || props.moduleKey === 'workflow') return true;
  if (props.moduleKey === 'construction' || props.moduleKey === 'materials' || props.moduleKey === 'system') return true;
  return props.moduleKey === 'bim';
}
</script>

<template>
  <main v-if="item && !allowed" class="main"><div class="content"><p class="notice">当前身份没有该页面的查看权限。请选择左侧已授权的功能。</p></div></main>
  <BimOverview v-else-if="bimOverview" />
  <MaterialsOverview v-else-if="moduleKey==='materials' && (!pageKey || pageKey==='overview')" />
  <WorkflowPage v-else-if="moduleKey === 'workflow' && (!pageKey || ['records','intake','flow','overview'].includes(pageKey))" page-key="tasks" />
  <DashboardPortfolio v-else-if="moduleKey === 'construction' && pageKey === 'portfolio'" />
  <PlatformVersions v-else-if="moduleKey === 'system' && pageKey === 'version'" />
  <ConstructionDashboard v-else-if="moduleKey === 'construction' && pageKey===constructionDashboardPage" />
  <SiteTasksPage v-else-if="moduleKey === 'construction' && (!pageKey || pageKey === 'tasks')" />
  <MaterialsPage v-else-if="moduleKey === 'procurement' && (!pageKey || ['plan','records','intake','flow','overview'].includes(pageKey))" page-key="purchases" />
  <StockPage v-else-if="moduleKey === 'procurement' && current" :page-key="current[0]" />
  <IntegrationSamples v-else-if="moduleKey === 'system' && pageKey === 'integrations'" />
  <ModuleWorkbench v-else-if="item && (!pageKey || ['intake','records','flow','overview'].includes(pageKey))" :module-key="moduleKey" :page-key="pageKey" />
  <LibraryPage v-else-if="catalogKind" :kind="catalogKind" />
  <BimPage v-else-if="moduleKey === 'bim' && current && available(pageKey)" :page-key="current[0]" />
  <WorkflowPage v-else-if="moduleKey === 'workflow' && current" :page-key="current[0]" />
  <AdminPage v-else-if="moduleKey === 'system' && current" :page-key="current[0]" />
  <SiteActivityPage v-else-if="moduleKey === 'construction' && current && ['activity','clash','simulation','sync','daily'].includes(current[0])" :page-key="current[0]" />
  <StockPage v-else-if="moduleKey === 'materials' && current && !['quantities','purchases'].includes(current[0])" :page-key="current[0]" />
  <SitePage v-else-if="moduleKey === 'construction' && current && available(pageKey)" channel="construction" :page-key="current[0]" />
  <MaterialsPage v-else-if="moduleKey === 'materials' && current && available(pageKey)" :page-key="current[0]" />
  <main v-else class="main">
    <div class="content" v-if="item && (!pageKey || current)">
      <div class="headline">
        <div><h1>{{ current?.[1] ?? item.title }}</h1><p class="page-description">{{ item.description }}</p></div>
        <span v-if="current" class="state pending">待开发</span>
      </div>
      <section class="panel module-panel module-intro">
        <div class="module-emblem"><UiIcon :name="item.key" :size="25" /></div>
        <div>
          <h2>{{ current ? '功能状态' : '工作说明' }}</h2>
          <p class="muted">{{ current ? '此页面已预留入口，业务操作待开发。' : item.next }}</p>
          <div v-if="item.demo || item.key === 'foundation' || current" class="actions module-actions">
            <RouterLink v-if="item.demo" class="button" :to="{ path: '/workspace', hash: item.demo.hash }">{{ item.demo.label }} · 演示 <UiIcon name="upRight" :size="15" /></RouterLink>
            <RouterLink v-if="item.key === 'foundation'" class="button" to="/projects">前往项目与区域</RouterLink>
            <RouterLink v-if="current" class="button" :to="{ name: 'module', params: { moduleKey: item.key, pageKey: '' } }">返回模块首页</RouterLink>
          </div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-heading"><h2>功能入口</h2></div>
        <nav class="module-links" :aria-label="item.title + '子菜单'">
          <RouterLink v-for="[key, title] in item.pages" :key="key" :to="{ name: 'module', params: { moduleKey: item.key, pageKey: key } }">
            <span class="module-link-copy"><strong>{{ title }}</strong><small :class="{ 'module-is-pending': !available(key) }">{{ available(key) ? '已开放' : '待开发' }}</small></span>
            <UiIcon name="chevron" :size="17" />
          </RouterLink>
        </nav>
      </section>
    </div>
    <div class="content" v-else><div class="notice">找不到这个功能入口。 <RouterLink class="button" to="/workspace">返回项目总览</RouterLink></div></div>
  </main>
  <ProjectDrillPanel v-if="allowed && drillScope==='BYJC-01' && drillGroup && pageKey!==constructionDashboardPage && pageKey!=='portfolio'"
    :group="drillGroup" :project="drillScope" :area="drillArea"/>
</template>

<style scoped>
.module-intro { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 12px; }
.module-emblem { width: 47px; height: 47px; display: grid; place-items: center; border-radius: 10px; background: var(--cream); color: var(--blue); }
.module-intro h2 { font-size: 15px; margin-bottom: 4px; }
.module-link-copy { display: grid; gap: 3px; }
.module-link-copy .module-is-pending { color: var(--warning); }
</style>
