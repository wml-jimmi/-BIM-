import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpException, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { can } from './access';
import { formFields, settingsOf, type NodeFields, type Step } from './approval-definition';
import { assignmentPending, canSubmitTask, designTaskProgress } from './design-assignment';
import { approvalDocument, formAccess } from './approval-form';
import { FieldPolicyInterceptor } from './field-policy.interceptor';
import { approvalPage, fieldSettings, pageKeys, parsePolicy, writePageKeys } from './role-policy';
import { Database, DatabaseModule } from './database.module';
import { AccessGuard, Actor, accountView, canPage, hashPassword, log, newToken, passwordMatches, permissions, sessionToken, tokenHash, type User } from './access';
import { approvalNames, approvalPermission, graphReadiness, approvalReadPermission, approvalView, caseSelect, currentApprovalPeople, defaultSteps, scopedApprovers, transferCandidates } from './approvals';
import { approvalConfigurationScope, grantApprovalPeople, prepareApprovers, readApprovalConfiguration } from './approval-configuration';
import { fields, validCode, validName } from './record-input';
import { designArea } from './design-scope';
import { downloadFile } from './design-files';

type Headers = { headers: Record<string, string | undefined>; ip?: string };
type Reply = { setHeader(name: string, value: string): void };
function setCookie(res: Reply, token: string, maxAge: number) {
  res.setHeader('Set-Cookie', 'curtain_session=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge
    + (process.env.SESSION_SECURE === '1' ? '; Secure' : ''));
}
function newPassword(value: unknown) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) throw new BadRequestException('密码需为 12–128 个字符。');
  return value;
}
function username(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._-]{2,39}$/i.test(value)) throw new BadRequestException('账号需为 3–40 位字母、数字、点、横线或下划线。');
  return value.toLowerCase();
}

@Controller('access')
class AccessController {
  private readonly attempts = new Map<string, { until: number; count: number }>();
  constructor(private readonly db: Database) {}

