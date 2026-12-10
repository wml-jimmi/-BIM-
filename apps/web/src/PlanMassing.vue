<script setup lang="ts">
import {ref,watch} from 'vue';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import type {PlanBuilding,PlanPoint,SitePlan} from './site-plan';

const props=defineProps<{plan:SitePlan;selected:string;active:boolean}>();
const emit=defineEmits<{select:[building:PlanBuilding]}>();
const host=ref<HTMLElement>();
const issue=ref('');
const labels=ref<{id:string;x:number;y:number;visible:boolean}[]>([]);
let reset=()=>{};
let update=()=>{};
let zoom=(_factor:number)=>{};
watch([()=>props.active,()=>props.selected],()=>update());
watch([host,()=>props.plan],([container,plan],_,cleanup)=>{
  if(!container)return;
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true});}catch{issue.value='当前浏览器无法加载三维总览，可返回二维总平面。';return;}
  issue.value='';
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  const canvas=renderer.domElement;
  canvas.setAttribute('aria-label','地块三维体量');
  container.append(canvas);
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#0c2033');
  const gridSpan=Math.max(plan.viewBox[2],plan.viewBox[3]);
  const center=[plan.viewBox[0]+plan.viewBox[2]/2,plan.viewBox[1]+plan.viewBox[3]/2];
  const camera=new THREE.PerspectiveCamera(40,1,.2,gridSpan*12);
  const orbit=new OrbitControls(camera,canvas);
  orbit.minDistance=gridSpan*.35;orbit.maxDistance=gridSpan*5;
  orbit.maxPolarAngle=Math.PI/2-.07;
  const earth=new THREE.Group();
  const lights=new THREE.HemisphereLight(0xc9ecff,0x26425d,2.6);
  const sunlight=new THREE.DirectionalLight(0xe9f6ff,2.2);
  sunlight.position.set(-70,150,-120);
  scene.add(earth,lights,sunlight);
  const grid=new THREE.GridHelper(gridSpan*2.6,60,'#35566f','#233f54');
  grid.position.y=-.75;scene.add(grid);
  const location=([x,y]:PlanPoint,z=0)=>new THREE.Vector3(x-center[0],z,y-center[1]);
  function shape(points:PlanPoint[]){
    const result=new THREE.Shape();
    points.forEach(([x,y],idx)=>idx?result.lineTo(x-center[0],-(y-center[1])):result.moveTo(x-center[0],-(y-center[1])));
    result.closePath();return result;
  }
  function line(points:THREE.Vector3[],color:string,loop=false){
    const geometry=new THREE.BufferGeometry().setFromPoints(points);
    const material=new THREE.LineBasicMaterial({color,transparent:true,opacity:.84});
    const item=loop?new THREE.LineLoop(geometry,material):new THREE.Line(geometry,material);
    earth.add(item);return item;
  }
  if(plan.boundary.length>2){
    const land=new THREE.ShapeGeometry(shape(plan.boundary));land.rotateX(-Math.PI/2);
    const material=new THREE.MeshStandardMaterial({color:'#25475d',roughness:.9,side:THREE.DoubleSide});
    earth.add(new THREE.Mesh(land,material));
    line(plan.boundary.map(row=>location(row,.09)),'#5d91a4',true);
  }
  for(const road of plan.roads)if(road.points.length>1)line(road.points.map(row=>location(row,.25)),'#688599');
  for(const gate of plan.entrances){
    const dot=new THREE.Mesh(new THREE.SphereGeometry(1.55,10,8),new THREE.MeshBasicMaterial({color:'#86cdbd'}));
    dot.position.copy(location(gate.point,.8));earth.add(dot);
  }
  const structures=plan.buildings.filter(row=>row.outline.length>2).map(building=>{
    const height=26; // The original drawing supplies footprints. Height is schematic.
    const geometry=new THREE.ExtrudeGeometry(shape(building.outline),{depth:height,bevelEnabled:false,curveSegments:1});
    geometry.rotateX(-Math.PI/2);
    const face=new THREE.MeshStandardMaterial({color:'#52839e',roughness:.82});
    const wall=new THREE.MeshStandardMaterial({color:'#366780',roughness:.9});
    const mesh=new THREE.Mesh(geometry,[face,wall]);
    mesh.userData.id=building.id;
    const edge=new THREE.LineSegments(new THREE.EdgesGeometry(geometry,24),new THREE.LineBasicMaterial({color:'#7ba6bb',transparent:true,opacity:.55}));
    mesh.add(edge);
    earth.add(mesh);
    // Read the same CAD footprint at each schematic level to give the mass a visible scale.
    for(const level of [6.5,13,19.5]){
      line(building.outline.map(row=>location(row,level+.06)),'#5c8ca4',true);
    }
    return {building,mesh,face,wall,anchor:location(building.center,height+7)};
  });
  const projected=new THREE.Vector3();
  function render(){
    if(!props.active||!container!.clientWidth||!container!.clientHeight)return;
    for(const {building,face,wall} of structures){
      const selected=building.id===props.selected;
      const ready=building.previewState==='ready';
      const current=building.published.length>0;
      face.color.set(selected?'#9bdcfa':current?'#6bb9a8':ready?'#70a9ca':'#5d8094');
      wall.color.set(selected?'#4289ae':current?'#387c75':ready?'#3e718f':'#354f64');
      wall.emissive.set(selected?'#164565':'#000000');
    }
    renderer.render(scene,camera);
    labels.value=structures.map(({building,anchor})=>{
      projected.copy(anchor).project(camera);
      const x=(projected.x+1)/2,y=(1-projected.y)/2;
      return {id:building.id,x,y,visible:x>.015&&x<.985&&y>.025&&y<.96&&projected.z<1};
    });
  }
  function fit(){
    orbit.target.set(0,4,0);
    camera.position.set(gridSpan*.64,gridSpan*.93,gridSpan*.66);
    orbit.update();render();
  }
  const observer=new ResizeObserver(()=>{
    if(!container.clientWidth||!container.clientHeight)return;
    renderer.setSize(container.clientWidth,container.clientHeight);
    camera.aspect=container.clientWidth/container.clientHeight;
    camera.updateProjectionMatrix();
    render();
  });
  observer.observe(container);
  fit();
  orbit.addEventListener('change',render);
  reset=fit;update=render;
  zoom=factor=>{
    const delta=camera.position.clone().sub(orbit.target);
    delta.setLength(THREE.MathUtils.clamp(delta.length()*factor,orbit.minDistance,orbit.maxDistance));
    camera.position.copy(orbit.target).add(delta);orbit.update();render();
  };
  const pointer=new THREE.Vector2(),ray=new THREE.Raycaster();
  let down=[0,0];
  function press(event:PointerEvent){down=[event.clientX,event.clientY];}
  function release(event:PointerEvent){
    if(event.button!==0||Math.hypot(down[0]-event.clientX,down[1]-event.clientY)>6)return;
    const box=canvas.getBoundingClientRect();
    pointer.set((event.clientX-box.left)/box.width*2-1,1-(event.clientY-box.top)/box.height*2);
    ray.setFromCamera(pointer,camera);
    const hit=ray.intersectObjects(structures.map(row=>row.mesh),false)[0];
    const item=structures.find(({mesh})=>mesh===hit?.object);
    if(item)emit('select',item.building);
  }
  canvas.addEventListener('pointerdown',press);canvas.addEventListener('pointerup',release);
  cleanup(()=>{
    observer.disconnect();orbit.dispose();
    canvas.removeEventListener('pointerdown',press);canvas.removeEventListener('pointerup',release);
    scene.traverse(item=>{
      if(item instanceof THREE.Mesh || item instanceof THREE.Line){
        item.geometry.dispose();
        (Array.isArray(item.material)?item.material:[item.material]).forEach(material=>material.dispose());
      }
    });
    renderer.dispose();canvas.remove();
    reset=()=>{};update=()=>{};zoom=()=>{};
  });
},{flush:'post'});
function selectLabel(id:string){const row=props.plan.buildings.find(row=>row.id===id);if(row)emit('select',row);}
</script>

