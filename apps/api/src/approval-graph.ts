import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { fields, validCode, validName } from './record-input';
import { parseStep, type ApprovalRoute, type Step } from './approval-definition';

export type RouteFacts = { area?:string; hasDrawing?:boolean; qty?:string };
export const stockRouteKinds=['ORDER','RECEIPT','ISSUE','CONSUME','RETURN','OTHER_RECEIPT','COUNT','TRANSFER'];
function leaf(raw:unknown,kind:string,index:number,parallel=false):Step {
  const input=fields(raw);
  if (input.branches!==undefined || input.routes!==undefined) throw new BadRequestException('分支下请选择审批节点。');
  const step=parseStep(input,kind,index);
  if ((parallel || step.sign==='all') && Object.values(step.fields??{}).includes('edit')) {
    throw new BadRequestException('会签和并行节点的表单字段只能只读或隐藏。');
  }
  return step;
}
export function parseGraphNode(raw:unknown,kind:string,index:number):Step {
  const input=fields(raw);
  if(input.branches!==undefined && input.routes!==undefined) throw new BadRequestException('一个节点只能设置一种分支。');
  if(input.branches!==undefined) {
    if(!Array.isArray(input.branches) || input.branches.length<2 || input.branches.length>5) throw new BadRequestException('并行节点需有 2–5 条分支。');
    const branches=input.branches.map(branch=>leaf(branch,kind,index,true));
    return {name:validName(input.name,'并行名称'),role:branches[0].role,branches};
  }
  if(input.routes!==undefined) {
    if(!Array.isArray(input.routes) || input.routes.length<2 || input.routes.length>5) throw new BadRequestException('条件节点需有 2–5 条分支。');
    const routes=input.routes.map(raw=>{
      const source=fields(raw);
      const label=validName(source.label,'分支名称');
      const step=leaf(source.step,kind,index);
      if(source.field==='default')return {label,field:'default',step} as const;
      if(source.field==='area')return {label,field:'area',value:validCode(source.value,'区域编码'),step} as const;
      if(source.field==='hasDrawing' && ['DESIGN','PUBLISH'].includes(kind) && ['true','false'].includes(String(source.value)))
        return {label,field:'hasDrawing',value:String(source.value),step} as const;
      if(source.field==='qty' && stockRouteKinds.includes(kind) && typeof source.value==='string' && /^\d{1,12}(?:\.\d{1,6})?$/.test(source.value))
        return {label,field:'qty',value:source.value,step} as const;
      throw new BadRequestException('条件字段或比较值无效。');
    });
    if(routes.filter(route=>route.field==='default').length!==1 || routes.at(-1)?.field!=='default') {
      throw new BadRequestException('条件节点须以唯一的默认分支兜底。');
    }
    return {name:validName(input.name,'条件名称'),role:routes[0].step.role,routes};
  }
  return leaf(raw,kind,index);
}
export function approvalRoles(step:Step):string[] { return step.direct?[]:step.roles?.length?step.roles:[step.role]; }
export function approvalLeaves(nodes:Step[]):Step[] {
  return nodes.flatMap(node=>node.branches ?? node.routes?.map(route=>route.step) ?? [node]);
}
function matches(route:ApprovalRoute,facts:RouteFacts) {
  switch(route.field) {
    case 'area': return route.value===facts.area;
    case 'hasDrawing': return facts.hasDrawing!==undefined && route.value===String(facts.hasDrawing);
    case 'qty': return facts.qty!==undefined && new Prisma.Decimal(facts.qty).gte(route.value!);
    case 'default': return true;
  }
}
export function resolveWaves(nodes:Step[],facts:RouteFacts):Step[][] {
  return nodes.map((node,index)=>{
    const route=node.routes?.find(option=>matches(option,facts));
    const list=node.branches ?? (route?[route.step]:[node]);
    return list.map(step=>({...step,wave:index,...(node.branches?{gate:node.name}:route?{gate:node.name+' / '+route.label}:{})}));
  });
}
