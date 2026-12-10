import { Injectable } from '@nestjs/common';

export type Coverage = { area:string; floor?:string; model?:string; part?:string };
export type Camera = { channel:string; name:string; installation:string; state:string; coverage:Coverage[]; configured:boolean };
export type Meter = { key:string; label:string; unit:string; values:number[]; limit:number|null; direction?:'min'|'max' };
export type SourceRequest = { project:string; area:string; day:string };

function seed(...keys:string[]) {
  return keys.join('|').split('').reduce((value,letter)=>(Math.imul(value,31)+letter.charCodeAt(0))>>>0,0);
}
const specifications: {key:string;label:string;unit:string;base:number;spread:number;limit:number|null}[] = [
  {key:'displacement',label:'面板位移',unit:'mm',base:5,spread:10,limit:12},
  {key:'strain',label:'立柱应变',unit:'με',base:140,spread:105,limit:225},
  {key:'glass',label:'玻璃表面温度',unit:'°C',base:33,spread:12,limit:42},
  {key:'solar',label:'太阳辐照度',unit:'W/m²',base:470,spread:280,limit:null},
  {key:'cooling',label:'冷热负荷',unit:'kW',base:71,spread:42,limit:null},
  {key:'indoor',label:'室内温度',unit:'°C',base:23,spread:5,limit:null},
  {key:'pressure',label:'立面风压',unit:'Pa',base:315,spread:380,limit:630},
  {key:'rain',label:'小时降雨',unit:'mm',base:4,spread:12,limit:null},
  {key:'leak',label:'渗漏测试信号',unit:'点',base:0,spread:3,limit:0},
];

// Provider contract for future adapters. The runtime only registers the local implementation.
export interface SmartDashboardSource {
  read(input:SourceRequest): Promise<{ source:'mock'|'external'; connected:boolean; observedAt:string; meters:Meter[]; wind:string }>;
}

@Injectable()
export class LocalSmartDashboardSource implements SmartDashboardSource {
  async read({project,area,day}:SourceRequest) {
    const meters=specifications.map(({key,label,unit,base,spread,limit}):Meter=>({
      key,label,unit,limit,
      values:Array.from({length:8},(_,index)=>{
        const portion=(seed(project,area,day,key,String(index)) % 19) / 18;
        const amount=key==='leak'?(index>=5 && portion>.55?1:0):base+spread*portion;
        return Math.round(amount*10)/10;
      }),
    }));
    return {source:'mock' as const,connected:false,observedAt:day+'T16:00:00+08:00',meters,
      wind:['北','东北','东','东南','南','西南','西','西北'][seed(project,area,day)%8]};
  }

  inspection({project,area,day}:SourceRequest) {
    const closed=1+seed(project,area,day)%3;
    return [
      {id:'DEMO-OM-01',title:'玻璃面板外观检查',status:'待检查'},
      {id:'DEMO-OM-02',title:'立柱连接件复查',status:'处理中'},
      {id:'DEMO-OM-03',title:'密封胶与排水口巡检',status:closed>1?'已完成':'待检查'},
    ];
  }

  finance(project:string, day:string) {
    const value=seed(project,day) % 2100+920;
    return {source:'mock' as const,connected:false,asOf:day,currency:'万元',contract:value,received:Math.round(value*.61),
      paid:Math.round(value*.44),cost:Math.round(value*.49),labor:18+value%71};
  }
}

export function previewCameras(area:string, name:string):Camera[] {
  return [
    {channel:'DEMO-01',name:'幕墙作业面',installation:name+' · 作业面机位',state:'ready',coverage:[{area}],configured:false},
    {channel:'DEMO-03',name:'人行出入口',installation:name+' · 出入口机位',state:'ready',coverage:[{area}],configured:false},
    {channel:'DEMO-04',name:'材料堆场',installation:name+' · 材料通道机位',state:'ready',coverage:[{area}],configured:false},
    {channel:'DEMO-02',name:'备用机位',installation:name+' · 备用机位',state:'offline',coverage:[{area}],configured:false},
  ];
}
