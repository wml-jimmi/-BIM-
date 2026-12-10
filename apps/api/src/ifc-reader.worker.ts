import { parentPort, workerData } from 'node:worker_threads';
import {
  IFCBUILDINGSTOREY, IFCRELAGGREGATES, IFCRELCONTAINEDINSPATIALSTRUCTURE,
  IFCRELFILLSELEMENT, IFCRELNESTS, IFCRELVOIDSELEMENT, IfcAPI, LogLevel,
} from 'web-ifc';
import type { IfcBounds, IfcFloor, IfcResult } from './ifc-preview';
import { ifcAttributeReader } from './ifc-attributes';

type MeshData = { position: number[]; normal: number[]; indices: number[] };
type Instance = { part: string; geometry: number; matrix: number[]; color: number[] };
type Geometry = { mesh: MeshData; bounds: IfcBounds; scalars: number };
type FloorGroup = IfcFloor & { meshes: Record<number, MeshData>; instances: Instance[]; scalars: number };

const maxFloors = 160;
const largeFile = (workerData as Uint8Array).byteLength > 48 * 1024 * 1024;
const maxElements = largeFile ? 50000 : 10000;
const maxInstances = largeFile ? 120000 : 25000;
const maxScalars = largeFile ? 36000000 : 8000000;
const maxFloorScalars = largeFile ? 6000000 : 2500000;

function label(field: unknown) {
  if (!field || typeof field !== 'object' || !('value' in field) || typeof field.value !== 'string') return null;
  return field.value.trim().replace(/[\u0000-\u001f]/g, ' ').slice(0, 180) || null;
}

function ids(api: IfcAPI, model: number, type: number) {
  const source = api.GetLineIDsWithType(model, type);
  return Array.from({ length: source.size() }, (_, index) => source.get(index));
}

function floorGroup(id: string, name: string, elevation: number | null): FloorGroup {
  return { id, name, elevation, bounds: null, parts: [], instanceCount: 0, meshes: {}, instances: [], scalars: 0 };
}

