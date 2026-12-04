import * as THREE from 'three';
import { addFoliage, rindGeometry, studioEnvironment, surface } from './orange-scene.js';
import peelUrl from './art/orange-peel.webp';
import poresUrl from './art/orange-pores.webp';
import leafUrl from './art/orange-leaf.webp';
import fleshUrl from './art/orange-flesh.webp';

const { clamp, lerp, smootherstep } = THREE.MathUtils;
const TAU = 2 * Math.PI;
const DEW_COUNT = 29;

function cutHalf(side, rind, flesh) {
  const group = new THREE.Group();
  const start = side < 0 ? -Math.PI / 2 : Math.PI / 2;
  const shell = new THREE.SphereGeometry(1, 64, 48, start, Math.PI);
  const source = new THREE.Vector3();
  const positions = shell.attributes.position;
  const uv = shell.attributes.uv;
  for (let i = 0; i < positions.count; i++) {
    surface(source.fromBufferAttribute(positions, i), source);
    positions.setXYZ(i, source.x, source.y, source.z);
    uv.setX(i, start / TAU + uv.getX(i) * 0.5);
  }
  shell.computeVertexNormals();
  group.add(new THREE.Mesh(shell, rind));

  const top = new THREE.CircleGeometry(1, 128);
  const cut = top.attributes.position;
  for (let i = 0; i < cut.count; i++) {
    source.set(0, cut.getY(i), side * cut.getX(i));
    surface(source, source);
    cut.setXYZ(i, 0, source.y, source.z);
  }
  top.computeVertexNormals();
  group.add(new THREE.Mesh(top, flesh));
  return group;
}

function drawSegment(angle, arc) {
  const shape = new THREE.Shape();
  shape.moveTo(0.082 * Math.cos(angle), 0.082 * Math.sin(angle));
  shape.absarc(0, 0, 0.856, angle, angle + arc, false);
  shape.lineTo(0.082 * Math.cos(angle + arc), 0.082 * Math.sin(angle + arc));
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    curveSegments: 15, depth: 0.102, steps: 1, bevelEnabled: true, bevelSize: 0.016, bevelThickness: 0.016, bevelSegments: 2,
  });
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, position.getX(i) / 2 + 0.5, position.getY(i) / 2 + 0.5);
  }
  return geometry;
}

