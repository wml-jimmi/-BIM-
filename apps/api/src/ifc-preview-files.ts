import { BadRequestException, NotFoundException } from '@nestjs/common';
import { downloadFile, readDesignJson, withFile } from './design-files';
import type { IfcFloor, IfcIndex, IfcResult, IfcStoredIndex } from './ifc-preview';

const indexSuffix = '.floors.json';

export function withIfcPreview<T>(result: IfcResult, action: (key: string) => Promise<T>): Promise<T> {
  const stored: IfcStoredIndex['floors'] = [];
  function save(position: number, attributesKey: string, exteriorKey: string | null): Promise<T> {
    const row = result.floors[position];
    if (!row) {
      const index: IfcStoredIndex = {
        mode: 'floors', floors: stored, attributesKey, exteriorKey,
        coverage: result.coverage, exteriorParts: result.exteriorParts,
      };
      return withFile(Buffer.from(JSON.stringify(index)), indexSuffix, action);
    }
    const { preview, ...info } = row;
    function add(fileKey: string | null) {
      stored.push({ ...info, fileKey });
      return save(position + 1, attributesKey, exteriorKey);
    }
    return preview ? withFile(Buffer.from(preview), '.json', add) : add(null);
  }
  return withFile(Buffer.from(JSON.stringify(result.attributes)), '.json', (attributesKey) =>
    result.exterior ? withFile(Buffer.from(result.exterior), '.json', (key) => save(0, attributesKey, key))
      : save(0, attributesKey, null),
  );
}

export function hasFloorPreview(key: string) {
  return key.endsWith(indexSuffix);
}

export async function storedPreview(key: string | null) {
  return key && hasFloorPreview(key) ? readDesignJson<IfcStoredIndex>(key) : null;
}

export async function previewIndex(key: string): Promise<IfcIndex | { mode: 'legacy' }> {
  const data = await storedPreview(key);
  if (!data) return { mode: 'legacy' };
  return {
    mode: 'floors', coverage: data.coverage, exteriorParts: data.exteriorParts,
    floors: data.floors.map(({ fileKey: _fileKey, ...floor }): IfcFloor => floor),
  };
}

export async function previewChunk(key: string, floor?: string, gzipExterior = false) {
  const data = await storedPreview(key);
  if (!data) {
    if (floor) throw new NotFoundException('该模型版本尚未生成楼层预览。');
    return downloadFile(key, 'ifc-preview.json');
  }
  if (floor === 'exterior') {
    if (!data.exteriorKey) throw new NotFoundException('当前模型没有可用的外部几何预览。');
    return downloadFile(data.exteriorKey, 'ifc-exterior.json', gzipExterior);
  }
  const available = data.floors.filter(({ fileKey }) => fileKey);
  const group = floor ? available.find(({ id }) => id === floor) : available.length === 1 ? available[0] : undefined;
  if (group?.fileKey) return downloadFile(group.fileKey, 'ifc-preview.json');
  if (!floor) throw new BadRequestException('此模型分楼层加载，请先读取楼层索引。');
  throw new NotFoundException('该楼层没有可显示的构件。');
}

