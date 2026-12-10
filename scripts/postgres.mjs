import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('The bundled local database launcher is for Windows x64. An existing PostgreSQL can be used with DATABASE_URL.');
}
if (existsSync('.env')) process.loadEnvFile('.env');

const url = new URL(process.env.DATABASE_URL ?? '');
if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || !url.port || !url.username || !url.password) {
  throw new Error('db:local requires a loopback DATABASE_URL with port, user and password. See .env.example.');
}
const dbName = url.pathname.slice(1);
if (!/^[a-z][a-z0-9_]*$/.test(dbName)) throw new Error('Invalid local database name');

const require = createRequire(import.meta.url);
const packageEntry = require.resolve('@embedded-postgres/windows-x64');
const packageRoot = dirname(dirname(packageEntry));
const packageVersion = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version;
const localAppData = process.env.LOCALAPPDATA;
if (!localAppData) throw new Error('LOCALAPPDATA is required for the local PostgreSQL runtime.');
const runtimeRoot = process.env.CURTAIN_PG_HOME || join(localAppData, 'CurtainDesignPlatform');
if (!/^[\x20-\x7e]+$/.test(runtimeRoot)) {
  throw new Error('Set CURTAIN_PG_HOME to an absolute, writable path using ASCII characters.');
}
const native = join(runtimeRoot, 'postgres-' + packageVersion);
const databaseDir = join(runtimeRoot, 'data-' + url.port);
const initdb = join(native, 'bin', 'initdb.exe');
const postgresExe = join(native, 'bin', 'postgres.exe');
const ctl = join(native, 'bin', 'pg_ctl.exe');
mkdirSync(runtimeRoot, { recursive: true });

if (!existsSync(join(native, '.ready'))) {
  cpSync(join(packageRoot, 'native'), native, { recursive: true });
  writeFileSync(join(native, '.ready'), packageVersion);
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: runtimeRoot, windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' exited with code ' + result.status);
}

if (!existsSync(join(databaseDir, 'PG_VERSION'))) {
  const scratch = mkdtempSync(join(runtimeRoot, 'init-'));
  const passwordFile = join(scratch, 'password.txt');
  try {
    writeFileSync(passwordFile, decodeURIComponent(url.password) + '\n', { flag: 'wx' });
    run(initdb, ['-D', databaseDir, '--username=' + decodeURIComponent(url.username),
      '--pwfile=' + passwordFile, '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C']);
  } finally {
    if (existsSync(passwordFile)) unlinkSync(passwordFile);
    rmdirSync(scratch);
  }
}

const child = spawn(postgresExe, ['-D', databaseDir, '-p', url.port, '-c', 'listen_addresses=127.0.0.1'], {
  cwd: runtimeRoot, stdio: 'inherit', windowsHide: true,
});
await once(child, 'spawn');
const childResult = new Promise((resolve) => child.once('exit', resolve));

const databaseClient = new EmbeddedPostgres({
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  port: Number(url.port),
});
let stopping = false;
function stop() {
  if (stopping || child.exitCode !== null) return;
  stopping = true;
  run(ctl, ['stop', '-D', databaseDir, '-m', 'fast', '-w']);
}

async function ensureDatabase() {
  let lastError;
  for (let attempt = 0; attempt < 25 && child.exitCode === null; attempt += 1) {
    const client = databaseClient.getPgClient('postgres', '127.0.0.1');
    try {
      await client.connect();
      const databases = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
      if (databases.rowCount === 0) await client.query('CREATE DATABASE "' + dbName + '"');
      return;
    } catch (error) {
      lastError = error;
    } finally {
      await client.end();
    }
    await delay(800);
  }
  throw new Error('Could not connect to the local PostgreSQL instance.', { cause: lastError });
}

try {
  await ensureDatabase();
} catch (error) {
  stop();
  throw error;
}

console.log('PostgreSQL ready at 127.0.0.1:' + url.port + '/' + dbName);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
const exitCode = await childResult;
if (!stopping && exitCode !== 0) process.exitCode = exitCode ?? 1;