  @Post('login')
  async login(@Req() req: Headers, @Res({ passthrough: true }) res: Reply, @Body() value: unknown) {
    const body = fields(value);
    const accountName = username(body.username);
    if (typeof body.password !== 'string' || body.password.length > 128) throw new UnauthorizedException('账号或密码不正确。');
    const now = Date.now();
    for (const [key, state] of this.attempts) if (state.until <= now) this.attempts.delete(key);
    const key = req.ip ?? 'local';
    const state = this.attempts.get(key) ?? { until: now + 60_000, count: 0 };
    if (state.count >= 25) throw new HttpException('登录尝试过多，请一分钟后重试。', 429);
    state.count += 1;
    this.attempts.set(key, state);
    const account = await this.db.account.findUnique({ where: { username: accountName }, select: { ...accountView, password: true } });
    if (!(await passwordMatches(body.password, account?.password)) || !account?.enabled) throw new UnauthorizedException('账号或密码不正确。');
    const { password: _password, ...user } = account;
    const token = newToken();
    const config = await this.db.platformSetting.findUnique({ where: { key: 'sessionHours' } });
    const maxAge = Number(config?.value ?? 8) * 3600;
    await this.db.$transaction(async (tx) => {
      await tx.loginSession.deleteMany({ where: { expiresAt: { lte: new Date(now) } } });
      const old = sessionToken(req.headers.cookie);
      if (old) await tx.loginSession.deleteMany({ where: { hash: tokenHash(old) } });
      await tx.loginSession.create({ data: { hash: tokenHash(token), accountId: user.id, expiresAt: new Date(now + maxAge * 1000) } });
      await log(tx, user, '登录', user.username);
    });
    setCookie(res, token, maxAge);
    return user;
  }
  @Get('preview')
  async previewOptions() {
    const accounts = await this.db.account.findMany({ where: { enabled: true }, select: accountView, orderBy: [{ admin: 'desc' }, { username: 'asc' }] });
    return { accounts, defaultId: accounts.find(({admin}) => admin)?.id ?? null };
  }
  @Post('preview')
  async switchPreview(@Req() req: Headers, @Body() value: unknown, @Res({ passthrough: true }) res: Reply) {
    const body = fields(value);
    if (typeof body.accountId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.accountId)) throw new BadRequestException('请选择测试账号。');
    const user = await this.db.account.findFirst({ where: { id: body.accountId, enabled: true }, select: accountView });
    if (!user) throw new NotFoundException('该测试账号不可用。');
    const token = newToken(), maxAge = 8 * 3600;
    const prior = sessionToken(req.headers.cookie);
    await this.db.$transaction(async tx => {
      if (prior) await tx.loginSession.deleteMany({ where: { hash: tokenHash(prior) } });
      await tx.loginSession.create({ data: { hash: tokenHash(token), preview: true, accountId: user.id, expiresAt: new Date(Date.now() + maxAge * 1000) } });
      await log(tx, user, '本机测试身份切换', user.username);
    });
    setCookie(res, token, maxAge);
    return user;
  }

  @Get('me')
  me(@Actor() user: User) { return user; }

  @Post('logout')
  async logout(@Req() req: Headers, @Res({ passthrough: true }) res: Reply) {
    const token = sessionToken(req.headers.cookie);
    if (token) await this.db.loginSession.deleteMany({ where: { hash: tokenHash(token) } });
    setCookie(res, '', 0);
    return { ok: true };
  }

  @Post('password')
  async password(@Actor() user: User, @Body() value: unknown, @Res({ passthrough: true }) res: Reply) {
    const body = fields(value);
    const account = await this.db.account.findUniqueOrThrow({ where: { id: user.id }, select: { password: true } });
    if (typeof body.old !== 'string' || body.old.length > 128 || !(await passwordMatches(body.old, account.password))) throw new ForbiddenException('当前密码不正确。');
    const password = await hashPassword(newPassword(body.password));
    await this.db.$transaction(async (tx) => {
      await tx.account.update({ where: { id: user.id }, data: { password } });
      await tx.loginSession.deleteMany({ where: { accountId: user.id } });
      await log(tx, user, '修改密码', user.username);
    });
    setCookie(res, '', 0);
    return { ok: true };
  }

  @Get('admin')
  async admin() {
    const [accounts, roles, projects, templates, settings] = await Promise.all([
      this.db.account.findMany({ select: accountView, orderBy: { username: 'asc' } }),
      this.db.accessRole.findMany({ orderBy: { code: 'asc' } }),
      this.db.project.findMany({ where: { deletedAt: null }, select: { code: true, name: true, areas: { select: { code: true, name: true } } }, orderBy: { code: 'asc' } }),
      this.db.approvalTemplate.findMany({ where: { project: { deletedAt: null } }, include: { project: { select: { code: true } } } }),
      this.db.platformSetting.findMany(),
    ]);
    return { accounts, roles, projects, templates, settings, permissions, pageKeys, writePageKeys, fieldSettings,
      kinds: Object.entries(approvalNames).map(([key, name]) => ({ key, name, steps: defaultSteps(key), pages: approvalPage(key), permission: approvalPermission(key), fields: formFields[key] ?? [] })) };
  }
  @Get('logs')
  logs() { return this.db.operationLog.findMany({ orderBy: { createdAt: 'desc' }, take: 250 }); }

  @Post('users')
  async create(@Actor() user: User, @Body() value: unknown) {
    const body = fields(value);
    const key = username(body.username);
    const name = validName(body.name, '姓名');
    const password = await hashPassword(newPassword(body.password));
    return this.db.$transaction(async (tx) => {
      if (await tx.account.findUnique({ where: { username: key } })) throw new BadRequestException('该账号已存在。');
      const account = await tx.account.create({ data: { username: key, name, password }, select: accountView });
      await log(tx, user, '创建账号', key);
      return account;
    });
  }
  @Patch('users/:id')
  async update(@Actor() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() value: unknown) {
    if (id === user.id) throw new BadRequestException('请在个人设置修改自己的密码。');
    const body = fields(value);
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : undefined;
    const password = body.password ? await hashPassword(newPassword(body.password)) : undefined;
    return this.db.$transaction(async (tx) => {
      const updated = await tx.account.updateMany({ where: { id, admin: false }, data: { enabled, password } });
      if (!updated.count) throw new NotFoundException('此账号不可在这里修改。');
      await tx.loginSession.deleteMany({ where: { accountId: id } });
      await log(tx, user, password ? '重置密码' : enabled ? '启用账号' : '停用账号', id);
      return { ok: true };
    });
  }
  @Post('roles')
  async saveRole(@Actor() user: User, @Body() value: unknown) {
    const body = fields(value);
    const code = validCode(body.code, '角色编码');
    const name = validName(body.name, '角色名称');
    const list = Array.isArray(body.permissions) ? [...new Set(body.permissions)] : [];
    if ((!list.length && body.policy === undefined) || !list.every((p) => (permissions as readonly string[]).includes(p))) throw new BadRequestException('请选择有效权限。');
    const selected = new Set<string>(list);
    for (const permission of list) {
      if (permission === 'project.manage' || permission.endsWith('.read')) continue;
      selected.add(permission.split('.')[0] + '.read');
    }
    const policy = body.policy === undefined ? undefined : parsePolicy(body.policy);
    const data = { name, permissions: [...selected], ...(policy ? { policy } : {}) };
    return this.db.$transaction(async (tx) => {
      const role = await tx.accessRole.upsert({ where: { code }, create: { code, ...data }, update: data });
      await log(tx, user, '保存角色', code);
      return role;
    });
  }
  @Post('grants')
  async grant(@Actor() user: User, @Body() value: unknown) {
    const body = fields(value);
    const project = await this.db.project.findUnique({ where: { code: validCode(body.project, '项目'), deletedAt: null }, select: { id: true } });
    if (!project) throw new NotFoundException('项目不存在。');
    const area = body.area ? await this.db.area.findFirst({ where: { projectId: project.id, code: validCode(body.area, '区域') }, select: { id: true } }) : null;
    if (body.area && !area) throw new NotFoundException('区域不属于该项目。');
    if (typeof body.accountId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.accountId)) throw new BadRequestException('请选择账号。');
    const accountId = body.accountId;
    const roleCode = validCode(body.role, '角色');
    return this.db.$transaction(async (tx) => {
      const [account, role] = await Promise.all([tx.account.findUnique({ where: { id: accountId } }), tx.accessRole.findUnique({ where: { code: roleCode } })]);
      if (!account || !role) throw new NotFoundException('找不到账号或角色。');
      const data = { accountId, projectId: project.id, areaId: area?.id ?? null, roleCode };
      await tx.$queryRaw`SELECT id FROM "Account" WHERE id=${accountId}::uuid FOR UPDATE`;
      const result = await tx.accessGrant.findFirst({ where: data }) ?? await tx.accessGrant.create({ data });
      await log(tx, user, '授予角色', account.username, roleCode);
      return result;
    });
  }
  @Post('grants/:id/revoke')
  async revoke(@Actor() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.$transaction(async (tx) => {
      await tx.accessGrant.deleteMany({ where: { id } });
      await log(tx, user, '撤销授权', id);
      return { ok: true };
    });
  }

  @Post('templates/check')
  async checkTemplate(@Body() value: unknown) {
    const input = readApprovalConfiguration(value);
    const { project, area } = await approvalConfigurationScope(this.db,input);
    const areaId = area?.id ?? null;
    const [saved, planned] = await Promise.all([
      scopedApprovers(this.db,project.id,areaId,input.kind,input.steps),
      prepareApprovers(this.db,input,areaId),
    ]);
    return graphReadiness(input.steps,[...saved,...planned], input.submitterId ? [input.submitterId] : [],{...input.preview,area:input.area ?? undefined});
  }

  @Post('templates')
  async template(@Actor() user: User, @Body() value: unknown) {
    const input = readApprovalConfiguration(value);
    return this.db.$transaction(async (tx) => {
      const { project, area } = await approvalConfigurationScope(tx,input);
      const [locked] = await tx.$queryRaw<{id:string}[]>`
        SELECT id FROM "Project" WHERE id=${project.id}::uuid AND "deletedAt" IS NULL FOR NO KEY UPDATE
      `;
      if (!locked) throw new NotFoundException('项目不存在。');
      const key = { projectId: project.id, kind: input.kind };
      const current = await tx.approvalTemplate.findUnique({ where: { projectId_kind: key } });
      if (input.revision !== undefined && (current?.revision ?? 0) !== input.revision) {
        throw new ConflictException('审批配置已被更新，请刷新后核对再保存。');
      }
      const areaId = area?.id ?? null;
      const people = await prepareApprovers(tx,input,areaId);
      const grantsAdded = await grantApprovalPeople(tx,user,project.id,people);
      const data = { steps:input.steps, settings:input.settings };
      const same = current && isDeepStrictEqual(current.steps,data.steps) && isDeepStrictEqual(current.settings,data.settings);
      const result = same ? current : await tx.approvalTemplate.upsert({
        where: { projectId_kind: key }, create: { ...key, ...data },
        update: { revision: { increment: 1 }, ...data },
      });
      if (!same || grantsAdded) await log(tx,user,'保存审批配置',project.code+':'+input.kind,'版本 '+result.revision+' · 新增授权 '+grantsAdded);
      const roster = await scopedApprovers(tx,project.id,areaId,input.kind,input.steps);
      return { ...result, grantsAdded, check: graphReadiness(input.steps,roster,input.submitterId ? [input.submitterId] : [],{...input.preview,area:input.area ?? undefined}) };
    });
  }
  @Post('settings')
  async settings(@Actor() user: User, @Body() value: unknown) {
    const { sessionHours } = fields(value);
    if (!Number.isInteger(sessionHours) || Number(sessionHours) < 1 || Number(sessionHours) > 72) throw new BadRequestException('登录有效时长需为 1–72 小时。');
    return this.db.$transaction(async (tx) => {
      const value = String(sessionHours);
      const result = await tx.platformSetting.upsert({ where: { key: 'sessionHours' }, create: { key: 'sessionHours', value }, update: { value } });
      await log(tx, user, '设置登录时长', 'sessionHours', value);
      return result;
    });
  }
}

