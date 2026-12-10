import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { Matrix4, Vector3 } from 'three';
import initializeRhino from 'rhino3dm';

const [source, output] = process.argv.slice(2);
const unitScales = {
  Microns: 0.000001, Millimeters: 0.001, Centimeters: 0.01, Decimeters: 0.1, Meters: 1,
  Dekameters: 10, Hectometers: 100, Kilometers: 1000, Inches: 0.0254, Feet: 0.3048,
  Yards: 0.9144, Miles: 1609.344, Microinches: 0.0000000254, Mils: 0.0000254,
};
const geometryLimit = 36_000_000; // Scalar positions plus triangle indices (144 MB uncompressed).
const identity = new Matrix4();

function extractMesh(mesh) {
  const { position, index } = mesh.toThreejsBuffers(false);
  return position.length && index.length ? { position, index } : undefined;
}

function meshesOf(geometry, rhino) {
  if (geometry instanceof rhino.Mesh) {
    const mesh = extractMesh(geometry);
    return mesh ? [mesh] : [];
  }
  if (!(geometry instanceof rhino.Brep)) return [];
  const faces = geometry.faces();
  const meshes = [];
  try {
    for (let i = 0; i < faces.count; i++) {
      const face = faces.get(i);
      const mesh = face.getMesh(rhino.MeshType.Render);
      try {
        const result = mesh && extractMesh(mesh);
        if (result) meshes.push(result);
      } finally {
        mesh?.delete();
        face.delete();
      }
    }
  } finally {
    faces.delete();
  }
  return meshes;
}

function properties(attributes, type) {
  return {
    id: attributes.id, name: attributes.name, type,
    objectColor: attributes.objectColor, materialIndex: attributes.materialIndex,
    userStrings: Object.fromEntries(attributes.getUserStrings()),
  };
}

async function saveLayer(layer, output) {
  const positions = new Float32Array(layer.positions);
  const indices = new Uint32Array(layer.indices);
  let offset = 0;
  for (const values of layer.xyz) {
    positions.set(values, offset);
    offset += values.length;
  }
  offset = 0;
  for (const values of layer.triangles) {
    indices.set(values, offset);
    offset += values.length;
  }
  const header = Buffer.alloc(8);
  header.writeUInt32LE(positions.length, 0);
  header.writeUInt32LE(indices.length, 4);
  const basename = join(output, 'layer-' + layer.id + '.bin');
  await writeFile(basename, [header, Buffer.from(positions.buffer), Buffer.from(indices.buffer)].values());
  await pipeline(createReadStream(basename), createGzip({ level: 3 }), createWriteStream(basename + '.gz'));
  return { id: layer.id, name: layer.name, color: layer.color, visible: layer.visible, spans: layer.spans };
}

async function generate() {
  const rhino = await initializeRhino();
  const model = rhino.File3dm.fromByteArray(await readFile(source));
  if (!model) throw Error('Rhino 无法读取该原件。');
  const units = model.settings().modelUnitSystem;
  const unit = Object.keys(unitScales).find(key => rhino.UnitSystem[key] === units);
  if (!unit) throw Error('模型没有受支持的长度单位。请在 Rhino 中设置单位后重新导出。');
  const scale = unitScales[unit];
  const objects = model.objects();
  const bounds = objects.getBoundingBox();
  const origin = bounds.min.map((value, axis) => (value + bounds.max[axis]) * scale / 2);
  if (!bounds.isValid || origin.some(value => !Number.isFinite(value))) throw Error('未找到有边界的三维几何。');
  bounds.delete();
  const layers = new Map();
  const layerTable = model.layers();
  for (let i = 0; i < layerTable.count; i++) {
    const layer = layerTable.get(i);
    layers.set(layer.index, { id: layer.index, name: layer.fullPath, color: layer.color,
      visible: layer.visible, xyz: [], triangles: [], positions: 0, indices: 0, spans: [] });
    layer.delete();
  }
  const definitions = new Map();
  const table = model.instanceDefinitions();
  for (let i = 0; i < table.count; i++) {
    const entry = table.get(i);
    definitions.set(entry.id, entry.getObjectIds());
    entry.delete();
  }
  const members = new Map();
  let unmeshed = 0;
  let parts = 0;
  let used = 0;
  const point = new Vector3();
  function append(mesh, layer, transform) {
    used += mesh.position.length + mesh.index.length;
    if (used > geometryLimit) throw Error('预览几何超过处理容量。请按楼栋或施工范围拆分模型。');
    const positions = new Float32Array(mesh.position.length);
    const start = layer.positions / 3;
    for (let index = 0; index < positions.length; index += 3) {
      point.fromArray(mesh.position, index).applyMatrix4(transform);
      positions[index] = point.x * scale - origin[0];
      positions[index + 1] = point.z * scale - origin[2];
      positions[index + 2] = -(point.y * scale - origin[1]);
    }
    const indices = Uint32Array.from(mesh.index, value => value + start);
    layer.xyz.push(positions);
    layer.triangles.push(indices);
    layer.positions += positions.length;
    layer.indices += indices.length;
  }
  function add(object, transform, selected, depth = 0) {
    if (depth > 12) return 0;
    if (object.reference) {
      const next = new Matrix4().multiplyMatrices(transform, object.transform);
      return (definitions.get(object.reference) ?? []).reduce((total, id) => {
        const member = members.get(id);
        return total + (member ? add(member, next, selected ?? object, depth + 1) : 0);
      }, 0);
    }
    const layer = layers.get(object.layer);
    if (!object.meshes.length || !layer) return 0;
    for (const mesh of object.meshes) append(mesh, layer, transform);
    layer.spans.push({ end: layer.indices / 3, object: selected?.metadata ?? object.metadata,
      member: selected ? object.metadata : undefined });
    return 1;
  }
  function readObject(index, definition) {
    const row = objects.get(index);
    const attributes = row.attributes();
    try {
      if (attributes.isInstanceDefinitionObject !== definition) return;
      const geometry = row.geometry();
      try {
        const type = geometry.constructor.name;
        const metadata = properties(attributes, type);
        const layer = attributes.layerIndex;
        if (geometry instanceof rhino.InstanceReference) {
          const transform = geometry.xform;
          try { return { layer, metadata, reference: geometry.parentIdefId, transform: new Matrix4().fromArray(transform.toFloatArray(false)) }; }
          finally { transform.delete(); }
        }
        const meshes = meshesOf(geometry, rhino);
        if (!meshes.length && (type === 'Brep' || type === 'Mesh')) unmeshed++;
        return { layer, metadata, meshes };
      } finally { geometry.delete(); }
    } finally {
      attributes.delete();
      row.delete();
    }
  }
  for (let index = 0; index < objects.count; index++) {
    const object = readObject(index, true);
    if (object) members.set(object.metadata.id, object);
  }
  for (let index = 0; index < objects.count; index++) {
    const object = readObject(index, false);
    if (object && add(object, identity, undefined)) parts++;
  }
  if (!parts) throw Error('未发现可浏览的网格或渲染网格。请在 Rhino 中生成渲染网格后保存。');
  const result = { unit, origin, objects: objects.count, parts, unmeshed, layers: [] };
  for (const layer of layers.values()) {
    if (layer.indices) result.layers.push(await saveLayer(layer, output));
  }
  const pending = join(output, 'preview.pending');
  await writeFile(pending, JSON.stringify(result));
  await rename(pending, join(output, 'preview.json'));
}

generate().catch(error => {
  console.error('3DM: ' + (error instanceof Error ? error.message.replace(/[\r\n].*$/s, '').slice(0, 180) : '预览读取失败。'));
  process.exitCode = 1;
});