function spatialGroups(api: IfcAPI, model: number) {
  const floorIds = ids(api, model, IFCBUILDINGSTOREY);
  if (floorIds.length > maxFloors) throw new Error('模型楼层数超过本地预览容量，请按楼栋拆分后再导入。');
  const floors = new Map(floorIds.map((id) => {
    const line = api.GetLine(model, id);
    const height = line?.Elevation?.value;
    return [id, floorGroup(
      'floor-' + id,
      label(line?.Name) ?? label(line?.LongName) ?? '楼层 #' + id,
      typeof height === 'number' && Number.isFinite(height) ? height : null,
    )];
  }));
  const shared = floorGroup('shared', floors.size ? '未分层构件' : '整模构件', null);
  const parent = new Map<number, number>();

  function setParents(children: unknown, enclosing: unknown) {
    const ancestor = handleId(enclosing);
    if (ancestor === undefined) return;
    for (const child of Array.isArray(children) ? children : [children]) {
      const id = handleId(child);
      if (id !== undefined && !parent.has(id)) parent.set(id, ancestor);
    }
  }

  for (const relation of ids(api, model, IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
    const line = api.GetLine(model, relation);
    setParents(line?.RelatedElements, line?.RelatingStructure);
  }
  for (const type of [IFCRELAGGREGATES, IFCRELNESTS]) {
    for (const relation of ids(api, model, type)) {
      const line = api.GetLine(model, relation);
      setParents(line?.RelatedObjects, line?.RelatingObject);
    }
  }
  for (const relation of ids(api, model, IFCRELFILLSELEMENT)) {
    const line = api.GetLine(model, relation);
    setParents(line?.RelatedBuildingElement, line?.RelatingOpeningElement);
  }
  for (const relation of ids(api, model, IFCRELVOIDSELEMENT)) {
    const line = api.GetLine(model, relation);
    setParents(line?.RelatedOpeningElement, line?.RelatingBuildingElement);
  }

  const assigned = new Map<number, FloorGroup>();
  function findFloor(id: number) {
    const seen = new Set<number>();
    let current: number | undefined = id;
    let group: FloorGroup | undefined;
    while (current !== undefined && !seen.has(current)) {
      group = floors.get(current) ?? assigned.get(current);
      if (group) break;
      seen.add(current);
      current = parent.get(current);
    }
    for (const observed of seen) assigned.set(observed, group ?? shared);
    return group ?? shared;
  }
  return { floors, shared, findFloor };
}

function handleId(field: unknown): number | undefined {
  if (field && typeof field === 'object' && 'value' in field && typeof field.value === 'number' && Number.isInteger(field.value)) {
    return field.value;
  }
}

function expand(bounds: IfcBounds, x: number, y: number, z: number) {
  bounds[0] = Math.min(bounds[0], x);
  bounds[1] = Math.min(bounds[1], y);
  bounds[2] = Math.min(bounds[2], z);
  bounds[3] = Math.max(bounds[3], x);
  bounds[4] = Math.max(bounds[4], y);
  bounds[5] = Math.max(bounds[5], z);
}

function emptyBounds(): IfcBounds {
  return [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
}

function readGeometry(api: IfcAPI, model: number, id: number): Geometry | null {
  const geometry = api.GetGeometry(model, id);
  try {
    const vertices = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
    const faces = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize());
    if (!vertices.length || vertices.length % 6 !== 0 || !faces.length || faces.length % 3 !== 0) return null;
    if (vertices.length + faces.length > maxFloorScalars) throw new Error('单个构件几何超过预览容量，请简化源模型。');

    const position: number[] = [];
    const normal: number[] = [];
    const bounds = emptyBounds();
    for (let offset = 0; offset < vertices.length; offset += 6) {
      const x = vertices[offset];
      const y = vertices[offset + 1];
      const z = vertices[offset + 2];
      position.push(x, y, z);
      normal.push(vertices[offset + 3], vertices[offset + 4], vertices[offset + 5]);
      expand(bounds, x, y, z);
    }
    if (!position.every(Number.isFinite) || !normal.every(Number.isFinite) || faces.some((index) => index >= position.length / 3)) {
      throw new Error('IFC 中包含无效几何，请检查源模型后重新导出。');
    }
    return { mesh: { position, normal, indices: Array.from(faces) }, bounds, scalars: vertices.length + faces.length };
  } finally {
    geometry.delete();
  }
}

function includePlacement(floor: FloorGroup, bounds: IfcBounds, m: number[]) {
  const combined = floor.bounds ?? emptyBounds();
  for (const x of [bounds[0], bounds[3]]) {
    for (const y of [bounds[1], bounds[4]]) {
      for (const z of [bounds[2], bounds[5]]) {
        expand(combined, m[0]*x + m[4]*y + m[8]*z + m[12], m[1]*x + m[5]*y + m[9]*z + m[13], m[2]*x + m[6]*y + m[10]*z + m[14]);
      }
    }
  }
  if (!combined.every(Number.isFinite)) throw new Error('IFC 中包含无法显示的构件坐标。');
  floor.bounds = combined;
}

async function parse(bytes: Uint8Array): Promise<IfcResult> {
  const api = new IfcAPI();
  await api.Init();
  api.SetLogLevel(LogLevel.LOG_LEVEL_OFF);
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true, CIRCLE_SEGMENTS: 12 });
  if (model < 0) throw new Error('无法打开 IFC。请检查文件内容和导出格式。');

  const parts: IfcResult['parts'] = [];
  const geometries = new Map<number, Geometry | null>();
  let elements = 0;
  let instances = 0;
  let scalars = 0;
  try {
    const { floors, shared, findFloor } = spatialGroups(api, model);
    const reader = ifcAttributeReader(api, model);
    const attributes: IfcResult['attributes'] = {};
    const coverage = { parts: 0, withProperties: 0, withMaterials: 0, withQuantities: 0 };
    const outerMeshes: Record<number, MeshData> = {};
    const outerInstances: Instance[] = [];
    const outerParts: string[] = [];
    let outerScalars = 0;
    let outerLimit = false;
    api.StreamAllMeshes(model, (mesh) => {
      const placements = mesh.geometries;
      if (!placements.size()) return;
      if (++elements > maxElements) throw new Error('文件包含超过 ' + maxElements + ' 个可显示构件，请按楼栋拆分后再导入。');

      const group = findFloor(mesh.expressID);
      const code = 'IFC-' + mesh.expressID;
      const line = api.GetLine(model, mesh.expressID);
      const ifcType = line ? api.GetNameFromTypeCode(line.type) || 'IFCPRODUCT' : 'IFCPRODUCT';
      const info = reader.attributes(mesh.expressID);
      const outside = reader.outside(mesh.expressID, info, ifcType);
      let included = false;
      for (let i = 0; i < placements.size(); i += 1) {
        const placement = placements.get(i);
        const matrix = Array.from(placement.flatTransformation);
        if (matrix.length !== 16 || !matrix.every(Number.isFinite)) continue;
        const id = placement.geometryExpressID;
        if (!geometries.has(id)) geometries.set(id, readGeometry(api, model, id));
        const geometry = geometries.get(id);
        if (!geometry) continue;
        if (!group.meshes[id]) {
          scalars += geometry.scalars;
          group.scalars += geometry.scalars;
          if (scalars > maxScalars) throw new Error('整栋模型几何超过本地预览容量，请按楼栋分开导出。');
          if (group.scalars > maxFloorScalars) throw new Error(group.name + '的几何超过单组预览容量，请拆分或简化该部分。');
          group.meshes[id] = geometry.mesh;
        }

        if (++instances > maxInstances) throw new Error('模型部件过多，请按楼栋拆分后再导入。');
        const c = placement.color;
        const shade = [c.x, c.y, c.z, c.w];
        const color = shade.every(Number.isFinite) ? shade.map((value) => Math.min(1, Math.max(0, value))) : [0.58, 0.72, 0.77, 1];
        const instance = { part: code, geometry: id, matrix, color };
        group.instances.push(instance);
        if (outside && !outerLimit) {
          const added = outerMeshes[id] ? 0 : geometry.scalars;
          if (outerScalars + added > 2500000 || outerInstances.length >= 8500) outerLimit = true;
          else {
            outerScalars += added;
            outerMeshes[id] = geometry.mesh;
            outerInstances.push(instance);
          }
        }
        includePlacement(group, geometry.bounds, matrix);
        included = true;
      }
      if (included) {
        parts.push({ code, name: label(line?.Name) ?? ifcType + ' #' + mesh.expressID, ifcGlobalId: label(line?.GlobalId), ifcType });
        group.parts.push(code);
        attributes[code] = info;
        coverage.parts += 1;
        if (info.properties.length) coverage.withProperties += 1;
        if (info.materials.length) coverage.withMaterials += 1;
        if (info.quantities.length) coverage.withQuantities += 1;
        if (outside) outerParts.push(code);
      }
    });
    if (!parts.length) throw new Error('IFC 中没有解析到可显示的实体几何。请确认导出时包含三维几何。');

    const ordered = [...floors.values()].sort((a, b) => {
      const heightA = a.bounds?.[1] ?? a.elevation ?? Infinity;
      const heightB = b.bounds?.[1] ?? b.elevation ?? Infinity;
      return heightA - heightB || a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    });
    if (shared.parts.length) ordered.push(shared);
    return {
      parts, attributes, coverage,
      exterior: outerLimit || !outerInstances.length ? null : JSON.stringify({ meshes: outerMeshes, instances: outerInstances }),
      exteriorParts: outerLimit ? [] : outerParts,
      floors: ordered.map(({ meshes, instances, scalars: _scalars, ...floor }) => ({
        ...floor, instanceCount: instances.length, preview: instances.length ? JSON.stringify({ meshes, instances }) : null,
      })),
    };
  } finally {
    api.CloseModel(model);
  }
}

parse(workerData as Uint8Array)
  .then((result) => parentPort?.postMessage({ result }))
  .catch((error: unknown) => parentPort?.postMessage({ message: error instanceof Error ? error.message : 'IFC 解析失败。' }));

