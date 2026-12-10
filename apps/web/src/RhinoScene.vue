<script setup lang="ts">
import { ref, watch } from 'vue';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { MeshPreview } from './ifc-preview';
import type { Registration, RhinoIndex, RhinoLayer } from './rhino-model';

const props = defineProps<{resource:string; index:RhinoIndex; visible:ReadonlySet<number>; showRhino:boolean; showIfc:boolean; registration?:Registration}>();
const emit = defineEmits<{pick:[layer:RhinoLayer, span:RhinoLayer['spans'][number]]}>();
const host = ref<HTMLElement>();
const loading = ref(0);
const loaded = ref(0);
const error = ref('');
const overlayError = ref('');
let redraw = () => {};
let reset = () => {};
let updateOverlay = () => {};

watch(() => [props.visible, props.showRhino], () => redraw());
watch(() => [props.showIfc, props.registration], () => updateOverlay());

watch([host, () => props.resource, () => props.index], ([container, resource, index], _, cleanup) => {
  if (!container) return;
  const request = new AbortController();
  let overlayRequest: AbortController | undefined;
  loading.value = index.layers.length;
  loaded.value = 0;
  error.value = '';
  overlayError.value = '';
  let renderer:THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({antialias:true}); }
  catch { error.value = '浏览器无法启用 WebGL，暂时无法显示三维模型。'; return; }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c2031');
  const models = new THREE.Group();
  const ifc = new THREE.Group();
  const highlight = new THREE.Group();
  scene.add(models, ifc, highlight, new THREE.HemisphereLight(0xf2f9fd, 0x63839d, 2));
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.position.set(2, 4, 3);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 50000);
  const canvas = renderer.domElement;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  canvas.setAttribute('aria-label', 'Rhino 3DM 三维模型');
  canvas.tabIndex = 0;
  container.append(canvas);
  const controls = new OrbitControls(camera, canvas);
  const parts = new Map<number, {layer:RhinoLayer; mesh:THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>}>();
  const selectedFill = new THREE.MeshBasicMaterial({color:'#ffc269', side:THREE.DoubleSide,
    polygonOffset:true, polygonOffsetFactor:-3, polygonOffsetUnits:-3});
  const selectedEdge = new THREE.LineBasicMaterial({color:'#fff1cb'});
  let selectedLayer:number | undefined;
  const render = () => renderer.render(scene, camera);
  function clearHighlight() {
    for (const object of highlight.children) (object as THREE.Mesh | THREE.LineSegments).geometry.dispose();
    highlight.clear();
  }
  function showLayers() {
    for (const {layer, mesh} of parts.values()) mesh.visible = props.visible.has(layer.id);
    models.visible = props.showRhino;
    highlight.visible = props.showRhino && (selectedLayer === undefined || props.visible.has(selectedLayer));
    render();
  }
  function fit() {
    const bounds = new THREE.Box3().setFromObject(models);
    if (bounds.isEmpty()) return;
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, .3);
    const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
    const distance = radius / Math.sin(Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect))) * 1.04;
    controls.target.copy(sphere.center);
    camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(1.2, .68, 1.6).normalize(), distance);
    camera.near = Math.max(radius / 10000, .005);
    camera.far = Math.max(radius * 100, distance * 4);
    camera.updateProjectionMatrix();
    controls.update();
    render();
  }
  const resize = new ResizeObserver(() => {
    const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
  });
  resize.observe(container);
  controls.addEventListener('change', render);
  const pointer = new THREE.Vector2();
  const caster = new THREE.Raycaster();
  let down = [0, 0];
  function start(event: PointerEvent) { down = [event.clientX, event.clientY]; }
  function pick(event: PointerEvent) {
    if (event.button !== 0 || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 5 || !props.showRhino) return;
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    caster.setFromCamera(pointer, camera);
    const hit = caster.intersectObjects([...parts.values()].map(row => row.mesh).filter(mesh => mesh.visible), false)[0];
    clearHighlight();
    if (hit?.faceIndex == null) { render(); return; }
    const row = parts.get(hit.object.userData.layer);
    if (!row) return;
    const face = hit.faceIndex;
    let low = 0, high = row.layer.spans.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (row.layer.spans[middle].end <= face) low = middle + 1;
      else high = middle;
    }
    const span = row.layer.spans[low];
    if (!span) return;
    const source = row.mesh.geometry;
    const position = source.getAttribute('position');
    const indices = source.index!.array;
    const offset = (row.layer.spans[low - 1]?.end ?? 0) * 3, end = span.end * 3;
    const vertices = new Float32Array((end - offset) * 3);
    for (let i = offset; i < end; i++) {
      const attributeIndex = indices[i], target = (i - offset) * 3;
      vertices[target] = position.getX(attributeIndex);
      vertices[target + 1] = position.getY(attributeIndex);
      vertices[target + 2] = position.getZ(attributeIndex);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    highlight.add(new THREE.Mesh(geometry, selectedFill));
    if (vertices.length <= 270000) highlight.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry), selectedEdge));
    selectedLayer = row.layer.id;
    emit('pick', row.layer, span);
    showLayers();
  }
  canvas.addEventListener('pointerdown', start);
  canvas.addEventListener('pointerup', pick);
  redraw = showLayers;
  reset = fit;
  const cleanIfc = () => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    ifc.traverse(child => {
      if (child instanceof THREE.Mesh) {
        geometries.add(child.geometry);
        materials.add(child.material);
      }
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
    ifc.clear();
  };
  let loadedRegistration = '';
  updateOverlay = async () => {
    ifc.visible = props.showIfc;
    const registration = props.registration;
    const key = JSON.stringify(registration);
    if (!props.showIfc || !registration || loadedRegistration === key) { render(); return; }
    overlayRequest?.abort();
    overlayRequest = new AbortController();
    const signal = overlayRequest.signal;
    cleanIfc();
    overlayError.value = '';
    try {
      const response = await fetch('/api/v1/' + resource + '/overlay', { signal });
      if (!response.ok) throw Error('现行发布版 IFC 无法叠加，请检查配准及整栋几何。');
      const preview = await response.json() as MeshPreview;
      if (signal.aborted) return;
      const cache = new Map<number,THREE.BufferGeometry>();
      const material = new THREE.MeshStandardMaterial({ color:'#75cce9', transparent:true, opacity:.35, depthWrite:false, side:THREE.DoubleSide });
      for (const {geometry:id, matrix} of preview.instances) {
        const definition = preview.meshes[id];
        if (!definition) continue;
        let geometry = cache.get(id);
        if (!geometry) {
          geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.Float32BufferAttribute(definition.position, 3));
          geometry.setAttribute('normal', new THREE.Float32BufferAttribute(definition.normal, 3));
          geometry.setIndex(definition.indices);
          cache.set(id, geometry);
        }
        const member = new THREE.Mesh(geometry, material);
        member.matrix.fromArray(matrix);
        member.matrixAutoUpdate = false;
        ifc.add(member);
      }
      if (!ifc.children.length) { material.dispose(); throw Error('发布模型没有可叠加的几何。'); }
      const angle = THREE.MathUtils.degToRad(registration.rotation);
      const center = new THREE.Vector3(index.origin[0], index.origin[2], -index.origin[1]);
      const translation = new THREE.Vector3(registration.east, registration.up, -registration.north);
      // Registration places the original Rhino origin in the displayed IFC coordinate frame.
      const inverse = new THREE.Matrix4().makeRotationY(-angle);
      ifc.matrix.makeTranslation(-center.x, -center.y, -center.z).multiply(inverse)
        .multiply(new THREE.Matrix4().makeTranslation(-translation.x, -translation.y, -translation.z));
      ifc.matrixAutoUpdate = false;
      ifc.matrixWorldNeedsUpdate = true;
      loadedRegistration = key;
      ifc.visible = props.showIfc;
      render();
    } catch (reason) {
      if (!signal.aborted) overlayError.value = (reason as Error).message;
    }
  };
  let nextLayer = 0;
  async function readLayer() {
    for (;;) {
      const layer = index.layers[nextLayer++];
      if (!layer || request.signal.aborted) return;
      const response = await fetch('/api/v1/' + resource + '/layers/' + layer.id, { signal:request.signal });
      if (!response.ok) throw Error('图层加载失败。请刷新三维页面重试。');
      const bytes = await response.arrayBuffer();
      if (request.signal.aborted) return;
      const file = new DataView(bytes);
      const length = file.getUint32(0, true), count = file.getUint32(4, true);
      if (8 + (length + count) * 4 !== bytes.byteLength) throw Error('图层预览文件不完整。');
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bytes, 8, length), 3));
      geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(bytes, 8 + length * 4, count), 1));
      geometry.computeVertexNormals();
      const {r,g,b} = layer.color;
      const shade = r + g + b > 90 ? new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace) : new THREE.Color('#8eaac4');
      const material = new THREE.MeshStandardMaterial({color:shade, roughness:.76, side:THREE.DoubleSide});
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData.layer = layer.id;
      parts.set(layer.id, {layer, mesh});
      models.add(mesh);
      loaded.value++;
    }
  }
  void Promise.all(Array.from({length:4}, () => readLayer())).then(() => {
    if (request.signal.aborted) return;
    fit();
    showLayers();
  }).catch(reason => {
    if (!request.signal.aborted) {
      error.value = (reason as Error).message;
      fit();
      showLayers();
      request.abort();
    }
  }).finally(() => { if (!request.signal.aborted || error.value) loading.value = 0; });
  cleanup(() => {
    request.abort();
    overlayRequest?.abort();
    resize.disconnect();
    controls.dispose();
    canvas.removeEventListener('pointerdown', start);
    canvas.removeEventListener('pointerup', pick);
    cleanIfc();
    clearHighlight();
    selectedFill.dispose();
    selectedEdge.dispose();
    for (const {mesh} of parts.values()) { mesh.geometry.dispose(); mesh.material.dispose(); }
    renderer.dispose();
    canvas.remove();
    redraw = () => {};
    reset = () => {};
    updateOverlay = () => {};
  });
}, {flush:'post'});

</script>
<template>
  <div class="rhino-viewport">
    <div ref="host" class="rhino-canvas"></div>
    <div v-if="loading && !error" class="rhino-canvas-status" role="status">正在加载图层 {{loaded}} / {{loading}}</div>
    <div v-if="error || overlayError" class="rhino-canvas-status" role="alert">{{error || overlayError}}</div>
    <button class="button compact rhino-reset" type="button" :disabled="!loaded" @click="reset">恢复整模视角</button>
  </div>
</template>
<style scoped>
.rhino-viewport {position:relative; min-width:0; color:#e9f6fc}
.rhino-canvas {height:clamp(340px,calc(100dvh - 556px),850px); min-width:0; overflow:hidden; border-radius:8px; background:#0c2031}
.rhino-canvas-status {position:absolute; top:12px; left:12px; padding:.55rem .75rem; background:#163449; border-radius:6px}
.rhino-reset {position:absolute; right:12px; bottom:12px}
</style>
