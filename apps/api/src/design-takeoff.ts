import { fields } from './record-input';

export function designTakeoffCoverage(release:{bimTakeoff:unknown;_count:{models:number}}) {
  const snapshots=Array.isArray(release.bimTakeoff) ? release.bimTakeoff : [];
  const confirmed=snapshots.filter(model=>{
    const estimate=fields(fields(model).estimate);
    return typeof estimate.confirmedAt==='string' && Array.isArray(estimate.rows);
  }).length;
  return {linked:release._count.models,confirmed};
}
