import { BadRequestException } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { fields } from './record-input';
import { fileName, withFile, type DesignUpload } from './design-files';

export const SiteEvidenceUpload = FilesInterceptor('attachments', 5, { limits: { files:5, fileSize:8*1024*1024, fieldSize:64*1024, fields:1 } });
export type MockCapture = {
  source:'mock'; channel:string; capturedAt:string; releaseId:string; model?:string; part?:string;
};
export type Evidence = { key: string; name: string; bytes: number; capture?:MockCapture };
export function siteForm(value: unknown) {
  const body = fields(value);
  if (body.payload === undefined) return body;
  if (typeof body.payload !== 'string') throw new BadRequestException('施工表单格式无效。');
  try { return fields(JSON.parse(body.payload)); } catch { throw new BadRequestException('施工表单格式无效。'); }
}
function extension(file: DesignUpload): '.jpg'|'.jpeg'|'.png'|'.webp'|'.pdf'|'.docx'|'.xlsx' {
  const suffix = file.originalname.toLowerCase().split('.').at(-1);
  const bytes = file.buffer;
  if ((suffix==='jpg' || suffix==='jpeg') && bytes.subarray(0,3).equals(Buffer.from([255,216,255]))) return suffix==='jpg'?'.jpg':'.jpeg';
  if (suffix==='png' && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return '.png';
  if (suffix==='webp' && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP') return '.webp';
  if (suffix==='pdf' && bytes.toString('ascii',0,5)==='%PDF-') return '.pdf';
  if ((suffix==='docx' || suffix==='xlsx') && bytes.subarray(0,4).equals(Buffer.from([80,75,3,4]))) return suffix==='docx'?'.docx':'.xlsx';
  throw new BadRequestException('请上传有效的 JPG、PNG、WebP、PDF、DOCX 或 XLSX。');
}
export function evidenceOf(value: unknown) {
  return Array.isArray(value) ? value as Evidence[] : [];
}
export async function withSiteEvidence<T>(files: DesignUpload[] | undefined, action: (entries: Evidence[])=>Promise<T>) {
  const uploads = (files ?? []).map(file => {
    const suffix = extension(file);
    return {file,suffix,name:fileName(file,suffix)};
  });
  const entries: Evidence[] = [];
  async function save(index: number): Promise<T> {
    if (index===uploads.length) return action(entries);
    const {file,suffix,name} = uploads[index];
    return withFile(file.buffer,suffix, key => {
      entries.push({key,name,bytes:file.buffer.length});
      return save(index+1);
    });
  }
  return save(0);
}
