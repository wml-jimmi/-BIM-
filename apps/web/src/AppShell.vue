<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { constructionDashboardPage, modules } from './navigation';
import { account, showModule, showPage, type User } from './session';
import { read, write } from './api';
import { actionable, refreshActionable } from './inbox-state';
import LoginPage from './LoginPage.vue';
import { workbenchTabs } from './module-workbench';
import UiIcon from './UiIcon.vue';
import AppearanceMenu from './AppearanceMenu.vue';
import { activeTheme, brandMark } from './appearance';
import { platformVersion } from './platform-version';
import OnboardingGuide from './OnboardingGuide.vue';
import SubmissionDialog from './SubmissionDialog.vue';
import { workspaceScopeKey, type WorkspaceScope } from './design';

const route = useRoute();
const router = useRouter();
const workspaceScope = shallowRef<WorkspaceScope>();
provide(workspaceScopeKey, workspaceScope);
const mobileOpen = ref(false);
const signingIn = ref(true);
const guideOpen = ref(false);
type PreviewOptions = { accounts: User[]; defaultId: string | null };
const preview = ref<PreviewOptions>();
const switchOpen = ref(false);
const switchId = ref('');
const switching = ref(false);
const switchError = ref('');
function jobLabel(user:User) {
  if (user.admin) return '平台管理员';
  const inProject=user.grants.filter(grant=>grant.project.code===scopeQuery.value.project);
  const grants=inProject.length?inProject:user.grants;
  const roles=[...new Set(grants.map(({role})=>role.name))].join(' / ');
  return roles || (user.assignedDesignTasks?.length?'设计任务办理人':'项目成员');
}
function identityLabel(user:User) {
  const job=jobLabel(user);
  const peers=preview.value?.accounts.filter(person=>jobLabel(person)===job) ?? [];
  return peers.length>1 ? job+'（'+(peers.findIndex(person=>person.id===user.id)+1)+'）' : job;
}
async function openIdentity() {
  switchError.value = '';
  switchId.value = account.value?.id ?? '';
  switchOpen.value = true;
  try { preview.value = await read<PreviewOptions>('access/preview'); }
  catch (cause) { switchError.value = (cause as Error).message; }
}
async function switchIdentity() {
  if (!switchId.value || switching.value) return;
  switching.value = true;
  switchError.value = '';
  try {
    const scope = scopeQuery.value;
    const target = await write<User>('access/preview','POST',{accountId:switchId.value});
    switchOpen.value = false;
    tabs.value = [homePage];
    workspaceScope.value = undefined;
    account.value = target;
    await router.replace({name:'workspace',query:scope});
  } catch (cause) { switchError.value = (cause as Error).message; }
  finally { switching.value = false; }
}
const guideKey = (id: string) => 'curtain-onboarding-v1:' + id;
watch(() => account.value?.id, (id) => {
  guideOpen.value = Boolean(id && !switching.value && !localStorage.getItem(guideKey(id)));
});
function closeGuide() {
  if (account.value) localStorage.setItem(guideKey(account.value.id), 'seen');
  guideOpen.value = false;
}
async function logout() {
  await write('access/logout', 'POST', {}).catch(() => undefined);
  account.value = null;
  closeMobile();
}
function expired() { account.value = null; closeMobile(); }
const collapsed = ref(false);
const expandedModules = ref<Set<string>>(new Set());
const menuButton = ref<HTMLButtonElement>();
let railTrigger:HTMLElement | undefined;
const closeRailButton = ref<HTMLButtonElement>();
let desktop: MediaQueryList | undefined;
const searchButton = ref<HTMLButtonElement>();
const searchDialog = ref<HTMLDialogElement>();
const searchInput = ref<HTMLInputElement>();
const search = ref('');
const groups = [
  { label: '设计协同', keys: ['foundation', 'bim', 'workflow'] },
  { label: '现场执行', keys: ['construction', 'procurement', 'materials'] },
  { label: '平台设置', keys: ['system'] },
].map(({ label, keys }) => ({ label, items: modules.filter(({ key }) => keys.includes(key)) }));

