import type { IfcAttributes } from './ifc-attributes';

export type IfcBounds = [number, number, number, number, number, number];

export type IfcFloor = {
  id: string;
  name: string;
  elevation: number | null;
  bounds: IfcBounds | null;
  parts: string[];
  instanceCount: number;
};

export type IfcCoverage = { parts: number; withProperties: number; withMaterials: number; withQuantities: number };

export type IfcResult = {
  parts: { code: string; name: string; ifcGlobalId: string | null; ifcType: string }[];
  floors: (IfcFloor & { preview: string | null })[];
  exterior: string | null;
  exteriorParts: string[];
  attributes: Record<string, IfcAttributes>;
  coverage: IfcCoverage;
};

export type IfcIndex = {
  mode: 'floors'; floors: IfcFloor[]; exteriorParts?: string[]; coverage?: IfcCoverage;
};
export type IfcStoredIndex = Omit<IfcIndex, 'floors'> & {
  floors: (IfcFloor & { fileKey: string | null })[];
  exteriorKey?: string | null;
  attributesKey?: string;
};

