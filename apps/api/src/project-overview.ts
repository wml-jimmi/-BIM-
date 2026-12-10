import { canPage, type User } from './access';
import { Database } from './database.module';

type ScopeArea = { code: string; id: string; name: string };
export async function projectOverview(db: Database, user: User, project: string, areas: ScopeArea[]) {
  function allowed(perm: string, pages: string[]) {
    return areas.filter(area => canPage(user,perm,project,area.code,pages)).map(({id})=>id);
  }
  const siteIds = allowed('site.read',['construction/issues','construction/records']);
  const mobileIds = allowed('field.read',['mobile/feedback','mobile/submit','mobile/records']);
  const progressIds = [...new Set([
    ...allowed('site.read',['construction/progress','construction/sync','construction/records']),
    ...allowed('field.read',['mobile/progress']),
  ])];
  const stockIds = allowed('materials.read',['materials/stock','materials/trace','materials/receipts','procurement/receipts','procurement/other-receipt','materials/records']);
  const [issues, progress, stock, unfinished, failed] = await Promise.all([
    siteIds.length || mobileIds.length ? db.siteIssue.groupBy({
      by: ['status'],
      where: { OR: [{ deliverable: { areaId: { in: siteIds } } },
        { deliverable: { areaId: { in: mobileIds } }, source: 'MOBILE', submittedBy: user.id }] },
      _count: { _all: true },
    }) : [],
    progressIds.length ? db.siteProgress.findFirst({
      where: { deliverable: { areaId: { in: progressIds }, status: 'PUBLISHED' } },
      orderBy: { updatedAt: 'desc' },
      select: { percent: true, updatedAt: true, deliverable: { select: { title: true, version: true, area: { select: { code: true, name: true } } } } },
    }) : null,
    stockIds.length ? db.stockDocument.findMany({
      where: { areaId: { in: stockIds }, kind: {in:['RECEIPT','OTHER_RECEIPT','TRANSFER_RECEIPT']}, status: 'APPROVED', OR:[{arrivalOutcome:null},{arrivalOutcome:'ACCEPTED'}] },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { id: true, batchCode: true, materialName: true, unit: true, qty: true, area: { select: { code: true, name: true } } },
    }) : [],
    siteIds.length ? db.siteIssue.findMany({where:{deliverable:{areaId:{in:siteIds}},status:{in:['OPEN','IN_PROGRESS','VERIFYING']}},
      select:{id:true,serialNo:true,title:true,status:true,deliverable:{select:{id:true,area:{select:{code:true}}}}},orderBy:{updatedAt:'desc'},take:20}) : [],
    db.rvtImport.findMany({where:{areaId:{in:allowed('bim.read',['bim/records','bim/convert'])},status:'FAILED'},
      select:{id:true,serialNo:true,sourceName:true,area:{select:{code:true}}},orderBy:{createdAt:'desc'},take:20}),
  ]);
  const counts = { OPEN:0, IN_PROGRESS:0, VERIFYING:0, RESOLVED:0 };
  for (const {status, _count} of issues) counts[status] = _count._all;
  return {
    issues: user.admin || siteIds.length || mobileIds.length ? counts : null,
    progress,
    alerts:[...unfinished.map(row=>({kind:'issue',id:row.id,title:row.title,serialNo:row.serialNo,area:row.deliverable.area.code,release:row.deliverable.id})),
      ...failed.map(row=>({kind:'rvt',id:row.id,title:row.sourceName,serialNo:row.serialNo,area:row.area.code}))],
    batches: stock.map(({ qty, ...batch }) => ({ ...batch, qty: qty.toString() })),
    canSeeStock: Boolean(user.admin || stockIds.length),
  };
}
