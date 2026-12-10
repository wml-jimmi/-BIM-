import { BadRequestException } from '@nestjs/common';
export const materialUsage = {
  INSTALLED:'工程主材', CONSUMABLE:'施工耗材', TOOL:'周转工具', UNCLASSIFIED:'待分类',
} as const;
export function parseMaterialUsage(value: unknown) {
  if (value===undefined) return undefined;
  const text = typeof value==='string' ? value.trim() : '';
  if (!text) return 'UNCLASSIFIED';
  const key = Object.entries(materialUsage).find(([key,label])=>key===text.toUpperCase() || label===text)?.[0];
  if (!key) throw new BadRequestException('用途分类请选择工程主材、施工耗材、周转工具或待分类。');
  return key;
}
