import {
  BadRequestException, Body, ConflictException, Controller, Get, Module, NotFoundException, Param, ParseUUIDPipe, Post,
  UploadedFiles, UseInterceptors,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Actor, canPage, log, requireField, requirePage, type User } from './access';
import { approvalPage } from './role-policy';
import { approvalView, caseSelect, decideCase, directDecision, lockArea, startCase } from './approvals';
import { designArea, optionalDesignText } from './design-scope';
import { Database, DatabaseModule } from './database.module';
import { fields, validCode } from './record-input';
import { materialKey } from './materials.module';
import { downloadFile, type DesignUpload } from './design-files';
import { evidenceOf, SiteEvidenceUpload, siteForm, withSiteEvidence } from './site-evidence';
import { isStockApprovalKind, stockApprovalKinds } from './stock-approval-form';

const batchKinds = ['RECEIPT', 'OTHER_RECEIPT', 'TRANSFER_RECEIPT'];
const notRejectedArrival: Prisma.StockDocumentWhereInput = {
  OR: [{ arrivalOutcome: null }, { arrivalOutcome: 'ACCEPTED' }],
};
const batchQuery = { kind: { in: batchKinds }, ...notRejectedArrival } satisfies Prisma.StockDocumentWhereInput;
const zero = new Prisma.Decimal(0);
const includedDestination = { select: { code: true, name: true, project: { select: { code: true, name: true, deletedAt: true } } } } as const;
const stockView = {
  release: { select: { id: true, title: true, version: true, status: true } },
  component: { select: { code: true, name: true, modelVersionId: true } },
  destinationArea: includedDestination,
} as const;
const planPages = ['materials/purchases', 'procurement/plan'];
const orderPages = ['materials/orders', 'procurement/orders'];
const receiptPages = ['materials/receipts', 'procurement/receipts'];
const batchPages = ['materials/issue', 'materials/count', 'materials/transfer', 'materials/stock', 'materials/trace'];
type Stock = Prisma.StockDocumentGetPayload<{ include: typeof stockView }>;
type QuantityInput = Omit<Prisma.StockDocumentUncheckedCreateInput, 'qty'|'bookQty'> & { qty: Prisma.Decimal; bookQty?: Prisma.Decimal|null };
type Line = { key: string; material: { code: string; name: string; unit: string; specification?: string }; requestedQuantity: string };
type Source = Pick<Prisma.StockDocumentUncheckedCreateInput,'releaseId'|'lineKey'|'materialCode'|'materialName'|'unit'|'specification'>;

function id(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new BadRequestException('请选择有效的关联记录。');
  return value.toLowerCase();
}

function quantity(value: unknown, allowZero = false) {
  if (typeof value !== 'string' || !/^\d{1,12}(?:\.\d{1,6})?$/.test(value)) throw new BadRequestException('数量最多支持 12 位整数和 6 位小数。');
  const result = new Prisma.Decimal(value);
  if (!allowZero && result.isZero()) throw new BadRequestException('数量必须大于零。');
  return result;
}

function sourceOf(record: Source): Source {
  const { releaseId, lineKey, materialCode, materialName, unit, specification } = record;
  return { releaseId, lineKey, materialCode, materialName, unit, specification };
}

async function sum(tx: Prisma.TransactionClient, where: Prisma.StockDocumentWhereInput) {
  const result = await tx.stockDocument.aggregate({ where: { ...where, status: 'APPROVED' }, _sum: { qty: true, bookQty: true } });
  return { quantity: result._sum.qty ?? zero, book: result._sum.bookQty ?? zero };
}

async function batchBalance(tx: Prisma.TransactionClient, parentId: string, base: Prisma.Decimal) {
  const [out, back, counted] = await Promise.all([
    sum(tx, { parentId, kind: { in: ['ISSUE', 'TRANSFER'] } }),
    sum(tx, { parent: { parentId }, kind: 'RETURN' }),
    sum(tx, { parentId, kind: 'COUNT' }),
  ]);
  return base.minus(out.quantity).plus(back.quantity).plus(counted.quantity.minus(counted.book));
}

async function verifyBatchCode(tx: Prisma.TransactionClient, areaId: string, batchCode: string | null | undefined) {
  const code = validCode(batchCode, '入库批次号');
  const existing = await tx.stockDocument.findFirst({ where: { areaId, batchCode: code, status: 'APPROVED', ...batchQuery }, select: { id: true } });
  if (existing) throw new ConflictException('该区域已有同编号的有效入库批次，请使用新的批次号。');
}

