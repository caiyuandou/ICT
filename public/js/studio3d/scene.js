import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const ASSET_PATH = '/seed/studio3d/';
const FOOTWEAR_MASK = 1;
const DENIM_MASK = 2;
const EAR_HEIGHT = 1.512;
const EAR_DEPTH = 0.049;
const EAR_OFFSET = 0.076;

const cameras = {
  full: { target: [0, 0.83, 0.035], offset: [0.62, 0.11, 3.05] },
  fabric: { target: [0, 1.2, 0.105], offset: [0.28, 0.02, 0.8] },
  ears: { target: [0.036, 1.538, 0.064], offset: [0.23, 0.008, 0.43] },
};
const lighting = {
  studio: { background: '#b9ada2', floor: '#72675d', key: '#fff5e9', keyIntensity: 2.65, fill: '#e2eaff', fillIntensity: 0.54 },
  daylight: { background: '#c4c9cb', floor: '#818788', key: '#e4f0ff', keyIntensity: 2.7, fill: '#fff4dc', fillIntensity: 0.82 },
};

function weaveTexture(renderer) {
  const canvas = document.createElement('canvas');
  const size = 96;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const y = row * Math.PI / 4;
      const x = column * Math.PI / 4;
      const pixel = (row * size + column) * 4;
      image.data[pixel] = 128 + 31 * Math.cos(x) * (0.63 + 0.37 * Math.sin(y));
      image.data[pixel + 1] = 128 + 29 * Math.cos(y) * (0.63 - 0.37 * Math.sin(x));
      image.data[pixel + 2] = 250;
      image.data[pixel + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(27, 27);
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

function preparePose(model) {
  model.updateMatrixWorld(true);
  const upArm = new THREE.Vector3(0, 0, 1);
  for (const name of ['upperarm_l', 'upperarm_r']) {
    const bone = model.getObjectByName(name);
    if (!bone?.parent) continue;
    const side = Math.sign(bone.getWorldPosition(new THREE.Vector3()).x);
    const parentRotation = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    const relaxed = new THREE.Quaternion().setFromAxisAngle(upArm, THREE.MathUtils.degToRad(-20 * side));
    bone.quaternion.premultiply(parentRotation.clone().invert().multiply(relaxed).multiply(parentRotation));
  }
  model.traverse((part) => {
    if (!part.isMesh) return;
    part.castShadow = true;
    part.receiveShadow = true;
    if (part.isSkinnedMesh) part.frustumCulled = false;
    const material = part.material;
    if (material?.alphaTest > 0 && !Array.isArray(material)) {
      material.alphaToCoverage = true;
      if (/^(Eyebrow|Eyelash)$/.test(material.name)) {
        material.alphaTest = 0.12;
        part.castShadow = false;
      }
    }
  });
  return model;
}

function garment(model, color, weave) {
  model.traverse((mesh) => {
    const source = mesh.material;
    if (!mesh.isMesh || !source?.name.startsWith('Cloth_')) return;
    if (!source.isMeshPhysicalMaterial) {
      const leather = source.name === 'Cloth_shoes';
      mesh.material = new THREE.MeshPhysicalMaterial({
        name: source.name,
        map: source.map,
        normalMap: source.normalMap || weave,
        normalScale: source.normalMap ? source.normalScale : new THREE.Vector2(0.32, 0.32),
        roughness: source.roughness,
        metalness: 0,
        side: source.side,
        sheen: leather ? 0.14 : 0.52,
        sheenRoughness: 0.75,
        sheenColor: new THREE.Color('#b4aba6'),
        clearcoat: leather ? 0.14 : 0,
        clearcoatRoughness: 0.62,
      });
      source.dispose();
    }
    mesh.material.color.set(color).multiplyScalar(1.28);
  });
  return model;
}

function addCoatDrape(mesh) {
  const positions = mesh.geometry.attributes.position;
  const normals = mesh.geometry.attributes.normal;
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i);
    if (y >= 0.83) continue;
    const x = positions.getX(i);
    const z = positions.getZ(i);
    const depth = z - 0.026;
    const angle = Math.atan2(depth, x);
    const vertical = THREE.MathUtils.smoothstep(0.83 - y, 0, 0.75);
    const first = angle * 6 + vertical * 1.4;
    const second = angle * 9 - vertical * 1.75;
    const displacement = vertical * (0.013 * Math.sin(first) + 0.005 * Math.sin(second));
    positions.setXYZ(i, x + displacement * Math.cos(angle),
      y + vertical * 0.003 * Math.sin(angle * 3), z + displacement * Math.sin(angle));

    const twist = vertical * (0.078 * Math.cos(first) + 0.045 * Math.cos(second)) / Math.max(0.24, Math.hypot(x, depth));
    const normalX = normals.getX(i);
    const normalZ = normals.getZ(i);
    normals.setXYZ(i, normalX * Math.cos(twist) + normalZ * Math.sin(twist), normals.getY(i),
      normalZ * Math.cos(twist) - normalX * Math.sin(twist));
  }
  positions.needsUpdate = true;
  normals.needsUpdate = true;
}

