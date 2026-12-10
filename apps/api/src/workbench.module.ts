import { Controller, Get, Module, NotFoundException, Param } from '@nestjs/common';
import { Database, DatabaseModule } from './database.module';
import { designArea } from './design-scope';
import { Actor, can, type User } from './access';
import { approvalNames, caseSelect, type ApprovalKind, type Step } from './approvals';
const stockPages: Record<string, readonly [string,string]> = {
  ORDER:['procurement','orders'], RECEIPT:['procurement','receipts'], OTHER_RECEIPT:['procurement','other-receipt'],
  ISSUE:['materials','issue'], CONSUME:['materials','consume'], RETURN:['materials','return'],
  COUNT:['materials','count'], TRANSFER:['materials','transfer'], TRANSFER_RECEIPT:['materials','trace'],
};
const decisionState: Record<string,string> = { PENDING:'待审批',APPROVED:'已生效',REJECTED:'已退回',DENIED:'已拒绝' };

type Link = { label: string; module: string; page: string; query?: Record<string, string> };
type Row = {
  id: string; serialNo?: string | null; title: string; code: string; kind: string; status: string;
  at?: Date; fields?: [label: string, value: string | null][]; links?: Link[];
  events?: { label: string; at: Date; note: string | null }[];
  items?: { label: string; values: [string, string][] }[];
};
const versions = { DRAFT: '草稿', DENIED:'已拒绝', IN_REVIEW: '待审核', REJECTED: '已退回', APPROVED: '待发布', PUBLISHED: '已发布', SUPERSEDED: '历史版本' };
const reviewActions = { SUBMITTED: '已送审', DENIED:'拒绝', REJECTED: '已退回', APPROVED: '审核通过', PUBLISHED: '已发布' };
const siteStatus = { OPEN: '待处理', IN_PROGRESS: '处理中', VERIFYING: '待复核', RESOLVED: '已处理' };
const jobStatus = { READY: '可用', RECEIVED: '待转换', CONVERTING: '转换中', FAILED: '转换失败' };
const releaseFields = { id: true, serialNo: true, taskId: true, code: true, title: true, status: true, version: true, drawingName: true } as const;

function link(label: string, module: string, page: string, query?: Link['query']): Link {
  return { label, module, page, query };
}

function sourceRelease(id: string, taskId: string | null) {
  return taskId ? link('查看成果与审批', 'workflow', 'records', { record: 'release:' + id })
    : link('查看发布成果', 'workflow', 'records', { record: 'release:' + id });
}

@Controller('workbench')
class WorkbenchController {
  constructor(private readonly db: Database) {}

  @Get(':module')
  async general(@Param('module') module: string): Promise<Row[]> {
    if (module === 'system') {
      await this.db.$queryRaw`SELECT 1`;
      return [
        { id: 'api', title: '平台 API', code: 'NestJS', kind: '运行状态', status: '正常', fields: [['用途', '提供各模块的数据查询与提交']] },
        { id: 'database', title: '数据库', code: 'PostgreSQL', kind: '运行状态', status: '正常', fields: [['用途', '保存项目、成果版本与业务记录']] },
      ];
    }
    if (module !== 'foundation') throw new NotFoundException('找不到此模块。');
    const [materials, standards, types] = await Promise.all([
      this.db.material.findMany({ orderBy: { code: 'asc' } }),
      this.db.standardRevision.findMany({ orderBy: [{ code: 'asc' }, { revision: 'desc' }] }),
      this.db.componentType.findMany({
        orderBy: { code: 'asc' },
        include: { materials: { select: { code: true, name: true } }, standards: { select: { code: true, revision: true } } },
      }),
    ]);
    return [
      ...materials.map((item): Row => ({
        id: item.id, title: item.name, code: item.code, kind: '材料', status: '已录入',
        fields: [['分类', item.category], ['单位', item.unit], ['规格', item.specification]],
        links: [link('编辑材料', 'foundation', 'materials', { edit: item.id })],
      })),
      ...standards.map((item): Row => ({
        id: item.id, title: item.name, code: item.code + ' · ' + item.revision, kind: '规范版本', status: '已录入',
        fields: [['版本', item.revision], ['适用说明', item.notes]],
        links: [link('编辑规范版本', 'foundation', 'standards', { edit: item.id })],
      })),
      ...types.map((item): Row => ({
        id: item.id, title: item.name, code: item.code, kind: '构件类型', status: '已录入',
        fields: [['分类', item.category], ['说明', item.notes],
          ['关联材料', item.materials.map(({ code, name }) => name + ' · ' + code).join('、')],
          ['关联规范', item.standards.map(({ code, revision }) => code + ' · ' + revision).join('、')]],
        links: [link('编辑构件类型', 'foundation', 'components', { edit: item.id }), link('在 BIM 中关联构件', 'bim', 'models')],
      })),
    ];
  }

