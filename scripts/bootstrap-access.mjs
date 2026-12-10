import { randomBytes, scryptSync } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();
const demo = process.argv.includes('--demo');
const file = '.local/platform-accounts.txt';
const roles = [
  ['DESIGNER', '设计师', ['design.read','design.write','bim.read','bim.write']],
  ['REVIEWER', '专业工程师', ['design.read','design.approve','bim.read']],
  ['LEAD', '设计负责人', ['design.read','design.approve','bim.read']],
  ['PUBLISHER', '项目技术负责人', ['design.read','design.publish','bim.read']],
  ['SITE', '施工员', ['site.read','site.write']],
  ['SITE_REVIEW', '施工经理', ['site.read','site.approve']],
  ['WAREHOUSE', '材料员', ['materials.read','materials.write']],
  ['WAREHOUSE_REVIEW', '物资主管', ['materials.read','materials.approve']],
  ['FIELD', '现场巡检员', ['field.read','field.write']],
];
const accounts = demo ? [
  ['designer','设计提交测试账号',['DESIGNER']],
  ['reviewer','专业审核测试账号',['REVIEWER']],
  ['lead','成果复审与发布测试账号',['LEAD','PUBLISHER']],
  ['operator','施工及物料经办测试账号',['SITE','WAREHOUSE']],
  ['verifier','施工及物料复核测试账号',['SITE_REVIEW','WAREHOUSE_REVIEW']],
  ['field','移动现场测试账号',['FIELD']],
] : [];
await mkdir('.local', { recursive: true });
try {
  const notes = [];
  await db.$transaction(async (tx) => {
    for (const [code, name, permissions] of roles) {
      await tx.accessRole.upsert({ where: { code }, update: {}, create: { code, name, permissions } });
    }
    async function create(username, name, admin) {
      const existing = await tx.account.findUnique({ where: { username }, select: { id: true } });
      if (existing) return existing;
      const secret = randomBytes(18).toString('base64url');
      const salt = randomBytes(16).toString('hex');
      const password = salt + ':' + scryptSync(secret, salt, 64).toString('hex');
      const result = await tx.account.create({ data: { username, name, password, admin }, select: { id: true } });
      notes.push(username + ' = ' + secret + '    ' + name);
      return result;
    }
    if (!await tx.account.count({ where: { admin: true } })) await create('admin', '平台管理员', true);
    if (!demo) return;
    const project = await tx.project.findUnique({ where: { code: 'CW-DEMO-01' } });
    if (!project) throw new Error('先运行 npm run seed:demo，再创建演示账号。');
    for (const [username, name, roleCodes] of accounts) {
      const account = await create(username, name, false);
      for (const roleCode of roleCodes) {
        const data = { accountId: account.id, projectId: project.id, roleCode, areaId: null };
        if (!await tx.accessGrant.findFirst({ where: data })) await tx.accessGrant.create({ data });
      }
    }
  });
  if (notes.length) {
    const existing = await readFile(file, 'utf8').catch((error) => { if (error.code !== 'ENOENT') throw error; });
    const block = notes.join('\n') + '\n';
    if (existing === undefined) await writeFile(file, block, { mode: 0o600, flag: 'wx' });
    else await appendFile(file, block);
  }
  console.log('账号初始化完成。新账号的首次登录信息保存在 ' + file);
} finally { await db.$disconnect(); }
