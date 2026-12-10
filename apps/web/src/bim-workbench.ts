export type CatalogMaterial = { code: string; name: string; unit: string; specification?: string | null };
export type CatalogType = {
  code: string; name: string; materials: CatalogMaterial[];
  standards: { code: string; name: string; revision: string }[];
};
export type IfcProperty = { group: string; name: string; value: string | number | boolean; unit: string | null; source: string };
export type IfcQuantity = Omit<IfcProperty, 'value'> & { key: string; value: number; kind: string; method: string | null };
export type AttributeResult = {
  indexed: boolean;
  info: { typeName: string | null; properties: IfcProperty[]; quantities: IfcQuantity[]; materials: string[]; external: boolean | null } | null;
  componentType: CatalogType | null;
};
export type TakeoffRule = { typeCode: string; materialCode: string; quantityKey: string };
export type TakeoffResult = {
  fingerprint: string; unmapped: number; excludedMapped: number; issues: number; confirmedAt?: string;
  rows: {
    rule: TakeoffRule; type: Pick<CatalogType, 'code' | 'name'>; material: CatalogMaterial; standards: CatalogType['standards'];
    count: number; total: number | null;
    details: { code: string; name: string; ifcGlobalId: string | null; input: Pick<IfcQuantity, 'group' | 'name' | 'value' | 'unit' | 'source' | 'method'> | null; amount: number | null; problem: string | null }[];
  }[];
};
export type TakeoffOptions = {
  confirmed: TakeoffResult | null;
  types: { type: CatalogType; parts: number; quantities: { key: string; name: string; group: string; count: number }[] }[];
};
export type PublishedTakeoff = { id: string; modelCode: string; name: string; version: number; estimate: TakeoffResult };
export type Comparison = {
  previous: number; current: number; compareAttributes: boolean; ambiguous: number; unchanged: number;
  changes: { status: string; name: string; id: string; part: string | null }[];
} | null;

export function amountText(value: number | null) {
  if (value === null) return '待核对';
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 }).format(value);
}

