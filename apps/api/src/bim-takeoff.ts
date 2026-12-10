import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { IfcAttributes } from './ifc-attributes';
import { fields, validCode } from './record-input';

export const mappedType = {
  code: true, name: true,
  materials: { select: { code: true, name: true, unit: true, specification: true }, orderBy: { code: 'asc' } },
  standards: { select: { code: true, name: true, revision: true }, orderBy: [{ code: 'asc' }, { revision: 'asc' }] },
} satisfies Prisma.ComponentTypeSelect;

const quantities = {
  '件': ['count', 1], '个': ['count', 1], '樘': ['count', 1], 'pcs': ['count', 1], 'ea': ['count', 1],
  m: ['length', 1], mm: ['length', 0.001], cm: ['length', 0.01], 米: ['length', 1],
  'm²': ['area', 1], 'mm²': ['area', 0.000001], 'cm²': ['area', 0.0001], '平方米': ['area', 1],
  'm³': ['volume', 1], 'mm³': ['volume', 0.000000001], 'cm³': ['volume', 0.000001], '立方米': ['volume', 1],
  kg: ['weight', 1], g: ['weight', 0.001], t: ['weight', 1000], 公斤: ['weight', 1],
} as const;
type Unit = keyof typeof quantities;

function lookup(unit: string | null) {
  if (!unit) return undefined;
  const key = unit.trim().toLowerCase().replace(/m(?:\^)?2$/, 'm²').replace(/m(?:\^)?3$/, 'm³');
  return Object.hasOwn(quantities, key) ? quantities[key as Unit] : undefined;
}

export type BimRule = { typeCode: string; materialCode: string; quantityKey: string };
export function readRules(value: unknown): BimRule[] {
  const raw = fields(value).rules;
  if (!Array.isArray(raw) || !raw.length || raw.length > 30) throw new BadRequestException('请设置 1–30 条材料试算规则。');
  const used = new Set<string>();
  return raw.map((item) => {
    const body = fields(item);
    const typeCode = validCode(body.typeCode, '构件类型编码');
    const materialCode = validCode(body.materialCode, '材料编码');
    const quantityKey = body.quantityKey;
    if (typeof quantityKey !== 'string' || !quantityKey.length || quantityKey.length > 500) {
      throw new BadRequestException('请选择工程量字段。');
    }
    const id = typeCode + ':' + materialCode;
    if (used.has(id)) throw new BadRequestException('同一构件类型和材料只能设置一条工程量规则。');
    used.add(id);
    return { typeCode, materialCode, quantityKey };
  });
}

type MappedPart = {
  code: string; name: string; ifcGlobalId: string | null;
  componentType: Prisma.ComponentTypeGetPayload<{ select: typeof mappedType }> | null;
};

export function estimate(rules: BimRule[], components: MappedPart[], attributes: Record<string, IfcAttributes>) {
  const rows = rules.map((rule) => {
    const parts = components.filter(({ componentType }) => componentType?.code === rule.typeCode);
    const type = parts[0]?.componentType;
    const material = type?.materials.find(({ code }) => code === rule.materialCode);
    if (!type || !material) throw new BadRequestException('没有构件关联到该构件类型和材料。请检查规则。');
    const outputUnit = lookup(material.unit);
    const details = parts.map(({ code, name, ifcGlobalId }) => {
      const field = attributes[code]?.quantities.find(({ key }) => key === rule.quantityKey);
      const input = rule.quantityKey === 'count'
        ? { value: 1, unit: '件', group: '平台', name: '每个已关联构件计 1 件', source: '计件', method: null }
        : field ?? null;
      const unit = input && lookup(input.unit);
      let amount: number | null = null;
      let problem: string | null = null;
      if (!input) problem = '构件缺少所选 IFC 工程量';
      else if (!unit || !outputUnit || unit[0] !== outputUnit[0]) problem = '单位缺失、未支持或计量维度不一致';
      else if (input.value < 0) problem = '工程量为负数，请核对原件';
      else {
        const converted = input.value * unit[1] / outputUnit[1];
        if (Number.isFinite(converted)) amount = converted;
        else problem = '工程量超出可计算范围';
      }
      return { code, name, ifcGlobalId, input, amount, problem };
    });
    const count = details.filter(({ amount }) => amount !== null).length;
    const total = count ? details.reduce((sum, { amount }) => sum + (amount ?? 0), 0) : null;
    return { rule, type: { code: type.code, name: type.name }, material, standards: type.standards, count, total, details };
  });
  const unmapped = components.filter(({ componentType }) => !componentType).length;
  const selectedTypes = new Set(rules.map(({ typeCode }) => typeCode));
  const excludedMapped = components.filter(({ componentType }) => componentType && !selectedTypes.has(componentType.code)).length;
  const issues = rows.flatMap(({ details }) => details).filter(({ problem }) => problem).length;
  const result = { rows, unmapped, excludedMapped, issues };
  const fingerprint = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  return { ...result, fingerprint };
}

