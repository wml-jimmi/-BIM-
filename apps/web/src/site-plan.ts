import type { DashboardModel } from './construction-dashboard';
export type PlanPoint=[number,number];
export type PlanBinding={area:string;modelCode:string};
export type PlanBuilding={
  id:string;label:string;outline:PlanPoint[];center:PlanPoint;bindings:PlanBinding[];bound:boolean;
  published:{area:string;release:string;model:string;preview:boolean}[];
  previewState?:'ready'|'processing'|'failed'|'received'|'bound';
};
export type SitePlan={
  title:string;reference:string;viewBox:[number,number,number,number];boundary:PlanPoint[];
  roads:{points:PlanPoint[];label?:string}[];entrances:{point:PlanPoint;label:string}[];buildings:PlanBuilding[];
};
export type SitePlanResponse={plan:SitePlan|null;mayEdit?:boolean};
export type PreviewModel=DashboardModel&{processing:string;current:boolean;historical:boolean;message?:string};
export type BindingOption=PlanBinding&{name:string;areaName:string};
export const planResource=(project:string)=>'smart-dashboard/'+encodeURIComponent(project)+'/site-plan';
export const previewResource=(project:string,area:string)=>'smart-dashboard/'+encodeURIComponent(project)+'/areas/'+encodeURIComponent(area)+'/preview-models';
export const previewStatus=(model:PreviewModel)=>model.current?'现行发布':model.historical?'历史发布':model.hasPreview?'可预览 · 未发布':
  model.processing==='FAILED'?'预览失败':model.processing==='CONVERTING'?'预览处理中':model.processing==='RECEIVED'?'待转换':'暂无预览';