async function checkQuantity(tx: Prisma.TransactionClient, doc: QuantityInput) {
  if (doc.kind === 'CONSUME' && (await tx.material.findUnique({ where: { code: doc.materialCode }, select: { usage: true } }))?.usage === 'TOOL') {
    throw new BadRequestException('周转工具按领用和退回核算，请从原领用单办理退回。');
  }
  if (doc.kind === 'ORDER') {
    if (!doc.draftId) return;
    const draft = await tx.procurementDraft.findUnique({ where: { id: doc.draftId } });
    const line = (draft?.lines as unknown as Line[] | undefined)?.find(({ key }) => key === doc.lineKey);
    const used = (await sum(tx, { draftId: doc.draftId, lineKey: doc.lineKey, kind: 'ORDER' })).quantity;
    if (!line || new Prisma.Decimal(line.requestedQuantity).minus(used).lt(doc.qty)) throw new ConflictException('申请量超过该计划行的剩余可采购量。');
    return;
  }
  if (doc.kind === 'OTHER_RECEIPT') {
    await verifyBatchCode(tx, doc.areaId, doc.batchCode);
    return;
  }
  if (!doc.parentId) throw new ConflictException('请选择已生效的上游单据。');
  const parent = await tx.stockDocument.findFirst({ where: { id: doc.parentId, areaId: doc.areaId, status: 'APPROVED' } });
  if (!parent) throw new ConflictException('上游单据尚未生效。');
  let left: Prisma.Decimal;
  if (doc.kind === 'RECEIPT') {
    if (doc.arrivalOutcome !== 'REJECTED') await verifyBatchCode(tx, doc.areaId, doc.batchCode);
    left = parent.qty.minus((await sum(tx, { parentId: parent.id, kind: 'RECEIPT', ...notRejectedArrival })).quantity);
  } else if (['ISSUE', 'COUNT', 'TRANSFER'].includes(doc.kind)) {
    left = await batchBalance(tx, parent.id, parent.qty);
    if (doc.kind === 'COUNT') {
      if (!doc.bookQty?.equals(left)) throw new ConflictException('该批次账面数量已变化，请按最新数量重新盘点。');
      return;
    }
    if (doc.kind === 'TRANSFER' && doc.destinationAreaId) await verifyBatchCode(tx, doc.destinationAreaId, doc.batchCode);
  } else {
    left = parent.qty.minus((await sum(tx, { parentId: parent.id, kind: { in: ['CONSUME', 'RETURN'] } })).quantity);
  }
  if (left.lt(doc.qty)) throw new ConflictException(doc.kind === 'RECEIPT' ? '到货量超过此采购单的剩余可验收量。' : '可用数量不足，请核对库存或现场剩余。');
}

function recordPages(kind: string) {
  if (kind === 'ORDER') return [...orderPages, ...receiptPages];
  if (batchKinds.includes(kind)) return [...approvalPage(kind), ...batchPages];
  if (kind === 'ISSUE') return [...approvalPage(kind), 'materials/consume', 'materials/return', 'materials/stock', 'materials/trace'];
  return [...approvalPage(kind), 'materials/stock', 'materials/trace'];
}

