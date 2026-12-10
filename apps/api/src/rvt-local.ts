import { execFile } from 'node:child_process';
import { constants, statSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rmdir, stat, unlink } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { ifcTooLarge, maxConvertedIfcBytes } from './rvt-limits';

const run = promisify(execFile);
const workspace = resolve('.local', 'rvt-convert');

function executable() {
  const path = process.env.RVT_LOCAL_CONVERTER_EXE?.trim();
  if (!path || !isAbsolute(path) || !path.toLowerCase().endsWith('.exe')) return null;
  try { return statSync(path).isFile() ? path : null; }
  catch { return null; }
}

export function localRvtReady() { return executable() !== null; }

export async function convertRvtLocally(sourcePath: string): Promise<Buffer> {
  const program = executable();
  if (!program) throw new ServiceUnavailableException('本地 RVT 转换器不可用，请检查服务端配置。');
  await mkdir(workspace, { recursive: true });
  const work = await mkdtemp(join(workspace, 'job-'));
  const input = join(work, 'source.rvt');
  const output = join(work, 'result.ifc');
  try {
    await copyFile(sourcePath, input, constants.COPYFILE_EXCL);
    try {
      await run(program, [input, output], { cwd: work, timeout: 8 * 60 * 1000, windowsHide: true, maxBuffer: 1024 * 1024 });
    } catch {
      throw new BadRequestException('本地转换器未能完成转换，请检查源文件或转换器。');
    }
    const result = await stat(output).catch(() => null);
    if (!result?.isFile() || result.size === 0) throw new BadRequestException('本地转换器未生成 IFC。');
    if (result.size > maxConvertedIfcBytes) throw ifcTooLarge(result.size, true);
    return await readFile(output);
  } finally {
    await Promise.all([unlink(input).catch(() => undefined), unlink(output).catch(() => undefined)]);
    await rmdir(work).catch(() => undefined);
  }
}

