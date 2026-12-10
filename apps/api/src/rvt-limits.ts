
import { BadRequestException } from '@nestjs/common';

export const mib = 1024 * 1024;
export const maxRvtBytes = 300 * mib;
export const maxConvertedIfcBytes = 300 * mib;

type FailureStage = 'APS_UPLOAD' | 'CLOUD_CONVERSION' | 'IFC_LIMIT' | 'IFC_PARSE' | 'LOCAL_CONVERSION' | 'MODEL_STORE';
export class RvtStageError extends BadRequestException {
  constructor(readonly stage: FailureStage, message: string, readonly ifcSize?: { bytes: number; exact: boolean }) {
    super(message);
  }
}

export function ifcTooLarge(bytes: number, exact: boolean) {
  const known = exact ? '产物大小' : '已收到至少';
  return new RvtStageError('IFC_LIMIT', 'IFC 超过 ' + maxConvertedIfcBytes / mib + ' MiB（' + known + ' ' + bytes.toLocaleString('zh-CN') + ' 字节）。',
    { bytes, exact });
}