  @Get(':project/areas/:area/path')
  async path(@Actor() user: User, @Param('project') project: string, @Param('area') area: string) {
    const { id: areaId } = await designArea(this.db, project, area);
    const [models, tasks, converting, reviews, published, openIssues] = await Promise.all([
      this.db.modelVersion.count({ where: { areaId } }),
      this.db.designTask.count({ where: { areaId } }),
      this.db.rvtImport.count({ where: { areaId, status: { in: ['RECEIVED', 'CONVERTING'] } } }),
      this.db.deliverableVersion.groupBy({
        by: ['status'], where: { areaId, status: { in: ['IN_REVIEW', 'APPROVED'] }, taskId: { not: null } }, _count: { _all: true },
      }),
      this.db.$queryRaw<{ id: string; title: string; version: number; hasTakeoff: boolean; hasDraft: boolean }[]>`
        SELECT r.id, r.title, r.version, d.id IS NOT NULL AS "hasDraft",
          CASE WHEN jsonb_typeof(r."bimTakeoff") = 'array' THEN jsonb_array_length(r."bimTakeoff") > 0 ELSE false END AS "hasTakeoff"
        FROM "DeliverableVersion" r LEFT JOIN "ProcurementDraft" d ON d."deliverableVersionId" = r.id
        WHERE r."areaId" = ${areaId}::uuid AND r.status = 'PUBLISHED'
        ORDER BY r.code, r.version DESC
      `,
      this.db.siteIssue.count({ where: { deliverable: { areaId }, status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
    ]);
    const sample = project === 'CW-DEMO-01' && area === 'SOUTH-A01'
      ? published.find((entry) => entry.hasDraft && entry.hasTakeoff) ?? published.find((entry) => entry.hasTakeoff) ?? published[0]
      : undefined;
    return {
      models: can(user, 'bim.read', project, area) ? models : 0,
      tasks: can(user, 'design.read', project, area) ? tasks : 0,
      converting: can(user, 'bim.read', project, area) ? converting : 0,
      openIssues: can(user, 'site.read', project, area) ? openIssues : 0,
      pendingReview: !can(user, 'design.read', project, area) ? 0 : reviews.find(({ status }) => status === 'IN_REVIEW')?._count._all ?? 0,
      pendingRelease: !can(user, 'design.read', project, area) ? 0 : reviews.find(({ status }) => status === 'APPROVED')?._count._all ?? 0,
      published: published.length,
      takeoffs: !can(user, 'materials.read', project, area) ? 0 : published.filter(({ hasTakeoff }) => hasTakeoff).length,
      drafts: !can(user, 'materials.read', project, area) ? 0 : published.filter(({ hasDraft }) => hasDraft).length,
      sample: can(user, 'design.read', project, area) && can(user, 'materials.read', project, area) ? sample : undefined,
    };
  }

  @Get(':module/:project/areas/:area')
  async regional(@Actor() user: User, @Param('module') module: string, @Param('project') project: string, @Param('area') area: string): Promise<Row[]> {
    const { id } = await designArea(this.db, project, area);
    switch (module) {
      case 'bim': return this.bim(id);
      case 'workflow': return this.workflow(id);
      case 'construction': return this.site(id, false);
      case 'mobile': return this.site(id, true, user.admin ? undefined : user.id);
      case 'materials': return this.materials(id);
      default: throw new NotFoundException('找不到此模块。');
    }
  }

  private async bim(areaId: string): Promise<Row[]> {
    const [models, jobs] = await Promise.all([
      this.db.modelVersion.findMany({
        where: { areaId, rvtImport: { is: null } }, orderBy: [{ modelCode: 'asc' }, { version: 'desc' }],
        select: { id: true, serialNo: true, name: true, modelCode: true, version: true, sourceName: true, _count: { select: { components: true } } },
      }),
      this.db.rvtImport.findMany({
        where: { areaId }, orderBy: { updatedAt: 'desc' },
        select: { id: true, serialNo: true, code: true, name: true, version: true, discipline: true, phase: true, sourceName: true, status: true, updatedAt: true, modelVersionId: true, message: true },
      }),
    ]);
    const modelLinks = (id: string) => [
      link('打开三维', 'bim', 'viewer', { model: id }),
      link('构件关联与算量', 'bim', 'components', { model: id }),
      link('用于成果送审', 'workflow', 'submission', { mode: 'submit', model: id }),
    ];
    return [
      ...jobs.map((entry): Row => ({
        id: entry.id, serialNo: entry.serialNo, title: entry.name, kind: 'RVT 接收', code: entry.code + ' · V' + entry.version, status: jobStatus[entry.status], at: entry.updatedAt,
        fields: [['专业', entry.discipline], ['交付阶段', entry.phase], ['源文件', entry.sourceName], ['转换说明', entry.message]],
        links: [...(entry.modelVersionId ? modelLinks(entry.modelVersionId) : []), link('查看接收与转换', 'bim', 'convert', { job: entry.id })],
      })),
      ...models.map((entry): Row => ({
        id: entry.id, serialNo: entry.serialNo, title: entry.name, kind: '模型版本', code: entry.modelCode + ' · V' + entry.version, status: '可用',
        fields: [['源文件', entry.sourceName ?? '内置样例'], ['构件数', String(entry._count.components)]],
        links: [...modelLinks(entry.id), link('模型文件与数据', 'bim', 'export', { model: entry.id })],
      })),
    ];
  }

  private async workflow(areaId: string): Promise<Row[]> {
    const [tasks, releases, cases] = await Promise.all([
      this.db.designTask.findMany({ where: { areaId }, orderBy: { code: 'asc' },
        select: { id: true, serialNo: true, code: true, title: true, assignee: true, revisionIssues: { select: { id: true, title: true } }, submissions: { orderBy: { version: 'desc' }, take: 1, select: { id: true, status: true } } } }),
      this.db.deliverableVersion.findMany({ where: { areaId }, orderBy: [{ code: 'asc' }, { version: 'desc' }],
        select: { ...releaseFields, models: { select: { modelVersion: { select: { id: true, modelCode: true, name: true, version: true } } } },
          events: { orderBy: { createdAt: 'asc' }, select: { action: true, note: true, createdAt: true } } } }),
      this.db.approvalCase.findMany({ where: { areaId, kind: 'DESIGN' }, select: caseSelect }),
    ]);
    const approvals = new Map(cases.map((entry) => [entry.subjectId, entry]));
    return [
      ...tasks.map((entry): Row => ({
        id: entry.id, serialNo: entry.serialNo, title: entry.title, code: entry.code, kind: '设计任务', status: entry.submissions[0] ? versions[entry.submissions[0].status] : '待提交',
        fields: [['负责人', entry.assignee], ['修订来源', entry.revisionIssues.map((issue) => issue.title).join('、')]],
        links: [link('打开任务', 'workflow', 'tasks', { task: entry.id }),
          ...(!entry.submissions[0] || ['REJECTED', 'DENIED', 'PUBLISHED'].includes(entry.submissions[0].status)
            ? [link('提交设计成果', 'workflow', 'submission', { mode: 'submit', task: entry.id })] : []),
          ...(entry.submissions[0] ? [sourceRelease(entry.submissions[0].id, entry.id)] : [])],
      })),
      ...releases.map((entry): Row => ({
        id: 'release:' + entry.id, serialNo: entry.serialNo, title: entry.title, code: entry.code + ' · V' + entry.version, kind: '成果版本', status: versions[entry.status],
        at: entry.events.at(-1)?.createdAt,
        fields: [['图纸附件', entry.drawingName], ['引用模型', entry.models.map(({ modelVersion: m }) => m.modelCode + ' V' + m.version).join('、')]],
        events: [
          ...entry.events.filter(({ action }) => !approvals.has(entry.id) || action === 'SUBMITTED' || action === 'PUBLISHED')
            .map(({ action, note, createdAt }) => ({ label: reviewActions[action], note, at: createdAt })),
          ...(approvals.get(entry.id)?.events.map(({ action, actorName, stage, note, createdAt }) => ({
            label: (approvals.get(entry.id)?.steps as unknown as Step[])[stage]?.name + (action === 'APPROVED' ? '通过' : '退回'),
            note: actorName + (note ? ' · ' + note : ''), at: createdAt,
          })) ?? []),
        ].sort((a,b) => a.at.getTime() - b.at.getTime()),
        links: [
          ...(entry.taskId && entry.status === 'APPROVED' ? [link('打开发布操作', 'workflow', 'release', { task: entry.taskId, release: entry.id })] : []),
          ...entry.models.map(({ modelVersion: m }) => link('模型 · ' + m.modelCode + ' V' + m.version, 'bim', 'viewer', { model: m.id })),
          ...(['PUBLISHED', 'SUPERSEDED'].includes(entry.status) ? [link('查看设计算量', 'materials', 'quantities', { release: entry.id })] : []),
          ...(entry.status === 'PUBLISHED' ? [link('查看施工成果', 'construction', 'model', { release: entry.id }),
            link('查看物料计划', 'procurement', 'plan', { release: entry.id })] : []),
        ],
      })),
    ];
  }

  private async site(areaId: string, mobile: boolean, owner?: string): Promise<Row[]> {
    const [releases, issues, progress, activities] = await Promise.all([
      this.db.deliverableVersion.findMany({ where: { areaId, status: 'PUBLISHED' }, select: {
        ...releaseFields, siteProgress: { select: { percent: true } }, _count: { select: { models: true } },
      }, orderBy: { code: 'asc' } }),
      this.db.siteIssue.findMany({ where: { deliverable: { areaId }, ...(mobile ? { source: 'MOBILE', submittedBy: owner } : {}) },
        orderBy: { updatedAt: 'desc' },
        include: { deliverable: { select: releaseFields }, component: { select: { name: true, code: true, modelVersionId: true } } },
      }),
      mobile ? [] : this.db.siteProgressEvent.findMany({
        where: { deliverable: { areaId } }, orderBy: { createdAt: 'desc' },
        include: { deliverable: { select: releaseFields } },
      }),
      mobile ? [] : this.db.siteActivity.findMany({ where: { release: { areaId } }, include: { release: { select: releaseFields } } }),
    ]);
    return [
      ...activities.map((entry): Row => ({
        id: entry.id, serialNo: entry.serialNo, title: entry.title, kind: approvalNames[entry.kind as ApprovalKind], code: entry.release.code + ' · V' + entry.release.version,
        status: decisionState[entry.status], at: entry.createdAt, fields: [['来源',entry.source]],
        links: [link('查看施工记录与审批', 'construction', 'activity', { record: entry.id }), sourceRelease(entry.release.id,entry.release.taskId)],
      })),
      ...issues.map((entry): Row => ({
        id: entry.id, serialNo: entry.serialNo, title: entry.title, code: entry.deliverable.code + ' · V' + entry.deliverable.version,
        kind: mobile ? '现场反馈' : '现场问题', status: siteStatus[entry.status], at: entry.updatedAt,
        fields: [['问题来源', entry.source === 'MOBILE' ? '移动端' : entry.source === 'CLASH_DEMO' ? '冲突样例' : 'PC 端'],
          ['提交人', entry.sender], ['关联成果', entry.deliverable.title], ['问题描述', entry.description],
          ['关联构件', entry.component?.name ?? null], ['处理结果', entry.resolution]],
        links: [sourceRelease(entry.deliverableVersionId, entry.deliverable.taskId),
          ...(entry.component ? [link('定位模型构件', 'bim', 'viewer', { model: entry.component.modelVersionId, part: entry.component.code })] : []),
          ...(mobile ? [link('查看 PC 处理记录', 'construction', 'issues', { issue: entry.id })]
            : [link('打开现场处理', 'construction', 'issues', { issue: entry.id })])],
      })),
      ...progress.map((entry): Row => ({
        id: entry.id, serialNo: entry.serialNo, title: entry.deliverable.title, code: entry.deliverable.code + ' · V' + entry.deliverable.version,
        kind: '进度登记', status: '已登记', at: entry.createdAt,
        fields: [['本次进度', entry.percent + '%'], ['登记说明', entry.note]],
        links: [sourceRelease(entry.deliverableVersionId, entry.deliverable.taskId),
          ...(entry.deliverable.status === 'PUBLISHED' ? [link('查看当前施工进度', 'construction', 'progress', { release: entry.deliverableVersionId })] : [])],
      })),
      ...releases.map((entry): Row => ({
        id: 'release:' + entry.id, serialNo: entry.serialNo, title: entry.title, code: entry.code + ' · V' + entry.version,
        kind: '发布成果', status: '已发布',
        fields: [['模型数', String(entry._count.models)], ['图纸附件', entry.drawingName],
          ['当前施工进度', entry.siteProgress ? entry.siteProgress.percent + '%' : '待登记']],
        links: [link('查看施工模型', 'construction', 'model', { release: entry.id }),
          link('查看进度', 'construction', 'progress', { release: entry.id }),
          sourceRelease(entry.id, entry.taskId)],
      })),
    ];
  }

  private async materials(areaId: string): Promise<Row[]> {
    const releases = await this.db.$queryRaw<(Pick<ReleaseRow, 'id' | 'serialNo' | 'code' | 'title' | 'version' | 'status' | 'taskId'> & { hasTakeoff: boolean })[]>`
      SELECT id, "serialNo", code, title, version, status, "taskId", CASE WHEN jsonb_typeof("bimTakeoff") = 'array'
        THEN jsonb_array_length("bimTakeoff") > 0 ELSE false END AS "hasTakeoff"
      FROM "DeliverableVersion"
      WHERE "areaId" = ${areaId}::uuid AND status IN ('PUBLISHED', 'SUPERSEDED')
      ORDER BY code, version DESC
    `;
    const drafts = await this.db.procurementDraft.findMany({
      where: { deliverableVersion: { areaId } }, orderBy: { updatedAt: 'desc' },
      select: { id: true, serialNo: true, note: true, revision: true, updatedAt: true, lines: true, deliverableVersion: { select: releaseFields } },
    });
    const documents = await this.db.stockDocument.findMany({ where: { areaId }, orderBy: { createdAt: 'desc' } });
    return [
      ...documents.map((entry): Row => ({
        id: entry.id, serialNo: entry.serialNo, title: entry.number + ' · ' + entry.materialName,
        kind: entry.kind === 'TRANSFER_RECEIPT' ? '调度入库' : approvalNames[entry.kind as ApprovalKind] ?? '库存流水',
        code: entry.batchCode ?? entry.materialCode, status: decisionState[entry.status], at: entry.createdAt,
        fields: [['发生量', entry.qty.toString() + ' ' + entry.unit], ['施工位置',entry.location], ['备注',entry.note]],
        links: [link('查看单据与审批', ...(stockPages[entry.kind] ?? ['materials','trace']), { record: entry.id })],
      })),
      ...drafts.map(({ deliverableVersion: entry, ...draft }): Row => ({
        id: draft.id, serialNo: draft.serialNo, title: entry.title, code: entry.code + ' · V' + entry.version,
        kind: '物料计划', status: entry.status === 'PUBLISHED' ? '已保存' : '历史计划', at: draft.updatedAt,
        fields: [['计划修订', String(draft.revision)], ['备注', draft.note]],
        items: Array.isArray(draft.lines) ? (draft.lines as unknown as DemandLine[]).map((line) => ({
          label: line.material.name + ' · ' + line.material.code,
          values: [
            ['设计量', line.designQuantity + ' ' + line.material.unit],
            ['计划量', line.requestedQuantity + ' ' + line.material.unit],
            ...(line.reason ? [['差异原因', line.reason] as [string, string]] : []),
          ],
        })) : [],
        links: [link('查看物料计划明细', 'procurement', 'plan', { release: entry.id }),
          link('查看来源算量', 'materials', 'quantities', { release: entry.id }), sourceRelease(entry.id, entry.taskId)],
      })),
      ...releases.map((entry): Row => ({
        id: 'release:' + entry.id, serialNo: entry.serialNo, title: entry.title, code: entry.code + ' · V' + entry.version,
        kind: '设计算量', status: entry.status === 'SUPERSEDED' ? '历史版本' : entry.hasTakeoff ? '已归档' : '待算量',
        fields: [['发布时确认算量', entry.hasTakeoff ? '有' : '暂无']],
        links: [link('查看构件算量明细', 'materials', 'quantities', { release: entry.id }), sourceRelease(entry.id, entry.taskId)],
      })),
    ];
  }
}
type DemandLine = { material: { name: string; code: string; unit: string }; designQuantity: string; requestedQuantity: string; reason: string | null };
type ReleaseRow = { id: string; serialNo: string | null; code: string; title: string; version: number; status: string; taskId: string | null };
@Module({ imports: [DatabaseModule], controllers: [WorkbenchController] })
export class WorkbenchModule {}
