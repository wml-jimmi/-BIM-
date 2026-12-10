<script setup lang="ts">
import { ref, watch } from 'vue';
import * as THREE from 'three';
import UiIcon from './UiIcon.vue';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CameraPreset, CameraView, Floor, MeshPreview } from './ifc-preview';

type View = 'iso' | 'top' | 'front' | 'side';
type Axis = '' | 'X' | 'Y' | 'Z';
type ModelMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

const props = defineProps<{
  previews: MeshPreview[];
  outline: Floor[];
  selection: string;
  focusOnLoad?: string;
  initialView?: CameraView;
  exterior?: boolean;
  batchGeometry?: boolean;
  overlayColors?: ReadonlyMap<string,string>;
  background?: string;
  xray?: boolean;
  preset?: CameraPreset;
  compactTools?: boolean;
  presentation?: boolean;
  toolsOpen?: boolean;
  fullscreen?: boolean;
}>();
const emit = defineEmits<{ select: [part: string]; openFloor: [id: string]; fullscreen: [] }>();
const host = ref<HTMLElement>();
const error = ref('');
const ready = ref(false);
const walking = ref(false);
const currentView = ref<View>('iso');
const clipAxis = ref<Axis>('');
const clipPercent = ref(50);
const reversed = ref(false);
const hiddenCount = ref(0);
const isolated = ref(false);
const views: readonly [View, string][] = [['iso', '轴测'], ['top', '俯视'], ['front', '正视'], ['side', '侧视']];

const directions: Record<View, THREE.Vector3> = {
  iso: new THREE.Vector3(1.2, 0.83, 1.42).normalize(),
  top: new THREE.Vector3(0, 1, 0.0001).normalize(),
  front: new THREE.Vector3(0, 0, 1),
  side: new THREE.Vector3(1, 0, 0),
};
let navigate = (_view: View) => {};
let focusPart = (_part: string) => {};
let applySelection = (_part: string) => {};
let updateClip = () => {};
let restore = () => {};
let zoom = (_factor:number) => {};
let applyStyle = () => {};
let applyPreset = () => {};
let walk = (_key:string) => {};
let capture = (): CameraView | undefined => undefined;
defineExpose({ capture: () => capture(), reset:()=>restore() });
let changeVisibility = (_action: 'hide' | 'isolate' | 'reset') => {};

watch(() => props.selection, (part) => applySelection(part));
watch(() => props.focusOnLoad, (part) => { if (part) focusPart(part); });
watch([clipAxis, clipPercent, reversed], () => updateClip());
watch(() => props.xray, () => applyStyle());
watch(() => props.preset, (preset,previous) => { if(preset)applyPreset();else if(previous)restore(); });

