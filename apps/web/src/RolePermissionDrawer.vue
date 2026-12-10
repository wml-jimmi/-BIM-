<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { modules } from './navigation';
import { readPermissions, type Role, type RolePolicy } from './session';
import SubmissionDialog from './SubmissionDialog.vue';

type Kind = { key: string; name: string; pages: string[]; permission: string };
const props = defineProps<{ open: boolean; role: Role; pageKeys: string[]; writePageKeys: string[];
  fields: { key: string; label: string }[]; kinds: Kind[]; busy: boolean; error: string }>();
const emit = defineEmits<{ close: []; save: [role: Role] }>();
const auxiliaryPages:Record<string,[string,string][]>={construction:[['model','发布模型与图纸'],['clash','冲突检测'],['simulation','工序模拟'],['sync','外部进度接收']],materials:[['quantities','设计算量'],['stock','库存台账'],['trace','批次追溯']]};
const groups = computed(() => modules.map(item=>({ ...item, entries:[['records','业务记录'],...item.pages,...(auxiliaryPages[item.key]??[])]
  .map(([key,title])=>({ key:item.key+'/'+key,title })).filter(({key})=>props.pageKeys.includes(key)) })).filter(item=>item.entries.length));
const code = ref('');
const name = ref('');
const manageProject = ref(false);
const policy = ref<RolePolicy>({ readPages:[],writePages:[],approveKinds:[],fields:{} });
function operationPermission(page: string) {
  return page === 'workflow/release' ? 'design.publish' : readPermissions[page.split('/')[0]].replace('.read','.write');
}
watch([() => props.open, () => props.role], ([open,role]) => {
  if (!open) return;
  code.value = role.code;
  name.value = role.name;
  manageProject.value = role.permissions.includes('project.manage');
  const inherited = role.code ? props.pageKeys.filter(page => page.startsWith('foundation/') || role.permissions.includes(readPermissions[page.split('/')[0]])) : [];
  policy.value = role.policy ? { readPages:[...role.policy.readPages],writePages:[...role.policy.writePages],
    approveKinds:[...role.policy.approveKinds], fields:{...role.policy.fields} } : {
    readPages: inherited, writePages: props.writePageKeys.filter(page => inherited.includes(page) && role.permissions.includes(operationPermission(page))),
    approveKinds: props.kinds.filter(kind=>role.permissions.includes(kind.permission)).map(kind=>kind.key),fields:{},
  };
}, { immediate:true });
function cleanSelection() {
  policy.value.writePages = policy.value.writePages.filter(page=>policy.value.readPages.includes(page));
  policy.value.approveKinds = policy.value.approveKinds.filter(key=>props.kinds.some(kind=>kind.key===key && canApprove(kind)));
}
function togglePages(pages: string[], enabled: boolean) {
  policy.value.readPages = enabled ? [...new Set([...policy.value.readPages,...pages])] : policy.value.readPages.filter(page=>!pages.includes(page));
  cleanSelection();
}
function canApprove(kind: Kind) {
  return kind.pages.some(page=>policy.value.readPages.includes(page));
}
function toggleApproval(kind: Kind, enabled: boolean) {
  if (enabled) {
    if (!canApprove(kind) && kind.pages[0]) policy.value.readPages = [...policy.value.readPages,kind.pages[0]];
    policy.value.approveKinds = [...new Set([...policy.value.approveKinds,kind.key])];
  } else policy.value.approveKinds = policy.value.approveKinds.filter(key=>key!==kind.key);
}
function save() {
  const permissions = new Set(policy.value.readPages.map(page=>readPermissions[page.split('/')[0]]));
  for (const page of policy.value.writePages) permissions.add(operationPermission(page));
  for (const kind of props.kinds.filter(kind=>policy.value.approveKinds.includes(kind.key))) permissions.add(kind.permission);
  if (manageProject.value) permissions.add('project.manage');
  emit('save',{code:code.value,name:name.value,permissions:[...permissions],policy:policy.value});
}
</script>

