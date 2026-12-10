import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function main() {
  const app = await NestFactory.create(AppModule, { cors: false });
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  await app.listen(Number(process.env.API_PORT ?? 3100), '127.0.0.1');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