watch([host, () => props.previews, () => props.outline, () => props.overlayColors], ([container, previews, outline, overlay], _, cleanup) => {
  if (!container || (!previews.length && !outline.length)) return;
  error.value = '';
  ready.value = false;
  walking.value = false;
  currentView.value = 'iso';
  clipAxis.value = '';
  clipPercent.value = 50;
  reversed.value = false;
  hiddenCount.value = 0;
  isolated.value = false;

  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const baseOpacity = new Map<THREE.MeshStandardMaterial,number>();
  const lineMaterial = new THREE.LineBasicMaterial({ color: '#245975' });
  const selectedMaterial = new THREE.MeshStandardMaterial({ color: '#1f9b84', emissive: '#0b493e', emissiveIntensity: 0.48, side: THREE.DoubleSide });
  const highlightFill = new THREE.MeshBasicMaterial({color:'#ffa83e',side:THREE.DoubleSide,polygonOffset:true,
    polygonOffsetFactor:-2,polygonOffsetUnits:-2});
  const highlightEdge = new THREE.LineBasicMaterial({color:'#ffdf9b'});
  const highlight = new THREE.Group();
  const selectionSources = new Map<string,{geometry:THREE.BufferGeometry;matrix:THREE.Matrix4}[]>();
  function clearHighlight(){
    for(const mesh of highlight.children){
      for(const edge of mesh.children)if(edge instanceof THREE.LineSegments)edge.geometry.dispose();
    }
    highlight.clear();
  }
  let renderer: THREE.WebGLRenderer | undefined;
  let controls: OrbitControls | undefined;
  let observer: ResizeObserver | undefined;
  let removeEvents = () => {};
  let grid:THREE.GridHelper|undefined;

  function dispose() {
    observer?.disconnect();
    controls?.dispose();
    removeEvents();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials.values()) material.dispose();
    selectedMaterial.dispose();
    clearHighlight();
    highlightFill.dispose();
    highlightEdge.dispose();
    lineMaterial.dispose();
    grid?.dispose();
    renderer?.domElement.remove();
    renderer?.dispose();
  }

  cleanup(() => {
    dispose();
    navigate = () => {};
    focusPart = () => {};
    applySelection = () => {};
    updateClip = () => {};
    restore = () => {};
    zoom = () => {};
    applyStyle = () => {};
    applyPreset = () => {};
    walk = () => {};
    capture = () => undefined;
    changeVisibility = () => {};
  });

  try {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(props.background ?? '#e9eef8');
    const group = new THREE.Group();
    scene.add(group, new THREE.HemisphereLight(0xffffff, 0x596b72, 2.2));
    const light = new THREE.DirectionalLight(0xffffff, 2.4);
    light.position.set(5, 9, 8);
    scene.add(light);
    const meshes: ModelMesh[] = [];
    const partMeshes = new Map<string, ModelMesh[]>();
    group.add(highlight);
    const hidden = new Set<string>();
    let isolatedPart = '';

    function materialFor(color: [number, number, number, number]) {
      const key = color.join(',');
      let material = materials.get(key);
      if (!material) {
        const [r, g, b, alpha] = color;
        material = new THREE.MeshStandardMaterial({
          color: new THREE.Color(r, g, b), opacity: Math.max(0.2, alpha), transparent: alpha < 0.98,
          side: THREE.DoubleSide, roughness: 0.72,
        });
        materials.set(key, material);
        baseOpacity.set(material,material.opacity);
      }
      return material;
    }

    function colorFor(part: string, source: [number,number,number,number]) {
      const color = overlay?.get(part);
      if (!color) return source;
      const rgb = new THREE.Color(color);
      return [rgb.r,rgb.g,rgb.b,1] as [number,number,number,number];
    }

    const exteriorBatches = new Map<THREE.MeshStandardMaterial, { shapes: THREE.BufferGeometry[]; spans: { end: number; part: string }[]; faces: number }>();
    for (const preview of previews) {
      const used = new Map<number, THREE.BufferGeometry>();
      for (const part of preview.instances) {
        let geometry = used.get(part.geometry);
        if (!geometry) {
          const definition = preview.meshes[part.geometry];
          if (!definition) continue;
          geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.Float32BufferAttribute(definition.position, 3));
          geometry.setAttribute('normal', new THREE.Float32BufferAttribute(definition.normal, 3));
          geometry.setIndex(definition.indices);
          used.set(part.geometry, geometry);
          geometries.add(geometry);
        }
        const matrix=new THREE.Matrix4().fromArray(part.matrix);
        if(props.compactTools){
          const sources=selectionSources.get(part.part)??[];
          sources.push({geometry,matrix});
          selectionSources.set(part.part,sources);
        }
        const material = materialFor(colorFor(part.part,part.color));
        if (props.exterior || props.batchGeometry) {
          const batch = exteriorBatches.get(material) ?? { shapes: [], spans: [], faces: 0 };
          const shape = geometry.clone().applyMatrix4(matrix);
          geometries.add(shape);
          batch.shapes.push(shape);
          batch.faces += (shape.index?.count ?? shape.attributes.position.count) / 3;
          batch.spans.push({ end: batch.faces, part: part.part });
          exteriorBatches.set(material, batch);
          continue;
        }
        const mesh = new THREE.Mesh(geometry, material);
        mesh.matrix.copy(matrix);
        mesh.matrixAutoUpdate = false;
        mesh.userData = { part: part.part, material };
        group.add(mesh);
        meshes.push(mesh);
        const list = partMeshes.get(part.part);
        if (list) list.push(mesh);
        else partMeshes.set(part.part, [mesh]);
      }
    }

    for (const [material, { shapes, spans }] of exteriorBatches) {
      const merged = mergeGeometries(shapes);
      for (const shape of shapes) { shape.dispose(); geometries.delete(shape); }
      if (!merged) continue;
      geometries.add(merged);
      const mesh = new THREE.Mesh(merged, material);
      mesh.userData = { spans };
      group.add(mesh);
      meshes.push(mesh);
    }

    for (const floor of outline) {
      const b = floor.bounds;
      if (!b) continue;
      const geometry = new THREE.BoxGeometry(Math.max(0.03, b[3] - b[0]), Math.max(0.03, b[4] - b[1]), Math.max(0.03, b[5] - b[2]));
      geometries.add(geometry);
      const mesh = new THREE.Mesh(geometry, materialFor([0.23, 0.49, 0.62, 0.28]));
      mesh.position.set((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
      mesh.userData = { floor: floor.id };
      const edges = new THREE.EdgesGeometry(geometry);
      geometries.add(edges);
      mesh.add(new THREE.LineSegments(edges, lineMaterial));
      meshes.push(mesh);
      group.add(mesh);
    }

    if (!meshes.length) throw new Error('当前范围没有可显示的三维构件。');
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-label', 'IFC 三维模型');
    if(props.background)canvas.tabIndex=0;
    container.append(canvas);
    group.updateWorldMatrix(false, true, true);
    const bounds = new THREE.Box3().setFromObject(group);
    if (bounds.isEmpty() || !bounds.min.toArray().concat(bounds.max.toArray()).every(Number.isFinite)) {
      throw new Error('无法计算 IFC 模型的显示范围。');
    }
    const worldSphere = bounds.getBoundingSphere(new THREE.Sphere());
    if(props.presentation || props.compactTools){
      const span=bounds.getSize(new THREE.Vector3());
      grid=new THREE.GridHelper(Math.max(span.x,span.z,span.y*.6,1)*2.6,32,'#334e65','#29465c');
      grid.position.set(worldSphere.center.x,bounds.min.y-Math.max(.004,span.y*.002),worldSphere.center.z);
      grid.material.transparent=true;
      grid.material.opacity=.45;
      grid.material.depthWrite=false;
      scene.add(grid);
    }
    const render = () => renderer?.render(scene, camera);
    let aspect = Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight);
    let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = new THREE.PerspectiveCamera(42, aspect);
    let orthoRadius = worldSphere.radius;
    let plane: THREE.Plane | undefined;

    function updateProjection() {
      if (camera instanceof THREE.PerspectiveCamera) camera.aspect = aspect;
      else {
        const height = orthoRadius * 1.16 / Math.min(1, aspect);
        camera.left = -height * aspect;
        camera.right = height * aspect;
        camera.top = height;
        camera.bottom = -height;
      }
      camera.updateProjectionMatrix();
    }

    function fitBox(box: THREE.Box3, direction: THREE.Vector3) {
      if (box.isEmpty() || !controls) return;
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const radius = Math.max(sphere.radius, 0.015);
      const fov = THREE.MathUtils.degToRad(42);
      const horizontal = 2 * Math.atan(Math.tan(fov / 2) * aspect);
      let distance = radius / Math.sin(Math.min(fov, horizontal) / 2) * 1.15;
      if((props.presentation || props.compactTools) && camera instanceof THREE.PerspectiveCamera){
        const right=new THREE.Vector3().crossVectors(camera.up,direction).normalize();
        const up=new THREE.Vector3().crossVectors(direction,right).normalize();
        const tangent=Math.tan(fov/2);
        const corner=new THREE.Vector3();
        distance=0;
        for(const x of [box.min.x,box.max.x]){
          for(const y of [box.min.y,box.max.y]){
            for(const z of [box.min.z,box.max.z]){
              corner.set(x,y,z).sub(sphere.center);
              const fit=Math.max(Math.abs(corner.dot(up))/tangent,Math.abs(corner.dot(right))/(tangent*aspect));
              distance=Math.max(distance,corner.dot(direction)+fit*1.22);
            }
          }
        }
        distance=Math.max(radius*.5,distance);
      }
      orthoRadius = radius;
      camera.zoom = 1;
      camera.near = Math.max(0.0005, Math.min(0.05, radius / 1500));
      camera.far = Math.max(20, distance + worldSphere.radius * 12);
      camera.position.copy(sphere.center).addScaledVector(direction, distance);
      controls.target.copy(sphere.center);
      controls.minDistance = Math.max(0.005, radius / 300);
      controls.maxDistance = Math.max(distance * 20, worldSphere.radius * 15);
      updateProjection();
      controls.update();
      render();
    }

    function visibleBounds() {
      if (!hidden.size && !isolatedPart) return bounds;
      const result = new THREE.Box3();
      for (const mesh of meshes) if (mesh.visible) result.expandByObject(mesh);
      return result;
    }

    navigate = (view) => {
      walking.value=false;
      controls?.dispose();
      camera = view === 'iso'
        ? new THREE.PerspectiveCamera(42, aspect, 0.001, 1000)
        : new THREE.OrthographicCamera(-1, 1, 1, -1, 0.001, 1000);
      controls = new OrbitControls(camera, canvas);
      controls.zoomToCursor = true;
      controls.addEventListener('change', render);
      currentView.value = view;
      const visible = visibleBounds();
      fitBox(visible.isEmpty() ? bounds : visible, directions[view]);
    };

    focusPart = (part) => {
      const targets = partMeshes.get(part)?.filter((mesh) => mesh.visible);
      if (!targets?.length || !controls) return;
      const box = new THREE.Box3();
      for (const mesh of targets) box.expandByObject(mesh);
      const direction = camera.position.clone().sub(controls.target).normalize();
      fitBox(box, direction.lengthSq() > 0 ? direction : directions[currentView.value]);
    };

    changeVisibility = (action) => {
      if (action === 'reset') {
        hidden.clear();
        isolatedPart = '';
      } else {
        const part = props.selection;
        if (!partMeshes.has(part)) return;
        if (action === 'hide') hidden.add(part);
        if (action === 'isolate') {
          hidden.delete(part);
          isolatedPart = part;
        }
      }
      for (const [part, objects] of partMeshes) {
        const visible = !hidden.has(part) && (!isolatedPart || part === isolatedPart);
        for (const object of objects) object.visible = visible;
      }
      hiddenCount.value = hidden.size;
      isolated.value = Boolean(isolatedPart);
      if(props.compactTools)applySelection(props.selection);
      else render();
    };

    applyStyle = () => {
      for (const [material,opacity] of baseOpacity) {
        material.opacity=props.xray?Math.min(.28,opacity):opacity;
        material.transparent=material.opacity<.98;
        material.depthWrite=!props.xray;
        material.needsUpdate=true;
      }
      render();
    };

    updateClip = () => {
      const axis = clipAxis.value;
      plane = undefined;
      if (axis) {
        const coordinate = axis.toLowerCase() as 'x' | 'y' | 'z';
        const cut = THREE.MathUtils.lerp(bounds.min[coordinate], bounds.max[coordinate], clipPercent.value / 100);
        const normal = new THREE.Vector3();
        normal[coordinate] = reversed.value ? 1 : -1;
        plane = new THREE.Plane(normal, -normal[coordinate] * cut);
      }
      if (renderer) renderer.clippingPlanes = plane ? [plane] : [];
      render();
    };

    function resetView() {
      changeVisibility('reset');
      clipAxis.value = '';
      clipPercent.value = 50;
      reversed.value = false;
      navigate('iso');
    }
    restore = resetView;
    zoom=(factor)=>{
      if(!controls)return;
      if(camera instanceof THREE.OrthographicCamera){camera.zoom=THREE.MathUtils.clamp(camera.zoom/factor,.1,30);updateProjection();}
      else {
        const offset=camera.position.clone().sub(controls.target);
        const distance=THREE.MathUtils.clamp(offset.length()*factor,controls.minDistance,controls.maxDistance);
        camera.position.copy(controls.target).add(offset.setLength(distance));
      }
      controls.update();render();
    };

    let walkBounds: THREE.Box3|undefined;
    applyPreset = () => {
      const requested=props.preset;
      if(!requested || !controls)return;
      const [x,y,z,maxX,maxY,maxZ]=requested.floor;
      const box=new THREE.Box3(new THREE.Vector3(x,y,z),new THREE.Vector3(maxX,maxY,maxZ));
      if(box.isEmpty() || maxY-y<=0)return;
      navigate('iso');
      if(requested.kind==='section') {
        if (bounds.max.y>bounds.min.y) {
          clipAxis.value='Y';
          clipPercent.value=THREE.MathUtils.clamp(100*(y+(maxY-y)*.76-bounds.min.y)/(bounds.max.y-bounds.min.y),0,100);
          reversed.value=false;
        }
        updateClip();
        return;
      }
      const orbit=controls;
      if(!orbit)return;
      const eye=box.getCenter(new THREE.Vector3());
      eye.y=y+Math.min(1.6,(maxY-y)*.6);
      const distance=Math.max(.03,Math.min(.55,(maxZ-z)*.15));
      camera.position.copy(eye);
      camera.near=.03;
      camera.updateProjectionMatrix();
      orbit.target.copy(eye).add(new THREE.Vector3(0,0,-distance));
      orbit.minDistance=distance;
      orbit.maxDistance=distance;
      orbit.enableZoom=false;
      orbit.enablePan=false;
      orbit.maxPolarAngle=Math.PI*.70;
      orbit.minPolarAngle=Math.PI*.30;
      walkBounds=box;
      clipAxis.value='';
      updateClip();
      orbit.update();
      walking.value=true;
      canvas.focus({preventScroll:true});
      render();
    };
    walk=(key)=>{
      if(!walking.value||!controls||!walkBounds)return;
      const forward=controls.target.clone().sub(camera.position);
      forward.y=0;
      forward.normalize();
      const side=new THREE.Vector3(-forward.z,0,forward.x);
      const move=key==='w'?forward:key==='s'?forward.negate():key==='d'?side:side.negate();
      const desired=camera.position.clone().addScaledVector(move,.4);
      desired.x=THREE.MathUtils.clamp(desired.x,walkBounds.min.x,walkBounds.max.x);
      desired.z=THREE.MathUtils.clamp(desired.z,walkBounds.min.z,walkBounds.max.z);
      controls.target.add(desired.clone().sub(camera.position));
      camera.position.copy(desired);
      controls.update();
      render();
    };

    function resize() {
      const width = Math.max(1, container!.clientWidth);
      const height = Math.max(1, container!.clientHeight);
      aspect = width / height;
      updateProjection();
      renderer?.setSize(width, height, false);
      render();
    }

    const ray = new THREE.Raycaster();
    let down: { x: number; y: number; id: number } | undefined;
    const pointerDown = (event: PointerEvent) => {
      if (event.isPrimary && event.button === 0) down = { x: event.clientX, y: event.clientY, id: event.pointerId };
    };
    const pointerUp = (event: PointerEvent) => {
      const start = down;
      down = undefined;
      if (!start || start.id !== event.pointerId || Math.hypot(start.x - event.clientX, start.y - event.clientY) > 6) return;
      const area = canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2((event.clientX - area.left) / area.width * 2 - 1, 1 - (event.clientY - area.top) / area.height * 2), camera);
      const hit = ray.intersectObjects(meshes.filter((mesh) => mesh.visible), false).find(({ point }) => !plane || plane.distanceToPoint(point) >= -0.00001);
      if (typeof hit?.object.userData.part === 'string') emit('select', hit.object.userData.part);
      if (hit && typeof hit.faceIndex === 'number' && hit.object.userData.spans) {
        const face = hit.faceIndex;
        const part = (hit.object.userData.spans as { end: number; part: string }[]).find(({ end }) => face < end);
        if (part) emit('select', part.part);
      }
      if (typeof hit?.object.userData.floor === 'string') emit('openFloor', hit.object.userData.floor);
      if (!hit && props.compactTools) emit('select','');
    };
    const keydown=(event:KeyboardEvent)=>{
      if(!walking.value)return;
      const key=({ArrowUp:'w',ArrowDown:'s',ArrowLeft:'a',ArrowRight:'d'} as Record<string,string>)[event.key]??event.key.toLowerCase();
      if(!['w','a','s','d'].includes(key))return;
      event.preventDefault();
      walk(key);
    };
    canvas.addEventListener('keydown',keydown);
    canvas.addEventListener('pointerdown', pointerDown);
    canvas.addEventListener('pointerup', pointerUp);
    removeEvents = () => {
      canvas.removeEventListener('keydown',keydown);
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointerup', pointerUp);
    };

    applySelection = (part) => {
      if(props.compactTools){
        clearHighlight();
        if(!hidden.has(part) && (!isolatedPart || isolatedPart===part)){
          for(const {geometry,matrix} of selectionSources.get(part)??[]){
            const surface=new THREE.Mesh(geometry,highlightFill);
            surface.matrix.copy(matrix);
            surface.matrixAutoUpdate=false;
            surface.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry),highlightEdge));
            surface.renderOrder=1;
            highlight.add(surface);
          }
        }
        render();
        return;
      }
      for (const [code, objects] of partMeshes) {
        for (const mesh of objects) {
          const base = mesh.userData.material as THREE.MeshStandardMaterial;
          if (code !== part) mesh.material = base;
          else if (!overlay?.has(code)) mesh.material = selectedMaterial;
          else {
            const key = 'selected:' + base.id;
            let highlighted = materials.get(key);
            if (!highlighted) {
              highlighted = base.clone();
              highlighted.emissive.copy(base.color);
              highlighted.emissiveIntensity = .3;
              materials.set(key,highlighted);
            }
            mesh.material = highlighted;
          }
        }
      }
      render();
    };

    navigate('iso');
    observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    applySelection(props.selection);
    const initial = props.initialView;
    if (initial && controls) {
      navigate(initial.orientation);
      camera.position.fromArray(initial.position);
      controls.target.fromArray(initial.target);
      camera.zoom = initial.zoom;
      orthoRadius = initial.radius;
      updateProjection();
      controls.update();
      clipAxis.value = props.exterior ? '' : initial.axis;
      clipPercent.value = initial.percent;
      reversed.value = initial.reversed;
      updateClip();
    } else if (props.focusOnLoad) focusPart(props.focusOnLoad);
    capture = () => controls ? {
      orientation: currentView.value, position: camera.position.toArray(), target: controls.target.toArray(),
      zoom: camera.zoom, radius: orthoRadius, axis: clipAxis.value, percent: clipPercent.value, reversed: reversed.value,
    } : undefined;
    applyStyle();
    applyPreset();
    ready.value = true;
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '三维预览加载失败。';
    dispose();
  }
}, { immediate: true, flush: 'post' });
</script>