<template>
  <SubmissionDialog class="permission-drawer" :open="open" :title="role.code ? '角色权限 · ' + role.name : '新建角色'"
    :busy="busy" :error="error" close-label="关闭角色权限" @close="emit('close')">
    <form class="permission-form" @submit.prevent="save">
      <div class="permission-identity">
        <label>角色编码<input v-model.trim="code" :readonly="!!role.code" maxlength="80" required></label>
        <label>角色名称<input v-model.trim="name" maxlength="80" required></label>
      </div>
      <section class="permission-section">
        <header><div><h3>功能权限</h3><p>展开模块，分别勾选页面查看和操作。</p></div><small>已选 {{ policy.readPages.length }} / {{ pageKeys.length }} 页</small></header>
        <details v-for="group in groups" :key="group.key" class="permission-module">
          <summary>{{ group.title }} <small>{{ group.entries.filter(({key})=>policy.readPages.includes(key)).length }} / {{ group.entries.length }}</small></summary>
          <label class="permission-all"><input type="checkbox" :checked="group.entries.every(({key})=>policy.readPages.includes(key))"
            :indeterminate="group.entries.some(({key})=>policy.readPages.includes(key)) && !group.entries.every(({key})=>policy.readPages.includes(key))"
            @change="togglePages(group.entries.map(({key})=>key),($event.target as HTMLInputElement).checked)">全选本模块查看</label>
          <div v-for="page in group.entries" :key="page.key" class="permission-page">
            <strong>{{ page.title }}</strong>
            <label><input v-model="policy.readPages" type="checkbox" :value="page.key" :aria-label="page.title + '查看'" @change="cleanSelection">查看</label>
            <label v-if="writePageKeys.includes(page.key)"><input v-model="policy.writePages" type="checkbox" :value="page.key" :aria-label="page.title + '操作'"
              :disabled="!policy.readPages.includes(page.key)">操作</label>
          </div>
        </details>
        <label class="permission-extra"><input v-model="manageProject" type="checkbox"> 在授权范围内维护项目与区域</label>
        <p class="permission-hint">基础数据为共享资料。平台账号、角色及审批配置由管理员维护。</p>
      </section>
      <section class="permission-section">
        <header><div><h3>审批权限</h3><p>勾选业务会同时开启办理页面的查看权限。保存后，在审批配置中选择此角色并添加账号。</p></div></header>
        <div class="permission-approvals">
          <label v-for="kind in kinds" :key="kind.key"><input type="checkbox" :checked="policy.approveKinds.includes(kind.key)"
            :aria-label="kind.name + '审批'" @change="toggleApproval(kind,($event.target as HTMLInputElement).checked)">{{ kind.name }}</label>
        </div>
      </section>
      <section class="permission-section">
        <header><div><h3>字段权限</h3><p>只读允许查看已有值。可编辑还需开通对应操作。</p></div></header>
        <label v-for="field in fields" :key="field.key" class="permission-field">{{ field.label }}
          <select :value="policy.fields[field.key] ?? 'edit'" @change="policy.fields[field.key] = ($event.target as HTMLSelectElement).value as RolePolicy['fields'][string]">
            <option value="edit">可编辑</option><option value="read">只读</option><option value="hidden">隐藏</option>
          </select>
        </label>
      </section>
      <footer class="permission-actions">
        <button class="button" type="button" :disabled="busy" @click="emit('close')">取消</button>
        <button class="button primary" :disabled="busy">保存角色</button>
      </footer>
    </form>
  </SubmissionDialog>
</template>

<style scoped>
:global(.submission-dialog.permission-drawer) { margin: 0 0 0 auto; width: min(660px, 100%); height: 100dvh; max-height: 100dvh; border-radius: 12px 0 0 12px; }
.permission-form { display: grid; gap: 14px; }
.permission-identity { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 9px; }
.permission-identity label { display: grid; gap: 4px; }
.permission-identity input { width: 100%; min-width: 0; border: 1px solid var(--line-strong); border-radius: 7px; padding: 7px; }
.permission-section { border: 1px solid var(--cream-line); border-radius: 9px; background: white; }
.permission-section > header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; background: #fbf6e9; border-bottom: 1px solid var(--cream-line); }
.permission-section p { margin: 3px 0 0; color: var(--muted); font-size: 12px; }
.permission-module { margin: 0; border-bottom: 1px solid var(--line); padding: 7px 12px; }
.permission-module summary { padding: 3px 0; font-weight: 650; }
.permission-module summary small { margin-left: 6px; }
.permission-all,.permission-extra,.permission-hint { display: block; padding: 6px 12px; }
.permission-page { display: grid; grid-template-columns: minmax(0,1fr) repeat(2,auto); align-items: center; gap: 9px; border-top: 1px solid var(--line); padding: 6px 0 6px 12px; }
.permission-page label,.permission-approvals label { white-space: nowrap; }
.permission-page strong { font-size: 13px; font-weight: 550; }
.permission-approvals { display: flex; flex-wrap: wrap; gap: 7px 14px; padding: 11px; }
.permission-field { display: flex; justify-content: space-between; align-items: center; gap: 9px; padding: 7px 12px; border-top: 1px solid var(--line); }
.permission-actions { position: sticky; bottom: 0; display: flex; justify-content: flex-end; align-items: center; gap: 8px; padding: 9px 0; background: white; border-top: 1px solid var(--line); }
</style>