function summarize(records: Stock[]) {
  const byParent = new Map<string, Stock[]>();
  for (const row of records) {
    if (!row.parentId) continue;
    const children = byParent.get(row.parentId) ?? [];
    children.push(row);
    byParent.set(row.parentId, children);
  }
  const childRows = (id: string) => byParent.get(id) ?? [];
  const total = (rows: Stock[], kinds: string[], status = 'APPROVED') => rows.reduce((acc, row) =>
    row.status === status && kinds.includes(row.kind) && row.arrivalOutcome !== 'REJECTED' ? acc.plus(row.qty) : acc, zero);
  const available: Record<string, { qty: string; pending: string }> = {};
  const balances = records.filter(row => row.status === 'APPROVED' && batchKinds.includes(row.kind) && row.arrivalOutcome !== 'REJECTED').map(receipt => {
    const children = childRows(receipt.id);
    const issues = children.filter(row => row.kind === 'ISSUE' && row.status === 'APPROVED');
    const movements = issues.flatMap(row => childRows(row.id));
    const issued = total(issues, ['ISSUE']);
    const returned = total(movements, ['RETURN']);
    const consumed = total(movements, ['CONSUME']);
    const countDelta = children.filter(row => row.kind === 'COUNT' && row.status === 'APPROVED')
      .reduce((acc, row) => acc.plus(row.qty.minus(row.bookQty ?? zero)), zero);
    const transferred = total(children, ['TRANSFER']);
    const balance = receipt.qty.minus(issued).plus(returned).plus(countDelta).minus(transferred);
    const pending = total(children, ['ISSUE', 'TRANSFER'], 'PENDING');
    available[receipt.id] = { qty: balance.toString(), pending: pending.toString() };
    return { ...receipt, available: balance.toString(), onSite: issued.minus(returned).minus(consumed).toString(),
      consumed: consumed.toString(), countDelta: countDelta.toString(), transferred: transferred.toString() };
  });
  for (const row of records) {
    if (row.status !== 'APPROVED') continue;
    const kinds = row.kind === 'ORDER' ? ['RECEIPT'] : row.kind === 'ISSUE' ? ['CONSUME', 'RETURN'] : [];
    if (!kinds.length) continue;
    const children = childRows(row.id);
    available[row.id] = { qty: row.qty.minus(total(children, kinds)).toString(), pending: total(children, kinds, 'PENDING').toString() };
  }
  return { balances, available };
}

@Controller('stock/:project/areas/:area')
class StockController {
  constructor(private readonly db: Database) {}

  @Get()
  async records(@Actor() user: User, @Param('project') project: string, @Param('area') area: string) {
    const { id: areaId } = await designArea(this.db, project, area);
    const [records, drafts, cases] = await Promise.all([
      this.db.stockDocument.findMany({ where: { areaId }, include: stockView, orderBy: { createdAt: 'desc' } }),
      this.db.procurementDraft.findMany({ where: { deliverableVersion: { areaId, status: 'PUBLISHED' } },
        select: { id: true, serialNo: true, lines: true, deliverableVersion: { select: stockView.release.select } } }),
      this.db.approvalCase.findMany({ where: { areaId, kind: { in: [...stockApprovalKinds] } }, select: caseSelect }),
    ]);
    const sees = (pages: string[]) => canPage(user, 'materials.read', project, area, pages);
    const canOrder = canPage(user, 'materials.write', project, area, orderPages, true);
    const canReceipt = canPage(user, 'materials.write', project, area, ['procurement/other-receipt'], true);
    const canTransfer = canPage(user, 'materials.write', project, area, ['materials/transfer'], true);
    const [releases, catalog, destinationAreas] = await Promise.all([
      canOrder ? this.db.deliverableVersion.findMany({ where: { areaId, status: 'PUBLISHED' }, select: stockView.release.select, orderBy: { title: 'asc' } }) : [],
      canOrder || canReceipt ? this.db.material.findMany({ select: { code: true, name: true, specification: true, unit: true, usage: true }, orderBy: { code: 'asc' } }) : [],
      canTransfer ? this.db.area.findMany({ where: { id: { not: areaId }, project: { deletedAt: null } }, select: includedDestination.select, orderBy: [{ project: { code: 'asc' } }, { code: 'asc' }] }) : [],
    ]);
    const targets = destinationAreas.filter(target => canPage(user, 'materials.write', target.project.code, target.code, ['materials/transfer'], true))
      .map(({ code, name, project: parent }) => ({ code, name, project: { code: parent.code, name: parent.name } }));
    const { balances, available } = summarize(records);
    const visible = records.filter(({ kind }) => sees(recordPages(kind)));
    const accessibleBalances = Object.fromEntries(visible.flatMap(({ id: docId }) => available[docId] ? [[docId, available[docId]]] : []));
    const allocated = new Map<string, { posted: Prisma.Decimal; pending: Prisma.Decimal }>();
    for (const row of records) {
      if (row.kind !== 'ORDER' || !row.draftId || !['PENDING', 'APPROVED'].includes(row.status)) continue;
      const key = row.draftId + ':' + row.lineKey;
      const value = allocated.get(key) ?? { posted: zero, pending: zero };
      const status = row.status === 'APPROVED' ? 'posted' : 'pending';
      value[status] = value[status].plus(row.qty);
      allocated.set(key, value);
    }
    const visibleDrafts = sees([...orderPages, ...planPages]) ? drafts.map(draft => ({
      ...draft, lines: (draft.lines as unknown as Line[]).map(line => {
        const balance = allocated.get(draft.id + ':' + line.key);
        return { ...line, available: new Prisma.Decimal(line.requestedQuantity).minus(balance?.posted ?? zero).toString(),
          pending: (balance?.pending ?? zero).toString() };
      }),
    })) : [];
    const visibleTransfers = new Set(visible.filter(row => row.kind === 'TRANSFER').map(row => row.id));
    const destinationReceipts = visibleTransfers.size ? await this.db.stockDocument.findMany({
      where: { kind: 'TRANSFER_RECEIPT', parentId: { in: [...visibleTransfers] } },
      select: { id: true, parentId: true, serialNo: true, area: includedDestination },
    }) : [];
    const inboundByTransfer = new Map(destinationReceipts.filter(row => canPage(user, 'materials.read', row.area.project.code, row.area.code, batchPages))
      .map(row => [row.parentId, { id: row.id, serialNo: row.serialNo, project: row.area.project.code, area: row.area.code }]));
    return {
      releases, catalog, targets, available: accessibleBalances,
      records: visible.map(row => ({ ...row, inbound: inboundByTransfer.get(row.id) })),
      drafts: visibleDrafts,
      balances: sees(['materials/stock', 'materials/trace']) ? balances : [],
      approvals: cases.filter(({ kind }) => sees(approvalPage(kind))).map(entry => approvalView(entry, user, project, area)),
    };
  }