const currentModule = computed(() => modules.find(({ key }) => key === route.params.moduleKey));
const standaloneDashboard = computed(() => {
  const page = route.params.pageKey;
  const { project, area } = route.query;
  return route.name === 'module' && route.params.moduleKey === 'construction' && page === constructionDashboardPage
    && showPage('construction', page, typeof project === 'string' ? project : undefined, typeof area === 'string' ? area : undefined);
});
const currentPage = computed(() => {
  if (!currentModule.value) return;
  const page = route.params.pageKey === 'records' ? '' : route.params.pageKey ?? '';
  if (page === 'intake') return ['intake', '新建'];
  return [...workbenchTabs, ...currentModule.value.pages].find(([key]) => key === page);
});
watch(() => currentModule.value?.key, key => { if (key) expandedModules.value.add(key); }, { immediate: true });
const crumbSection = computed(() => currentModule.value?.title ?? (route.name === 'project-areas' ? '项目与区域' : '项目工作台'));
const crumbPage = computed(() => currentPage.value?.[1] ?? (route.name === 'project-areas' ? '区域管理'
  : route.name === 'projects' ? '项目与区域' : route.name === 'workspace' ? '项目总览' : route.name === 'approvals' ? '我的审批'
    : route.name === 'approval-detail' ? '审批表单' : route.name === 'workflow-map' ? '系统整体流程' : ''));
const contextualNav = computed(() => {
  const module = currentModule.value;
  if (!module) return;
  const pages = sidebarPages(module.key);
  if (!pages.length) return;
  return { title:module.title, icon:module.key, pages:pages.map(([page,label])=>({
    label, to:scopedModuleRoute(module.key,page), current:route.params.pageKey===page,
  })) };
});
const workspaceNav = computed(() => [
  { label:'项目总览', to:{name:'workspace',query:scopeQuery.value}, current:route.name==='workspace' },
  { label:'我的审批', to:{name:'approvals'}, current:route.name==='approvals' || route.name==='approval-detail' },
  { label:'项目与区域', to:{name:'projects'}, current:route.name==='projects' || route.name==='project-areas' },
]);
const crumbLink = computed(() => currentPage.value && currentModule.value ? moduleEntry(currentModule.value.key)
  : route.name === 'project-areas' ? '/projects' : undefined);

const scopeQuery = computed(() => {
  const known = workspaceScope.value;
  const requestedProject = route.name === 'project-areas' ? String(route.params.code) : route.query.project;
  const project = typeof requestedProject === 'string' ? requestedProject : known?.project;
  const area = typeof route.query.area === 'string' ? route.query.area : known?.project === project ? known?.area : undefined;
  return { project, area };
});
const scopeCard = computed(() => {
  const { project, area } = scopeQuery.value;
  const known = workspaceScope.value;
  return {
    title: (known?.project === project ? known?.projectName : project) ?? '项目与区域',
    detail: (known?.project === project && known?.area === area ? known?.areaName : area) || project || '选择工作项目',
    to: project ? { name: 'project-areas', params: { code: project }, query: { area } } : { name: 'projects' },
  };
});

function scopedModuleRoute(key: string, page = ''): RouteLocationRaw {
  return { name: 'module', params: { moduleKey: key, pageKey: page }, query: scopeQuery.value };
}

