import { Controller, Get, Param } from '@nestjs/common';
import { Actor, canPage, type User } from './access';
import { Database } from './database.module';

type Group='design'|'site'|'materials'|'procurement';
type DrillRow={
  id:string;group:Group;area:string;kind:string;title:string;state:string;day:string;detail:string;
  amount?:number;unit?:string;
};
type DrillArea={
  area:string;name:string;floors:{name:string;due:number;done:number}[];
  taskTotals:{done:number;doing:number;planned:number;late:number};trend:{day:string;plan:number;actual:number}[];
};
const permissions={
  design:['design.read',['workflow/tasks','workflow/submission','workflow/release','workflow/records']],
  site:['site.read',['construction/model','construction/tasks','construction/issues','construction/daily','construction/activity']],
  materials:['materials.read',['materials/overview','materials/issue','materials/consume','materials/inventory','materials/stock']],
  procurement:['materials.read',['procurement/plan','procurement/orders','procurement/receipts','procurement/other-receipt']],
} satisfies Record<Group,[string,string[]]>;
const date=(day:number)=>'2026-12-'+String(day).padStart(2,'0');
const stage=['待审批','已通过','待复核','已复核'];
const products=[
  {name:'6+12A+6 中空钢化玻璃',unit:'m²',order:320},
  {name:'6063-T6 幕墙铝型材',unit:'m',order:680},
  {name:'M12 不锈钢连接件',unit:'套',order:960},
  {name:'耐候硅酮密封胶',unit:'支',order:200},
];

function exercise(area:string,name:string,index:number) {
  const base='YL-BYJC-'+area.replace('NO-14-','');
  const shift=index%4;
  const entries:DrillRow[]=[];
  function row(group:Group,key:string,kind:string,title:string,state:string,day:number,detail:string,amount?:number,unit?:string){
    entries.push({id:base+'-'+key,group,area,kind,title,state,day:date(day),detail,amount,unit});
    return base+'-'+key;
  }
  const designName=area.endsWith('B1')?'地下室出入口节点':area.endsWith('PODIUM')?'裙楼首层立面节点':'标准层幕墙分格与收口';
  const design=row('design','D01','设计任务',designName+'深化','已分派',1,'设计员 · 交付节点详图及材料清单');
  const submit=row('design','D02','成果送审',designName+' V1','已送审',3,'引用 '+design+' · 设计员送审');
  row('design','D03','专业复核',designName+'节点复核',stage[shift],4,'专业工程师 · 来源 '+submit);
  row('design','D04','发布审批',designName+'发布申请',shift===0?'待审批':'审批演练完成',6,'技术负责人 · 仅演练记录');
  const scheduled:{due:number;done:number|null;status:string}[]=[];
  const floors=Array.from({length:4},(_,n)=>{
    const label=area.endsWith('B1')?['B1 东区','B1 西区','坡道','出入口'][n]:
      area.endsWith('PODIUM')?['首层东侧','首层西侧','二层','屋面'][n]:['01F','06F','12F','屋面'][n];
    const action=['连接件复测','龙骨安装','玻璃板块安装','收边检查'][n];
    const tasks=Array.from({length:5+shift%2},(_,k)=>{
      const sequence=['已完成','进行中','已完成','已逾期','已完成','待开始','进行中','待开始','进行中','已完成','已逾期'];
      const status=sequence[(index*3+n*3+k*5)%sequence.length];
      const due=status==='待开始'?12+k:status==='已逾期'?Math.min(9,4+n+k):4+n+k;
      const done=status==='已完成'?Math.min(10,due-1):null;
      scheduled.push({due,done,status});
      const id=row('site','S'+n+(k+1),'施工任务',label+' '+action+' · 工段 '+(k+1),status,due,label+' · 施工班组');
      return {id,due,done};
    });
    const task=tasks[0].id;
    if(n<2)row('site','R0'+(n+1),'进度日报',label+' '+action+'日报',n===0?'已复核':'待复核',6+n,'施工员填报 · '+task);
    return {name:label,due:tasks.filter(row=>row.due<=10).length,done:tasks.filter(row=>row.done!==null&&row.done<=10).length};
  });
  row('site','I01','现场反馈','洞口收边尺寸需复核',shift%2?'整改中':'待处理',8,'施工班组反馈 · 核对节点详图');
  row('site','I02','整改复核','局部连接件防腐复检','待复核',9,'质检岗复核 · 现场样例');
  for (const [n,item] of products.entries()) {
    const qty=item.order+shift*10;
    const order=row('procurement','P0'+(n+1),'采购申请',item.name,n===3?'待审批':'已审批',4+n,submit+' · 材料计划申请',qty,item.unit);
    if(n===3)continue;
    const arrival=row('procurement','A0'+(n+1),'到货验收',item.name,n===2?'待验收':'已验收入库',7+n,'关联采购 '+order,qty-(n===2?20:0),item.unit);
    if(n===2)continue;
    row('materials','M0'+(n+1),'库存入库',item.name,'已入库',7+n,'关联验收 '+arrival,qty,item.unit);
    const used=Math.round(qty*.31);
    row('materials','U0'+(n+1),'领用记录',item.name,'已领用',8+n,submit+' · 施工班组领用',used,item.unit);
    row('materials','B0'+(n+1),'库存余额',item.name,'可用',9+n,'入库 '+qty+'，领用 '+used,qty-used,item.unit);
  }
  const total=(key:string)=>scheduled.filter(row=>row.status===key).length;
  const taskTotals={done:total('已完成'),doing:total('进行中'),planned:total('待开始'),late:total('已逾期')};
  const trend=Array.from({length:7},(_,n)=>{
    const day=n+4;
    return {day:date(day),plan:scheduled.filter(row=>row.due<=day).length,actual:scheduled.filter(row=>row.done!==null&&row.done<=day).length};
  });
  return {entries,overview:{area,name,floors,taskTotals,trend} satisfies DrillArea};
}

@Controller('project-drill/:project')
export class ProjectDrillController {
  constructor(private readonly db:Database){}
  @Get()
  async read(@Actor() user:User,@Param('project') project:string) {
    if(project!=='BYJC-01')return {groups:[],areas:[],records:[]};
    const entity=await this.db.project.findUnique({where:{code:project,deletedAt:null},
      select:{areas:{where:{code:{startsWith:'NO-14-'}},orderBy:{code:'asc'},select:{code:true,name:true}}}});
    const areas:DrillArea[]=[],records:DrillRow[]=[];
    for(const area of entity?.areas??[]){
      const index=Number(area.code.split('-').at(-1))|| (area.code.endsWith('B1')?13:14);
      const data=exercise(area.code,area.name,index);
      const canSee=(key:Group)=>canPage(user,permissions[key][0],project,area.code,permissions[key][1]);
      if(canSee('site'))areas.push(data.overview);
      records.push(...data.entries.filter(row=>canSee(row.group)));
    }
    areas.sort((a,b)=>a.area.localeCompare(b.area,'zh-CN',{numeric:true}));
    return {title:'白云机场三期扩建项目 · 地块十四',groups:[...new Set(records.map(row=>row.group))],areas,records};
  }
}

