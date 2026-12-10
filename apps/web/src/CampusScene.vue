<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildingStats, type CampusBuilding } from './campus';
const props = defineProps<{buildings:CampusBuilding[]; selected:string}>();
const emit = defineEmits<{select:[building:string]}>();
const host = ref<HTMLElement>();
const labels = ref<{id:string;x:number;y:number}[]>([]);
const webgl = ref(true);
const cameraView = shallowRef<{position:THREE.Vector3; target:THREE.Vector3}>();
let previousLayout = '';
let redraw = () => {};
let reset = () => {};
watch(() => props.selected, () => redraw());
watch([host, () => props.buildings.map(row => row.id + ':' + buildingStats(row.areas).releaseCount + ':' + buildingStats(row.areas).risks).join('|')], ([container],_, cleanup) => {
  if (!container || !props.buildings.length) return;
  let renderer:THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({antialias:true}); }
  catch { webgl.value = false; return; }
  webgl.value = true;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#10243a');
  scene.add(new THREE.HemisphereLight(0xccecff, 0x355678, 2.8));
  const light = new THREE.DirectionalLight(0xc5e4ff, 3);
  light.position.set(-12, 35, 48);
  scene.add(light);
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', '小区楼栋三维示意');
  container.append(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7));

  const cols = Math.min(5, Math.ceil(Math.sqrt(props.buildings.length * 1.4)));
  const rows = Math.ceil(props.buildings.length / cols);
  const width = cols * 21 + 10, depth = rows * 25 + 10;
  const span = Math.max(width, depth);
  const camera = new THREE.PerspectiveCamera(41, 1, .1, span * 15);
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = 1.47;
  controls.minDistance = span * .3;
  controls.maxDistance = span * 4;
  const tracked = new Map<string,{body:THREE.Mesh<THREE.BoxGeometry,THREE.MeshStandardMaterial>; accent:THREE.Color; anchor:THREE.Vector3}>();
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  function box(w:number, h:number, d:number, x:number, y:number, z:number, color:string, parent:THREE.Scene | THREE.Group = scene) {
    const geometry = new THREE.BoxGeometry(w,h,d);
    const material = new THREE.MeshStandardMaterial({color,roughness:.85});
    const item = new THREE.Mesh(geometry, material);
    item.position.set(x,y,z);
    parent.add(item);
    geometries.add(geometry);
    materials.add(material);
    return item;
  }
  box(width,1,depth,0,-.8,0,'#243854');
  box(width-2,.15,depth-2,0,-.22,0,'#304c61');
  const grid = new THREE.GridHelper(span * 2, 30, '#41617c', '#28435b');
  grid.position.y = -.29;
  scene.add(grid);
  const road = '#415d72';
  for (let row = 0; row <= rows; row++) box(width-5,.12,2.8,0,-.12,(row-rows/2)*25,road);
  for (let col = 0; col <= cols; col++) box(2.4,.13,depth-5,(col-cols/2)*21,-.11,0,road);
  for (const [index, building] of props.buildings.entries()) {
    const x = (index % cols - (cols-1)/2) * 21;
    const z = (Math.floor(index/cols) - (rows-1)/2) * 25;
    const height = 11 + (index%3)*3;
    const stats = buildingStats(building.areas);
    const accent = stats.risks ? '#db976a' : stats.releaseCount ? '#508fb8' : '#74808c';
    const group = new THREE.Group();
    scene.add(group);
    const body = box(10.2,height,12,x,height/2,z,accent,group);
    body.userData.building = building.id;
    box(11.1,.46,12.9,x,height+.23,z,'#b5c9d8',group);
    box(4.2,.65,4.5,x,height+.77,z,'#91aabd',group);
    box(13,.33,15,x,.14,z,'#7b8f99',group);
    for (let y=1.4; y<height-.6; y+=1.8) {
      box(9.94,.16,12.12,x,y,z,'#a4c0cc',group);
      box(10.32,.16,11.78,x,y,z,'#a4c0cc',group);
    }
    for (const position of [-7.5,7.5]) {
      box(1.48,.18,14,x+position,.08,z,'#56827e',group);
    }
    for(const child of group.children)child.userData.building=building.id;
    tracked.set(building.id,{body,accent:new THREE.Color(accent),anchor:new THREE.Vector3(x,height+2.8,z)});
  }
  const point = new THREE.Vector3();
  function render() {
    if (container!.clientWidth < 1 || container!.clientHeight < 1) return;
    for (const [id, {body,accent}] of tracked) {
      const chosen = props.selected === id;
      body.material.color.copy(chosen ? new THREE.Color('#70d1fc') : accent);
      body.material.emissive.set(chosen ? '#185c99' : '#000');
    }
    renderer.render(scene,camera);
    labels.value = [...tracked.entries()].map(([id,{anchor}]) => {
      point.copy(anchor).project(camera);
      return {id,x:(point.x+1)*.5,y:(1-point.y)*.5,z:point.z};
    }).filter(row => row.z<1 && row.x>.03 && row.x<.97 && row.y>.03 && row.y<.94);
  }
  function fit() {
    camera.position.set(span*.98,span*.88,span*.96);
    controls.target.set(0,1.2,0);
    controls.update();
    render();
  }
  const idKey = props.buildings.map(row=>row.id).join('|');
  if (idKey === previousLayout && cameraView.value) {
    camera.position.copy(cameraView.value.position);
    controls.target.copy(cameraView.value.target);
    controls.update();
  } else fit();
  previousLayout = idKey;
  const observer = new ResizeObserver(() => {
    if (!container.clientWidth || !container.clientHeight) return;
    camera.aspect = container.clientWidth/container.clientHeight;
    renderer.setSize(container.clientWidth,container.clientHeight);
    camera.updateProjectionMatrix();
    render();
  });
  observer.observe(container);
  let pressed = [0,0];
  const down = (event:PointerEvent) => { pressed = [event.clientX,event.clientY]; };
  const up = (event:PointerEvent) => {
    if (event.button !== 0 || Math.hypot(event.clientX-pressed[0],event.clientY-pressed[1])>5) return;
    const bounds = canvas.getBoundingClientRect();
    const caster = new THREE.Raycaster();
    caster.setFromCamera(new THREE.Vector2((event.clientX-bounds.left)/bounds.width*2-1,1-(event.clientY-bounds.top)/bounds.height*2),camera);
    const hit = caster.intersectObjects(scene.children,true).find(hit=>typeof hit.object.userData.building==='string');
    if (hit) emit('select',hit.object.userData.building);
  };
  controls.addEventListener('change',render);
  canvas.addEventListener('pointerdown',down);
  canvas.addEventListener('pointerup',up);
  redraw=render;
  reset=fit;
  cleanup(() => {
    cameraView.value = { position:camera.position.clone(), target:controls.target.clone() };
    observer.disconnect();
    controls.dispose();
    canvas.removeEventListener('pointerdown',down);
    canvas.removeEventListener('pointerup',up);
    canvas.remove();
    renderer.dispose();
    grid.dispose();
    for(const geometry of geometries)geometry.dispose();
    for(const material of materials)material.dispose();
    redraw=()=>{};
    reset=()=>{};
  });
}, {flush:'post'});
</script>

<template>
  <div class="campus-view">
    <div ref="host" class="campus-canvas"></div>
    <p v-if="!webgl" class="campus-webgl">三维暂不可用，请从楼栋清单选择。</p>
    <button v-for="label in labels" :key="label.id" class="campus-building-label" type="button" :aria-pressed="selected===label.id"
      :style="{left:100*label.x+'%',top:100*label.y+'%'}" @click="emit('select',label.id)">{{buildings.find(row=>row.id===label.id)?.name}}</button>
    <button class="dash-button campus-view-reset" type="button" @click="reset">恢复总览视角</button>
  </div>
</template>
<style scoped>
.campus-view{position:relative;overflow:hidden;background:#10243a}
.campus-canvas{height:clamp(320px,54vh,680px)}
.campus-building-label{position:absolute;transform:translate(-50%,-50%);border:1px solid #537a97;border-radius:5px;background:#142b41ec;color:#ecf7ff;padding:.35rem .58rem;font-size:.79rem;white-space:nowrap;cursor:pointer}
.campus-building-label[aria-pressed=true]{background:#18547d;border-color:#90deff}
.campus-view-reset{position:absolute;right:12px;bottom:12px}
.campus-webgl{position:absolute;top:1rem;left:1rem}
</style>