<template>
  <div class="ifc-viewer" :class="{'ifc-presentation':presentation}">
    <component :is="compactTools?'details':'div'" v-show="!presentation || toolsOpen" :id="presentation?'dashboard-model-tools':undefined" :class="{'ifc-compact-tools':compactTools,'ifc-presentation-tools':presentation}">
      <summary v-if="compactTools" class="dash-button">视图工具</summary>
      <div class="ifc-tools">
        <slot name="view-options"/>
      <div class="ifc-actions" role="group" aria-label="快捷视角">
        <button v-for="[view, label] in views" :key="view" type="button" class="button compact"
          :disabled="!ready" :aria-pressed="currentView === view" @click="navigate(view)">{{ label }}</button>
        <button v-if="!presentation" type="button" class="button compact" :disabled="!ready" @click="restore">恢复视角</button>
      </div>
      <div v-if="!outline.length && !exterior && !batchGeometry" class="ifc-actions" role="group" aria-label="构件显示">
        <button type="button" class="button compact" :disabled="!ready || !selection" @click="focusPart(selection)">聚焦构件</button>
        <button type="button" class="button compact" :disabled="!ready || !selection" @click="changeVisibility('hide')">隐藏构件</button>
        <button type="button" class="button compact" :disabled="!ready || !selection" @click="changeVisibility('isolate')">仅看构件</button>
        <button type="button" class="button compact" :disabled="!ready || (!hiddenCount && !isolated)" @click="changeVisibility('reset')">恢复显示</button>
      </div>
      <div v-if="!outline.length && !exterior" class="ifc-actions" role="group" aria-label="剖切">
        <div class="clip-direction"><label for="ifc-clip-direction">剖切方向</label>
          <select id="ifc-clip-direction" v-model="clipAxis" :disabled="!ready">
            <option value="">关闭</option>
            <option value="Y">水平</option>
            <option value="X">竖向 X</option>
            <option value="Z">竖向 Z</option>
          </select>
        </div>
        <template v-if="clipAxis">
          <label class="clip-position">剖切位置<input v-model.number="clipPercent" type="range" min="0" max="100"></label>
          <button type="button" class="button compact" :aria-pressed="reversed" @click="reversed = !reversed">反向</button>
        </template>
      </div>
      </div>
    </component>
    <div ref="host" class="ifc-canvas"></div>
    <div v-if="presentation" class="ifc-stage-corners" role="group" aria-label="画布操作">
      <button class="dash-button" type="button" title="恢复视角" aria-label="恢复视角" :disabled="!ready" @click="restore"><UiIcon name="refresh" :size="16"/></button>
      <button class="dash-button" type="button" title="缩小" aria-label="缩小" :disabled="!ready" @click="zoom(1.2)">−</button>
      <button class="dash-button" type="button" title="放大" aria-label="放大" :disabled="!ready" @click="zoom(1/1.2)">+</button>
      <button class="dash-button" type="button" :title="fullscreen?'退出画布全屏':'画布全屏'" :aria-label="fullscreen?'退出画布全屏':'画布全屏'" @click="emit('fullscreen')"><UiIcon name="panel" :size="16"/></button>
    </div>
    <div v-if="walking" class="ifc-walk" role="group" aria-label="楼层漫游方向控制">
      <button class="button compact" type="button" aria-label="向前" @click="walk('w')">↑</button>
      <button class="button compact" type="button" aria-label="向左" @click="walk('a')">←</button>
      <button class="button compact" type="button" aria-label="向后" @click="walk('s')">↓</button>
      <button class="button compact" type="button" aria-label="向右" @click="walk('d')">→</button>
      <span>点模型后用 WASD 或方向键移动 · 漫游视角无碰撞检测</span>
    </div>
    <p v-if="error" class="form-message" role="alert">{{ error }}</p>
    <p v-else class="viewer-hint">拖动旋转 · 滚轮缩放 · 右键拖动平移<span v-if="outline.length || exterior || batchGeometry"> · {{compactTools && !outline.length?'点击构件可选中':'点选可打开所在楼层'}}</span></p>
  </div>
</template>

<style scoped>
.ifc-viewer { min-width: 0; }
.ifc-tools { display: grid; gap: 8px; margin-bottom: 10px; }
.ifc-walk { display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin-top:6px;color:#aac6de;font-size:11px; }
.ifc-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.ifc-actions button[aria-pressed="true"] { background: var(--blue-soft); border-color: #aebeea; color: var(--blue); }
.ifc-canvas { height: clamp(320px, 55vh, 650px); border-radius: 8px; overflow: hidden; background: #e9eef8; border: 1px solid var(--line); }
.ifc-canvas :deep(canvas) { display: block; width: 100%; height: 100%; touch-action: none; }
.viewer-hint { color: var(--muted); font-size: 12px; margin: 7px 0 0; }
.clip-direction, .clip-position { display: inline-flex; align-items: center; gap: 6px; color: var(--ink); font-size: 12px; }
.clip-direction select { border: 1px solid var(--line-strong); border-radius: 6px; padding: 5px; background: white; color: var(--ink); font: inherit; }
.clip-position input { width: min(110px, 23vw); accent-color: var(--blue); }
</style>

