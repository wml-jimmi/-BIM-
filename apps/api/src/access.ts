import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { Database } from './database.module';
import { canDirectDecision } from './approvals';
import { fields } from './record-input';
import { localPreview, type LocalRequest } from './local-preview';
import { fieldSettings, pageAllowed, policyOf } from './role-policy';

export const permissions = ['project.manage','catalog.read','catalog.write','bim.read','bim.write','design.read','design.write','design.approve','design.publish',
  'site.read','site.write','site.approve','field.read','field.write','materials.read','materials.write','materials.approve'] as const;
export const accountView = {
  id: true, username: true, name: true, admin: true, enabled: true,
  assignedDesignTasks: { where:{area:{project:{deletedAt:null}}}, select:{id:true,area:{select:{code:true,project:{select:{code:true}}}}} },
  grants: { where: { project: { deletedAt: null } }, select: { id: true, project: { select: { code: true } }, area: { select: { code: true } }, role: { select: { code: true, name: true, permissions: true, policy: true } } } },
} satisfies Prisma.AccountSelect;
export type User = Prisma.AccountGetPayload<{ select: typeof accountView }>;
export const Actor = createParamDecorator((_, ctx: ExecutionContext): User => ctx.switchToHttp().getRequest().actor);

export function grants(user: User, project: string, area?: string) {
  return user.grants.filter((grant) => grant.project.code === project && (!grant.area || (area && grant.area.code === area)));
}
export function can(user: User, permission: string, project: string, area?: string) {
  return user.admin || grants(user, project, area).some(({ role }) => role.permissions.includes(permission));
}
export function canPage(user: User, permission: string, project: string, area: string | undefined, pages: readonly string[], write = false) {
  return user.admin || grants(user, project, area).some(({ role }) => role.permissions.includes(permission) && pageAllowed(role, pages, write));
}
export function requirePage(user: User, permission: string, project: string, area: string, pages: string[], write = true) {
  if (!canPage(user, permission, project, area, pages, write)) throw new ForbiddenException('当前角色没有该页面的操作权限。');
}
export function canCatalog(user: User, pages: readonly string[], write = false) {
  return user.admin || (user.grants.length === 0 && !write) || user.grants.some(({ role }) =>
    (write ? role.permissions.includes('catalog.write') : !policyOf(role) || role.permissions.includes('catalog.read'))
    && pageAllowed(role,pages,write));
}
export function canField(user: User, key: string, project: string, area?: string, write = false) {
  const field = fieldSettings.find(item => item.key === key);
  if (!field) return false;
  const rolePermissions: readonly string[] = field.permissions;
  return user.admin || grants(user, project, area).some(({role}) => {
    const mode = policyOf(role)?.fields[key] ?? 'edit';
    return role.permissions.some(p=>rolePermissions.includes(p)) && (write ? mode === 'edit' : mode !== 'hidden');
  });
}
export function requireField(user: User, key: string, project: string, area: string, value: unknown) {
  if (value != null && value !== '' && !canField(user, key, project, area, true)) {
    throw new ForbiddenException('当前角色不能填写该字段。');
  }
}
export function hasDesignAssignment(user:User,project:string,area?:string,id?:string) {
  return user.assignedDesignTasks.some(task=>task.area.project.code===project && (!area || task.area.code===area) && (!id || task.id===id));
}
export function projectCodes(user: User) { return [...new Set(user.grants.map(({ project }) => project.code))]; }
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export function sessionToken(cookie?: string) {
  return cookie?.match(/(?:^|;\s*)curtain_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
}
const digest = (password: string, salt: string) => new Promise<Buffer>((resolve, reject) =>
  scrypt(password, salt, 64, (error, result) => error ? reject(error) : resolve(result)));
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await digest(password, salt)).toString('hex');
}
export async function passwordMatches(password: string, stored?: string) {
  const [salt, hash] = (stored ?? '00000000000000000000000000000000:' + '0'.repeat(128)).split(':');
  const expected = Buffer.from(hash, 'hex');
  const actual = await digest(password, salt);
  return Boolean(stored && expected.length === actual.length && timingSafeEqual(expected, actual));
}
export function log(tx: Prisma.TransactionClient, user: User | null, action: string, target: string, detail?: string) {
  return tx.operationLog.create({ data: { actorId: user?.id, actorName: user?.name, action, target, detail } });
}
const viewModules: Record<string, string> = {
  bim: 'bim.read', workflow: 'design.read', construction: 'site.read', mobile: 'field.read', materials: 'materials.read', procurement:'materials.read',
};

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly db: Database) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<{ method: string; headers: Record<string, string | undefined>; params: Record<string, string>; body?: unknown; actor?: User } & LocalRequest>();
    const controller = ctx.getClass().name;
    const action = ctx.getHandler().name;
    const get = req.method === 'GET' || req.method === 'HEAD';
    if (!get && req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
      throw new ForbiddenException('请在平台页面内提交。');
    }
    ctx.switchToHttp().getResponse().setHeader('Cache-Control', 'no-store');
    if (controller === 'HealthController' || (controller === 'AccessController' && action === 'login')) return true;
    if (controller === 'AccessController' && ['previewOptions','switchPreview'].includes(action)) {
      if (!localPreview(req)) throw new ForbiddenException('本机身份测试模式未启用。');
      return true;
    }
    const token = sessionToken(req.headers.cookie);
    const session = token ? await this.db.loginSession.findUnique({ where: { hash: tokenHash(token) }, select: { expiresAt: true, preview: true, account: { select: accountView } } }) : null;
    if (!session?.account.enabled || session.expiresAt.getTime() <= Date.now() || (session.preview && !localPreview(req))) throw new UnauthorizedException('请登录后继续。');
    const user = req.actor = session.account;
    if (controller === 'AccessController' && ['me','logout','password'].includes(action)) return true;
    if (controller === 'AccessController') {
      if (!user.admin) throw new ForbiddenException('仅平台管理员可管理账号和配置。');
      return true;
    }
    const p = req.params;
    const project = p.project ?? p.projectCode ?? (controller === 'ProjectsController' ? p.code : undefined);
    const manageDeleted = controller === 'ProjectsController' && ['removeProject', 'restoreProject'].includes(action);
    if (project && !manageDeleted && (await this.db.project.findUnique({ where: { code: project }, select: { deletedAt: true } }))?.deletedAt) {
      throw new NotFoundException('项目已删除。');
    }
    if (user.admin) return true;
    if (manageDeleted) return false;
    const area = p.area ?? p.areaCode;
    const allowed = (permission: string, pages: string[] = [], write = false) => !!project &&
      (pages.length ? canPage(user, permission, project, area, pages, write) : can(user, permission, project, area));
    const pages = (module: string, keys: string[]) => keys.map(key => module + '/' + key);
    let ok = false;
    if (controller === 'ProjectsController') {
      ok = get ? !project || projectCodes(user).includes(project) || (action==='areaList' && hasDesignAssignment(user,project)) : allowed('project.manage');
    } else if (controller === 'CatalogController' || controller === 'CatalogTransferController') {
      const kind = p.kind ?? ({ createMaterial:'materials', updateMaterial:'materials', createStandard:'standards',
        updateStandard:'standards', componentTypes:'components', createType:'components', updateType:'components' } as Record<string,string>)[action] ?? action;
      ok = canCatalog(user, ['foundation/' + kind], !get);
    } else if (controller === 'IntegrationsController') {
      ok = get && (!project || projectCodes(user).includes(project));
    } else if (controller === 'WorkbenchController') {
      if (action === 'general') ok = p.module === 'foundation' && canCatalog(user,['foundation/records']);
      if (action === 'path') ok = !!project && grants(user, project, area).length > 0;
      if (action === 'regional') ok = allowed(viewModules[p.module], [p.module+'/records']);
    } else if (controller === 'ApprovalInboxController') {
      ok = get && (action === 'inbox' || action === 'detail' || action === 'caseFile' || (!!project && grants(user, project, area).length > 0));
    } else if (controller === 'WorkflowController') {
      const design = pages('workflow',['tasks','progress','submission','reviews','history','release','records']);
      if (get && ['drawing','submissionAttachment'].includes(action)) {
        ok = !!project && canField(user,'design.drawing',project,area) &&
          (allowed('design.read',design) || allowed('site.read',['construction/model','construction/tasks','construction/progress','construction/daily','construction/activity','construction/issues']) || allowed('field.read',['mobile/files']));
      } else if (get && action === 'takeoffSnapshot') ok = allowed('design.read',['workflow/release','workflow/records']);
      else if (get) ok = allowed('design.read',design);
      else if (action === 'decide') ok = allowed('design.approve',['workflow/reviews','workflow/submission']);
      else if (action === 'decideRelease') ok = allowed('design.publish',['workflow/release']);
      else if (action === 'requestRelease') ok = allowed('design.write',['workflow/submission'],true) || allowed('design.publish',['workflow/release'],true);
      else ok = ['createTask','assignTask'].includes(action) ? allowed('design.write',['workflow/tasks'],true)
        : allowed('design.write',['workflow/submission','workflow/tasks'],true);
    } else if (controller === 'BimProjectController') {
      ok = get && !!project && projectCodes(user).includes(project);
    } else if (controller === 'RvtImportController' || controller === 'RvtImportsController') {
      ok = get ? allowed('bim.read',['bim/convert']) : allowed('bim.write',['bim/convert'],true);
    } else if (controller === 'RhinoController') {
      ok = get ? allowed('bim.read', ['bim/convert','bim/models','bim/viewer'])
        : allowed('bim.write', action === 'registration' ? ['bim/viewer'] : ['bim/convert'], true);
    } else if (controller === 'BimController' || controller === 'BimWorkbenchController') {
      const linked = allowed('site.read',['construction/model','construction/issues','construction/tasks','construction/progress','construction/daily','construction/activity']) || allowed('field.read',['mobile/files','mobile/feedback']) ||
        allowed('materials.read',['materials/quantities','materials/trace']);
      if (get) {
        const related = action === 'source' ? ['bim/export'] : action === 'compare' ? ['bim/versions','bim/viewer','bim/components']
          : action === 'models' ? pages('bim',['models','convert','viewer','versions','components','export','records'])
          : ['bim/components','bim/viewer'];
        ok = allowed('bim.read',related) || (controller === 'BimController' && action !== 'source' && linked)
          || (controller === 'BimController' && action === 'models' && allowed('design.write',['workflow/submission'],true));
      } else {
        const related = action === 'importModel' ? ['bim/convert'] : action === 'mapping' || action === 'estimateTakeoff' ? ['bim/components'] : ['bim/viewer'];
        ok = allowed('bim.write',related,true);
      }
    } else if (controller === 'ProjectDrillController') {
      ok = get && Boolean(project && projectCodes(user).includes(project));
    } else if (controller === 'SitePlanController') {
      ok = Boolean(project && (get ? projectCodes(user).includes(project) : allowed('project.manage')));
    } else if (controller === 'SmartDashboardController') {
      if (action==='portfolio') ok = get;
      else if (action==='project') ok = get && !!project && projectCodes(user).includes(project);
      else if (get) ok = allowed('site.read',['construction/model']);
      else if (action==='plan') ok = allowed('site.write',['construction/tasks'],true);
      else if (action==='report') ok = allowed('site.write',['construction/progress'],true);
    } else if (controller === 'SiteController') {
      const site = pages('construction',['model','tasks','daily','progress','issues','activity','sync','records']);
      const field = pages('mobile',['home','files','progress','submit','feedback','records']);
      if (get) ok = action === 'dashboard' ? allowed('site.read',['construction/model']) : allowed('site.read',site) || allowed('field.read',field);
      else if (action === 'createIssue') ok = allowed('site.write',['construction/issues'],true) || allowed('field.write',['mobile/submit'],true);
      else if (action === 'progress') ok = allowed('site.write',['construction/progress','construction/sync'],true);
      else ok = allowed('site.write',['construction/issues'],true);
    } else if (controller === 'SiteActivityController') {
      const related = pages('construction',['activity','clash','simulation','sync','progress','daily']);
      if (get) ok = allowed('site.read',related);
      else if (action === 'decide') ok = allowed('site.approve',related);
      else if (action === 'convert') ok = allowed('site.write',['construction/clash'],true);
      else ok = allowed('site.write',['construction/clash','construction/simulation','construction/daily'],true);
    } else if (controller === 'ConstructionTasksController') {
      ok = get ? allowed('site.read',['construction/tasks','construction/issues']) : allowed('site.write',['construction/tasks'],true);
    } else if (controller === 'MaterialsOverviewController') {
      ok = get && !!project && projectCodes(user).includes(project);
    } else if (controller === 'MaterialsController') {
      ok = get ? allowed('materials.read',['materials/quantities','materials/purchases','materials/records','procurement/plan'])
        : allowed('materials.write',['materials/purchases','procurement/plan'],true);
    } else if (controller === 'StockController') {
      const related = [...pages('materials',['orders','receipts','issue','consume','return','count','transfer','stock','trace']), ...pages('procurement',['orders','receipts','other-receipt'])];
      if (get) ok = allowed('materials.read',related);
      else if (action === 'decide') ok = allowed('materials.approve',related);
      else ok = allowed('materials.write',related,true);
    }
    if (!ok && project && area && hasDesignAssignment(user,project,area)) {
      if (controller==='WorkflowController') {
        ok = get
          ? ['tasks','approvalReadiness'].includes(action) || ['task','taskAttachment'].includes(action) && hasDesignAssignment(user,project,area,p.taskId)
          : action==='submit' && hasDesignAssignment(user,project,area,p.taskId);
      } else if (get) {
        ok = controller==='BimController' && action==='models' || controller==='BimWorkbenchController' && action==='takeoff';
      }
    }
    if (!ok && req.method==='POST' && project && area) {
      const designDecision = controller==='WorkflowController' && (action==='decide' || action==='decideRelease');
      const regionalDecision = ['StockController','SiteActivityController'].includes(controller) && action==='decide';
      if (designDecision || regionalDecision) {
        const release=action==='decideRelease';
        ok=await canDirectDecision(this.db,user,project,area,release?p.requestId:p.id,fields(req.body).caseId,
          designDecision ? release?'PUBLISH':'DESIGN' : undefined);
      }
    }
    if (!ok) throw new ForbiddenException('当前账号没有该模块或项目区域的权限。');
    return true;
  }
}