  @Get(':id/evidence/:key')
  async downloadEvidence(@Actor() user: User, @Param('project') project: string, @Param('area') area: string,
    @Param('id', ParseUUIDPipe) docId: string, @Param('key') key: string) {
    const scope = await designArea(this.db, project, area);
    const doc = await this.db.stockDocument.findFirst({ where: { id: docId, areaId: scope.id, kind: 'RECEIPT' }, select: { evidence: true } });
    if (!doc || !canPage(user, 'materials.read', project, area, receiptPages)) throw new NotFoundException('找不到采购验收附件。');
    const attachment = evidenceOf(doc.evidence).find(item => item.key === key);
    if (!attachment) throw new NotFoundException('找不到采购验收附件。');
    return downloadFile(attachment.key, attachment.name);
  }

  @Post()
  @UseInterceptors(SiteEvidenceUpload)
  async submit(@Actor() user: User, @Param('project') project: string, @Param('area') area: string, @Body() value: unknown,
    @UploadedFiles() attachments?: DesignUpload[]) {
    let body: Record<string, unknown>;
    try { body = siteForm(value); }
    catch { throw new BadRequestException('物料单据表单格式无效。'); }
    if (typeof body.kind !== 'string' || !isStockApprovalKind(body.kind)) throw new BadRequestException('请选择有效的物料单据类型。');
    const kind = body.kind;
    requirePage(user, 'materials.write', project, area, approvalPage(kind));
    requireField(user, 'materials.stockNote', project, area, body.note);
    if (attachments?.length && kind !== 'RECEIPT') throw new BadRequestException('请在采购验收单上传验收附件。');
    const arrivalOutcome = kind === 'RECEIPT' ? body.arrivalOutcome ?? 'ACCEPTED' : null;
    if (arrivalOutcome !== null && arrivalOutcome !== 'ACCEPTED' && arrivalOutcome !== 'REJECTED') throw new BadRequestException('请选择验收是否合格。');
    const number = body.number == null || body.number === '' ? '' : validCode(body.number, '外部单号');
    const qty = quantity(body.qty, kind === 'COUNT');
    const lossQty = body.lossQty == null || body.lossQty === '' ? null : quantity(body.lossQty, true);
    if (lossQty && (kind !== 'CONSUME' || lossQty.gt(qty))) throw new BadRequestException('损耗量只可填写在消耗单上，且不能超过耗用量。');
    const note = optionalDesignText(body.note, '备注', 500);
    const location = optionalDesignText(body.location, '施工位置', 120);
    if (kind === 'CONSUME' && !location) throw new BadRequestException('请填写实际施工位置。');
    const sourceName = kind === 'OTHER_RECEIPT' ? optionalDesignText(body.sourceName, '实际来源', 120) : null;
    const reason = optionalDesignText(body.stockReason, '业务原因', 500);
    if (kind === 'OTHER_RECEIPT' && (!sourceName || !reason)) throw new BadRequestException('请填写其他入库的实际来源和原因。');
    if (kind === 'TRANSFER' && !reason) throw new BadRequestException('请填写调度原因。');
    if (arrivalOutcome === 'REJECTED' && !reason) throw new BadRequestException('请填写验收不合格原因。');
    const scope = { ...await designArea(this.db, project, area), project, area };
    let destinationAreaId: string | null = null;
    if (kind === 'TRANSFER') {
      const targetProject = optionalDesignText(body.destinationProject, '调入项目', 40);
      const targetArea = optionalDesignText(body.destinationArea, '调入区域', 40);
      if (!targetProject || !targetArea) throw new BadRequestException('请选择调入项目及区域。');
      const target = await designArea(this.db, targetProject, targetArea);
      if (target.id === scope.id) throw new BadRequestException('请选择不同的调入区域。');
      requirePage(user, 'materials.write', targetProject, targetArea, ['materials/transfer']);
      destinationAreaId = target.id;
    }
    return withSiteEvidence(attachments, evidence => this.db.$transaction(async tx => {
      for (const areaId of [scope.id, ...(destinationAreaId ? [destinationAreaId] : [])].sort()) await lockArea(tx, areaId);
      let source: Source;
      let draftId: string | undefined;
      let parentId: string | undefined;
      let batchCode: string | null = null;
      let procurementReason: string | null = null;
      let bookQty: Prisma.Decimal | null = null;
      if (kind === 'OTHER_RECEIPT' || kind === 'ORDER' && body.supplemental === true) {
        const material = await tx.material.findUnique({ where: { code: validCode(body.materialCode, '材料编码') } });
        if (!material) throw new BadRequestException('请从基础数据材料库选择物料。');
        let releaseId: string | null = null;
        if (kind === 'ORDER') {
          const release = await tx.deliverableVersion.findFirst({ where: { id: id(body.releaseId), areaId: scope.id, status: 'PUBLISHED' }, select: { id: true } });
          if (!release) throw new BadRequestException('补充采购须选择当前区域的发布版。');
          releaseId = release.id;
          procurementReason = optionalDesignText(body.procurementReason, '补充采购原因', 500);
          if (!procurementReason) throw new BadRequestException('请填写补充采购原因。');
        } else {
          batchCode = validCode(body.batchCode, '实际入库批次号');
        }
        source = { releaseId, lineKey: materialKey(material.code, material.specification, material.unit), materialCode: material.code,
          materialName: material.name, unit: material.unit, specification: material.specification };
      } else if (kind === 'ORDER') {
        const draft = await tx.procurementDraft.findFirst({ where: { id: id(body.sourceId), deliverableVersion: { areaId: scope.id, status: 'PUBLISHED' } } });
        if (!draft) throw new NotFoundException('找不到当前发布版的物料计划。');
        const line = (draft.lines as unknown as Line[]).find(({ key }) => key === body.lineKey);
        if (!line) throw new BadRequestException('请从计划中选择一条材料需求。');
        draftId = draft.id;
        source = { releaseId: draft.deliverableVersionId, lineKey: line.key, materialCode: line.material.code,
          materialName: line.material.name, unit: line.material.unit, specification: line.material.specification };
      } else {
        const parentQuery = kind === 'RECEIPT' ? { kind: 'ORDER' } : ['ISSUE', 'COUNT', 'TRANSFER'].includes(kind) ? batchQuery : { kind: 'ISSUE' };
        const parent = await tx.stockDocument.findFirst({ where: { id: id(body.sourceId), areaId: scope.id, status: 'APPROVED', ...parentQuery } });
        if (!parent) throw new NotFoundException('请选择同区域且已生效的上游记录。');
        parentId = parent.id;
        source = sourceOf(parent);
        batchCode = kind === 'RECEIPT' || kind === 'TRANSFER' && body.batchCode ? validCode(body.batchCode, '入库批次号') : parent.batchCode;
        if (kind === 'COUNT') {
          bookQty = await batchBalance(tx, parent.id, parent.qty);
          if (body.bookQty != null && !bookQty.equals(quantity(body.bookQty, true))) throw new ConflictException('账面数量已经更新，请刷新并核对盘点数据。');
          if (!bookQty.equals(qty) && !reason) throw new BadRequestException('实际数量与账面数量不符时，请填写差异原因。');
        }
      }
      const code = optionalDesignText(body.componentCode, '构件编码', 80);
      if ((code || body.componentId) && !source.releaseId) throw new BadRequestException('此批次无关联发布成果，可用施工位置填写去向。');
      const matches = code && source.releaseId ? await tx.modelComponent.findMany({
        where: { code, modelVersion: { deliverables: { some: { deliverableVersionId: source.releaseId } } } }, select: { id: true }, take: 2,
      }) : [];
      if (code && matches.length !== 1) throw new BadRequestException('构件编码未匹配或重复。');
      const componentId = body.componentId ? id(body.componentId) : matches[0]?.id ?? null;
      if (componentId && !await tx.modelComponent.findFirst({ where: { id: componentId, modelVersion: { deliverables: { some: { deliverableVersionId: source.releaseId! } } } } })) {
        throw new BadRequestException('构件须属于该成果引用的模型版本。');
      }
      const data = { ...source, areaId: scope.id, kind, number, qty, lossQty, procurementReason, draftId, parentId, batchCode, componentId,
        location, note, bookQty, sourceName, destinationAreaId, arrivalOutcome, stockReason: reason, ...(evidence.length ? { evidence } : {}) };
      if (number && await tx.stockDocument.findUnique({ where: { areaId_number: { areaId: scope.id, number } } })) throw new ConflictException('该区域已使用此单据编号。');
      await checkQuantity(tx, data);
      const doc = await tx.stockDocument.create({ data });
      const approval=await startCase(tx, scope, kind, doc.id, doc.materialName + ' · ' + (doc.serialNo ?? doc.number), user, {
        qty: qty.toString(), materialCode: doc.materialCode, unit: doc.unit, arrivalOutcome,
      });
      await log(tx, user, '送审物料单据', doc.id, kind);
      return {...doc,approval:approvalView(approval,user,scope.project,scope.area)};
    }));
  }

