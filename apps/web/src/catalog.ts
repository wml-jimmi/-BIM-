export const catalogKinds = {
  materials: { title: '材料库', item: '材料', description: '统一维护材料编码、名称、计量单位和规格。构件类型可以从材料库选择引用。' },
  standards: { title: '规范库', item: '规范', description: '同一规范编号可以登记多个版本。构件类型引用具体版本。' },
  components: { title: '构件类型库', item: '构件类型', description: '记录可复用的构件类型，并选择适用的材料和规范版本。' },
} as const;

export const materialUsages:Record<string,string> = {INSTALLED:'工程主材',CONSUMABLE:'施工耗材',TOOL:'周转工具',UNCLASSIFIED:'待分类'};
export type CatalogKind = keyof typeof catalogKinds;
export type MaterialReference = { id: string; name: string; code: string; unit: string };
export type StandardReference = { id: string; name: string; code: string; revision: string };
export type CatalogRecord = { id: string; code: string; name: string; category?: string | null; usage?:string; unit?: string; specification?: string | null; revision?: string; notes?: string | null; _count?: { batches: number }; materials?: MaterialReference[]; standards?: StandardReference[] };
