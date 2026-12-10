import { randomBytes, scryptSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

process.chdir(fileURLToPath(new URL('../',import.meta.url)));
if (existsSync('.env')) process.loadEnvFile('.env');
const db=new PrismaClient();
const project='CW-SIM-01';
const title='幕墙全流程演练项目';
const sample='SOUTH-SAMPLE';
const practice='EAST-TEST';
const web='http://127.0.0.1:'+Number(process.env.WEB_PORT||5173)+'/api/v1/';
const duplicates = ['reviewer','lead','designer','operator','verifier','field'];
const roleMap={designer:['DESIGNER'],reviewer:['REVIEWER'],lead:['LEAD','PUBLISHER'],
  operator:['SITE','WAREHOUSE'],verifier:['SITE_REVIEW','WAREHOUSE_REVIEW'],field:['FIELD'], 'sim-reviewer':['REVIEWER']};
const stockKinds=['ORDER','RECEIPT','ISSUE','CONSUME','RETURN'];
const siteKinds=['PROGRESS','DAILY','RECTIFY','CLASH','SIMULATION'];
const customStockKinds=['OTHER_RECEIPT','COUNT','TRANSFER'];
const glass='SIM-GLASS', seal='SIM-SEAL', tool='SIM-LIFTER', panel='SIM-PANEL';
const materials=[
  {code:glass,name:'演练 · 幕墙玻璃面板',unit:'件',usage:'INSTALLED',specification:'演练规格 · 单块成品'},
  {code:seal,name:'演练 · 密封胶',unit:'kg',usage:'CONSUMABLE',specification:'演练用耗材'},
  {code:tool,name:'演练 · 玻璃吸盘',unit:'件',usage:'TOOL',specification:'可领用并退库'},
];
let credentials;
const health=await fetch(web+'health',{signal:AbortSignal.timeout(5000)});
if(!health.ok) throw Error('本机平台须先运行。');
async function install() {
  const choices=await db.$transaction(async tx=>{
    const found=await tx.project.findUnique({where:{code:project}});
    if(found && (found.name!==title || found.deletedAt)) throw Error('演练项目编码已被使用或删除，请先核对项目。');
    const projectRow=found ?? await tx.project.create({data:{code:project,name:title}});
    const accounts=await tx.account.findMany({where:{username:{in:duplicates},enabled:true},select:{id:true,username:true}});
    if(accounts.length!==duplicates.length) throw Error('现有六个测试账号须先启用。');
    let backup=await tx.account.findUnique({where:{username:'sim-reviewer'},select:{id:true,username:true,enabled:true,name:true}});
    if(!backup) {
      const password=randomBytes(18).toString('base64url');
      const salt=randomBytes(16).toString('hex');
      const name='演练备用审核测试账号';
      backup=await tx.account.create({data:{username:'sim-reviewer',name,password:salt+':'+scryptSync(password,salt,64).toString('hex')},
        select:{id:true,username:true,enabled:true,name:true}});
      credentials=backup.username+' = '+password+'    '+name+'\n';
    }
    if(!backup.enabled||backup.name!=='演练备用审核测试账号')throw Error('备用测试账号须启用且与演练项目匹配。');
    accounts.push(backup);
    const members=Object.fromEntries(accounts.map(({username,id})=>[username,id]));
    for(const account of accounts) for(const roleCode of roleMap[account.username]) {
      const data={accountId:account.id,projectId:projectRow.id,roleCode,areaId:null};
      if(!await tx.accessGrant.findFirst({where:data})) await tx.accessGrant.create({data});
    }
    for(const material of materials) await tx.material.upsert({where:{code:material.code},create:material,update:{}});
    await tx.componentType.upsert({where:{code:panel},update:{},create:{code:panel,name:'演练 · 玻璃幕墙面板',materials:{connect:{code:glass}}}});
    for(const [code,name] of [[sample,'南立面 · 已发布对账样例'],[practice,'东立面 · 待送审演练']]) {
      await tx.area.upsert({where:{projectId_code:{projectId:projectRow.id,code}},update:{},
        create:{projectId:projectRow.id,code,name,building:'演练楼栋',facade:code===sample?'南立面':'东立面'}});
    }
    for(const kind of ['DESIGN','PUBLISH',...siteKinds,...stockKinds,...customStockKinds]) {
      const design=kind==='DESIGN', publication=kind==='PUBLISH', stock=stockKinds.includes(kind)||customStockKinds.includes(kind);
      const maker=design||publication?'DESIGNER':stock?'WAREHOUSE':'SITE';
      const steps=design
        ? [{name:'专业审核',role:'REVIEWER',accountIds:[members.reviewer],fields:{title:'edit'}},
          {name:'成果复审',role:'LEAD',accountIds:[members.lead],returnTo:'previous',fields:{note:'hidden'}}]
        : publication ? [{name:'成果发布审批',role:'PUBLISHER',accountIds:[members.lead]}]
        : [{name:stock?'物料复核':'施工复核',role:stock?'WAREHOUSE_REVIEW':'SITE_REVIEW',accountIds:[members.verifier],
          ...(kind==='PROGRESS'?{fields:{percent:'edit'}}:stock?{fields:{note:'edit'}}:{})}];
      const settings={initiator:{roles:[maker]}, copies:design
        ? [{after:2,name:'审完抄送备用审核',role:'REVIEWER',accountIds:[members['sim-reviewer']],fields:{note:'hidden'}}]
        : []};
      await tx.approvalTemplate.upsert({where:{projectId_kind:{projectId:projectRow.id,kind}},update:{},
        create:{projectId:projectRow.id,kind,steps,settings}});
    }
    return {members,projectId:projectRow.id};
  });
  if(credentials) await appendFile('.local/platform-accounts.txt',credentials,'utf8');
  return choices;
}
const sessions={};
async function call(path, account, body, method=body?'POST':'GET') {
  if(!sessions[account]) {
    const res=await fetch(web+'access/preview',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({accountId:members[account]})});
    if(!res.ok) throw Error('此脚本须通过本机测试身份入口执行。');
    sessions[account]=res.headers.get('set-cookie').split(';')[0];
  }
  const headers={cookie:sessions[account]};
  if(body && !(body instanceof FormData)) headers['content-type']='application/json';
  const res=await fetch(web+path,{method,headers,body:body instanceof FormData?body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(65000)});
  const value=await res.json().catch(()=>null);
  if(!res.ok) throw Error(path+' → '+res.status+' '+(value?.message ?? '操作失败'));
  return value;
}
const scope=(resource,area)=>resource+'/'+project+'/areas/'+area;
let members;
try {
  const state=await install();
  members=state.members;
  const modelBytes=await readFile('apps/web/public/ifc-demo/curtain-takeoff.ifc');
  const results=new Map();
  for(const area of [sample,practice]) {
    const design=scope('design',area), bim=scope('bim',area)+'/models';
    const code=area===sample?'SIM-SOUTH-BIM':'SIM-EAST-BIM';
    let model=(await call(bim,'designer')).find(row=>row.modelCode===code && row.version===1);
    if(!model) {
      const form=new FormData();
      form.set('code',code); form.set('name',area===sample?'南立面 IFC 对账演示':'东立面 IFC 送审演练');
      form.set('version','1');form.set('file',new Blob([modelBytes]),'幕墙计件演练.ifc');
      model=await call(bim,'designer',form);
    }
    let takeoff=(await call(bim+'/'+model.id+'/takeoff','designer')).confirmed;
    if(!takeoff) {
      const sheets=model.components.filter(row=>row.ifcType==='IFCPLATE');
      const modeled=sheets.length?sheets:model.components;
      if(!modeled.length)throw Error('演练 IFC 须包含构件。');
      await call(bim+'/'+model.id+'/mapping','designer',{partCodes:modeled.map(row=>row.code),typeCode:panel},'PATCH');
      const rules=[{typeCode:panel,materialCode:glass,quantityKey:'count'}];
      const estimated=await call(bim+'/'+model.id+'/takeoff','designer',{rules});
      takeoff=await call(bim+'/'+model.id+'/takeoff','designer',{rules,confirm:estimated.fingerprint});
    }
    const taskCode=area===sample?'SIM-SOUTH-TASK':'SIM-EAST-TASK';
    let task=(await call(design+'/tasks','designer')).find(row=>row.code===taskCode);
    if(!task)task=await call(design+'/tasks','designer',{code:taskCode,title:area===sample?'南立面设计成果样例':'东立面深化成果送审演练',assigneeId:members.designer,scope:area,requirements:'核对该区域的模型、构件和算量。',deliverableRequirements:'提交幕墙深化 BIM 成果及已确认的模型算量。'});
    results.set(area,{task,model,takeoff});
  }

  const {task,model}=results.get(sample);
  const design=scope('design',sample), submit=design+'/tasks/'+task.id+'/submissions';
  let release=task.submissions[0];
  if(!release) {
    const form=new FormData();
    form.set('title','南立面幕墙成果 · 物料对账样例');form.set('modelIds',JSON.stringify([model.id]));form.set('note','独立项目内的审批、超设计和工具周转示例。');
    release=await call(submit,'designer',form);
  }
  while(release.status==='IN_REVIEW') {
    const item=release.approval;
    release=await call(submit+'/'+release.id+'/decision',item.stage===0?'reviewer':'lead',
      {action:'APPROVED',caseId:item.id,stage:item.stage,cursor:item.cursor,note:'演练复核通过。'});
  }
  if(release.status==='APPROVED') {
    const existing=release.releaseRequests?.find(row=>row.status==='PENDING');
    const publication=existing??await call(submit+'/'+release.id+'/release-requests','designer',{title:'发布南立面物料对账成果',note:'演练项目现行成果。'});
    const {id,stage,cursor}=publication.approval;
    await call(design+'/release-requests/'+publication.id+'/decision','lead',{action:'APPROVED',caseId:id,stage,cursor});
    release=(await call(design+'/tasks/'+task.id,'designer')).submissions.find(row=>row.id===release.id);
  }
  if(release.status!=='PUBLISHED') throw Error('南立面样例已有其他处理结果，保留现有数据。');
  
  const quantities=scope('materials',sample)+'/releases/'+release.id;
  const need=await call(quantities,'operator');
  const line=need.lines.find(row=>row.material.code===glass);
  if(!line || line.designQuantity===null) throw Error('已发布样例没有计件算量。');
  const total=Number(line.designQuantity);
  const adjusted=String(total+2);
  const draft=need.draft ?? await call(quantities+'/draft','operator',{revision:0,lines:need.lines.map(item=>({
    key:item.key,requestedQuantity:item.key===line.key?adjusted:item.designQuantity,reason:item.key===line.key?'演练备用量':undefined,
  }))});
  const stock=scope('stock',sample);
  async function document(number,data) {
    let state=await call(stock,'operator');
    let doc=state.records.find(row=>row.number===number);
    if(!doc) {
      doc=await call(stock,'operator',{...data,number});
      state=await call(stock,'operator');
    }
    if(doc.status==='PENDING') {
      const item=state.approvals.find(row=>row.subjectId===doc.id);
      await call(stock+'/'+doc.id+'/decision','verifier',{action:'APPROVED',caseId:item.id,stage:item.stage,cursor:item.cursor});
      doc={...doc,status:'APPROVED'};
    }
    if(doc.status!=='APPROVED') throw Error('样例单据 '+number+' 已有其他结果。');
    return doc;
  }
  const order=await document('SIM-GLASS-ORDER',{kind:'ORDER',sourceId:draft.id,lineKey:line.key,qty:adjusted});
  const receipt=await document('SIM-GLASS-IN',{kind:'RECEIPT',sourceId:order.id,qty:adjusted,batchCode:'SIM-GLASS-B01'});
  const issue=await document('SIM-GLASS-OUT',{kind:'ISSUE',sourceId:receipt.id,qty:adjusted,location:'演练南立面'});
  await document('SIM-GLASS-USED',{kind:'CONSUME',sourceId:issue.id,qty:String(total),lossQty:'1',location:'演练南立面'});
  await document('SIM-GLASS-BACK',{kind:'RETURN',sourceId:issue.id,qty:'1'});
  const tools=await document('SIM-TOOL-ORDER',{kind:'ORDER',supplemental:true,releaseId:release.id,materialCode:tool,qty:'2',procurementReason:'周转工具不在工程材料算量清单中。'});
  const toolReceipt=await document('SIM-TOOL-IN',{kind:'RECEIPT',sourceId:tools.id,qty:'2',batchCode:'SIM-TOOL-B01'});
  await document('SIM-TOOL-OUT',{kind:'ISSUE',sourceId:toolReceipt.id,qty:'1',location:'南立面工具借用'});
  const supplies=await document('SIM-SEAL-ORDER',{kind:'ORDER',supplemental:true,releaseId:release.id,materialCode:seal,qty:'4',procurementReason:'现场补充密封胶。'});
  const supplyReceipt=await document('SIM-SEAL-IN',{kind:'RECEIPT',sourceId:supplies.id,qty:'4',batchCode:'SIM-SEAL-B01'});
  const supplyIssue=await document('SIM-SEAL-OUT',{kind:'ISSUE',sourceId:supplyReceipt.id,qty:'3',location:'南立面试装'});
  await document('SIM-SEAL-USED',{kind:'CONSUME',sourceId:supplyIssue.id,qty:'1',location:'南立面试装'});
  console.log(JSON.stringify({project,practice,sample,model:results.get(practice).model.id,task:results.get(practice).task.id,
    release:release.id,designQty:total,purchased:Number(adjusted),forms:2+stockKinds.length+siteKinds.length+customStockKinds.length}));
} finally {
  await db.$disconnect();
}