  @Post(':id/decision')
  async decide(@Actor() user: User, @Param('project') project: string, @Param('area') area: string,
    @Param('id', ParseUUIDPipe) docId: string, @Body() value: unknown) {
    const scope = { ...await designArea(this.db, project, area), project, area };
    const pending = await this.db.stockDocument.findFirst({ where: { id: docId, areaId: scope.id }, select: { destinationAreaId: true } });
    if (!pending) throw new NotFoundException('此区域没有该单据。');
    return this.db.$transaction(async tx => {
      for (const areaId of [scope.id, ...(pending.destinationAreaId ? [pending.destinationAreaId] : [])].sort()) await lockArea(tx, areaId);
      const doc = await tx.stockDocument.findFirst({ where: { id: docId, areaId: scope.id }, include: { destinationArea: includedDestination } });
      if (!doc) throw new NotFoundException('此区域没有该单据。');
      if (doc.status !== 'PENDING') throw new ConflictException('单据已处理。');
      if (!isStockApprovalKind(doc.kind)) throw new BadRequestException('此库存流水无需审批。');
      const result = await decideCase(tx, scope, doc.kind, doc.id, user, value);
      if (result.status === 'APPROVED') {
        await checkQuantity(tx, { ...sourceOf(doc), ...doc, evidence: undefined });
        if (doc.kind === 'TRANSFER') {
          const destination = doc.destinationArea;
          if (!destination || destination.project.deletedAt || !doc.destinationAreaId) throw new ConflictException('调入区域已不可用。');
          if (!directDecision(result)) requirePage(user, 'materials.read', destination.project.code, destination.code, batchPages, false);
          await tx.stockDocument.create({ data: {
            ...sourceOf(doc), releaseId: null, areaId: doc.destinationAreaId, kind: 'TRANSFER_RECEIPT', number: '', qty: doc.qty, batchCode: doc.batchCode,
            parentId: doc.id, status: 'APPROVED', sourceName: '调度入库', stockReason: doc.stockReason,
          } });
        }
      }
      if (result.status !== 'PENDING') await tx.stockDocument.update({ where: { id: doc.id }, data: { status: result.status } });
      return directDecision(result) ?? result;
    });
  }
}
@Module({ imports: [DatabaseModule], controllers: [StockController] })
export class StockModule {}
