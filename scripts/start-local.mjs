import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createConnection, createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const logDir = join(root, '.local', 'startup');
const healthPath = '/api/v1/health';

function port(value, fallback, label) {
  const result = Number(value ?? fallback);
  if (!Number.isInteger(result) || result < 1 || result > 65535) throw new Error(label + '端口无效。');
  return result;
}

function isListening(portNumber) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port: portNumber });
    const done = result => { socket.destroy(); resolve(result); };
    socket.setTimeout(650, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function healthy(base) {
  try {
    const res = await fetch(base + healthPath, { signal: AbortSignal.timeout(1000) });
    if (!res.ok) return false;
    const data = await res.json();
    return data.status === 'ok' && data.database === 'postgresql';
  } catch {
    return false;
  }
}

async function webReady(base) {
  try {
    const page = await fetch(base + '/', { signal: AbortSignal.timeout(1000) });
    return page.ok && (await page.text()).includes('<title>幕墙深化设计管理平台</title>') && await healthy(base);
  } catch {
    return false;
  }
}

async function untilReady(probe, label, logFile) {
  const deadline = Date.now() + 32_000;
  do {
    if (await probe()) return;
    await delay(350);
  } while (Date.now() < deadline);
  throw new Error(label + '未就绪。详情见 ' + join(logDir, logFile));
}

async function background(args, logFile) {
  const stream = openSync(join(logDir, logFile), 'a');
  try {
    const [script, ...parameters] = args;
    const child = spawn(process.execPath, [join(root, script), ...parameters], {
      cwd: root, detached: true, windowsHide: true, stdio: ['ignore', stream, stream],
    });
    await once(child, 'spawn');
    child.unref();
  } finally {
    closeSync(stream);
  }
}

function compileApi() {
  const compiler = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  const result = spawnSync(process.execPath, [compiler, '-p', 'apps/api/tsconfig.json'], {
    cwd: root, windowsHide: true, stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error('后端编译失败，请查看上方错误。');
}

async function boot() {
  if (process.platform !== 'win32') throw new Error('本启动器适用于 Windows。');
  process.chdir(root);
  if (!existsSync('.env')) throw new Error('缺少 .env，首次准备方法见 README.md。');
  if (!existsSync('node_modules/vite/bin/vite.js') || !existsSync('node_modules/.prisma/client/index.js')) {
    throw new Error('依赖尚未准备完成，首次准备方法见 README.md。');
  }
  process.loadEnvFile('.env');
  const database = new URL(process.env.DATABASE_URL ?? '');
  const apiPort = port(process.env.API_PORT, 3100, '后端');
  const webPort = port(process.env.WEB_PORT, 5173, '前端');
  const api = 'http://127.0.0.1:' + apiPort;
  const web = 'http://127.0.0.1:' + webPort;
  mkdirSync(logDir, { recursive: true });

  const key = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 16);
  const lock = createServer();
  lock.listen('\\\\.\\pipe\\curtain-start-' + key);
  try {
    await once(lock, 'listening');
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    await untilReady(() => webReady(web), '平台启动', 'web.log');
    return web;
  }
  try {
    if (database.hostname === '127.0.0.1') {
      const dbPort = port(database.port || undefined, 5432, '数据库');
      if (!await isListening(dbPort)) {
        console.log('正在启动本机 PostgreSQL…');
        await background(['scripts/postgres.mjs'], 'postgres.log');
        await untilReady(() => isListening(dbPort), '数据库', 'postgres.log');
      }
    }
    if (!await isListening(apiPort)) {
      console.log('正在启动平台后端…');
      compileApi();
      await background(['apps/api/dist/main.js'], 'api.log');
    }
    await untilReady(() => healthy(api), '后端或数据库', 'api.log');
    if (!await isListening(webPort)) {
      console.log('正在启动网页…');
      await background(['node_modules/vite/bin/vite.js', '--config', 'apps/web/vite.config.ts'], 'web.log');
    }
    await untilReady(() => webReady(web), '平台网页', 'web.log');
    return web;
  } finally {
    lock.close();
  }
}

try {
  const web = await boot();
  const entry = web + '/workspace';
  console.log('平台已就绪  ' + entry);
  if (!process.argv.includes('--no-open')) {
    const opener = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', entry], {
      windowsHide: true, stdio: 'ignore',
    });
    await once(opener, 'spawn');
    opener.unref();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
