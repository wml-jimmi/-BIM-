import { ref } from 'vue';
import { constructionDashboardPage, modules } from './navigation';
export type FieldMode = 'hidden' | 'read' | 'edit';
export type RolePolicy = { readPages: string[]; writePages: string[]; approveKinds: string[]; fields: Record<string,FieldMode> };
export type Role = { code: string; name: string; permissions: string[]; policy?: RolePolicy | null };
export type User = { id: string; username: string; name: string; admin: boolean; enabled: boolean;
  assignedDesignTasks?: { id:string; area:{code:string;project:{code:string}} }[];
  grants: { id: string; project: { code: string }; area: { code: string } | null; role: Role }[] };
export const account = ref<User | null>(null);
export const readPermissions: Record<string, string> = {
  foundation:'catalog.read', bim:'bim.read', workflow:'design.read', construction:'site.read', materials:'materials.read', procurement:'materials.read', mobile:'field.read',
};
const fieldPermissions: Record<string,string[]> = {
  'design.assignee':['design.read'], 'design.drawing':['design.read','site.read','field.read'],
  'site.description':['site.read','field.read'], 'site.evidence':['site.read','field.read'], 'site.resolution':['site.read','field.read'],
  'site.progressNote':['site.read'], 'site.reportDetail':['site.read'], 'materials.stockNote':['materials.read'],
};
function scopedRoles(project?: string, area?: string) {
  return (account.value?.grants ?? []).filter(grant => (!project || grant.project.code === project)
    && (!area || !grant.area || grant.area.code === area)).map(({role}) => role);
}
const previousPages: Record<string,string> = {'procurement/plan':'materials/purchases','procurement/orders':'materials/orders','procurement/receipts':'materials/receipts'};
export function canWorkDesignTask(project?:string,area?:string) {
  return Boolean(account.value?.assignedDesignTasks?.some(task=>(!project||task.area.project.code===project) && (!area||task.area.code===area)));
}
export function permitted(permission: string, project?: string, area?: string, page?: string, write = false) {
  return Boolean(account.value?.admin || scopedRoles(project,area).some(role =>
    role.permissions.includes(permission) && (!page || !role.policy || (write ? role.policy.writePages : role.policy.readPages).some(key=>key===page || key===previousPages[page]))));
}
export function fieldMode(key: string, project?: string, area?: string): FieldMode {
  if (account.value?.admin) return 'edit';
  const modes = scopedRoles(project,area).filter(role => role.permissions.some(p => fieldPermissions[key]?.includes(p)))
    .map(role => role.policy?.fields[key] ?? 'edit');
  return modes.includes('edit') ? 'edit' : modes.includes('read') ? 'read' : 'hidden';
}
export function showPage(module: string, page?: string, project?: string, area?: string) {
  if (!account.value) return false;
  if (module === 'system') return page === 'security' || page==='version' || account.value.admin;
  if (account.value.admin) return true;
  if (module==='workflow' && page==='submission' && canWorkDesignTask(project,area)) return true;
  if (module==='construction' && page==='portfolio') return permitted('site.read',undefined,undefined,'construction/model');
  if (module==='construction' && page===constructionDashboardPage) return permitted('site.read',project,area,'construction/model');
  const key = module==='materials' && (!page || page==='overview') ? 'overview'
    : !page || ['records','intake','flow','overview'].includes(page) ? 'records' : page;
  if (module === 'foundation' && (!account.value.grants.length || scopedRoles().some(role => !role.policy))) return true;
  return permitted(readPermissions[module],module === 'foundation' ? undefined : project,module === 'foundation' ? undefined : area,module+'/'+key);
}
export function showModule(key: string, project?: string, area?: string) {
  if (key === 'system') return Boolean(account.value?.admin);
  return showPage(key,'records',project,area) || Boolean(modules.find(item=>item.key===key)?.pages.some(([page])=>showPage(key,page,project,area)));
}