function addFasteners(model, mesh, isCoat) {
  model.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const forward = new THREE.Vector3(0, 0, -1);
  const material = new THREE.MeshPhysicalMaterial({
    color: isCoat ? '#503629' : '#e4d7bc', roughness: 0.39, clearcoat: 0.35,
  });
  const radius = isCoat ? 0.0083 : 0.0052;
  const geometry = new THREE.CylinderGeometry(radius * 0.88, radius, 0.0026, 24);
  const rows = isCoat ? [1.226, 1.134, 1.047, 0.972] : [1.329, 1.263, 1.196, 1.129, 1.061, 0.993, 0.935];
  const fasteners = new THREE.Group();
  for (const y of rows) {
    ray.set(new THREE.Vector3(isCoat ? -0.062 : 0.002, y, 0.5), forward);
    const front = ray.intersectObject(mesh, false)[0];
    if (!front) continue;
    const button = new THREE.Mesh(geometry, material);
    button.rotation.x = Math.PI / 2;
    button.position.copy(front.point);
    button.position.z += 0.0018;
    fasteners.add(button);
  }
  if (fasteners.children.length) model.add(fasteners);
  else {
    geometry.dispose();
    material.dispose();
  }
}

function finishModel(name, model) {
  preparePose(model);
  if (name === 'clothing_trenchcoat') {
    const mesh = model.getObjectByName('Cloth_trenchcoat');
    addCoatDrape(mesh);
    addFasteners(model, mesh, true);
  }
  if (name === 'clothing_shirt') addFasteners(model, model.getObjectByName('Cloth_shirt'), false);
  return model;
}

function bodyVisibility(mesh) {
  const whole = mesh.geometry.index;
  const zones = mesh.geometry.getAttribute('_cczone');
  const selections = new Map([[0, whole]]);
  return (mask) => {
    if (!zones || !whole) return;
    if (!selections.has(mask)) {
      const triangles = [];
      for (let i = 0; i < whole.count; i += 3) {
        const a = whole.getX(i);
        const b = whole.getX(i + 1);
        const c = whole.getX(i + 2);
        if ((zones.getX(a) & zones.getX(b) & zones.getX(c) & mask) === 0) triangles.push(a, b, c);
      }
      selections.set(mask, new THREE.BufferAttribute(whole.array.constructor.from(triangles), 1));
    }
    mesh.geometry.setIndex(selections.get(mask));
  };
}

function makeJewellery(id) {
  const pair = new THREE.Group();
  if (!id || id === 'none') return pair;
  const gold = { color: '#f2c16a', metalness: 0.98, roughness: 0.19, envMapIntensity: 1.7 };
  const pearl = {
    color: '#f9eddc', roughness: 0.29, clearcoat: 0.73, clearcoatRoughness: 0.26,
    iridescence: 0.22, iridescenceIOR: 1.32, iridescenceThicknessRange: [110, 240],
  };
  const crystal = {
    color: '#eaf3fb', roughness: 0.11, transmission: 0.54, thickness: 0.0028, ior: 1.8, clearcoat: 1,
  };
  const material = new THREE.MeshPhysicalMaterial(id === 'crystal-stud' ? crystal : id === 'pearl-stud' ? pearl : gold);
  for (const side of [-1, 1]) {
    const stud = new THREE.Group();
    stud.position.set(side * EAR_OFFSET, EAR_HEIGHT, EAR_DEPTH);
    stud.rotation.y = side * 0.5;
    let setting;
    if (id === 'gold-hoop') {
      setting = new THREE.Mesh(new THREE.TorusGeometry(0.0082, 0.00125, 12, 44), material);
      setting.position.set(0.001 * side, -0.008, 0.002);
      setting.rotation.y = side * 0.32;
    } else if (id === 'crystal-stud') {
      setting = new THREE.Mesh(new THREE.OctahedronGeometry(0.0051), material);
      setting.rotation.z = Math.PI / 4;
      setting.scale.z = 0.58;
      setting.position.z = 0.003;
    } else {
      const isPearl = id === 'pearl-stud';
      setting = new THREE.Mesh(new THREE.SphereGeometry(isPearl ? 0.0045 : 0.0036, 24, 18), material);
      setting.scale.z = 0.77;
      setting.position.z = 0.003;
    }
    stud.add(setting);
    pair.add(stud);
  }
  return pair;
}

function disposeObject(root, sharedTexture) {
  const resources = new Set();
  root.traverse((object) => {
    if (object.geometry) resources.add(object.geometry);
    for (const material of [].concat(object.material || [])) {
      resources.add(material);
      for (const value of Object.values(material)) {
        if (value?.isTexture && value !== sharedTexture) resources.add(value);
      }
    }
    if (object.isSkinnedMesh) resources.add(object.skeleton);
  });
  resources.forEach((resource) => resource.dispose());
}

