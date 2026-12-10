import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

import type { IfcResult } from './ifc-preview';
let parsing = false;

export async function readIfc(buffer: Buffer): Promise<IfcResult> {
  if (!buffer.subarray(0, 128).toString('utf8').replace(/^\uFEFF/, '').trimStart().startsWith('ISO-10303-21;')) {
    throw new BadRequestException('请选择有效的 IFC STEP 文件。');
  }
  if (parsing) throw new ServiceUnavailableException('正在解析另一份 IFC，请稍后重试。');
  parsing = true;
  const largeFile = buffer.byteLength > 48 * 1024 * 1024;
  try {
    return await new Promise<IfcResult>((resolve, reject) => {
      const data = Uint8Array.from(buffer);
      const worker = new Worker(join(__dirname, 'ifc-reader.worker.js'), {
        workerData: data, transferList: [data.buffer], resourceLimits: { maxOldGenerationSizeMb: largeFile ? 920 : 384 },
      });
      const timeout = setTimeout(() => {
        reject(new BadRequestException('IFC 解析超时，请拆分模型后重试。'));
        void worker.terminate();
      }, largeFile ? 120000 : 60000);
      worker.once('message', (value: { result?: IfcResult; message?: string }) => {
        clearTimeout(timeout);
        if (value.result) resolve(value.result);
        else reject(new BadRequestException(value.message?.length && value.message.length < 200 ? value.message : 'IFC 解析失败。'));
      });
      worker.once('error', () => {
        clearTimeout(timeout);
        reject(new BadRequestException('IFC 解析失败，请检查文件或拆分后重试。'));
      });
      worker.once('exit', () => {
        clearTimeout(timeout);
        reject(new BadRequestException('IFC 解析进程未返回结果。'));
      });
    });
  } finally {
    parsing = false;
  }
}
