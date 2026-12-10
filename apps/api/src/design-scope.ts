import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Database } from './database.module';

export async function designArea(database: Database, projectCode: string, areaCode: string) {
  const area = await database.area.findFirst({
    where: { code: areaCode, project: { code: projectCode, deletedAt: null } },
    select: { id: true, projectId: true },
  });
  if (!area) throw new NotFoundException('该项目中找不到此区域。');
  return area;
}

export function optionalDesignText(value: unknown, label: string, limit: number) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > limit || /\u0000/.test(value)) {
    throw new BadRequestException(label + '应为不超过 ' + limit + ' 个字符的文本。');
  }
  return value.trim() || null;
}
