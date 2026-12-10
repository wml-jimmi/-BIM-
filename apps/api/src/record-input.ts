import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export function fields(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function validName(value: unknown, label: string) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) {
    throw new BadRequestException(label + '需填写，且不超过 80 个字符。');
  }
  return name;
}

export function validCode(value: unknown, label: string) {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code)) {
    throw new BadRequestException(label + '需为 2–40 位字母、数字、横线或下划线，并以字母或数字开头。');
  }
  return code;
}

export function writeError(error: unknown, duplicate: string, missing: string): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') throw new ConflictException(duplicate);
    if (error.code === 'P2025') throw new NotFoundException(missing);
  }
  throw error;
}
