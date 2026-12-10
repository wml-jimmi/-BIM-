export type CameraPreset = { kind:'section'|'interior'; floor:Bounds; request:number };

export type Bounds = [number, number, number, number, number, number];

export type Floor = {
  id: string;
  name: string;
  elevation: number | null;
  bounds: Bounds | null;
  parts: string[];
  instanceCount: number;
};

export type PreviewIndex = {
  mode: 'floors'; floors: Floor[]; exteriorParts?: string[];
  coverage?: { parts: number; withProperties: number; withMaterials: number; withQuantities: number };
} | { mode: 'legacy' };

export type CameraView = {
  orientation: 'iso' | 'top' | 'front' | 'side';
  position: [number, number, number]; target: [number, number, number]; zoom: number; radius: number;
  axis: '' | 'X' | 'Y' | 'Z'; percent: number; reversed: boolean;
};

export function parseCamera(raw: string | undefined): CameraView | undefined {
  if (!raw || raw.length > 650) return;
  try {
    const row = JSON.parse(raw) as Partial<CameraView> | null;
    const vector = (item: unknown) => Array.isArray(item) && item.length === 3
      && item.every((v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e8);
    if (row && ['iso', 'top', 'front', 'side'].includes(row.orientation ?? '') &&
      vector(row.position) && vector(row.target) && ['', 'X', 'Y', 'Z'].includes(row.axis ?? 'invalid') &&
      typeof row.zoom === 'number' && row.zoom >= 0.0001 && row.zoom <= 10000 &&
      typeof row.radius === 'number' && row.radius > 0 && row.radius <= 1e8 &&
      typeof row.percent === 'number' && row.percent >= 0 && row.percent <= 100 && typeof row.reversed === 'boolean') {
      return row as CameraView;
    }
  } catch {
    return;
  }
}

export type MeshPreview = {
  meshes: Record<number, { position: number[]; normal: number[]; indices: number[] }>;
  instances: { part: string; geometry: number; matrix: number[]; color: [number, number, number, number] }[];
};

