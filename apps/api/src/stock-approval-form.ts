import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { evidenceOf } from './site-evidence';

export const stockApprovalKinds = ['ORDER', 'RECEIPT', 'OTHER_RECEIPT', 'ISSUE', 'CONSUME', 'RETURN', 'COUNT', 'TRANSFER'] as const;
export function isStockApprovalKind(kind: string): kind is typeof stockApprovalKinds[number] {
  return stockApprovalKinds.some(value => value === kind);
}

export async function stockApprovalDocument(db: Prisma.TransactionClient, item: { subjectId: string; kind: string }, scope: { id: string; project: string; area: string }) {
  const row = await db.stockDocument.findFirst({ where: { id: item.subjectId, areaId: scope.id, kind: item.kind },
    include: { release: { select: { title: true, version: true } }, destinationArea: { select: { name: true, project: { select: { name: true } } } } },
  });
  if (!row) throw new NotFoundException('找不到物料单据。');
  const base = 'stock/' + encodeURIComponent(scope.project) + '/areas/' + encodeURIComponent(scope.area) + '/' + item.subjectId;
  return { path: base + '/decision', downloads:{evidence:evidenceOf(row.evidence)}, values: {
    release: row.release ? row.release.title + ' · V' + row.release.version : '独立库存',
    material: [row.materialName, row.materialCode, row.specification, row.unit].filter(Boolean).join(' · '),
    qty: row.qty.toString() + ' ' + row.unit, batch: row.batchCode, location: row.location, note: row.note,
    lossQty: row.lossQty?.toString(), reason: row.procurementReason ?? row.stockReason,
    sourceName: row.sourceName,
    outcome: row.kind === 'RECEIPT' ? row.arrivalOutcome === 'REJECTED' ? '验收不合格' : '验收合格' : null,
    evidence: evidenceOf(row.evidence).map(file => ({ label: file.name, href: '/api/v1/' + base + '/evidence/' + encodeURIComponent(file.key) })),
    bookQty: row.bookQty == null ? null : row.bookQty.toString() + ' ' + row.unit,
    difference: row.bookQty == null ? null : row.qty.minus(row.bookQty).toString() + ' ' + row.unit,
    destination: row.destinationArea ? row.destinationArea.project.name + ' / ' + row.destinationArea.name : null,
  } };
}
