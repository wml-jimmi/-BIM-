import { BadRequestException } from '@nestjs/common';
import { crc32, inflateRawSync } from 'node:zlib';

export const maxIfcBytes = 16 * 1024 * 1024;

export function unwrapIfcArchive(zip: Buffer): Buffer {
  function invalid(): never {
    throw new BadRequestException('IFCZIP 应包含一份根目录下的 .ifc 文件，解压后不超过 16 MiB。');
  }
  let end = zip.length - 22;
  const minimum = Math.max(0, end - 65535);
  while (end >= minimum && (zip.readUInt32LE(end) !== 0x06054b50 || end + 22 + zip.readUInt16LE(end + 20) !== zip.length)) end -= 1;
  if (end < minimum || zip.readUInt32LE(end + 4) !== 0 || zip.readUInt16LE(end + 8) !== 1 || zip.readUInt16LE(end + 10) !== 1) return invalid();

  const centralSize = zip.readUInt32LE(end + 12);
  const central = zip.readUInt32LE(end + 16);
  if (centralSize < 46 || central + centralSize !== end || zip.readUInt32LE(central) !== 0x02014b50) return invalid();
  const flags = zip.readUInt16LE(central + 8);
  const method = zip.readUInt16LE(central + 10);
  const packedLength = zip.readUInt32LE(central + 20);
  const length = zip.readUInt32LE(central + 24);
  const nameLength = zip.readUInt16LE(central + 28);
  const local = zip.readUInt32LE(central + 42);
  if (46 + nameLength + zip.readUInt16LE(central + 30) + zip.readUInt16LE(central + 32) !== centralSize ||
      zip.readUInt16LE(central + 34) !== 0 || (flags & 0x2041) ||
      ![0, 8].includes(method) || !length || length > maxIfcBytes || local + 30 > central) return invalid();

  const filename = zip.subarray(central + 46, central + 46 + nameLength);
  if (!/^[^/\\:\u0000-\u001f]+\.ifc$/i.test(filename.toString('utf8'))) return invalid();
  if (zip.readUInt32LE(local) !== 0x04034b50 || zip.readUInt16LE(local + 6) !== flags ||
      zip.readUInt16LE(local + 8) !== method || zip.readUInt16LE(local + 26) !== nameLength ||
      !zip.subarray(local + 30, local + 30 + nameLength).equals(filename)) return invalid();
  const first = local + 30 + nameLength + zip.readUInt16LE(local + 28);
  if (first + packedLength > central) return invalid();
  const payload = zip.subarray(first, first + packedLength);
  let model: Buffer;
  try {
    model = method === 0 ? payload : inflateRawSync(payload, { maxOutputLength: maxIfcBytes });
  } catch {
    return invalid();
  }
  if (model.length !== length || crc32(model) !== zip.readUInt32LE(central + 16)) return invalid();
  return model;
}