<template>
  <div class="plan-massing">
    <div ref="host" class="plan-massing-canvas"></div>
    <p v-if="issue" class="plan-massing-message" role="alert">{{issue}}</p>
    <span class="plan-massing-caption">CAD 轮廓 · 示意高度</span>
    <button v-for="label in labels" v-show="label.visible" :key="label.id" class="plan-massing-label" type="button"
      :aria-pressed="selected===label.id" :style="{left:label.x*100+'%',top:label.y*100+'%'}" @click="selectLabel(label.id)">
      {{plan.buildings.find(row=>row.id===label.id)?.label}}
    </button>
    <div class="plan-massing-actions">
      <button type="button" class="dash-button" aria-label="放大三维总览" @click="zoom(.82)">＋</button>
      <button type="button" class="dash-button" aria-label="缩小三维总览" @click="zoom(1.22)">−</button>
      <button type="button" class="dash-button" @click="reset">复位视角</button>
    </div>
  </div>
</template>
<style scoped>
.plan-massing,.plan-massing-canvas{position:relative;width:100%;height:100%;min-height:0}
.plan-massing{overflow:hidden}.plan-massing-canvas :deep(canvas){display:block;width:100%;height:100%;touch-action:none;cursor:grab}
.plan-massing-label{position:absolute;transform:translate(-50%,-50%);background:#132e43ed;border:1px solid #638399;border-radius:5px;color:#eaf8ff;padding:3px 5px;cursor:pointer;font-size:.75rem;font-weight:650;white-space:nowrap}
.plan-massing-label:is(:hover,[aria-pressed=true]){background:#22597b;border-color:#a3defa}
.plan-massing-caption,.plan-massing-message{position:absolute;left:12px;top:10px;padding:4px 8px;background:#0e2437e8;color:#bad3e3;border:1px solid #355768;border-radius:6px;font-size:.74rem}
.plan-massing-message{top:40px}.plan-massing-actions{position:absolute;right:13px;bottom:12px;display:flex;gap:5px}
</style>