type OpenPage = { path: string; label: string; icon: string };
const homePage: OpenPage = { path: '/workspace', label: '项目总览', icon: 'overview' };
const tabs = ref<OpenPage[]>([homePage]);
const tabStrip = ref<HTMLElement>();
const activeTab = computed<OpenPage>(() => {
  const item = currentModule.value;
  if (item) {
    const pageKey = route.params.pageKey;
    const primary = !pageKey || pageKey === 'records' || pageKey === 'intake';
    const path = primary ? router.resolve({ name: 'module', params: { moduleKey: item.key } }).path : route.path;
    const label = primary ? item.title : ['flow', 'overview'].includes(String(pageKey)) ? item.title + ' · ' + crumbPage.value : crumbPage.value || item.title;
    return { path, label, icon: item.key };
  }
  if (route.name === 'workspace') return homePage;
  if (route.name === 'project-areas') {
    const known = workspaceScope.value;
    const code = String(route.params.code);
    return { path: route.path, label: (known?.project === code ? known.projectName : code) + ' · 区域', icon: 'projects' };
  }
  return { path: route.path, label: crumbPage.value, icon: route.name === 'approvals' || route.name === 'approval-detail' ? 'workflow' : route.name === 'workflow-map' ? 'flow' : 'projects' };
});
watch([activeTab, () => account.value?.id], ([page, user]) => {
  if (!user) {
    tabs.value = [homePage];
    workspaceScope.value = undefined;
    return;
  }
  const index = tabs.value.findIndex(({ path }) => path === page.path);
  if (index < 0) tabs.value.push(page);
  else if (tabs.value[index].label !== page.label) tabs.value[index] = page;
}, { immediate: true });
watch(() => activeTab.value.path, () => {
  void nextTick(() => {
    const strip = tabStrip.value;
    const current = strip?.querySelector<HTMLElement>('.open-page.is-current');
    if (!strip || !current) return;
    const bound = strip.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    if (item.left < bound.left) strip.scrollLeft += item.left - bound.left;
    if (item.right > bound.right) strip.scrollLeft += item.right - bound.right;
  });
}, { flush: 'post' });

function tabRoute(tab: OpenPage): RouteLocationRaw {
  const target = router.resolve(tab.path);
  if (target.name === 'approvals') return { path: tab.path };
  if (target.name === 'project-areas') {
    return { path: tab.path, query: { area: target.params.code === scopeQuery.value.project ? scopeQuery.value.area : undefined } };
  }
  return { path: tab.path, query: scopeQuery.value };
}
async function closeTab(index: number) {
  const tab = tabs.value[index];
  const neighbor = tabs.value[index - 1];
  if (!tab || !neighbor) return;
  tabs.value.splice(index, 1);
  if (tab.path === activeTab.value.path) await router.push(tabRoute(neighbor));
  await nextTick();
  tabStrip.value?.querySelector<HTMLElement>('.open-page.is-current a')?.focus({ preventScroll: true });
}

function visiblePage(key: string, page?: string) {
  return showPage(key,page,scopeQuery.value.project,scopeQuery.value.area);
}
function visibleModule(key: string) {
  return showModule(key,scopeQuery.value.project,scopeQuery.value.area);
}
function moduleEntry(key: string) {
  if(key==='materials' && !visiblePage(key,'overview') && visiblePage(key,'records')) return scopedModuleRoute(key,'records');
  return scopedModuleRoute(key,visiblePage(key) ? '' : modules.find(item=>item.key===key)?.pages.find(([page])=>visiblePage(key,page))?.[0] ?? '');
}
const mergedMenus:Record<string,Record<string,string>> = {
  workflow:{progress:'tasks',history:'release'},
  construction:{sync:'progress',clash:'activity',simulation:'activity'},
};
function sidebarPages(key:string) {
  const pages=modules.find(item=>item.key===key)?.pages ?? [];
  return pages.filter(([page])=>{
    if (key==='materials' && page==='overview') return false;
    const parent=mergedMenus[key]?.[page];
    return visiblePage(key,page) && (!parent || !visiblePage(key,parent));
  });
}
function openModule(key: string) {
  if (desktop?.matches) collapsed.value = false;
  expandedModules.value.add(key);
}

function toggleModule(key: string) {
  if (expandedModules.value.has(key)) expandedModules.value.delete(key);
  else expandedModules.value.add(key);
}

