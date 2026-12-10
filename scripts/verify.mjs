import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { chromium } from 'playwright-core';

if (existsSync('.env')) process.loadEnvFile('.env');
const api = 'http://127.0.0.1:' + (process.env.API_PORT ?? '3100') + '/api/v1';
const web = 'http://127.0.0.1:' + (process.env.WEB_PORT ?? '5173');
const database = new PrismaClient();
const credentials = '.local/platform-accounts.txt';
const adminPassword = process.env.VERIFY_ADMIN_PASSWORD
  ?? (existsSync(credentials) ? readFileSync(credentials, 'utf8').match(/^admin = ([^\s]+)/m)?.[1] : undefined);
assert.ok(adminPassword, 'Run scripts/bootstrap-access.mjs or provide VERIFY_ADMIN_PASSWORD.');
let cookie = '';

async function request(url, status = 200) {
  const headers = cookie && (url.startsWith(api + '/') || url.startsWith(web + '/api/')) ? { Cookie: cookie } : {};
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers });
  assert.equal(res.status, status, url);
  return res;
}

try {
  const [info] = await database.$queryRaw`SELECT current_database() AS name, current_setting('server_version') AS version`;
  const health = await (await request(api + '/health')).json();
  assert.equal(health.database, 'postgresql');
  await request(api + '/projects', 401);
  const login = await fetch(api + '/access/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: adminPassword }), signal: AbortSignal.timeout(8000) });
  assert.ok(login.ok, 'Administrator login failed. Verify the local password.');
  cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  assert.ok(cookie);
  const list = await (await request(api + '/projects')).json();
  assert.equal(list.filter((item) => item.code === 'CW-DEMO-01').length, 1);
  const project = await (await request(api + '/projects/CW-DEMO-01')).json();
  const south = project.areas.find(({ code }) => code === 'SOUTH-A01');
  assert.ok(south, 'Missing seeded south facade');
  const versions = south.deliverables.filter(({ code }) => code === 'SOUTH-PACKAGE');
  assert.deepEqual(versions.map(({ version, status }) => [version, status]), [[2, 'PUBLISHED'], [1, 'REJECTED']]);
  assert.equal(versions[0].models[0].modelVersion.components.length, 3);
  assert.equal(versions[1].models[0].modelVersion.components.length, 2);
  const batch = project.batches.find(({ code }) => code === 'B01');
  assert.equal(Number(batch.received), 48);
  assert.equal(batch.material.unit, '块');
  const previews = { bim: ['version', 2], construction: ['progressPercent', 35], procurement: ['batchCode', 'B01'] };
  for (const [kind, [field, expected]] of Object.entries(previews)) {
    const result = await (await request(api + '/integrations/' + kind + '/preview/CW-DEMO-01')).json();
    assert.equal(result.mode, 'mock');
    assert.equal(result.sample[field], expected);
  }
  await request(api + '/integrations/bim/preview/UNKNOWN', 404);
  await request(api + '/projects/UNKNOWN', 404);
  const html = await (await request(web + '/workspace')).text();
  assert.ok(html.includes('幕墙深化设计管理平台'));
  const proxied = await (await request(web + '/api/v1/projects/CW-DEMO-01')).json();
  assert.deepEqual(proxied, project);
  console.log('PASS PostgreSQL ' + info.version + ' (' + info.name + '), project API, fixtures and web proxy');
} finally {
  await database.$disconnect();
}

if (process.argv.includes('--browser')) {
  const browser = await chromium.launch({
    channel: process.env.VERIFY_BROWSER_CHANNEL || 'msedge',
    headless: true,
  });
  try {
    mkdirSync(resolve('.local'), { recursive: true });
    const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(web + '/workspace?project=CW-DEMO-01', { waitUntil: 'domcontentloaded' });
    const preview = await page.request.get(web + '/api/v1/access/preview');
    if (!preview.ok()) {
      await page.getByLabel('账号', { exact: true }).fill('admin');
      await page.getByLabel('密码', { exact: true }).fill(adminPassword);
      await page.getByRole('button', { name: '登录', exact: true }).click();
    }
    await page.getByRole('button', { name: '跳过引导', exact: true }).click();
    await page.getByRole('heading', { name: '幕墙示例项目', exact: true }).waitFor();
    await page.getByText('数据库已连接', { exact: true }).waitFor();
    await page.locator('#deliverables > .workspace-area-results > summary').filter({ hasText: 'SOUTH-A01' }).click();
    const seedResults = page.locator('#deliverables .version').filter({ hasText: '南立面施工图与模型' });
    await seedResults.getByText('已退回', { exact: true }).waitFor();
    await seedResults.getByText('已发布', { exact: true }).waitFor();
    await page.locator('#batches .workspace-reference > summary').click();
    await page.getByText('48 块', { exact: true }).waitFor();
    await page.getByRole('button', { name: '采购与仓储 查看样例 →' }).click();
    await page.getByText('采购与仓储 · 本地样例', { exact: true }).waitFor();
    await page.locator('.preview pre').filter({ hasText: 'B01' }).waitFor();
    await page.screenshot({ path: resolve('.local', 'workspace-desktop.png'), fullPage: true });
    await page.getByRole('button', { name: '关闭接口样例' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: resolve('.local', 'workspace-mobile.png'), fullPage: true });
    assert.deepEqual(errors, []);
    console.log('PASS Edge UI: versions, quantities, mock preview, mobile width');
  } finally {
    await browser.close();
  }
}


