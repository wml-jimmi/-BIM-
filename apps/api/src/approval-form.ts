import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { canField, log, type User } from './access';
import { formFields, type NodeFields } from './approval-definition';
import { optionalDesignText } from './design-scope';
import { designTakeoffCoverage } from './design-takeoff';
import { isStockApprovalKind, stockApprovalDocument } from './stock-approval-form';
import { fields, validName } from './record-input';
import { evidenceOf } from './site-evidence';

type Scope = { id: string; project: string; area: string };
type Subject = { id: string; kind: string; subjectId: string };
const releaseLabel = (value: { title: string; version: number }) => value.title + ' · V' + value.version;
const docPath = (resource: string, scope: Scope) =>
  resource + '/' + encodeURIComponent(scope.project) + '/areas/' + encodeURIComponent(scope.area);
function designAttachments(value:unknown,base:string) {
  return Array.isArray(value) ? value.map(({key,name})=>({label:String(name),href:'/api/v1/'+base+encodeURIComponent(String(key))})) : [];
}
type ModelLabel = {modelVersion:{name:string;modelCode:string;version:number}};
function modelNames(rows:ModelLabel[]) {
  return rows.map(({modelVersion:model})=>model.name+' · '+model.modelCode+' V'+model.version).join('、');
}
function takeoffText(release:Parameters<typeof designTakeoffCoverage>[0]) {
  const {confirmed,linked}=designTakeoffCoverage(release);
  return '确认 '+confirmed+'/'+linked+' 个模型';
}
function drawingFile(value: {drawingKey:string|null; drawingName:string|null} | null) {
  return value?.drawingKey && value.drawingName ? [{key:value.drawingKey,name:value.drawingName}] : [];
}
function readableEvidence(value: unknown, scope: Scope, id: string) {
  const base = '/api/v1/' + docPath('site',scope) + '/evidence/activity/' + id + '/';
  return Array.isArray(value) ? value.map(({ key, name }) => ({ label: String(name), href: base + encodeURIComponent(String(key)) })) : [];
}

export async function approvalDocument(db: Prisma.TransactionClient, item: Subject, scope: Scope) {
  if (item.kind === 'DESIGN') {
    const row = await db.deliverableVersion.findFirst({
      where: { id: item.subjectId, areaId: scope.id },
      select: { taskId: true, title: true, version: true, drawingName: true, drawingKey:true, attachments:true,bimTakeoff:true,_count:{select:{models:true}},
        task: { select: { title: true } },
        events: { where: { action: 'SUBMITTED' }, select: { note: true }, take: 1 },
        models: { select: { modelVersion: { select:{ name:true, modelCode:true, version:true } } } } },
    });
    if (!row?.taskId) throw new NotFoundException('找不到送审成果。');
    const base = docPath('design',scope);
    return { path: base+'/tasks/'+row.taskId+'/submissions/'+item.subjectId+'/decision', downloads:{
      drawing:drawingFile(row), evidence:evidenceOf(row.attachments),
    }, values: {
      task: row.task?.title, title: row.title, version: 'V'+row.version,
      note: row.events[0]?.note,
      models:modelNames(row.models),takeoff:takeoffText(row),
      evidence:designAttachments(row.attachments,base+'/submissions/'+item.subjectId+'/attachments/'),
      drawing: row.drawingName ? [{label:row.drawingName, href:'/api/v1/'+base+'/submissions/'+item.subjectId+'/drawing'}] : [],
    } };
  }
  if (item.kind === 'PUBLISH') {
    const models={select:{modelVersion:{select:{name:true,modelCode:true,version:true}}}} as const;
    const row=await db.releaseRequest.findFirst({where:{id:item.subjectId,areaId:scope.id},select:{
      title:true,note:true,attachments:true,priorRelease:{select:{id:true,title:true,version:true,models,drawingName:true,drawingKey:true,bimTakeoff:true,_count:{select:{models:true}}}},
      submission:{select:{id:true,title:true,version:true,drawingName:true,drawingKey:true,models,bimTakeoff:true,_count:{select:{models:true}}}},
    }});
    if (!row) throw new NotFoundException('找不到发布申请。');
    const base=docPath('design',scope);
    return {path:base+'/release-requests/'+item.subjectId+'/decision',downloads:{
      drawing:drawingFile(row.submission), priorDrawing:drawingFile(row.priorRelease), evidence:evidenceOf(row.attachments),
    },values:{
      title:row.title,note:row.note,release:releaseLabel(row.submission),
      priorRelease:row.priorRelease?releaseLabel(row.priorRelease):null,
      models:modelNames(row.submission.models),priorModels:row.priorRelease?modelNames(row.priorRelease.models):null,takeoff:takeoffText(row.submission),
      drawing:row.submission.drawingName?[{label:row.submission.drawingName,href:'/api/v1/'+base+'/submissions/'+row.submission.id+'/drawing'}]:[],
      priorDrawing:row.priorRelease?.drawingName?[{label:row.priorRelease.drawingName,href:'/api/v1/'+base+'/submissions/'+row.priorRelease.id+'/drawing'}]:[],
      priorTakeoff:row.priorRelease?takeoffText(row.priorRelease):null,
      evidence:designAttachments(row.attachments,base+'/release-requests/'+item.subjectId+'/attachments/'),
    }};
  }
  if (isStockApprovalKind(item.kind)) return stockApprovalDocument(db,item,scope);
  const row = await db.siteActivity.findFirst({ where:{id:item.subjectId,kind:item.kind,release:{areaId:scope.id}},
    select:{source:true,data:true,evidence:true,release:{select:{title:true,version:true}},issue:{select:{description:true}}} });
  if (!row) throw new NotFoundException('找不到施工单据。');
  const info = fields(row.data);
  return { path:docPath('site-activity',scope)+'/'+item.subjectId+'/decision', downloads:{evidence:evidenceOf(row.evidence)}, values:{
    release:releaseLabel(row.release), evidence:readableEvidence(row.evidence,scope,item.subjectId),
    source:row.source, description:row.issue?.description, percent:info.percent, note:info.note,
    workStep:info.workStep,workDate:info.workDate,workQuantity:info.workQuantity,workUnit:info.workUnit,
    detail:info.detail, resolution:info.resolution,date:info.date,completed:info.completed,factors:info.factors,
    steps:Array.isArray(info.steps) ? info.steps.map(item=>{const row=fields(item); return '第 '+row.day+' 日 '+row.name;}).join('\n') : null,
  } };
}