const expandableModules = computed(() => modules.filter(item=>visibleModule(item.key) && sidebarPages(item.key).length));
const allMenusOpen = computed(() => expandableModules.value.length>0 && expandableModules.value.every(item=>expandedModules.value.has(item.key)));
function toggleAllModules() {
  const expand = !allMenusOpen.value;
  for (const item of expandableModules.value) {
    if (expand) expandedModules.value.add(item.key);
    else expandedModules.value.delete(item.key);
  }
}

const searchPages = computed(() => [
  { name: '项目总览', group: '项目工作台', icon: 'overview', to: '/workspace' },
  { name: '我的审批', group: '项目工作台', icon:'workflow', to:{name:'approvals',query:scopeQuery.value} },
  { name: '项目与区域', group: '项目工作台', icon: 'projects', to: '/projects' },
  ...modules.filter(({ key }) => visibleModule(key)).flatMap(({ key, title, pages }) => [
    { name: title, group: '模块首页', icon: key, to: moduleEntry(key) },
    ...[...(key==='foundation' ? workbenchTabs.slice(1) : []), ...pages].filter(([page])=>visiblePage(key,page)).map(([page, name]) => ({ name, group: title, icon: key, to: scopedModuleRoute(key, page) })),
  ]),
]);
const results = computed(() => {
  const keyword = search.value.trim().toLocaleLowerCase();
  return (keyword ? searchPages.value.filter((item) => (item.name + ' ' + item.group).toLocaleLowerCase().includes(keyword))
    : searchPages.value.filter(({ group }) => group === '项目工作台' || group === '模块首页')).slice(0, 18);
});

function closeMobile(restore = false) {
  mobileOpen.value = false;
  if (restore) void nextTick(() => (railTrigger ?? menuButton.value)?.focus({preventScroll:true}));
}

async function toggleMobile(event:MouseEvent) {
  if (mobileOpen.value) { closeMobile(true); return; }
  railTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : menuButton.value;
  mobileOpen.value = true;
  await nextTick();
  requestAnimationFrame(() => {
    if (mobileOpen.value) closeRailButton.value?.focus({ preventScroll: true });
  });
}
function syncDesktop(event: MediaQueryListEvent) {
  if (event.matches) closeMobile();
}
function followRail(event: MouseEvent) {
  if (!(event.target instanceof Element)) return;
  const target = event.target.closest('a[href]');
  if (target?.getAttribute('href') === route.fullPath && mobileOpen.value) closeMobile(true);
}
async function openSearch() {
  closeMobile();
  search.value = '';
  if (!searchDialog.value?.open) searchDialog.value?.showModal();
  await nextTick();
  searchInput.value?.focus();
}

function closeSearch(restore = false) {
  searchDialog.value?.close();
  if (restore) searchButton.value?.focus();
}

function handleKey(event: KeyboardEvent) {
  if (guideOpen.value && !standaloneDashboard.value) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    void openSearch();
  }
  if (event.key === 'Escape' && mobileOpen.value && !searchDialog.value?.open) closeMobile(true);
}
watch(() => route.path, () => {
  closeMobile();
  closeSearch();
}, { flush: 'post' });
onMounted(async () => {
  window.addEventListener('curtain-session-expired', expired);
  window.addEventListener('curtain-work-changed', refreshActionable);
  window.addEventListener('focus', refreshActionable);
  window.addEventListener('keydown', handleKey);
  desktop = window.matchMedia('(min-width: 851px)');
  desktop.addEventListener('change', syncDesktop);
  try {
    preview.value = await read<PreviewOptions>('access/preview').catch(() => undefined);
    const existing = await read<User>('access/me').catch(() => null);
    account.value = existing ?? (preview.value?.defaultId
      ? await write<User>('access/preview','POST',{accountId:preview.value.defaultId}) : null);
  } catch { account.value = null; }
  finally { signingIn.value = false; }
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKey);
  window.removeEventListener('curtain-session-expired', expired);
  window.removeEventListener('curtain-work-changed', refreshActionable);
  window.removeEventListener('focus', refreshActionable);
  desktop?.removeEventListener('change', syncDesktop);
});
</script>