function curvedBackdrop() {
  const points = [new THREE.Vector2(0, -0.013), new THREE.Vector2(1.45, -0.013)];
  for (let segment = 1; segment <= 24; segment++) {
    const turn = segment / 24 * Math.PI / 2;
    points.push(new THREE.Vector2(1.45 + 2.7 * Math.sin(turn), -0.013 + 2.7 * (1 - Math.cos(turn))));
  }
  points.push(new THREE.Vector2(4.15, 9));
  const shell = new THREE.Mesh(new THREE.LatheGeometry(points, 112),
    new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.BackSide }));
  shell.receiveShadow = true;
  return shell;
}

export function createStudioScene(stage, onContextLost) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.86;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.setAttribute('aria-label', '可旋转和缩放的三维试穿模特');
  stage.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.025, 40);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.minDistance = 0.23;
  controls.maxDistance = 5.4;
  controls.minPolarAngle = 0.48;
  controls.maxPolarAngle = 1.65;
  controls.zoomSpeed = 0.8;

  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(room, 0.035);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.63;
  room.dispose();
  pmrem.dispose();

  const floor = curvedBackdrop();
  const key = new THREE.DirectionalLight();
  key.position.set(-2.6, 3.4, 3.8);
  key.target.position.set(0, 0.85, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -1.5, right: 1.5, top: 1.6, bottom: -1.5, near: 0.25, far: 9 });
  key.shadow.normalBias = 0.014;
  key.shadow.bias = -0.00012;
  key.shadow.radius = 2.7;
  const fill = new THREE.DirectionalLight();
  fill.position.set(3.1, 1.9, 2.7);
  const rim = new THREE.DirectionalLight('#ffe7d1', 1.65);
  rim.position.set(1.7, 2.2, -2.3);
  const figure = new THREE.Group();
  scene.add(floor, key, key.target, fill, rim, figure);

  const meshLoader = new GLTFLoader();
  const models = new Map();
  const weave = weaveTexture(renderer);
  let destroyed = false;
  let frame = 0;
  let revision = 0;
  let jewelleryMesh = new THREE.Group();
  let setBodyMask;
  figure.add(jewelleryMesh);

  function requestFrame() {
    if (destroyed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      renderer.render(scene, camera);
    });
  }

  function fit(view = 'full') {
    const { target, offset } = cameras[view];
    controls.target.fromArray(target);
    camera.position.fromArray(offset).add(controls.target);
    if (view === 'full' && camera.aspect < 0.66) camera.position.z += (0.66 - camera.aspect) * 1.7;
    controls.update();
    requestFrame();
  }

  function setLighting(mode) {
    const profile = lighting[mode];
    scene.background.set(profile.background);
    floor.material.color.set(profile.floor);
    key.color.set(profile.key);
    key.intensity = profile.keyIntensity;
    fill.color.set(profile.fill);
    fill.intensity = profile.fillIntensity;
    requestFrame();
  }

  function getModel(name) {
    if (!models.has(name)) {
      const pending = meshLoader.loadAsync(ASSET_PATH + name + '.glb')
        .then(({ scene: loaded }) => finishModel(name, loaded))
        .catch((error) => {
          if (models.get(name) === pending) models.delete(name);
          throw error;
        });
      models.set(name, pending);
    }
    return models.get(name);
  }

  async function dress(top, bottom) {
    const change = ++revision;
    const coat = top.id === 'trenchcoat';
    const [body, hair, jeans, shoes, upper, tee] = await Promise.all([
      getModel('base_body'), getModel('hair_ponytail01'), getModel('clothing_jeans'),
      getModel('clothing_shoes'), getModel(top.asset), coat && getModel('clothing_tshirt'),
    ]);
    if (destroyed || change !== revision) return false;
    setBodyMask ||= bodyVisibility(body.getObjectByName('Body'));
    setBodyMask(FOOTWEAR_MASK | DENIM_MASK | top.mask | (coat ? 8 : 0));
    const skin = body.getObjectByName('Body');
    skin.material.color.set('#cf957b').multiplyScalar(1.31);
    const layers = [body, hair, garment(jeans, bottom.shade, weave), garment(shoes, '#795d4b', weave)];
    if (tee) layers.push(garment(tee, '#c0ae9b', weave));
    layers.push(garment(upper, top.shade, weave));
    figure.clear();
    figure.add(...layers, jewelleryMesh);
    requestFrame();
    return true;
  }

  function setJewellery(id) {
    figure.remove(jewelleryMesh);
    disposeObject(jewelleryMesh);
    jewelleryMesh = makeJewellery(id);
    figure.add(jewelleryMesh);
    requestFrame();
  }

  function resize() {
    const { width, height } = stage.getBoundingClientRect();
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    requestFrame();
  }

  const lost = (event) => {
    event.preventDefault();
    onContextLost();
  };
  renderer.domElement.addEventListener('webglcontextlost', lost);
  controls.addEventListener('change', requestFrame);
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  resize();
  setLighting('studio');
  fit();

  return {
    dress, fit, setJewellery, setLighting,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', lost);
      for (const loading of models.values()) loading.then((model) => disposeObject(model, weave), () => {});
      disposeObject(jewelleryMesh);
      disposeObject(floor);
      weave.dispose();
      key.shadow.dispose();
      environment.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
