import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Actor, canField, canPage, type User } from './access';
import { Database } from './database.module';
import { materialKey, quantities } from './materials.module';

const zero = new Prisma.Decimal(0);
const transactionKinds = ['ORDER','RECEIPT','OTHER_RECEIPT','TRANSFER_RECEIPT','ISSUE','CONSUME','RETURN','COUNT','TRANSFER'] as const;
type Totals = Record<typeof transactionKinds[number], Prisma.Decimal>;
type Area = {code: string; name: string};
type Entry = {
  key: string; releaseId: string | null; area: Area; code: string; name: string; unit: string; specification: string | null;
  design: string | null; planned: boolean; totals: Totals; loss: Prisma.Decimal; lossComplete: boolean;
};
function makeEntry(key: string, releaseId: string | null, area: Area, material: {code:string;name:string;unit:string;specification:string|null}, design: string|null, planned: boolean): Entry {
  const totals = Object.fromEntries(transactionKinds.map(kind => [kind, zero])) as Totals;
  return { key,releaseId,area,...material,design,planned,totals,loss:zero,lossComplete:true };
}
const ratio = (amount: Prisma.Decimal, base: Prisma.Decimal) => base.gt(0) ? amount.div(base).times(100).toDecimalPlaces(2).toString() : null;

@Controller('materials-overview/:project')
export class MaterialsOverviewController {
  constructor(private readonly db: Database) {}

  @Get()
  async overview(@Actor() user: User, @Param('project') project: string) {
    const row = await this.db.project.findUnique({where:{code:project,deletedAt:null},select:{areas:{select:{id:true,code:true,name:true},orderBy:{code:'asc'}}}});
    if (!row) throw new NotFoundException('找不到项目。');
    const areas = row.areas.filter(area=>canPage(user,'materials.read',project,area.code,['materials/overview']));
    const lookup = new Map(areas.map(({id,code,name}) => [id,{code,name}]));
    const ids = areas.map(({id})=>id);
    return this.db.$transaction(async tx=>{
      const [releases, movements] = await Promise.all([
        tx.deliverableVersion.findMany({where:{areaId:{in:ids},status:{in:['PUBLISHED','SUPERSEDED']}},
          select:{id:true,areaId:true,code:true,serialNo:true,title:true,version:true,status:true,drawingName:true,bimTakeoff:true,
            _count:{select:{models:true}},models:{select:{modelVersion:{select:{id:true,modelCode:true,name:true,version:true}}}}},
          orderBy:[{areaId:'asc'},{code:'asc'},{version:'desc'}]}),
        tx.stockDocument.groupBy({by:['areaId','releaseId','materialCode','materialName','unit','specification','kind'],
          where:{areaId:{in:ids},status:'APPROVED',kind:{in:[...transactionKinds]},OR:[{arrivalOutcome:null},{arrivalOutcome:'ACCEPTED'}]},
          _sum:{qty:true,bookQty:true,lossQty:true},_count:{_all:true,lossQty:true}}),
      ]);
      const materialRows = new Map<string,Entry>();
      const releaseRows = releases.map(({models,bimTakeoff,_count,drawingName,areaId,...release})=>{
        const area = lookup.get(areaId)!;
        const {coverage,lines} = quantities({bimTakeoff,_count});
        for(const line of lines) {
          const key = release.id+':'+line.key;
          materialRows.set(key,makeEntry(key,release.id,area,line.material,line.designQuantity,true));
        }
        return {...release,area,coverage,drawingName:canField(user,'design.drawing',project,area.code) ? drawingName : undefined,
          models:models.map(({modelVersion})=>modelVersion)};
      });
      for(const group of movements) {
        const material = {code:group.materialCode,name:group.materialName,specification:group.specification,unit:group.unit};
        const key = (group.releaseId ?? group.areaId)+':'+materialKey(material.code,material.specification,material.unit);
        const entry = materialRows.get(key) ?? makeEntry(key,group.releaseId,lookup.get(group.areaId)!,material,null,false);
        const kind = group.kind as keyof Totals;
        const movement = group._sum.qty ?? zero;
        entry.totals[kind] = entry.totals[kind].plus(kind==='COUNT' ? movement.minus(group._sum.bookQty ?? zero) : movement);
        if(kind==='CONSUME') {
          entry.loss=entry.loss.plus(group._sum.lossQty ?? zero);
          entry.lossComplete=entry.lossComplete && group._count.lossQty===group._count._all;
        }
        materialRows.set(key,entry);
      }
      const catalog = await tx.material.findMany({where:{code:{in:[...new Set([...materialRows.values()].map(x=>x.code))]}},select:{code:true,usage:true}});
      const usageFor=new Map(catalog.map(({code,usage})=>[code,usage]));
      const entries = [...materialRows.values()].map(({totals:t,loss,lossComplete,planned,...entry})=>{
        const usage = usageFor.get(entry.code) ?? 'UNCLASSIFIED';
        const netIssued = t.ISSUE.minus(t.RETURN);
        const onSite = netIssued.minus(t.CONSUME);
        const inbound = t.RECEIPT.plus(t.OTHER_RECEIPT).plus(t.TRANSFER_RECEIPT);
        const rate = usage==='TOOL' ? ratio(onSite,inbound.plus(t.COUNT).minus(t.TRANSFER)) : ratio(t.CONSUME,netIssued);
        const alert = t.ORDER.gt(0) && !planned ? 'NO_DESIGN' : t.ORDER.gt(0) && entry.design===null ? 'UNCONFIRMED'
          : entry.design!==null && t.ORDER.gt(entry.design) ? 'OVER_DESIGN' : null;
        return {...entry,usage,alert,purchase:t.ORDER.toString(),received:t.RECEIPT.toString(),otherReceived:t.OTHER_RECEIPT.toString(),
          transferIn:t.TRANSFER_RECEIPT.toString(),transferOut:t.TRANSFER.toString(),countDelta:t.COUNT.toString(),issued:t.ISSUE.toString(),
          consumed:t.CONSUME.toString(),returned:t.RETURN.toString(),warehouse:inbound.plus(t.COUNT).minus(t.TRANSFER).minus(netIssued).toString(),
          onSite:onSite.toString(),rate,loss:t.CONSUME.gt(0) && lossComplete ? loss.toString() : null,
          lossRate:usage!=='TOOL' && lossComplete ? ratio(loss,t.CONSUME) : null,lossPending:t.CONSUME.gt(0) && !lossComplete};
      }).sort((a,b)=>a.code.localeCompare(b.code) || a.area.code.localeCompare(b.area.code) || (a.releaseId ?? '').localeCompare(b.releaseId ?? ''));
      return {areas:[...lookup.values()],releases:releaseRows,entries};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:15000});
  }
}
