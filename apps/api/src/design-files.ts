import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createGzip } from 'node:zlib';
import { BadRequestException, NotFoundException, StreamableFile } from '@nestjs/common';

export type DesignUpload = { originalname: string; buffer: Buffer };
type AttachmentSuffix = '.jpg' | '.jpeg' | '.png' | '.webp' | '.docx' | '.xlsx';
const directory = resolve('.local', 'design-files');

export function fileName(file: Pick<DesignUpload, 'originalname'>, suffix: '.json' | '.pdf' | '.ifc' | '.ifczip' | '.rvt' | AttachmentSuffix) {
  const raw = file.originalname;
  const decoded = raw.replace(/[\x80-\xff]+/g, (part) => {
    const candidate = Buffer.from(part, 'latin1').toString('utf8');
    return candidate.includes('\uFFFD') ? part : candidate;
  });
  const name = decoded.split(/[\\/]/).pop()?.replace(/[\x00-\x1f\x7f]/g, '').trim() ?? '';
  if (!name.toLowerCase().endsWith(suffix) || name.length <= suffix.length || name.length > 180) {
    throw new BadRequestException('请上传有效的 ' + suffix + ' 文件。');
  }
  return name;
}

export async function withFile<T>(
  buffer: Buffer,
  suffix: '.json' | '.pdf' | '.ifc' | '.ifczip' | '.rvt' | '.floors.json' | AttachmentSuffix,
  action: (key: string) => Promise<T>,
): Promise<T> {
  await mkdir(directory, { recursive: true });
  const key = randomUUID() + suffix;
  const location = resolve(directory, key);
  await writeFile(location, buffer, { flag: 'wx' });
  try {
    return await action(key);
  } catch (error) {
    await unlink(location).catch(() => undefined);
    throw error;
  }
}

export async function withRvtOriginal<T>(uploadedPath: string, action: (key: string) => Promise<T>): Promise<T> {
  await mkdir(directory, { recursive: true });
  const key = randomUUID() + '.rvt';
  const location = resolve(directory, key);
  await rename(uploadedPath, location);
  try { return await action(key); }
  catch (error) {
    await unlink(location).catch(() => undefined);
    throw error;
  }
}

export function designFilePath(key: string) {
  if (!/^[0-9a-f-]{36}\.(json|pdf|ifc|ifczip|rvt|floors\.json|jpe?g|png|webp|docx|xlsx)$/.test(key)) throw new NotFoundException('文件不存在。');
  return resolve(directory, key);
}

export async function readDesignFile(key: string) {
  return readFile(designFilePath(key)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw new NotFoundException('文件不存在。');
    throw error;
  });
}

export async function readDesignJson<T>(key: string): Promise<T> {
  return JSON.parse((await readDesignFile(key)).toString('utf8')) as T;
}

export async function downloadFile(key: string, name: string, gzip = false) {
  const location = designFilePath(key);
  const info = await stat(location).catch(() => undefined);
  if (!info?.isFile()) throw new NotFoundException('文件不存在。');
  const file = createReadStream(location);
  const body = gzip ? file.pipe(createGzip({ level: 4 })) : file;
  return new StreamableFile(body, {
    type: 'application/octet-stream',
    disposition: "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16)),
    length: gzip ? undefined : info.size,
  });
}