export function formAccess(kind: string, modes: NodeFields | undefined, user: User, scope: Scope, editing: boolean, direct = false) {
  return (formFields[kind] ?? []).flatMap(field => {
    const mode = modes?.[field.key] ?? 'read';
    if (mode === 'hidden' || (!direct && field.scope && !canField(user,field.scope,scope.project,scope.area))) return [];
    const editable = editing && mode === 'edit' && field.edit && (direct || !field.scope || canField(user,field.scope,scope.project,scope.area,true));
    return [{ ...field, mode: editable ? 'edit' : 'read' }];
  });
}

export async function applyApprovalEdits(tx: Prisma.TransactionClient, item: Subject, user: User, scope: Scope, modes: NodeFields | undefined, raw: unknown, direct = false) {
  const entries = Object.entries(fields(raw));
  if (!entries.length) return;
  const access = formAccess(item.kind,modes,user,scope,true,direct);
  const patch: Record<string,string|number|null> = {};
  for (const [key,value] of entries) {
    const field = access.find(row => row.key === key && row.mode === 'edit');
    if (!field) throw new ForbiddenException('当前节点不能编辑字段「'+key+'」。');
    if (field.edit === 'percent') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) throw new BadRequestException('进度应为 0 到 100 的整数。');
      patch[key] = value;
    } else if (key === 'title') {
      patch[key] = validName(value, field.label);
    } else {
      const limit = key === 'location' ? 120 : item.kind === 'PROGRESS' ? 400 : key === 'note' ? 500 : 800;
      const text = optionalDesignText(value,field.label,limit);
      if (!text && (key === 'resolution' || key === 'detail' && item.kind === 'CLASH' || key === 'location' && item.kind === 'CONSUME')) {
        throw new BadRequestException(field.label+'需填写。');
      }
      patch[key] = text;
    }
  }
  if (item.kind === 'DESIGN') {
    await tx.deliverableVersion.update({where:{id:item.subjectId},data:{title:String(patch.title)}});
    await tx.approvalCase.update({where:{id:item.id},data:{title:String(patch.title)}});
  } else if (item.kind==='PUBLISH') {
    await tx.releaseRequest.update({where:{id:item.subjectId},data:{title:String(patch.title)}});
    await tx.approvalCase.update({where:{id:item.id},data:{title:String(patch.title)}});
  } else if (isStockApprovalKind(item.kind)) {
    await tx.stockDocument.update({where:{id:item.subjectId},data:patch});
  } else {
    const row = await tx.siteActivity.findUniqueOrThrow({where:{id:item.subjectId},select:{data:true}});
    const current=fields(row.data);
    if(item.kind==='PROGRESS' && current.workQuantity!==undefined && patch.percent!==undefined) {
      throw new ForbiddenException('工程量报量按原数量复核，请通过或退回。');
    }
    await tx.siteActivity.update({where:{id:item.subjectId},data:{data:{...current,...patch} as Prisma.InputJsonObject}});
  }
  await log(tx,user,'审批编辑字段',item.id,Object.keys(patch).join('、'));
}
