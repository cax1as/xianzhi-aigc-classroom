import * as THREE from 'three';
import peelUrl from './art/orange-peel.webp';
import poreUrl from './art/orange-pores.webp';
import leafUrl from './art/orange-leaf.webp';

const clamp = THREE.MathUtils.clamp;
const up = new THREE.Vector3(0, 1, 0);

function surface(direction, target) {
  const { x, y, z } = direction;
  const azimuth = Math.atan2(z, x);
  const shoulder = 0.023 * Math.cos(azimuth * 3 + 0.9) * (1 - y * y);
  const lobes = 0.018 * Math.cos(azimuth * 7 + y * 2) * Math.abs(y) ** 5;
  const radius = 1 + shoulder + lobes + 0.013 * Math.sin(y * 7 + azimuth * 2) * (1 - y * y);
  return target.set(x * radius, y * 0.944 * radius - 0.038 * y * Math.abs(y) ** 15, z * radius);
}

function rindGeometry() {
  const mesh = new THREE.SphereGeometry(1, 112, 72);
  const positions = mesh.attributes.position;
  const point = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i);
    surface(point, point);
    positions.setXYZ(i, point.x, point.y, point.z);
  }
  mesh.computeVertexNormals();
  // SphereGeometry duplicates vertices at the texture seam. Keep their lighting continuous.
  const normal = mesh.attributes.normal;
  const across = new THREE.Vector3();
  for (let row = 0; row <= 72; row++) {
    const first = row * 113;
    const last = first + 112;
    point.fromBufferAttribute(normal, first).add(across.fromBufferAttribute(normal, last)).normalize();
    normal.setXYZ(first, point.x, point.y, point.z);
    normal.setXYZ(last, point.x, point.y, point.z);
  }
  return mesh;
}

function addFoliage(fruit, leafTexture) {
  const twigCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.09, 0.88, 0.053), new THREE.Vector3(0.095, 0.99, 0.063),
    new THREE.Vector3(0.18, 1.13, 0.06), new THREE.Vector3(0.23, 1.23, 0.042),
  ]);
  const twig = new THREE.Mesh(new THREE.TubeGeometry(twigCurve, 14, 0.031, 8), new THREE.MeshStandardMaterial({ color: '#67512b', roughness: 0.82 }));
  fruit.add(twig);

  const calyxGeometry = new THREE.SphereGeometry(1, 10, 6);
  const calyx = new THREE.MeshStandardMaterial({ color: '#526025', roughness: 0.82 });
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 0.4;
    const part = new THREE.Mesh(calyxGeometry, calyx);
    part.position.set(0.06 + 0.075 * Math.cos(angle), 0.902, 0.065 + 0.075 * Math.sin(angle));
    part.rotation.y = -angle;
    part.scale.set(0.083, 0.018, 0.033);
    fruit.add(part);
  }

  const leaf = new THREE.PlaneGeometry(1, 1, 42, 16);
  const position = leaf.attributes.position;
  const uv = leaf.attributes.uv;
  for (let i = 0; i < position.count; i++) {
    const progress = 1 - uv.getX(i);
    const width = uv.getY(i) - 0.5;
    const fold = Math.abs(width) ** 1.5 * Math.sin(progress * Math.PI);
    position.setXYZ(i,
      0.16 - 1.16 * progress,
      1.09 + 0.17 * Math.sin(progress * Math.PI) - 0.25 * progress + width * 0.49 - fold * 0.25,
      0.08 + 0.42 * progress + width * 0.46 - fold * 0.30,
    );
  }
  leaf.computeVertexNormals();
  fruit.add(new THREE.Mesh(leaf, new THREE.MeshPhysicalMaterial({
    map: leafTexture, alphaTest: 0.48, side: THREE.DoubleSide, roughness: 0.51,
    clearcoat: 0.25, clearcoatRoughness: 0.32, envMapIntensity: 0.65,
  })));
}

function addCondensation(fruit) {
  const geometry = new THREE.SphereGeometry(1, 18, 10);
  const material = new THREE.MeshPhysicalMaterial({
    color: '#fff1d8', transmission: 1, thickness: 0.058, ior: 1.333,
    roughness: 0.087, clearcoat: 0.65, clearcoatRoughness: 0.08, envMapIntensity: 1.2,
  });
  const count = 83;
  const beads = new THREE.InstancedMesh(geometry, material, count);
  const placement = new THREE.Object3D();
  const normal = new THREE.Vector3();
  let seed = 13457;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const y = random() * 1.78 - 0.9;
    const angle = random() * Math.PI * 2;
    const horizontal = Math.sqrt(1 - y * y);
    normal.set(Math.cos(angle) * horizontal, y, Math.sin(angle) * horizontal);
    const radius = 0.010 + random() ** 2.55 * 0.036;
    surface(normal, placement.position).addScaledVector(normal, 0.001);
    placement.quaternion.setFromUnitVectors(up, normal);
    placement.scale.set(radius * (0.68 + random() * 0.30), radius * 0.43, radius * (1 + random() * 0.26));
    placement.updateMatrix();
    beads.setMatrixAt(i, placement.matrix);
  }
  fruit.add(beads);
}

