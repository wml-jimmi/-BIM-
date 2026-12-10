import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { Readable } from 'node:stream';

export type CatalogKind = 'materials' | 'standards' | 'components';
export type ImportRow = { line: number; data: unknown };
export const maxCatalogFileBytes = 8 * 1024 * 1024;
export const maxCatalogRows = 2000;

type Column = { field: string; title: string; aliases?: string[] };
const code: Column = { field: 'code', title: '编码', aliases: ['编号', '材料编码', '构件类型编码', '规范编号', '测试材料编码'] };
const name: Column = { field: 'name', title: '名称', aliases: ['材料名称', '构件类型名称', '规范名称', 'IFC 材料原名'] };
const category: Column = { field: 'category', title: '分类', aliases: ['测试分类'] };
const columns: Record<CatalogKind, Column[]> = {
  materials: [code, name, category, { field:'usage', title:'用途分类', aliases:['库存用途'] },
    { field: 'unit', title: '计量单位', aliases: ['单位', '测试单位'] },
    { field: 'specification', title: '规格说明', aliases: ['规格', '原始描述'] }],
  standards: [code, { field: 'revision', title: '版本', aliases: ['规范版本'] }, name, { field: 'notes', title: '适用说明' }],
  components: [code, name, category, { field: 'notes', title: '用途说明' },
    { field: 'materials', title: '关联材料编码', aliases: ['材料编码列表', '关联材料'] },
    { field: 'standards', title: '关联规范编号@版本', aliases: ['关联规范版本'] }],
};
const sheetTitle: Record<CatalogKind, string> = { materials: '材料库', standards: '规范库', components: '构件类型库' };

type FileFormat = 'xlsx' | 'csv' | 'json';
export function catalogFormat(value: string | undefined): FileFormat {
  if (value === 'xlsx' || value === 'csv' || value === 'json') return value;
  throw new BadRequestException('请选择 XLSX、CSV 或 JSON 文件。');
}

function decode(buffer: Buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { return new TextDecoder('gb18030').decode(buffer); }
}

function heading(text: string) { return text.trim().toLocaleLowerCase().replace(/\s+/g, ''); }
function unquoteReference(value: string) { return value.replace(/^'(?=\s*[=+@-])/, ''); }

export async function readCatalogFile(kind: CatalogKind, buffer: Buffer, format: FileFormat): Promise<ImportRow[]> {
  if (format === 'json') {
    let source;
    try { source = JSON.parse(decode(buffer)); }
    catch { throw new BadRequestException('JSON 格式有误，请使用本系统导出的文件或 JSON 数据数组。'); }
    const values = Array.isArray(source) ? source : source?.records;
    if (!Array.isArray(values)) throw new BadRequestException('JSON 中需要包含资料数组。');
    return values.map((data, i) => ({ line: i + 1, data }));
  }
  const workbook = new Workbook();
  let sheet;
  try {
    if (format === 'xlsx') {
      await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
      sheet = workbook.worksheets.find(item => item.name === sheetTitle[kind] && item.state === 'visible')
        ?? workbook.worksheets.find(item => item.state === 'visible');
    } else {
      sheet = await workbook.csv.read(Readable.from([decode(buffer)]), { map: (value: string) => value });
    }
  } catch { throw new BadRequestException('无法读取此表格。请检查文件格式，或参考从系统导出的表头。'); }
  if (!sheet) throw new BadRequestException('表格没有可读取的工作表。');

  const names = new Map(columns[kind].flatMap(col => [col.field, col.title, ...(col.aliases ?? [])]
    .map(alias => [heading(alias), col.field] as const)));
  let header = 0;
  let indices: [number, string][] = [];
  const fields = new Set<string>();
  for (let index = 1; index <= Math.min(12, sheet.rowCount); index++) {
    const candidates: [number, string][] = [];
    sheet.getRow(index).eachCell((cell, col) => {
      const match = names.get(heading(cell.text));
      if (match) candidates.push([col, match]);
    });
    if (!candidates.some(([, field]) => field === 'code')) continue;
    header = index;
    indices = candidates;
    for (const [, field] of indices) {
      if (fields.has(field)) throw new BadRequestException('第 ' + index + ' 行包含重复的资料表头。');
      fields.add(field);
    }
    break;
  }
  if (!header) throw new BadRequestException('找不到编码列。请使用从系统导出的表头。');
  const rows: ImportRow[] = [];
  sheet.eachRow((row, line) => {
    if (line <= header) return;
    const entries = indices.map(([col, field]) => {
      const value = row.getCell(col).text.trim();
      return [field, format === 'csv' ? unquoteReference(value) : value] as const;
    });
    if (entries.some(([, value]) => value)) rows.push({ line, data: Object.fromEntries(entries) });
  });
  return rows;
}

type TransferRecord = {
  code: string; name: string; unit?: string; usage?: string; category?: string | null; specification?: string | null;
  revision?: string; notes?: string | null;
  materials?: { code: string }[]; standards?: { code: string; revision: string }[];
};
function exportCell(record: TransferRecord, field: string) {
  if (field === 'materials') return record.materials?.map(row => row.code).join('；') ?? '';
  if (field === 'standards') {
    const refs = record.standards?.map(({ code, revision }) => ({ code, revision })) ?? [];
    return refs.some(row => /[，,；;]/.test(row.revision))
      ? JSON.stringify(refs) : refs.map(row => row.code + '@' + row.revision).join('；');
  }
  return record[field as keyof Omit<TransferRecord, 'materials' | 'standards'>] ?? '';
}

function csvCell(text: string) {
  const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export async function exportCatalogFile(kind: CatalogKind, rows: TransferRecord[], format: FileFormat) {
  if (format === 'json') return { type: 'application/json', bytes: Buffer.from(JSON.stringify(rows, null, 2)) };
  const specs = columns[kind];
  const header = specs.map(col => col.title);
  const values = rows.map(row => specs.map(col => exportCell(row, col.field)));
  if (format === 'csv') {
    const text = [header, ...values].map(row => row.map(csvCell).join(',')).join('\r\n');
    return { type: 'text/csv; charset=utf-8', bytes: Buffer.from('\uFEFF' + text) };
  }
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet(sheetTitle[kind], { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.addRows([header, ...values]);
  sheet.columns = specs.map(({ field }) => ({
    width: ['materials','standards','specification','notes'].includes(field) ? 48 : field === 'name' ? 28 : 19,
    style: { numFmt: '@' },
  }));
  const top = sheet.getRow(1);
  top.height = 22;
  top.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  top.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF142858' } };
  return {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    bytes: Buffer.from(await workbook.xlsx.writeBuffer()),
  };
}
