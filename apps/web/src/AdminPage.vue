<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { read, write } from './api';
import { account, type Role } from './session';
import { useRoute } from 'vue-router';
import SubmissionDialog from './SubmissionDialog.vue';
import ModuleHeader from './ModuleHeader.vue';
import RolePermissionDrawer from './RolePermissionDrawer.vue';
import ApprovalSetup from './ApprovalSetup.vue';
import type { ApprovalSetupData } from './approval';
import { modules } from './navigation';
import './operations.css';
type Admin = ApprovalSetupData & {
  pageKeys: string[]; writePageKeys: string[]; fieldSettings: { key: string; label: string }[];
  settings: { key: string; value: string }[];
};
type Entry = { id: string; createdAt: string; actorName: string; action: string; target: string; detail: string };
const props = defineProps<{ pageKey: string }>();
const systemPages = modules.find(({ key }) => key === 'system')?.pages;
const title = computed(() => account.value?.admin ? systemPages?.find(([page]) => page === props.pageKey)?.[1] ?? '系统管理' : '个人账号');
const route = useRoute();
const creating = ref(route.query.mode === 'submit');
const editingRole = ref(false);
const granting = ref(false);
const data = ref<Admin>();
const logs = ref<Entry[]>([]);
const health = ref(false);
const busy = ref(false);
const error = ref('');
const status = ref('');
const person = ref({ username: '', name: '', password: '' });
const role = ref<Role>({ code: '', name: '', permissions: [] });
const grant = ref({ accountId: '', project: '', area: '', role: '' });
const accessProject = computed(() => data.value?.projects.find((p) => p.code === grant.value.project));
const oldPassword = ref('');
const newPassword = ref('');
const hours = ref(8);
const resetId = ref('');
const resetPassword = ref('');
watch(() => grant.value.project, () => { grant.value.area = ''; });
const descriptions:Record<string,string>={users:'创建、启停账号，查看账号现有岗位，或进入项目及区域授权。',access:'设置岗位可用的表单权限，并把已有账号授权到项目或区域。',config:'按表单设置审批路径，并核查已授权且符合规则的候选人。'};
const returnConfig=computed(()=>({path:'/modules/system/config',query:{project:grant.value.project||route.query.project,area:grant.value.area||route.query.area,kind:route.query.kind,submitter:route.query.submitter,from:route.query.from,release:route.query.release}}));
async function openGrant(prefill=false){
  error.value='';
  if(prefill){
    const project=data.value?.projects.find(row=>row.code===route.query.project);
    const id=data.value?.accounts.find(row=>row.id===route.query.account && row.enabled)?.id??'';
    const role=data.value?.roles.find(row=>row.code===route.query.role)?.code??'';
    grant.value={accountId:id,project:project?.code??'',area:'',role};
    await nextTick();
    grant.value.area=project?.areas.find(row=>row.code===route.query.area)?.code??'';
  }
  granting.value=true;
}
async function load() {
  if (account.value?.admin) {
    data.value = await read<Admin>('access/admin');
    if (props.pageKey === 'logs') logs.value = await read<Entry[]>('access/logs');
    if (props.pageKey === 'security') hours.value = Number(data.value.settings.find(({ key }) => key === 'sessionHours')?.value ?? 8);
  }
  if (props.pageKey === 'operations') health.value = (await read<{ status: string }>('health')).status === 'ok';
}
async function act(path: string, body: object, method: 'POST' | 'PATCH' = 'POST') {
  if (busy.value) return false;
  busy.value = true; error.value = ''; status.value = '';
  try {
    await write('access/' + path, method, body);
    if (path === 'password') { account.value = null; return true; }
    await load(); status.value = '已保存。'; return true;
  } catch (cause) { error.value = (cause as Error).message; return false; }
  finally { busy.value = false; }
}
async function create() {
  if (await act('users', person.value)) { person.value = { username: '', name: '', password: '' }; creating.value = false; }
}
async function saveRole(value: Role) { if (await act('roles', value)) editingRole.value = false; }
async function saveGrant() { if (await act('grants', grant.value)) granting.value = false; }
function newRole() { role.value={code:'',name:'',permissions:[]}; editingRole.value=true; error.value=''; }
async function reset() { if (await act('users/' + resetId.value, { password: resetPassword.value }, 'PATCH')) { resetId.value = ''; resetPassword.value = ''; } }
function editRole(code: string) {
  const existing = data.value?.roles.find(item => item.code === code);
  if (!existing) return;
  role.value = { ...existing, permissions: [...existing.permissions] };
  editingRole.value = true;
  error.value = '';
}
function refreshAfterApproval() {
  load().catch(cause => { error.value = (cause as Error).message; });
}
function refreshScopedAccess(){if(['users','access','config'].includes(props.pageKey))void load().catch(cause=>{error.value=(cause as Error).message;});}
onUnmounted(()=>window.removeEventListener('focus',refreshScopedAccess));
onMounted(async()=>{window.addEventListener('focus',refreshScopedAccess);try{
  await load();
  if(props.pageKey==='access' && data.value && route.query.account)await openGrant(true);
}catch(cause){error.value=(cause as Error).message;}});
</script>
<template>
  <main class="main"><div class="content operation-page">
    <ModuleHeader module="system" :title="title" :description="account?.admin ? (descriptions[pageKey] ?? '管理账号、项目范围、审批节点和操作记录。') : '管理个人账号的登录密码。'" />
    <p v-if="error" class="notice" role="alert">{{ error }}</p><p v-if="status" class="saved" role="status">{{ status }}</p>
    <p v-if="!account?.admin && pageKey !== 'security'" class="notice">此功能由平台管理员管理。</p>
    <template v-if="pageKey === 'security'">
      <section class="panel"><div class="panel-heading"><h2>修改密码</h2></div>
        <form class="record-form" @submit.prevent="act('password',{old:oldPassword,password:newPassword})">
          <div class="form-fields"><label>当前密码<input v-model="oldPassword" type="password" required autocomplete="current-password"></label>
            <label>新密码<input v-model="newPassword" type="password" required minlength="12" autocomplete="new-password"></label></div>
          <button class="button primary" :disabled="busy">修改并重新登录</button>
        </form>
      </section>
      <section v-if="account?.admin" class="panel"><div class="panel-heading"><h2>新会话有效期</h2></div>
        <form class="record-form" @submit.prevent="act('settings',{ sessionHours:hours })">
          <div class="form-fields"><label>有效小时<input v-model.number="hours" type="number" min="1" max="72" required></label></div>
          <button class="button primary" :disabled="busy">保存设置</button>
        </form>
      </section>
    </template>
    <template v-if="data">
      <template v-if="pageKey === 'users'">
        <SubmissionDialog :open="creating" title="创建工作账号" :busy="busy" :error="error" @close="creating=false; error=''">
          <form class="record-form" @submit.prevent="create"><div class="form-fields">
            <label>登录账号<input v-model.trim="person.username" required autocomplete="off"></label>
            <label>姓名<input v-model.trim="person.name" required></label>
            <label>初始密码<input v-model="person.password" required type="password" minlength="12" autocomplete="new-password"></label>
          </div><button class="button primary" :disabled="busy">创建账号</button></form>
        </SubmissionDialog>
        <section class="panel"><div class="panel-heading"><h2>账号列表</h2><button class="button primary compact" @click="creating=true; error=''">新建账号</button></div>
          <div class="table-scroll"><table role="table" class="phone-records">
            <thead role="rowgroup"><tr role="row"><th role="columnheader">账号</th><th role="columnheader">姓名</th><th role="columnheader">在用岗位</th><th role="columnheader">状态</th><th role="columnheader">操作</th></tr></thead>
            <tbody role="rowgroup"><tr role="row" v-for="item in data.accounts" :key="item.id"><td role="cell">{{ item.username }}</td><td role="cell" data-phone-title>{{ item.name }}</td><td role="cell" data-phone-label="在用岗位">{{[...new Set(item.grants.map(row=>row.role.name))].join('、') || (item.admin?'平台管理员':'待授权')}}</td><td role="cell" data-phone-label="状态">{{ item.enabled ? '启用' : '停用' }}</td>
              <td role="cell"><div v-if="!item.admin" class="actions"><RouterLink v-if="item.enabled" class="button compact" :to="{path:'/modules/system/access',query:{account:item.id,project:route.query.project,area:route.query.area}}">项目及区域授权</RouterLink><button class="button compact" :disabled="busy" @click="act('users/'+item.id,{enabled:!item.enabled},'PATCH')">{{ item.enabled ? '停用' : '启用' }}</button>
              <button class="button compact" @click="resetId=item.id; resetPassword=''; error=''">重置密码</button></div></td>
            </tr></tbody>
          </table></div>
          <SubmissionDialog :open="Boolean(resetId)" title="重置账号密码" :busy="busy" :error="error" @close="resetId=''; error=''">
            <form class="record-form" @submit.prevent="reset"><div class="form-fields"><label>新密码<input v-model="resetPassword" type="password" required minlength="12" autocomplete="new-password"></label></div><button class="button primary" :disabled="busy">保存新密码</button></form>
          </SubmissionDialog>
        </section>
      </template>
      <template v-if="pageKey === 'access'">
        <section class="panel"><div class="panel-heading"><h2>角色权限</h2><button class="button primary compact" @click="newRole">新建角色</button></div>
          <div class="table-scroll"><table role="table" class="phone-records">
            <thead role="rowgroup"><tr role="row"><th role="columnheader">角色编码</th><th role="columnheader">岗位名称</th><th role="columnheader">授权项</th><th role="columnheader">操作</th></tr></thead>
            <tbody role="rowgroup"><tr role="row" v-for="item in data.roles" :key="item.code"><td role="cell">{{ item.code }}</td><td role="cell" data-phone-title>{{ item.name }}</td><td role="cell" data-phone-label="授权项">{{ item.permissions.length }}</td>
              <td role="cell"><button class="button compact" @click="editRole(item.code)">编辑</button></td>
            </tr></tbody>
          </table></div>
        </section>
        <section class="panel"><div class="panel-heading"><h2>项目与区域授权</h2><div class="actions">
          <RouterLink class="button compact" :to="returnConfig">{{route.query.kind?'返回对应审批配置':'配置审批流程'}}</RouterLink>
          <button class="button primary compact" @click="openGrant(Boolean(route.query.project || route.query.role))">新增授权</button></div></div>
          <SubmissionDialog :open="granting" title="授予项目或区域角色" :busy="busy" :error="error" @close="granting=false; error=''">
          <form class="record-form" @submit.prevent="saveGrant"><div class="form-fields">
            <label>账号<select v-model="grant.accountId" required><option disabled value="">选择人员</option><option v-for="item in data.accounts.filter(row=>row.enabled)" :key="item.id" :value="item.id">{{ item.name }} · {{item.username}}</option></select></label>
            <label>项目<select v-model="grant.project" required><option disabled value="">选择项目</option><option v-for="item in data.projects" :key="item.code" :value="item.code">{{ item.name }}</option></select></label>
            <label>区域<select v-model="grant.area"><option value="">整个项目</option><option v-for="item in accessProject?.areas ?? []" :key="item.code" :value="item.code">{{ item.name }}</option></select></label>
            <label>岗位<select v-model="grant.role" required><option disabled value="">选择岗位</option><option v-for="item in data.roles" :key="item.code" :value="item.code">{{ item.name }} · {{ item.code }}</option></select></label>
          </div><button class="button primary" :disabled="busy">授权</button></form>
          </SubmissionDialog>
          <ul v-for="item in data.accounts.filter(({grants})=>grants.length)" :key="item.id" class="operation-list">
            <li v-for="entry in item.grants" :key="entry.id"><span>{{ item.name }} · {{ entry.role.name }} <small>{{ entry.role.code }} · {{ entry.project.code }} / {{ entry.area?.code ?? '整个项目' }}</small></span>
              <button class="button compact" :disabled="busy" @click="act('grants/'+entry.id+'/revoke',{})">撤销</button></li>
          </ul>
        </section>
      </template>
      <ApprovalSetup v-if="pageKey === 'config'" :data="data" @updated="refreshAfterApproval" />
      <RolePermissionDrawer :open="editingRole" :role="role" :page-keys="data.pageKeys" :write-page-keys="data.writePageKeys"
        :fields="data.fieldSettings" :kinds="data.kinds" :busy="busy" :error="error" @close="editingRole=false; error=''" @save="saveRole" />
      <section v-if="pageKey === 'logs'" class="panel"><div class="panel-heading"><h2>最近操作</h2></div>
        <ul class="operation-list"><li v-for="item in logs" :key="item.id"><span>{{ item.action }} · {{ item.actorName ?? '系统' }}<small>{{ item.target }} {{ item.detail }}</small></span><small>{{ new Date(item.createdAt).toLocaleString('zh-CN') }}</small></li></ul>
      </section>
      <section v-if="pageKey === 'operations'" class="panel"><div class="panel-heading"><h2>运行与维护</h2></div><p class="empty">平台 API 与 PostgreSQL {{ health ? '运行正常' : '待检查' }}。</p></section>
    </template>
  </div></main>
</template>