<template>
  <div v-if="signingIn" class="notice" role="status">正在检查登录状态…</div>
  <LoginPage v-else-if="!account" />
  <div v-else class="shell" :data-layout="standaloneDashboard ? undefined : activeTheme.layout"
    :class="{ 'dashboard-shell': standaloneDashboard, 'nav-collapsed': !standaloneDashboard && collapsed && ['sidebar','right'].includes(activeTheme.layout) }">
    <a class="skip-link" href="#app-content">跳到页面内容</a>
    <button v-if="mobileOpen && !standaloneDashboard" class="mobile-backdrop" type="button" tabindex="-1" aria-label="关闭导航" @click="closeMobile(true)"></button>
    <header v-if="!standaloneDashboard" class="app-header" :inert="mobileOpen || undefined">
      <div class="header-context">
        <button ref="menuButton" type="button" class="icon-button open-mobile" aria-label="打开导航" aria-controls="platform-rail"
          :aria-expanded="mobileOpen" @click="toggleMobile"><UiIcon name="menu" /></button>
        <RouterLink :to="{ name:'workspace', query:scopeQuery }" class="identity" aria-label="幕墙深化设计管理平台">
          <span class="monogram has-brand-logo"><img :src="brandMark" alt=""></span>
          <strong>幕墙深化设计管理平台</strong>
        </RouterLink>
      </div>
      <div class="actions account-tools">
        <button type="button" class="button compact guide-trigger" @click="guideOpen = true">
          <UiIcon name="guide" :size="16" /><span>新手引导</span>
        </button>
        <button ref="searchButton" type="button" class="search-trigger" aria-label="查找功能" @click="openSearch">
          <UiIcon name="search" :size="17" /><span>查找功能</span><kbd>Ctrl K</kbd>
        </button>
        <AppearanceMenu />
        <RouterLink class="button compact platform-version-chip" to="/modules/system/version" :aria-label="'平台版本记录 '+platformVersion">{{platformVersion}}</RouterLink>
        <RouterLink class="account-link" to="/modules/system/security" :title="account.name" :aria-label="'个人账号 · ' + account.name">
          <span class="account-avatar" aria-hidden="true">{{ (preview?jobLabel(account):account.name).slice(0, 1) }}</span>
          <span class="account-name">{{ preview?jobLabel(account):account.name }}</span>
        </RouterLink>
        <button v-if="preview" class="button compact preview-trigger" type="button" aria-label="切换测试身份" @click="openIdentity">
          <UiIcon name="switch" :size="18"/><span>切换测试身份</span>
        </button>
        <button v-else class="button compact" type="button" @click="logout">退出</button>
      </div>
    </header>
    <aside v-if="!standaloneDashboard" id="platform-rail" class="rail" :class="{ 'is-open': mobileOpen }" @click="followRail">
      <div class="rail-context">
        <RouterLink :to="scopeCard.to" class="project-context" aria-label="查看当前项目与区域" :title="scopeCard.title + ' · ' + scopeCard.detail">
          <span class="project-context-icon"><UiIcon name="projects" :size="18" /></span>
          <span class="project-context-copy"><strong>{{ scopeCard.title }}</strong><small>{{ scopeCard.detail }}</small></span>
          <UiIcon class="project-context-chevron" name="chevron" :size="14" />
        </RouterLink>
        <button ref="closeRailButton" type="button" class="close-rail icon-button" aria-label="收起导航" @click="closeMobile(true)"><UiIcon name="close" :size="18" /></button>
      </div>
      <nav class="rail-nav" aria-label="平台导航">
        <div class="nav-cluster">
          <div class="rail-heading-row">
            <p class="nav-heading">工作台</p>
            <button v-if="expandableModules.length" class="rail-bulk" type="button" @click="toggleAllModules">{{allMenusOpen?'全部收起':'全部展开'}}</button>
          </div>
          <RouterLink :to="{ name:'workspace', query:scopeQuery }" class="rail-link" title="项目总览"><UiIcon name="overview" /><span>项目总览</span></RouterLink>
          <RouterLink :to="{ name:'approvals' }" class="rail-link" title="我的审批"><UiIcon name="workflow" /><span>我的审批</span><b v-if="actionable.length" class="nav-badge" :aria-label="actionable.length+' 条待办'">{{ actionable.length }}</b></RouterLink>
          <RouterLink to="/projects" class="rail-link" title="项目与区域" :class="{ 'nav-current': route.name === 'project-areas' }"><UiIcon name="projects" /><span>项目与区域</span></RouterLink>
        </div>
        <div v-for="group in groups" :key="group.label" class="nav-cluster">
          <p v-if="group.items.some(({ key }) => visibleModule(key))" class="nav-heading">{{ group.label }}</p>
          <div v-for="item in group.items.filter(({ key }) => visibleModule(key))" :key="item.key" class="rail-module">
            <div class="rail-module-row" :class="{ 'nav-current': currentModule?.key === item.key }">
              <RouterLink :to="moduleEntry(item.key)" class="rail-link rail-module-link" :title="item.title" @click="openModule(item.key)">
                <UiIcon :name="item.key" /><span>{{ item.title }}</span>
              </RouterLink>
              <button class="rail-expand" type="button"
                :aria-label="(expandedModules.has(item.key) ? '收起' : '展开') + item.title + '子菜单'"
                :aria-controls="'rail-pages-' + item.key" :aria-expanded="expandedModules.has(item.key)" @click="toggleModule(item.key)">
                <UiIcon :name="expandedModules.has(item.key) ? 'down' : 'chevron'" :size="15" />
              </button>
            </div>
            <ul v-show="expandedModules.has(item.key)" :id="'rail-pages-' + item.key" class="rail-submenu">
              <li v-for="[page, label] in sidebarPages(item.key)" :key="page">
                <RouterLink :to="scopedModuleRoute(item.key, page)" :title="label">{{ label }}</RouterLink>
              </li>
            </ul>
          </div>
        </div>
        <RouterLink class="rail-link mobile-version-link" to="/modules/system/version"><UiIcon name="clock" /><span>平台版本 {{platformVersion}}</span></RouterLink>
      </nav>
    </aside>

    <aside v-if="!standaloneDashboard && (activeTheme.layout==='split' || activeTheme.layout==='top')" class="theme-module-panel" :inert="mobileOpen || undefined">
        <div class="theme-module-title"><UiIcon :name="contextualNav?.icon ?? 'overview'" :size="18" /><strong>{{ contextualNav?.title ?? '项目工作台' }}</strong></div>
      <RouterLink v-if="activeTheme.layout==='split'" :to="scopeCard.to" class="theme-module-project" :title="scopeCard.title+' · '+scopeCard.detail">
        <strong>{{scopeCard.title}}</strong><small>{{scopeCard.detail}}</small>
      </RouterLink>
      <details v-if="expandableModules.length" class="theme-all-menus">
        <summary>功能菜单</summary>
        <nav class="theme-all-content" aria-label="多模块功能导航">
          <button class="rail-bulk" type="button" @click="toggleAllModules">{{allMenusOpen?'全部收起':'全部展开'}}</button>
          <section v-for="item in expandableModules" :key="item.key">
            <button :aria-expanded="expandedModules.has(item.key)" :aria-controls="'theme-pages-'+item.key" type="button" @click="toggleModule(item.key)">
              <span>{{item.title}}</span><UiIcon :name="expandedModules.has(item.key)?'down':'chevron'" :size="14"/>
            </button>
            <ul v-show="expandedModules.has(item.key)" :id="'theme-pages-'+item.key">
              <li v-for="[page,label] in sidebarPages(item.key)" :key="page"><RouterLink :to="scopedModuleRoute(item.key,page)">{{label}}</RouterLink></li>
            </ul>
          </section>
        </nav>
      </details>
      <nav aria-label="当前模块功能" class="theme-module-links">
        <RouterLink v-for="entry in contextualNav?.pages ?? workspaceNav" :key="entry.label" :to="entry.to"
          :class="{'theme-page-current':entry.current}" :aria-current-value="entry.current?'page':'false'">{{ entry.label }}</RouterLink>
      </nav>
    </aside>

    <div class="shell-body" :inert="(mobileOpen && !standaloneDashboard) || undefined">
      <div v-if="!standaloneDashboard" class="workspace-bar">
        <button type="button" class="icon-button collapse-desktop" :aria-label="collapsed ? '展开侧栏' : '折叠侧栏'"
          :aria-expanded="!collapsed" aria-controls="platform-rail" @click="collapsed = !collapsed"><UiIcon name="panel" :size="17" /></button>
        <nav ref="tabStrip" class="open-pages" aria-label="已打开页面">
          <div v-for="(tab, index) in tabs" :key="tab.path" class="open-page" :class="{ 'is-current': tab.path === activeTab.path }">
            <RouterLink :to="tabRoute(tab)" :title="tab.label" :aria-current-value="tab.path === activeTab.path ? 'page' : 'false'">
              <UiIcon :name="tab.icon" :size="15" /><span>{{ tab.label }}</span>
            </RouterLink>
            <button v-if="index" type="button" class="open-page-close" :aria-label="'关闭页签 ' + tab.label" @click="closeTab(index)"><UiIcon name="close" :size="13" /></button>
          </div>
        </nav>
      </div>
      <nav v-if="!standaloneDashboard" class="header-crumbs workspace-crumbs" aria-label="页面位置">
        <RouterLink v-if="crumbLink && crumbPage" :to="crumbLink" :title="crumbSection">{{ crumbSection }}</RouterLink>
        <span v-else :class="{ 'crumb-leaf': !crumbPage }" :aria-current="!crumbPage ? 'page' : undefined" :title="crumbSection">{{ crumbSection }}</span>
        <template v-if="crumbPage">
          <UiIcon name="chevron" :size="14" />
          <strong class="crumb-leaf" aria-current="page" :title="crumbPage">{{ crumbPage }}</strong>
        </template>

      </nav>
      <div id="app-content" tabindex="-1"><RouterView :key="account.id + route.path" /></div>
    </div>

    <nav v-if="!standaloneDashboard" class="phone-nav" aria-label="手机工作台" :inert="mobileOpen || undefined">
      <RouterLink :to="{name:'workspace',query:scopeQuery}" :aria-current="route.name==='workspace'?'page':undefined">
        <UiIcon name="overview" :size="20"/><span>总览</span>
      </RouterLink>
      <RouterLink :to="{name:'approvals'}" :aria-current="route.name==='approvals'||route.name==='approval-detail'?'page':undefined"
        :aria-label="actionable.length?'审批，'+actionable.length+' 条待办':'审批'">
        <span class="phone-nav-icon"><UiIcon name="workflow" :size="20"/><b v-if="actionable.length" class="nav-badge" aria-hidden="true">{{actionable.length}}</b></span><span>审批</span>
      </RouterLink>
      <RouterLink :to="{name:'projects'}" :aria-current="route.name==='projects'||route.name==='project-areas'?'page':undefined">
        <UiIcon name="projects" :size="20"/><span>项目</span>
      </RouterLink>
      <button type="button" :class="{'phone-nav-current':currentModule}" aria-label="打开功能菜单"
        :aria-expanded="mobileOpen" aria-controls="platform-rail" @click="toggleMobile">
        <UiIcon name="menu" :size="20"/><span>功能</span>
      </button>
    </nav>
    <SubmissionDialog :open="switchOpen" title="切换本机测试身份" :busy="switching" :error="switchError" close-label="关闭身份切换" @close="switchOpen=false">
      <form class="record-form" @submit.prevent="switchIdentity">
        <p class="muted">当前身份 · {{ identityLabel(account) }}</p>
        <label class="preview-account-picker">选择岗位身份
          <select v-model="switchId" aria-label="选择岗位身份">
            <option v-for="item in preview?.accounts" :key="item.id" :value="item.id">{{ identityLabel(item) }}</option>
          </select>
        </label>
        <button class="button primary" :disabled="switching || !switchId">切换身份</button>
      </form>
    </SubmissionDialog>
    <OnboardingGuide :open="guideOpen && !standaloneDashboard" :scope="scopeQuery" @close="closeGuide" />
    <dialog ref="searchDialog" class="command-dialog" aria-label="查找功能" @cancel.prevent="closeSearch(true)" @click.self="closeSearch(true)">
      <div class="command-content">
        <div class="command-search">
          <UiIcon name="search" />
          <input ref="searchInput" v-model="search" type="search" aria-label="输入功能名称" placeholder="输入功能名称" autocomplete="off">
          <button class="icon-button" type="button" aria-label="关闭搜索" @click="closeSearch(true)"><UiIcon name="close" :size="18" /></button>
        </div>
        <nav class="command-results" aria-label="搜索结果">
          <RouterLink v-for="item in results" :key="item.group + item.name" :to="item.to" @click="closeSearch()">
            <span class="command-icon"><UiIcon :name="item.icon" :size="18" /></span>
            <span><strong>{{ item.name }}</strong><small>{{ item.group }}</small></span><UiIcon name="upRight" :size="15" />
          </RouterLink>
          <p v-if="!results.length" class="empty">没有找到匹配的功能。</p>
        </nav>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.mobile-version-link { display:none; }