function juiceRibbon(start, length, radius, width, elevation) {
  const sections = 96;
  const ringSize = 19;
  const positions = [];
  const uv = [];
  const indices = [];
  for (let i = 0; i <= sections; i++) {
    const t = i / sections;
    const angle = start + t * length;
    const reach = radius * (0.84 + 0.16 * t) + 0.09 * Math.sin(t * 8.2);
    const envelope = 0.012 + width * Math.sin(Math.PI * t) ** 0.67 * (0.85 + 0.15 * Math.sin(19 * t));
    const height = elevation + 0.26 * Math.cos(t * 5.5) + 0.25 * Math.sin(angle * 1.25);
    for (let j = 0; j < ringSize; j++) {
      const loop = TAU * j / (ringSize - 1);
      const rim = envelope * (1 + 0.17 * Math.cos(t * 63 + Math.cos(loop) * 3.2));
      const radial = Math.cos(loop) * rim * 0.53;
      const y = height + Math.sin(loop) * rim;
      positions.push(Math.cos(angle) * (reach + radial), y, Math.sin(angle) * (reach + radial) * 0.72);
      uv.push(t, j / (ringSize - 1));
      if (i < sections && j < ringSize - 1) {
        const a = i * ringSize + j;
        indices.push(a, a + ringSize + 1, a + 1, a, a + ringSize, a + ringSize + 1);
      }
    }
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  result.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  result.setIndex(indices);
  result.computeVertexNormals();
  return result;
}

function droplets() {
  let state = 671;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  return Array.from({ length: 154 }, (_, index) => {
    const angle = random() * TAU;
    const speed = 0.7 + random() * 1.7;
    return {
      x: Math.cos(angle), z: Math.sin(angle),
      burst: 0.47 + random() * 0.32,
      radius: 0.009 + random() ** 2.8 * (index < 12 ? 0.063 : 0.052),
      height: random() * 1.7 - 0.75,
      speed,
      tilt: random() * TAU,
      wet: index < DEW_COUNT,
    };
  });
}

export async function mountOrangeFilm(container, signal, onLost) {
  const loader = new THREE.TextureLoader();
  const pending = [peelUrl, poresUrl, leafUrl, fleshUrl].map(url => {
    let texture;
    const ready = new Promise((resolve, reject) => { texture = loader.load(url, resolve, undefined, reject); });
    return { texture, ready };
  });
  const textures = pending.map(item => item.texture);
  let renderer;
  try {
    await Promise.all(pending.map(item => item.ready));
    signal.throwIfAborted();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' });
    if (!context) throw new Error('Orange film requires WebGL 2.');
    renderer = new THREE.WebGLRenderer({ canvas, context });
  } catch (error) {
    textures.forEach(texture => texture.dispose());
    throw error;
  }
  const [peel, pores, leaf, flesh] = textures;
  peel.colorSpace = leaf.colorSpace = flesh.colorSpace = THREE.SRGBColorSpace;
  for (const texture of [peel, pores]) {
    texture.offset.x = 0.305;
    texture.wrapS = THREE.RepeatWrapping;
  }
  for (const texture of textures) texture.anisotropy = Math.min(6, renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 25);
  const environment = studioEnvironment(renderer);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.78;
  const key = new THREE.DirectionalLight('#ffdaa9', 2.83);
  key.position.set(3.5, 3.8, 4);
  const fill = new THREE.DirectionalLight('#ffe5d8', 1.06);
  fill.position.set(-3, 0.7, 3);
  const rim = new THREE.DirectionalLight('#ff8e47', 4.20);
  rim.position.set(4, 1.7, -3.8);
  scene.add(key, fill, rim, new THREE.HemisphereLight('#fff0c9', '#5e130e', 0.89));

  const rind = new THREE.MeshPhysicalMaterial({
    map: peel, bumpMap: pores, bumpScale: 0.036, roughness: 0.51,
    clearcoat: 0.27, clearcoatRoughness: 0.27,
  });
  const pulp = new THREE.MeshPhysicalMaterial({
    map: flesh, bumpMap: flesh, bumpScale: 0.023, roughness: 0.43,
    clearcoat: 0.32, clearcoatRoughness: 0.18, side: THREE.DoubleSide,
  });
  const whole = new THREE.Group();
  whole.add(new THREE.Mesh(rindGeometry(), rind));
  addFoliage(whole, leaf);
  const left = cutHalf(-1, rind, pulp);
  addFoliage(left, leaf);
  const right = cutHalf(1, rind, pulp);
  scene.add(whole, left, right);

  const skin = new THREE.MeshPhysicalMaterial({ color: '#b93822', roughness: 0.48, clearcoat: 0.25 });
  const pieces = [0.23, 2.48, 4.61].map((a, index) => {
    const model = new THREE.Mesh(drawSegment(a, 0.55), [pulp, skin]);
    scene.add(model);
    return { model, angle: a + 0.275, offset: index * 0.085 };
  });

  const juice = new THREE.MeshPhysicalMaterial({
    color: '#c53b0c', roughness: 0.19, metalness: 0.48, transparent: true, opacity: 0.78,
    clearcoat: 0.88, clearcoatRoughness: 0.09, side: THREE.DoubleSide,
  });
  const dew = new THREE.MeshPhysicalMaterial({
    color: '#ab7055', roughness: 0.18, metalness: 0.62, transparent: true, opacity: 0.58,
    clearcoat: 0.98, clearcoatRoughness: 0.06,
  });
  const streams = [
    juiceRibbon(-0.93, 5.21, 2.05, 0.123, -0.54),
    juiceRibbon(0.47, 3.86, 2.16, 0.087, 0.19),
    juiceRibbon(2.03, 2.65, 1.88, 0.065, 0.63),
  ].map((geometry, index) => {
    const model = new THREE.Mesh(geometry, juice);
    scene.add(model);
    return { model, count: geometry.index.count, delay: index * 0.075 };
  });
  const dropData = droplets();
  const dropShape = new THREE.SphereGeometry(1, 14, 9);
  const spray = new THREE.InstancedMesh(dropShape, juice, dropData.length - DEW_COUNT);
  const mist = new THREE.InstancedMesh(dropShape, dew, DEW_COUNT);
  spray.frustumCulled = mist.frustumCulled = false;
  scene.add(spray, mist);

  const canvas = renderer.domElement;
  renderer.setClearColor(0, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.45));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  container.appendChild(canvas);

  const stamp = new THREE.Object3D();
  let frame = 0;
  let progress = 0;
  let aspect = 1;
  let disposed = false;

  function render() {
    frame = 0;
    if (disposed) return;
    const t = progress;
    const opening = smootherstep(t, 0.14, 0.63);
    const separation = smootherstep(t, 0.31, 0.78);
    const orbit = smootherstep(t, 0.49, 0.95);
    const floating = smootherstep(t, 0.0, 0.34);
    camera.position.set(0.12 * Math.sin(t * 2.5), 0.255 + 0.15 * t, lerp(4.08, 6.9, opening));
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(34 / 2)) / Math.min(1, aspect / 1.04)));
    camera.lookAt(0, 0.13, 0);
    camera.updateProjectionMatrix();

    whole.visible = t <= 0.14;
    whole.rotation.set(-0.10, -0.29 + t * 3.0, 0.08);
    left.visible = right.visible = !whole.visible;
    const yaw = -0.29 + t * 3.0 * (1 - opening);
    left.position.set(-opening * 1.02, opening * 0.25, -opening * 0.31);
    right.position.set(opening * 1.13, -opening * 0.27, opening * 0.07);
    left.rotation.set(-0.10 + opening * 0.22, yaw - opening * 0.93, 0.08 + opening * 0.19);
    right.rotation.set(-0.10 - opening * 0.09, yaw + opening * 1.98, 0.08 - opening * 0.15);

    for (const { model, angle, offset } of pieces) {
      const progress = smootherstep(t, 0.44 + offset, 0.89);
      const size = smootherstep(t, 0.41 + offset, 0.61 + offset);
      model.visible = size > .01;
      model.scale.setScalar(size * 0.79);
      model.position.set(Math.cos(angle) * progress * 0.76, Math.sin(angle) * progress * 0.74, 0.12 + progress * 1.00);
      model.rotation.set(0.16 + progress * 0.41, -0.29 + progress * 0.72, 0.2 + progress * 0.15);
    }
    for (const { model, count, delay } of streams) {
      const coverage = smootherstep(t, 0.48 + delay, 0.93 + delay * 0.35);
      model.visible = coverage > 0.004;
      model.geometry.setDrawRange(0, Math.floor(count * coverage / 6) * 6);
      model.scale.setScalar(0.63 + orbit * 0.37);
      model.rotation.y = -0.86 + orbit * 0.65 + delay;
      model.position.y = separation * 0.12;
    }
    dropData.forEach((drop, index) => {
      const age = clamp((t - drop.burst) / 0.44, 0, 1);
      const active = drop.wet ? 0.59 + floating * 0.41 : smootherstep(age, 0, 0.16);
      const distance = drop.wet ? 1.10 + 1.04 * floating + Math.sin(t * 7 + drop.tilt) * 0.13 : 1.05 + age * drop.speed;
      stamp.position.set(drop.x * distance, drop.height + (drop.wet ? floating * 0.42 : age * 1.99 - age * age * 2.09), drop.z * distance * 0.76);
      stamp.rotation.set(age * drop.tilt, 0, drop.tilt * 0.5);
      stamp.scale.setScalar(Math.max(0.00001, drop.radius * active));
      stamp.scale.y *= 1 + age * 0.85;
      stamp.updateMatrix();
      const target = drop.wet ? mist : spray;
      target.setMatrixAt(drop.wet ? index : index - DEW_COUNT, stamp.matrix);
    });
    spray.instanceMatrix.needsUpdate = true;
    mist.instanceMatrix.needsUpdate = true;
    renderer.render(scene, camera);
  }

  function schedule() {
    if (!frame && !disposed) frame = requestAnimationFrame(render);
  }
  function resize() {
    const { width, height } = container.getBoundingClientRect();
    if (!width || !height) return;
    aspect = camera.aspect = width / height;
    renderer.setSize(width, height, false);
    schedule();
  }
  function lost(event) {
    event.preventDefault();
    onLost();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  canvas.addEventListener('webglcontextlost', lost);
  resize();

  return {
    seek(value) {
      progress = value;
      schedule();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      const geometries = new Set();
      const materials = new Set();
      scene.traverse(item => {
        if (!item.isMesh) return;
        geometries.add(item.geometry);
        if (Array.isArray(item.material)) item.material.forEach(material => materials.add(material));
        else materials.add(item.material);
        if (item.isInstancedMesh) item.dispose();
      });
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      textures.forEach(texture => texture.dispose());
      environment.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
