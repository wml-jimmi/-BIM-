import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs';
import { canField, type User } from './access';

const designKeys: Record<string,string[]> = { 'design.assignee':['assignee','负责人'], 'design.drawing':['drawingName','drawingKey','图纸附件'] };
const siteKeys = { 'site.description':['description','问题描述'], 'design.drawing':designKeys['design.drawing'],
  'site.evidence':['evidence'], 'site.resolution':['resolution','处理结果'] };
const activityKeys = { ...siteKeys, 'site.progressNote':['note','进度说明'], 'site.reportDetail':['detail','说明'] };
const stockKeys = { 'materials.stockNote':['note','备注'] };

function redact(value: unknown, denied: Set<string>): unknown {
  if (Array.isArray(value)) return value.map(item => redact(item,denied));
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value as Record<string,unknown>).flatMap(([key, item]) => {
    if (denied.has(key)) return [];
    if (key === 'fields' && Array.isArray(item)) return [[key,item.filter(entry => !Array.isArray(entry) || !denied.has(entry[0]))]];
    return [[key,redact(item,denied)]];
  }));
}

@Injectable()
export class FieldPolicyInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const req = context.switchToHttp().getRequest<{ params: Record<string,string>; actor?: User }>();
    if (!req.actor || req.actor.admin) return next.handle();
    const controller = context.getClass().name;
    const { projectCode, project, areaCode, area, module } = req.params;
    const scope = projectCode ?? project;
    if (!scope) return next.handle();
    const fields = controller === 'WorkflowController' || (controller === 'WorkbenchController' && module === 'workflow') ? designKeys
      : controller === 'SiteController' || (controller === 'WorkbenchController' && ['construction','mobile'].includes(module)) ? siteKeys
        : controller === 'SiteActivityController' ? activityKeys : controller === 'StockController' ? stockKeys : {};
    const denied = new Set(Object.entries(fields).flatMap(([key, names]) =>
      canField(req.actor!,key,scope,areaCode ?? area) ? [] : names));
    if (controller === 'WorkbenchController' && module === 'materials' && !canField(req.actor,'materials.stockNote',scope,areaCode ?? area)) {
      return next.handle().pipe(map(value => Array.isArray(value)
        ? value.map(row => row.kind === '采购需求' ? row : redact(row,new Set(['备注']))) : value));
    }
    return denied.size ? next.handle().pipe(map(value => redact(value,denied))) : next.handle();
  }
}