@Controller('approvals')
class ApprovalInboxController {
  constructor(private readonly db: Database) {}

  @Get()
  async inbox(@Actor() user: User) {
    const [cases,tasks] = await this.db.$transaction([
      this.db.approvalCase.findMany({
      where: {
        area: {
          project: { deletedAt: null },
        },
        OR: [
          { ...(user.admin ? {} : {area:{OR:user.grants.map(({project,area})=>({
            project:{code:project.code}, ...(area ? {code:area.code} : {}),
          }))}}), OR:[{status:'PENDING'},{ownerId:user.id},{events:{some:{actorId:user.id}}}] },
          { steps:{array_contains:[{direct:true,accountIds:[user.id]}]},
            OR:[{status:'PENDING'},{events:{some:{actorId:user.id}}}] },
          { copies:{some:{accountId:user.id}} },
        ],
      },
      select: {
        ...caseSelect,
        copies:{where:{accountId:user.id},select:{fields:true,stepKey:true}},
        area: { select: { code: true, name: true, project: { select: { code: true, name: true } } } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    }),
      this.db.designTask.findMany({
        where:{OR:[{assigneeId:user.id},{assignedById:user.id}],area:{project:{deletedAt:null}}},
        select:{id:true,serialNo:true,title:true,assigneeId:true,assignedById:true,assignedAt:true,assignedBy:{select:{name:true}},
          area:{select:{id:true,code:true,name:true,project:{select:{id:true,code:true,name:true}}}},
          submissions:{orderBy:{version:'desc'},take:1,select:designTaskProgress}},
      }),
    ],{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
    const approvalRows = cases.flatMap((entry) => {
      const { code: area, name: areaName, project: { code: project, name: projectName } } = entry.area;
      const view = approvalView(entry, user, project, area);
      const submitted = entry.ownerId === user.id;
      const handled = entry.events.some(({ actorId }) => actorId === user.id);
      const copied = entry.copies.length > 0;
      if (!view.canDecide && !submitted && !handled && !copied) return [];
      const page = approvalPage(entry.kind);
      const related = ['DESIGN','PUBLISH'].includes(entry.kind)
        ? ['workflow/records', 'workflow/tasks', 'workflow/submission', 'workflow/history', 'workflow/progress', 'workflow/release']
        : [page[0]?.startsWith('materials') ? 'materials/records' : 'construction/records'];
      const permission=approvalReadPermission(entry.kind);
      const direct=view.canDecide && view.steps[view.stage]?.direct || entry.events.some(event=>event.actorId===user.id && view.steps[event.stage]?.direct)
        || entry.copies.some(copy=>settingsOf(entry.settings).copies?.[copy.stepKey]?.direct);
      if (!direct && !canPage(user,permission,project,area,view.canDecide ? page : [...page,...related])
        && !(copied && can(user,permission,project,area))) return [];
      const latest=[...entry.events].reverse().find(event=>event.actorId===user.id);
      const hidden = !view.canDecide && !submitted && (latest
        ? (entry.steps as unknown as Step[])[latest.stage]?.fields?.title==='hidden'
        : entry.copies.some(copy=>fields(copy.fields).title==='hidden'));
      return [{
        id: entry.id, serialNo: entry.serialNo, subjectId: entry.subjectId, title: hidden ? entry.serialNo ?? approvalNames[entry.kind as keyof typeof approvalNames] : view.title,
        kind: entry.kind, status: entry.status, stageName: view.steps[view.stage]?.name,
        canDecide: view.canDecide, handled, submitted, copied, author: entry.owner?.name,
        createdAt: entry.createdAt, updatedAt: entry.updatedAt, project, area, projectName, areaName,
      }];
    });
    const taskRows = tasks.flatMap(task=>{
      const scope={id:task.area.id,projectId:task.area.project.id,project:task.area.project.code,area:task.area.code};
      const latest=task.submissions[0];
      const canDecide=assignmentPending(task,latest) && canSubmitTask(user,task,latest);
      const submitted=task.assignedById===user.id && canPage(user,'design.read',scope.project,scope.area,['workflow/tasks','workflow/records','workflow/progress']);
      if (!canDecide && !submitted) return [];
      const updatedAt = latest?.submittedAt && task.assignedAt && latest.submittedAt > task.assignedAt ? latest.submittedAt : task.assignedAt;
      return [{id:task.id,serialNo:task.serialNo,subjectId:task.id,title:task.title,kind:'DESIGN_TASK',
        status:canDecide?'PENDING':'APPROVED',stageName:latest?.status==='REJECTED'?'修改后重新送审':'设计与送审',
        canDecide,handled:false,submitted,copied:false,author:task.assignedBy?.name,
        createdAt:task.assignedAt ?? updatedAt ?? new Date(0),updatedAt:updatedAt ?? new Date(0),
        project:scope.project,area:scope.area,projectName:task.area.project.name,areaName:task.area.name,
      }];
    });
    return [...approvalRows,...taskRows].sort((left,right)=>right.updatedAt.getTime()-left.updatedAt.getTime() || right.id.localeCompare(left.id));
  }

  private async documentContext(user:User,id:string) {
    const item = await this.db.approvalCase.findFirst({
      where:{id,area:{project:{deletedAt:null}}},
      select:{...caseSelect, area:{select:{id:true,code:true,name:true,project:{select:{id:true,code:true,name:true}}}},
        copies:{where:{accountId:user.id},orderBy:{createdAt:'desc'},select:{name:true,fields:true,stepKey:true,createdAt:true}}},
    });
    if (!item) throw new NotFoundException('找不到审批记录。');
    const {area, copies, ...record} = item;
    const scope = {id:area.id,area:area.code,projectId:area.project.id,project:area.project.code};
    const view = approvalView(record,user,scope.project,scope.area);
    const handled = [...item.events].reverse().find(event=>event.actorId===user.id);
    const stages = item.steps as unknown as Step[];
    const plannedCopies=settingsOf(record.settings).copies ?? [];
    const copy=copies.find(entry=>plannedCopies[entry.stepKey]?.direct) ?? copies[0];
    const chosen=view.canDecide ? stages[view.stage] : handled ? stages[handled.stage] : undefined;
    const direct=chosen?.direct===true || !chosen && Boolean(copy && plannedCopies[copy.stepKey]?.direct);
    if ((!direct && !can(user,approvalReadPermission(item.kind),scope.project,scope.area)) ||
      (!user.admin && !view.canDecide && item.ownerId!==user.id && !handled && !copy)) {
      throw new NotFoundException('当前账号无此审批记录。');
    }
    const modes = !view.canDecide && !direct && (item.ownerId===user.id || user.admin) ? undefined
      : chosen ? chosen.fields : copy?.fields as NodeFields | undefined;
    return {item,record,scope,area,copies,view,plannedCopies,direct,modes};
  }

  @Get('cases/:id')
  async detail(@Actor() user: User, @Param('id',ParseUUIDPipe) id: string) {
    const {item,record,scope,area,copies,view,plannedCopies,direct,modes}=await this.documentContext(user,id);
    const [{path,values,downloads}, transfer, roles, candidates, sent] = await Promise.all([
      approvalDocument(this.db,item,scope),
      view.canDecide && view.actions?.TRANSFERRED.enabled ? transferCandidates(this.db,record,scope,user) : Promise.resolve([]),
      this.db.accessRole.findMany({where:{code:{in:[...view.steps.flatMap(step=>step.roles??[step.role]),...plannedCopies.map(step=>step.role)]}},select:{code:true,name:true}}),
      currentApprovalPeople(this.db,record,scope),
      this.db.approvalCopy.findMany({where:{caseId:id},select:{name:true,stepKey:true,accountId:true,createdAt:true}}),
    ]);
    const recipients=await this.db.account.findMany({where:{id:{in:sent.map(row=>row.accountId)}},select:{id:true,name:true}});
    const recipientNames=new Map(recipients.map(row=>[row.id,row.name]));
    const names = new Map(roles.map(role=>[role.code,role.name]));
    const steps = view.steps.map(step=>({...step,roleName:step.direct?'指定审批人':(step.roles??[step.role]).map(role=>names.get(role)??role).join('、')}));
    const files:Record<string,{key:string;name:string}[]|undefined> = downloads;
    const quantityReport = (values as Record<string,unknown>).workQuantity != null;
    const quantityFields = ['workStep','workDate','workQuantity','workUnit'];
    const form = formAccess(item.kind,modes,user,scope,view.canDecide,direct)
      .filter(({key})=>item.kind!=='PROGRESS' || (quantityReport?key!=='percent':!quantityFields.includes(key))).map(({key,label,mode,edit})=>({key,label,mode,edit,
      value:direct && files[key] ? files[key].map((file,index)=>({label:file.name,href:'/api/v1/approvals/cases/'+id+'/files/'+key+'/'+index}))
        : (values as Record<string,unknown>)[key] ?? null,
    }));
    const {payload: _payload, owner, ...safe} = view;
    const flowCopies=plannedCopies.map((copy,stepKey)=>{
      const deliveries=sent.filter(row=>row.stepKey===stepKey);
      return {name:copy.name,after:copy.after,roleName:copy.direct?'指定接收人':names.get(copy.role) ?? copy.role,
        recipients:deliveries.map(row=>({id:row.accountId,name:recipientNames.get(row.accountId) ?? '历史账号',createdAt:row.createdAt})),
        planned:deliveries.length===0,
      };
    });
    return { item:{...safe,steps,initiator:owner,currentApprovers:candidates,
        title:modes?.title==='hidden'?item.serialNo ?? approvalNames[item.kind as keyof typeof approvalNames]:safe.title},
      fields:form, actionPath:view.canDecide?path:undefined, transfer,flowCopies,copies:copies.map(({name,createdAt})=>({name,createdAt})),
      project:scope.project, projectName:area.project.name, area:scope.area, areaName:area.name };
  }

  @Get('cases/:id/files/:field/:index')
  async caseFile(@Actor() user:User,@Param('id',ParseUUIDPipe) id:string,@Param('field') field:string,@Param('index') index:string) {
    const {item,scope,view,direct,modes}=await this.documentContext(user,id);
    if (!/^\d+$/.test(index) || !formAccess(item.kind,modes,user,scope,view.canDecide,direct).some(row=>row.key===field)) {
      throw new NotFoundException('找不到此单据附件。');
    }
    const {downloads}=await approvalDocument(this.db,item,scope);
    const file=(downloads as Record<string,{key:string;name:string}[]>)[field]?.[Number(index)];
    if (!file) throw new NotFoundException('找不到此单据附件。');
    return downloadFile(file.key,file.name);
  }

  @Get(':project/areas/:area')
  async list(@Actor() user: User, @Param('project') project: string, @Param('area') area: string) {
    const { id: areaId } = await designArea(this.db, project, area);
    const group = await this.db.approvalCase.findMany({
      where: { areaId, OR: [{ status: 'PENDING' }, { ownerId: user.id }, { events: { some: { actorId: user.id } } }] },
      select: caseSelect, orderBy: { updatedAt: 'desc' },
    });
    return group.filter(entry => canPage(user,approvalReadPermission(entry.kind),project,area,approvalPage(entry.kind))).map((entry) => approvalView(entry, user, project, area))
      .filter(({ canDecide, ownerId, events }) => canDecide || ownerId === user.id || events.some(({ actorId }) => actorId === user.id));
  }
}
@Module({ imports: [DatabaseModule], controllers: [AccessController, ApprovalInboxController], providers: [{ provide: APP_GUARD, useClass: AccessGuard }, { provide: APP_INTERCEPTOR, useClass: FieldPolicyInterceptor }] })
export class AccessModule {}
