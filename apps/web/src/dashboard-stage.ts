export const stageColors={blue:'#4a9af3',cyan:'#4edbe8',mint:'#57dbb4',amber:'#ffc46d',coral:'#fa8c87'};
export type StageActivity = {
  id:string;serialNo?:string;title:string;status:string;kind:string;releaseId:string;createdAt:string;
  data:{workQuantity?:string;workUnit?:string;date?:string;completed?:string};
};
export type StageStock = {
  id:string;serialNo?:string;number:string;kind:string;status:string;qty:string;unit:string;releaseId:string|null;
  materialName:string;materialCode:string;batchCode?:string;arrivalOutcome?:string;
  createdAt?:string;lineKey?:string;componentId?:string|null;
};
export const stockKind:Record<string,string>={
  ORDER:'采购',RECEIPT:'验收',OTHER_RECEIPT:'其他入库',ISSUE:'领用',CONSUME:'消耗',RETURN:'退回',COUNT:'盘点',TRANSFER:'调度',TRANSFER_RECEIPT:'调入',
};
export const reviewStatus:Record<string,string>={PENDING:'待复核',APPROVED:'已生效',RETURNED:'已退回',REJECTED:'未通过',CANCELLED:'已撤回'};
export function stockPage(kind:string) {
  return ({ORDER:'/modules/procurement/orders',RECEIPT:'/modules/procurement/receipts',OTHER_RECEIPT:'/modules/procurement/other-receipt',
    ISSUE:'/modules/materials/issue',CONSUME:'/modules/materials/consume',RETURN:'/modules/materials/return',
    COUNT:'/modules/materials/count',TRANSFER:'/modules/materials/transfer'} as Record<string,string>)[kind]??'/modules/materials/trace';
}
