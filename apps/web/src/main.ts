import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import AppShell from './AppShell.vue';
import Workspace from './Workspace.vue';
import SystemFlow from './SystemFlow.vue';
import Projects from './Projects.vue';
import ProjectAreas from './ProjectAreas.vue';
import ModulePage from './ModulePage.vue';
import ApprovalInbox from './ApprovalInbox.vue';
import ApprovalDetailPage from './ApprovalDetailPage.vue';
import './style.css';
import './stage-one.css';
import './mobile.css';
import { constructionDashboardPage } from './navigation';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/workspace' },
    { path: '/mobile', redirect: to => ({name:'workspace',query:to.query,hash:to.hash}) },
    { path: '/modules/construction/dashboard', redirect: to => ({
      name:'module',params:{moduleKey:'construction',pageKey:constructionDashboardPage},query:to.query,hash:to.hash,
    }) },
    { path: '/approvals', name: 'approvals', component: ApprovalInbox },
    { path: '/approvals/:id', name:'approval-detail', component:ApprovalDetailPage },
    { path: '/workspace', name: 'workspace', component: Workspace },
    { path: '/workflow-map', name: 'workflow-map', component: SystemFlow },
    { path: '/projects', name: 'projects', component: Projects },
    { path: '/projects/:code/areas', name: 'project-areas', component: ProjectAreas, props: true },
    { path: '/modules/workflow/reviews', redirect: to => ({name:'approvals',query:{...to.query,kind:'DESIGN',view:'pending'}}) },
    { path: '/modules/workflow/progress', redirect: to => ({path:'/modules/workflow/tasks',query:to.query}) },
    { path:'/modules/workflow/records',redirect:to=>{
      const record=typeof to.query.record==='string'?to.query.record:'';
      const {record:_,...query}=to.query;
      if (record.startsWith('release:')) return {path:'/modules/workflow/release',query:{...query,release:record.slice(8)}};
      if (record.startsWith('task:')) return {path:'/modules/workflow/tasks',query:{...query,task:record.slice(5)}};
      return {path:'/modules/workflow/tasks',query};
    } },
    { path: '/modules/workflow/history', redirect: to => ({name:'approvals',query:{...to.query,kind:'DESIGN',view:'handled'}}) },
    { path: '/modules/mobile/:pageKey?', redirect: to => ({path:'/modules/construction/issues',query:to.query}) },
    ...[['purchases','plan'],['orders','orders'],['receipts','receipts']].map(([oldPage,page])=>({
      path:'/modules/materials/'+oldPage, redirect:(to:import('vue-router').RouteLocation)=>({path:'/modules/procurement/'+page,query:to.query}),
    })),
    { path: '/modules/:moduleKey/:pageKey?', name: 'module', component: ModulePage, props: true },
    { path: '/:pathMatch(.*)*', redirect: '/workspace' },
  ],
  scrollBehavior(to, from, saved) {
    if (saved) return saved;
    if (to.hash) return { el: document.getElementById(to.hash.slice(1)) ?? document.body };
    if (to.path !== from.path) return { top: 0 };
    return false;
  },
});

createApp(AppShell).use(router).mount('#app');

