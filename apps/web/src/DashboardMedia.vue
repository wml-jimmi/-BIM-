<script setup lang="ts">
import { computed,onUnmounted,ref,watch } from 'vue';
import { siteWrite,write } from './api';
import { account } from './session';
import type { DashboardIssue } from './construction-dashboard';
import type { Coverage,SmartCamera,SmartContext } from './smart-dashboard';
import SubmissionDialog from './SubmissionDialog.vue';

const props=defineProps<{project:string;area:string;release:string;model:string;part:string;floor:string;day:string;
  data:SmartContext;attachable:DashboardIssue[];issueId?:string;channel?:string;eventAt?:string;floors:{id:string;name:string}[]}>();
const emit=defineEmits<{locate:[coverage:Coverage];changed:[];channel:[value:string]}>();
const time=ref(0);
const running=ref(false), playback=ref<'live'|'event'|'photo'>('live');
const channel=ref('');
const fault=ref(false);
const canvas=ref<HTMLCanvasElement>();
const backdrop=ref<HTMLImageElement>();
const localVideo=ref(''), localName=ref('');
const contextLabel=computed(()=>props.data.areas.find(area=>area.code===props.area)?.name??props.area);
const ranked=computed(()=>props.data.cameras.map(camera=>{
  const coverage=camera.coverage.find(item=>item.area===props.area && (!item.floor||item.floor===props.floor)
    && (!item.model||item.model===props.model) && (!item.part||item.part===props.part));
  return {camera,score:coverage?.part?3:coverage?.floor?2:coverage?1:0};
}).sort((a,b)=>b.score-a.score));
const chosen=computed(()=>ranked.value.find(row=>row.camera.channel===channel.value)??ranked.value[0]);
const selected=computed(()=>chosen.value?.camera);
const stateText=computed(()=>fault.value?'加载失败':selected.value?.state==='offline'?'离线':selected.value?.state==='unbound'?'未绑定':selected.value?'模拟在线':'未绑定');
const capturedAt=computed(()=>{
  const base=playback.value==='event' && props.eventAt?new Date(props.eventAt):new Date(props.day+'T09:30:00+08:00');
  return new Date((Number.isFinite(base.getTime())?base.getTime():Date.now())+time.value*1000);
});
const clockFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit'});
const shownClock=computed(()=>clockFormat.format(capturedAt.value));
const timer=window.setInterval(()=>{if(running.value && !document.hidden)time.value=(time.value+1)%121;},1000);
watch(()=>props.channel,value=>{channel.value=value??'';},{immediate:true});
watch(()=>props.eventAt,value=>{if(value){playback.value='event';time.value=0;running.value=false;}},{immediate:true});
watch(selected,(item,_,clean)=>{
  time.value=0;fault.value=false;running.value=item?.state==='ready'&&playback.value==='live';
  backdrop.value=undefined;
  if(item?.state!=='ready'||item.channel==='DEMO-04')return;
  const img=new Image();let active=true;clean(()=>{active=false;});
  img.onload=()=>{if(active)backdrop.value=img;};
  img.src=item.channel==='DEMO-03'?'/ui/project-covers/site-test.webp':'/ui/facade-workspace.jpg';
},{immediate:true});
watch([canvas,time,selected,()=>props.area,shownClock,backdrop],()=>{
  const ctx=canvas.value?.getContext('2d');
  if(!ctx)return;
  const w=640,h=354;
  const gradient=ctx.createLinearGradient(0,0,w,h);gradient.addColorStop(0,'#183a57');gradient.addColorStop(1,'#0c1724');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);
  const shift=(time.value%14)-7;
  ctx.save();ctx.translate(shift*.7,0);
  const photo=backdrop.value;
  if(photo?.complete && photo.naturalWidth){
    const scale=Math.max((w+20)/photo.naturalWidth,(h+18)/photo.naturalHeight);
    const width=photo.naturalWidth*scale,height=photo.naturalHeight*scale;
    ctx.drawImage(photo,(w-width)/2,(h-height)/2,width,height);
    ctx.fillStyle='#142c4c48';ctx.fillRect(0,0,w,h);
    if(selected.value?.channel==='DEMO-03'){
      ctx.fillStyle='#f1dfb5';ctx.fillRect(112+(time.value%27)*12,283,33,11);
      ctx.fillStyle='#d0e6d9';ctx.fillRect(122+(time.value%27)*12,274,19,11);
    }
  } else if(selected.value?.channel==='DEMO-04'){
    ctx.fillStyle='#425969';ctx.beginPath();ctx.moveTo(0,h);ctx.lineTo(70,103);ctx.lineTo(620,90);ctx.lineTo(w,h);ctx.closePath();ctx.fill();
    for(let row=0;row<3;row++)for(let col=0;col<5;col++){
      const x=70+col*99-row*16,y=138+row*58;
      ctx.fillStyle=(row+col)%2?'#9e7960':'#68899b';ctx.fillRect(x,y,78,21);
      ctx.strokeStyle='#bcc4b7';ctx.strokeRect(x+7,y+2,65,16);
      ctx.fillStyle='#425362';ctx.fillRect(x+7,y+23,69,9);
    }
    ctx.fillStyle='#d0b259';ctx.fillRect(32+(time.value%31)*12,320,38,16);
  }else{
  ctx.fillStyle='#476b7d';ctx.beginPath();ctx.moveTo(105,h-28);ctx.lineTo(124,65);ctx.lineTo(490,34);ctx.lineTo(550,h-35);ctx.closePath();ctx.fill();
  for(let row=0;row<7;row++)for(let col=0;col<12;col++){
    const left=124+col*31+row*2,top=75+row*31-col*.9;
    ctx.fillStyle=(row+col+Math.floor(time.value/8))%7===0?'#7baba9':'#304c60';
    ctx.fillRect(left,top,25,26);ctx.strokeStyle='#193547';ctx.strokeRect(left,top,25,26);
  }
  }
  ctx.strokeStyle='#cee1e1';ctx.lineWidth=2;ctx.strokeRect(252,132,222,120);
  ctx.fillStyle='#dcb66f';ctx.beginPath();ctx.arc(147+(time.value%32)*7,291,7,0,Math.PI*2);ctx.fill();ctx.restore();
  ctx.font='15px "Microsoft YaHei UI", sans-serif';ctx.fillStyle='#071a2cd9';ctx.fillRect(14,15,370,58);
  ctx.fillStyle='#fcdea1';ctx.fillText('本地模拟机位  ·  '+(selected.value?.name??''),25,39);
  ctx.fillStyle='#d8eafa';ctx.fillText((selected.value?.channel??'')+'  |  '+props.day+' '+shownClock.value,25,61);
  ctx.textAlign='center';ctx.fillStyle='#f8e7adbe';ctx.font='bold 25px "Microsoft YaHei UI", sans-serif';ctx.fillText('模拟画面',w/2,324);ctx.textAlign='left';
},{flush:'post',immediate:true});
onUnmounted(()=>{window.clearInterval(timer);if(localVideo.value)URL.revokeObjectURL(localVideo.value);});
function focus(camera?:SmartCamera){
  if(!camera)return;
  const item=camera.coverage.find(row=>row.area===props.area)??camera.coverage[0];
  if(item)emit('locate',item);
}
function select(value:string){channel.value=value;emit('channel',value);}
function screenshotName(){
  return '模拟现场截图-'+(selected.value?.channel??'').replace(/[^a-z\d-]/gi,'-')+'-'+props.day+'-'+shownClock.value.replace(/:/g,'')+'.png';
}
function snapshot(){
  const el=canvas.value;
  if(!el||!selected.value)return;
  const uri=el.toDataURL('image/png'), link=document.createElement('a');
  link.download=screenshotName();
  link.href=uri;link.click();
}
const linking=ref(false),linkBusy=ref(false),linkError=ref(''),linkIssue=ref(''),linkedIssue=ref('');
function prepareLink(){
  running.value=false;
  linkIssue.value=props.attachable.find(row=>row.id===props.issueId)?.id??'';
  linkError.value='';linkedIssue.value='';linking.value=true;
}
async function linkSnapshot(){
  const el=canvas.value, camera=selected.value;
  if(linkBusy.value || !el || !camera || !props.attachable.some(row=>row.id===linkIssue.value))return;
  const issue=linkIssue.value;
  linkBusy.value=true;linkError.value='';
  try{
    const blob=await new Promise<Blob|null>(resolve=>el.toBlob(resolve,'image/png'));
    if(!blob)throw new Error('暂时无法获取模拟画面。');
    await siteWrite('smart-dashboard/'+encodeURIComponent(props.project)+'/areas/'+encodeURIComponent(props.area)
      +'/releases/'+props.release+'/issues/'+issue+'/mock-capture','POST',
      {channel:camera.channel,capturedAt:capturedAt.value.toISOString()},[new File([blob],screenshotName(),{type:'image/png'})]);
    linkedIssue.value=issue;linking.value=false;emit('changed');
  }catch(problem){linkError.value=(problem as Error).message;}
  finally{linkBusy.value=false;}
}
function attachLocal(event:Event){
  const file=(event.target as HTMLInputElement).files?.[0];
  if(!file || !['video/mp4','video/webm'].includes(file.type))return;
  if(localVideo.value)URL.revokeObjectURL(localVideo.value);
  localVideo.value=URL.createObjectURL(file);localName.value=file.name;playback.value='photo';running.value=false;
}
function switchPlayback(value:'live'|'event'|'photo'){playback.value=value;time.value=0;running.value=false;fault.value=false;}
const config=ref(false),busy=ref(false),error=ref('');
const code=ref(''),name=ref(''),installation=ref(''),state=ref<SmartCamera['state']>('ready');
const ranges=ref<Coverage[]>([]);
function openConfig(){
  const editing=selected.value?.configured && selected.value.channel.startsWith(props.area+'/')?selected.value:undefined;
  code.value=editing?.channel.split('/')[1]??'';name.value=editing?.name??'';installation.value=editing?.installation??'';
  state.value=editing?.state??'ready';ranges.value=editing?.coverage.map(row=>({...row}))??[{area:props.area}];error.value='';config.value=true;
}
async function save(){
  if(busy.value)return;
  busy.value=true;error.value='';
  try{
    const saved=await write<{channel:string}>('smart-dashboard/'+encodeURIComponent(props.project)+'/areas/'+encodeURIComponent(props.area)
      +'/cameras/'+encodeURIComponent(code.value),'PUT',{name:name.value,installation:installation.value,state:state.value,coverage:ranges.value});
    config.value=false;channel.value=saved.channel;emit('channel',saved.channel);emit('changed');
  }catch(problem){error.value=(problem as Error).message;}
  finally{busy.value=false;}
}
</script>
<template>
  <section class="smart-media" aria-label="现场视频巡览">
    <div class="smart-media-bar"><span class="smart-source mock">本地模拟 · 视频平台未接入</span>
      <button v-if="account?.admin" type="button" class="dash-button" @click="openConfig">点位配置</button></div>
    <div class="smart-media-bar">
      <label>摄像头<select :value="selected?.channel??''" @change="select(($event.target as HTMLSelectElement).value)">
        <option v-for="item in ranked" :key="item.camera.channel" :value="item.camera.channel">{{item.camera.name}}{{item.score?' · '+(['','同区域','同楼层','精确构件'][item.score]):''}}</option>
      </select></label>
      <button type="button" class="dash-button" :disabled="!selected" @click="focus(selected)">定位覆盖</button>
    </div>
    <div class="smart-media-bar">
      <button class="dash-button" type="button" :aria-pressed="playback==='live'" @click="switchPlayback('live')">模拟直播</button>
      <button class="dash-button" type="button" :aria-pressed="playback==='event'" @click="switchPlayback('event')">事件回放</button>
      <button class="dash-button" type="button" :aria-pressed="playback==='photo'" @click="switchPlayback('photo')">本地证据</button>
      <span>{{stateText}}</span>
    </div>
    <template v-if="playback==='photo'">
      <video v-if="localVideo" :src="localVideo" controls @error="fault=true"></video>
      <p v-if="localVideo" class="dash-muted">当前会话预览 · {{localName}}</p>
      <div v-else-if="data.media.length" class="smart-photos">
        <RouterLink v-for="item in data.media" :key="item.url" :to="{path:'/modules/construction/issues',query:{project,area,release,issue:item.issue}}">
          <img :src="item.url" :alt="item.name" loading="lazy"><span>{{item.title}}</span><small v-if="item.capture">模拟截图 · {{item.capture.channel}} · {{item.capture.capturedAt.slice(0,10)}}</small><small v-else>现场问题附件 · 更新于 {{item.updatedAt.slice(0,10)}}</small>
        </RouterLink>
      </div>
      <p v-else class="smart-callout">当前范围暂无现场照片，可从本机选择视频预览。</p>
      <label class="smart-inline-control">预览本地视频<input type="file" accept="video/mp4,video/webm" @change="attachLocal"></label>
    </template>
    <template v-else-if="selected?.state==='ready' && !fault">
      <canvas ref="canvas" width="640" height="354" aria-label="带水印的本地模拟画面"></canvas>
      <div class="smart-media-bar">
        <button type="button" class="dash-button" @click="running=!running">{{running?'暂停':'播放'}}</button>
        <input v-if="playback==='event'" type="range" v-model.number="time" min="0" max="120" aria-label="模拟回放时间">
        <span>{{shownClock}}</span>
        <button type="button" class="dash-button" @click="snapshot">保存模拟截图</button>
        <button v-if="attachable.length" class="dash-button" type="button" @click="prepareLink">附到现场问题</button>
      </div>
    </template>
    <div v-else class="smart-video-offline" role="status"><strong>{{stateText}}</strong><span>切换其他通道或打开本地证据。</span></div>
    <p v-if="selected" class="dash-muted">安装位置 {{selected.installation}} · 覆盖 {{selected.coverage.map(row=>data.areas.find(item=>item.code===row.area)?.name??row.area).join('、')}}</p>
    <p v-if="linkedIssue" class="smart-callout" role="status">已补充模拟截图
      <RouterLink :to="{path:'/modules/construction/issues',query:{project,area,release,issue:linkedIssue}}">查看现场问题原单 ↗</RouterLink>
    </p>
    <SubmissionDialog :open="linking" title="将模拟截图附到现场问题" :busy="linkBusy" :error="linkError" @close="linking=false">
      <form class="record-form" @submit.prevent="linkSnapshot">
        <div class="form-fields">
          <label>待处理或整改中的问题<select v-model="linkIssue" required><option value="">请选择现场问题</option>
            <option v-for="row in attachable" :key="row.id" :value="row.id">{{row.serialNo}} · {{row.title}}</option>
          </select></label>
          <p>将归档带有模拟水印的 PNG、通道及回放时间，并保留该问题的发布版与关联构件。</p>
        </div>
        <div class="actions"><button type="submit" class="button primary" :disabled="linkBusy || !linkIssue">确认补充截图</button></div>
      </form>
    </SubmissionDialog>
    <SubmissionDialog :open="config" title="配置本地摄像头点位" :busy="busy" :error="error" @close="config=false">
      <form class="record-form" @submit.prevent="save">
        <div class="form-fields">
          <label>通道编号<input v-model.trim="code" placeholder="如 CAM-01" maxlength="24" required></label>
          <label>显示名称<input v-model.trim="name" required maxlength="80"></label>
          <label>安装位置<input v-model.trim="installation" required maxlength="80"></label>
          <label>演示状态<select v-model="state"><option value="ready">模拟在线</option><option value="offline">模拟离线</option><option value="unbound">未绑定</option></select></label>
          <fieldset class="smart-form-full"><legend>覆盖楼栋、区域和楼层</legend>
            <div v-for="(item,index) in ranges" :key="index" class="smart-form-row">
              <label>覆盖区域<select v-model="item.area" required @change="item.model=undefined;item.floor=undefined;item.part=undefined"><option v-for="entry in data.areas" :key="entry.code" :value="entry.code">{{entry.name}}</option></select></label>
              <label v-if="item.area===area">覆盖楼层<select v-model="item.floor"><option :value="undefined">整个区域</option><option v-for="entry in floors" :key="entry.id" :value="entry.id">{{entry.name}}</option></select></label>
              <button v-if="item.area===area && model && part" type="button" class="button compact" @click="item.model=model;item.part=part;item.floor=floor.startsWith('floor-')?floor:undefined">绑定已选构件</button>
              <small v-if="item.part">{{item.part}} <button type="button" class="button compact" @click="item.part=undefined;item.model=undefined">清除构件</button></small>
              <button v-if="ranges.length>1" type="button" class="button compact" @click="ranges.splice(index,1)">移除</button>
            </div>
            <button type="button" class="button compact" :disabled="ranges.length>=30" @click="ranges.push({area})">添加覆盖范围</button>
          </fieldset>
        </div>
        <button type="submit" class="button primary" :disabled="busy">保存模拟点位</button>
      </form>
    </SubmissionDialog>
  </section>
</template>

<style scoped>
.smart-video-offline{display:grid;justify-items:center;align-content:center;gap:8px;min-height:265px;background:#0b1727;color:#b6cadb;border:1px dashed #3d546b;border-radius:8px}.smart-video-offline strong{font-size:1.5rem;color:#e1b591}
</style>
