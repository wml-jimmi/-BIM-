import type { SmartArea } from './smart-dashboard';
export type CampusBuilding = { id:string; name:string; areas:SmartArea[] };
export const campusCountKeys = ['due','completed','overdue','issues','pending','materialAlerts'] as const;

export function groupBuildings(areas:SmartArea[]) {
  const groups = new Map<string,CampusBuilding>();
  for (const area of areas) {
    const name = area.building?.trim();
    const key = name ? 'building:' + name : 'unassigned';
    const existing = groups.get(key);
    if (existing) existing.areas.push(area);
    else groups.set(key, {id:key, name:name || '未登记楼栋', areas:[area]});
  }
  return [...groups.values()];
}

export function buildingStats(areas:SmartArea[]) {
  const releaseCount = areas.filter(row => row.releases.length).length;
  const counts = Object.fromEntries(campusCountKeys.map(key => {
    const numbers = areas.flatMap(area => area[key] === null ? [] : [area[key]]);
    return [key, numbers.length ? numbers.reduce((sum, value) => sum + value, 0) : null];
  })) as Record<(typeof campusCountKeys)[number],number|null>;
  return {releaseCount, ...counts, risks:(counts.overdue??0)+(counts.issues??0)+(counts.pending??0)+(counts.materialAlerts??0)};
}