.rail-heading-row { display:flex;align-items:baseline;justify-content:space-between;gap:3px; }
.rail-bulk { border:0;background:none;color:var(--blue);cursor:pointer;font-size:11px;padding:3px 5px;white-space:nowrap; }
.rail-bulk:hover,.theme-all-content a:hover { text-decoration:underline; }
.nav-collapsed .rail-heading-row,.theme-all-menus { display:none; }
@media(min-width:851px) {
  :is([data-layout="top"],[data-layout="split"]) .rail-heading-row { display:none; }
  .theme-all-menus { display:block;position:relative;flex:none;font-size:12px; }
  .theme-all-menus summary { cursor:pointer;white-space:nowrap; }
  .theme-all-content {
    display:grid;gap:5px;padding:9px;color:var(--ink);background:var(--surface);
    border:1px solid var(--line-strong);border-radius:7px;
  }
  .theme-all-content button:not(.rail-bulk) {
    width:100%;display:flex;justify-content:space-between;align-items:center;gap:4px;padding:5px 3px;
    color:var(--ink);font-weight:600;cursor:pointer;border:0;background:none;text-align:left;
  }
  .theme-all-content .rail-bulk {justify-self:start;}
  .theme-all-content ul {display:grid;gap:4px;list-style:none;padding:2px 0 4px 10px;margin:0;}
  .theme-all-content a {color:var(--ink);padding:2px 0;}
  [data-layout="top"] .theme-all-content {position:absolute;top:calc(100% + 12px);left:0;width:235px;max-height:65dvh;overflow:auto;box-shadow:var(--card-shadow);}
  [data-layout="split"] .theme-all-menus {margin:0 12px 10px;}
  [data-layout="split"] .theme-all-content {margin-top:4px;}
}
@media(max-width:520px) {
  .platform-version-chip { display:none; }
  .mobile-version-link { display:flex; }
}
</style>