function studioEnvironment(renderer) {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color('#2a1f1a');
  const panels = [
    [[2, 3], [2.6, 3.2, 1.8], '#ffe1bc', 3.8],
    [[4, 3], [-2.5, 1.3, 2.4], '#ffceb0', 1.4],
    [[0.9, 3.8], [2.3, 1.0, -2.1], '#ff924f', 4.8],
    [[4, 2], [0, -2.8, 1], '#a3371a', 0.5],
  ];
  for (const [size, xyz, color, intensity] of panels) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) }));
    panel.position.set(...xyz);
    panel.lookAt(0, 0, 0);
    studio.add(panel);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const backdrop = pmrem.fromScene(studio, 0.05, 0.1, 30, { size: 128 });
  pmrem.dispose();
  studio.children.forEach(panel => { panel.geometry.dispose(); panel.material.dispose(); });
  return backdrop;
}

export { surface, rindGeometry, addFoliage, studioEnvironment };

export async function mountOrange(container, controls, signal, onLost) {
  const loader = new THREE.TextureLoader();
  const handles = [peelUrl, poreUrl, leafUrl].map(url => {
    let texture;
    const ready = new Promise((resolve, reject) => { texture = loader.load(url, resolve, undefined, reject); });
    return { texture, ready };
  });
  const textures = handles.map(handle => handle.texture);
  let renderer;
  try {
    await Promise.all(handles.map(handle => handle.ready));
    signal.throwIfAborted();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' });
    if (!context) throw new Error('WebGL 2 is unavailable.');
    renderer = new THREE.WebGLRenderer({ canvas, context });
  } catch (error) {
    textures.forEach(texture => texture.dispose());
    throw error;
  }
  const [peel, pores, leaf] = textures;
  peel.colorSpace = leaf.colorSpace = THREE.SRGBColorSpace;
  for (const texture of [peel, pores]) {
    texture.offset.x = 0.305;
    texture.wrapS = THREE.RepeatWrapping;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  renderer.setClearColor(0, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, matchMedia('(pointer: coarse)').matches ? 1.32 : 1.6));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.transmissionResolutionScale = 0.55;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(29, 1, 0.1, 20);
  camera.position.set(0, 0.19, 5.15);
  const environment = studioEnvironment(renderer);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.8;
  scene.add(new THREE.HemisphereLight('#ffe2c2', '#57150d', 0.82));
  const key = new THREE.DirectionalLight('#ffcf9c', 2.85);
  key.position.set(3.9, 3.4, 2.2);
  const fill = new THREE.DirectionalLight('#ffe1c1', 0.42);
  fill.position.set(-3, 0.1, 4);
  const rim = new THREE.DirectionalLight('#ff742b', 3.05);
  rim.position.set(3, 1.1, -3);
  scene.add(key, fill, rim);

  const fruit = new THREE.Group();
  scene.add(fruit);
  fruit.add(new THREE.Mesh(rindGeometry(), new THREE.MeshPhysicalMaterial({
    map: peel, bumpMap: pores, bumpScale: 0.032, roughness: 0.56,
    clearcoat: 0.25, clearcoatRoughness: 0.30, envMapIntensity: 0.95,
  })));
  addFoliage(fruit, leaf);
  addCondensation(fruit);

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = matchMedia('(pointer: coarse)');
  const shadow = controls.querySelector('.orange-shadow');
  let frame = 0;
  let then = 0;
  let start = 0;
  let visible = true;
  let active = true;
  let disposed = false;
  let pointer = null;
  let yaw = -0.07;
  let pitch = 0.025;
  let velocityX = 0;
  let velocityY = 0;
  let lastInteraction = -10000;

  function draw(now) {
    if (!start) start = now;
    const dt = then ? clamp((now - then) / 1000, 0, 0.05) : 0;
    then = now;
    if (pointer === null && !reduced.matches) {
      yaw += velocityX * dt;
      pitch = clamp(pitch + velocityY * dt, -0.64, 0.64);
      velocityX *= Math.exp(-dt * 5.2);
      velocityY *= Math.exp(-dt * 7.3);
    }
    const rest = reduced.matches || pointer !== null ? 0 : Math.min(1, Math.max(0, (now - lastInteraction - 1100) / 1800));
    const phase = (now - start) / 1000;
    fruit.position.y = reduced.matches ? 0 : Math.sin(phase * 1.15) * 0.037;
    fruit.rotation.set(pitch, yaw + Math.sin(phase * 0.55) * 0.095 * rest, -0.055, 'YXZ');
    if (shadow) shadow.style.scale = `${1 + fruit.position.y * 0.33} ${1 + fruit.position.y * 0.32}`;
    renderer.render(scene, camera);
  }

  function tick(now) {
    frame = 0;
    if (!active || !visible || reduced.matches) return;
    if (!coarse.matches || now - then >= 28) draw(now);
    frame = requestAnimationFrame(tick);
  }

  function refresh() {
    if (!active) return;
    draw(performance.now());
    if (visible && !reduced.matches && !frame) frame = requestAnimationFrame(tick);
  }

  function resize() {
    const { width, height } = container.getBoundingClientRect();
    if (!width || !height) return;
    camera.aspect = width / height;
    const angle = THREE.MathUtils.degToRad(29 / 2);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(angle) / Math.min(1, camera.aspect / 0.88)));
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    refresh();
  }

  function down(event) {
    if (pointer || event.button !== 0) return;
    controls.setPointerCapture(event.pointerId);
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() };
    controls.dataset.dragging = 'true';
    lastInteraction = pointer.time;
    velocityX = velocityY = 0;
    refresh();
  }

  function move(event) {
    if (!pointer || pointer.id !== event.pointerId) return;
    const now = performance.now();
    const elapsed = clamp((now - pointer.time) / 1000, 0.012, 0.10);
    const dx = (event.clientX - pointer.x) * 0.0109;
    const dy = (event.clientY - pointer.y) * 0.007;
    yaw += dx;
    pitch = clamp(pitch + dy, -0.64, 0.64);
    velocityX = clamp(dx / elapsed, -9, 9) * 0.52;
    velocityY = clamp(dy / elapsed, -4, 4) * 0.38;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, time: now };
    if (reduced.matches) refresh();
  }

  function release(event) {
    if (!pointer || pointer.id !== event.pointerId) return;
    lastInteraction = performance.now();
    if (lastInteraction - pointer.time > 95 || event.type === 'pointercancel') velocityX = velocityY = 0;
    pointer = null;
    delete controls.dataset.dragging;
    if (controls.hasPointerCapture(event.pointerId)) controls.releasePointerCapture(event.pointerId);
  }

  function keyboard(event) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(event.key)) return;
    event.preventDefault();
    lastInteraction = performance.now();
    velocityX = velocityY = 0;
    switch (event.key) {
      case 'ArrowLeft': yaw -= 0.24; break;
      case 'ArrowRight': yaw += 0.24; break;
      case 'ArrowUp': pitch = clamp(pitch - 0.13, -0.64, 0.64); break;
      case 'ArrowDown': pitch = clamp(pitch + 0.13, -0.64, 0.64); break;
      case 'Home': yaw = -0.07; pitch = 0.025; break;
    }
    refresh();
  }

  function contextLost(event) {
    event.preventDefault();
    active = false;
    cancelAnimationFrame(frame);
    onLost();
  }

  const sizeObserver = new ResizeObserver(resize);
  const viewportObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) { then = 0; refresh(); }
  });
  const listeners = { pointerdown: down, pointermove: move, pointerup: release, pointercancel: release, lostpointercapture: release, keydown: keyboard };
  Object.entries(listeners).forEach(([event, listener]) => controls.addEventListener(event, listener));
  canvas.addEventListener('webglcontextlost', contextLost);
  reduced.addEventListener('change', refresh);
  sizeObserver.observe(container);
  viewportObserver.observe(container);
  resize();

  return () => {
    if (disposed) return;
    disposed = true;
    active = false;
    cancelAnimationFrame(frame);
    Object.entries(listeners).forEach(([event, listener]) => controls.removeEventListener(event, listener));
    canvas.removeEventListener('webglcontextlost', contextLost);
    reduced.removeEventListener('change', refresh);
    viewportObserver.disconnect();
    sizeObserver.disconnect();
    const geometries = new Set();
    const materials = new Set();
    scene.traverse(item => {
      if (!item.isMesh) return;
      geometries.add(item.geometry);
      materials.add(item.material);
      if (item.isInstancedMesh) item.dispose();
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
    textures.forEach(texture => texture.dispose());
    environment.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
}
