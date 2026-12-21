import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PoseLandmarker, HandLandmarker, FilesetResolver, DrawingUtils } from '@mediapipe/tasks-vision';
import { createEditor } from './editor.js';
import { GltfMannequin } from './gltf-mannequin.js';
import { createContacts } from './contacts.js';
import { Mannequin, PRESETS, MATERIALS, HEAD, defaultPose, defaultHand, FINGER_CHAINS } from './mannequin.js';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const HAND_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task';
const MODEL_URL = m => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${m}/float16/latest/pose_landmarker_${m}.task`;

const $ = id => document.getElementById(id);

// ---------- 設定（存在 localStorage） ----------
const SETTINGS_KEY = 'pose-mannequin-settings';
const settings = Object.assign({
  preset: 'male', material: 'wood', guides: true, mirror: false, smooth: 0.55, timer: 5, autoStill: false, stillSec: 2,
  lightAz: 35, lightEl: 50, persp: 50, shadow: true, gridXZ: true, gridXY: false, gridYZ: false, horizon: false, bg: '#2a2d33',
  tiltPitch: 0, tiltRoll: 0, autoLevel: true, autoStand: true, figure: 'male', skeleton: true, onlyVisible: true, contacts: true, model: 'full', hands: true, refMode: 'world',
}, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
// 參考照片狀態（照片本身不存檔，只在這次使用期間有效）
const ref = {
  src: null, show: true, front: false, opacity: 0.6, x: 0, y: 0, s: 1, fit: 1, rot: 0, flip: false, w: 0, h: 0,
  mode: 'screen', mesh: null, ws: 1, wsFit: 1, depth: 3, view: null, // view＝放置時的相機視角
};
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

// ---------- Three.js 場景 ----------
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
// 透視值 0–100 → 視角（0＝接近正交、50＝標準、100＝超廣角）
const DEFAULT_PERSP = 50;
const perspToFov = p => 1 + 119 * Math.pow(Math.min(100, Math.max(0, p)) / 100, 1.8);
const camera = new THREE.PerspectiveCamera(perspToFov(settings.persp), 1, 0.05, 100);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.1;

scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3328, 0.9));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
Object.assign(keyLight.shadow.camera, { left: -2, right: 2, top: 2.5, bottom: -1, near: 0.5, far: 15 });
keyLight.shadow.bias = -0.0005;
keyLight.shadow.normalBias = 0.02;
scene.add(keyLight, keyLight.target);
const fillLight = new THREE.DirectionalLight(0xbfd4ff, 0.35);
scene.add(fillLight);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.ShadowMaterial({ opacity: 0.28 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
ground.material.depthWrite = false; // 不寫入深度，否則會蓋住同高度的地面網格
ground.renderOrder = -1;
scene.add(ground);
// 網格：每一格＝一個頭高
function makeGrid(cells, color) {
  const g = new THREE.GridHelper(cells * HEAD, cells, color, color);
  g.material.transparent = true;
  g.material.opacity = 0.35;
  g.material.depthWrite = false;
  return g;
}
const grid = makeGrid(40, 0x8a8f99);           // XZ 地面
grid.position.y = 0.002; // 稍微高於陰影地面，避免 z-fighting
const gridXY = makeGrid(16, 0x4fc3ff);          // XY 正面
gridXY.rotation.x = Math.PI / 2;
gridXY.position.y = 8 * HEAD;
const gridYZ = makeGrid(16, 0xff9f4f);          // YZ 側面
gridYZ.rotation.z = Math.PI / 2;
gridYZ.position.y = 8 * HEAD;
scene.add(grid, gridXY, gridYZ);

let mannequin = new Mannequin(scene);
const contacts = createContacts();
// 骨架人偶（MakeHuman CC0 基礎網格，Mixamo 骨骼命名）
const FIGURES = { male: 'models/mannequin.glb', female: 'models/mannequin-female.glb', 'male-heavy': 'models/mannequin-male-heavy.glb', 'female-heavy': 'models/mannequin-female-heavy.glb' };
let figure = 'builtin', customBuf = null;
if (settings.figure !== 'builtin') mannequin.root.visible = false; // 載入骨架人偶前先不顯示內建人偶

// 切換人偶模型：'male' / 'female'（骨架人偶）、'builtin'（程式產生的木偶）、'custom'（自己的 GLB，source 為 ArrayBuffer）
async function switchModel(kind, source) {
  if (kind === 'glb') kind = 'male';
  const old = mannequin;
  let next;
  if (kind === 'builtin') next = new Mannequin(scene);
  else {
    next = new GltfMannequin(scene);
    next.root.visible = false;
    setModelInfo('載入模型中…');
    try {
      const report = await next.load(source || FIGURES[kind] || FIGURES.male);
      next.root.visible = true;
      setModelInfo(`已對應 ${report.found}/${report.total} 根骨骼` + (report.missing.length ? `（缺少：${report.missing.slice(0, 6).join('、')}${report.missing.length > 6 ? '…' : ''}）` : ''));
      console.table?.(report);
    } catch (e) {
      console.error(e);
      next.dispose();
      setModelInfo('載入失敗：' + e.message);
      toast('模型載入失敗：' + e.message, 4000);
      $('optModel3d').value = figure;
      old.root.visible = true;
      return false;
    }
  }
  // 沿用目前的姿勢、手勢、鏡像、材質
  next.setHands(old.serializeHands());
  next.setMaterial(settings.material);
  if (next.kind !== 'gltf') { next.setPreset(settings.preset); next.setGuides(settings.guides); setModelInfo(''); }
  next.setMirror(old.mirror);
  scene.remove(old.root);
  old.dispose?.();
  mannequin = next;
  figure = kind === 'custom' ? 'custom-loaded' : kind;
  mannequin.update(smoothPose);
  $('optPreset').disabled = mannequin.kind === 'gltf';
  $('optGuides').disabled = mannequin.kind === 'gltf';
  updateLight();
  setView('front');
  return true;
}
function setModelInfo(t) { const el = document.getElementById('modelInfo'); if (el) el.textContent = t; }

function updateLight() {
  const az = THREE.MathUtils.degToRad(settings.lightAz);
  const el = THREE.MathUtils.degToRad(settings.lightEl);
  const r = 6;
  const cy = mannequin.height * 0.5;
  keyLight.position.set(Math.sin(az) * Math.cos(el) * r, cy + Math.sin(el) * r, Math.cos(az) * Math.cos(el) * r);
  keyLight.target.position.set(0, cy, 0);
  fillLight.position.set(-keyLight.position.x, cy + 1, -keyLight.position.z);
}

function applyBg() {
  // 參考照片在後面時，3D 畫面要透明才看得到照片
  const refBehind = ref.src && ref.show && !ref.front && ref.mode === 'screen';
  scene.background = refBehind ? null : new THREE.Color(settings.bg);
  document.body.style.background = settings.bg;
  const light = new THREE.Color(settings.bg).getHSL({}).l > 0.5;
  grid.material.color.set(light ? 0x8a8a8a : 0x8a8f99);
  grid.material.opacity = light ? 0.6 : 0.55;
}

// ---------- 視角 ----------
let camAnim = null;
function animateCamera(pos, target, dur = 450) {
  camAnim = {
    p0: camera.position.clone(), t0: controls.target.clone(),
    p1: pos.clone(), t1: target.clone(), start: performance.now(), dur,
  };
}
function stepCameraAnim(now) {
  if (!camAnim) return;
  const k = Math.min(1, (now - camAnim.start) / camAnim.dur);
  const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
  camera.position.lerpVectors(camAnim.p0, camAnim.p1, e);
  controls.target.lerpVectors(camAnim.t0, camAnim.t1, e);
  if (k >= 1) camAnim = null;
}
controls.addEventListener('start', () => { camAnim = null; });

// 讓相機看著某個包圍球，dir＝相機相對目標的方向
function frameSphere(sphere, dir, { fill = 0.92, animate = true } = {}) {
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const d = (sphere.radius / Math.sin(Math.min(vfov, hfov) / 2)) * fill;
  const t = sphere.center.clone();
  const pos = t.clone().addScaledVector(dir.clone().normalize(), d);
  if (pos.y < 0.03) pos.y = 0.03;
  if (animate) animateCamera(pos, t);
  else { camAnim = null; camera.position.copy(pos); controls.target.copy(t); controls.update(); }
}

function bodySphere() {
  const box = new THREE.Box3().setFromObject(mannequin.root, !!mannequin.preciseBounds);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  // 底部工具列會遮住畫面下方，目標點稍微往下移讓人偶置中於可視區
  sphere.center.y -= sphere.radius * 0.06;
  return sphere;
}

function setView(name, animate = true) {
  const side = mannequin.mirror ? -1 : 1; // 鏡像時人物的左側在 -X
  const dir = {
    front: [0, 0, 1], back: [0, 0, -1],
    left: [side, 0, 0], right: [-side, 0, 0], side: [side, 0, 0],
    top: [0.25, 1.6, 0.75], low: [0.12, -0.28, 1],
  }[name] || [0, 0, 1];
  frameSphere(bodySphere(), new THREE.Vector3(...dir), { animate });
}

const FOCUS_PARTS = {
  head: ['head', 'neck'],
  upper: ['head', 'chest', 'abdomen', 'lUpperArm', 'rUpperArm', 'lForearm', 'rForearm'],
  lower: ['pelvis', 'lThigh', 'rThigh', 'lShin', 'rShin', 'lFoot', 'rFoot'],
  lHand: ['lHand', 'lWrJ', /^lF\d\d$/],
  rHand: ['rHand', 'rWrJ', /^rF\d\d$/],
  lFoot: ['lFoot', 'lAnkJ'],
  rFoot: ['rFoot', 'rAnkJ'],
};
function focusPart(key) {
  let dir = camera.position.clone().sub(controls.target);
  if (key === 'all') { frameSphere(bodySphere(), dir); return; }
  const box = new THREE.Box3();
  for (const [name, mesh] of Object.entries(mannequin.parts)) {
    if (!FOCUS_PARTS[key].some(m => (m instanceof RegExp ? m.test(name) : m === name))) continue;
    // 骨架模型的部位是骨頭（沒有網格），改用關節位置
    if (mesh.geometry) box.expandByObject(mesh); else box.expandByPoint(mesh.getWorldPosition(new THREE.Vector3()));
  }
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  sphere.radius = Math.max(sphere.radius, mannequin.kind === 'gltf' ? 0.2 : 0.06);
  // 手腳等部位：從部位所在的外側看過去，避免被身體擋住
  if (key !== 'head' && key !== 'upper' && key !== 'lower') {
    const torso = mannequin.parts.chest.getWorldPosition(new THREE.Vector3());
    const out = sphere.center.clone().sub(torso).setY(0);
    if (out.lengthSq() > 1e-6) {
      const cur = dir.clone().normalize();
      dir = out.normalize().add(cur.multiplyScalar(0.7));
    }
  }
  frameSphere(sphere, dir, { fill: 1.15 });
}

// 透視：改變視角時同時調整距離，讓人偶在畫面中的大小不變
function setPersp(p) {
  const fov = perspToFov(p);
  const old = camera.fov;
  camAnim = null;
  const offset = camera.position.clone().sub(controls.target);
  const k = Math.tan(THREE.MathUtils.degToRad(old) / 2) / Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.position.copy(controls.target).add(offset.multiplyScalar(k));
  controls.update();
  updatePerspInfo();
}
function updatePerspInfo() {
  const fov = camera.fov;
  // 以全片幅（36×24mm）換算等效焦距
  const mm = 12 / Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  const kind = fov < 6 ? '接近正交，幾乎沒有透視' : fov < 25 ? '長焦，透視平緩' : fov < 50 ? '標準，接近人眼' : fov < 80 ? '廣角，近大遠小明顯' : '超廣角，強烈透視變形';
  $('perspInfo').textContent = `視角 ${fov.toFixed(1)}° · 約 ${mm >= 1000 ? (mm / 1000).toFixed(1) + 'm' : Math.round(mm) + 'mm'} 鏡頭 · ${kind}`;
}

// 依相機距離調整近／遠裁切面（正交般的長焦會把相機放很遠）
function updateClipping() {
  const dist = camera.position.distanceTo(controls.target);
  const near = Math.max(0.005, dist * 0.02);
  const far = dist * 4 + 40;
  if (Math.abs(camera.near - near) > near * 0.1 || Math.abs(camera.far - far) > far * 0.1) {
    camera.near = near; camera.far = far;
    camera.updateProjectionMatrix();
  }
}

// 視平線：與相機同高、水平方向無限遠處在畫面上的位置
const _hv = new THREE.Vector3();
function updateHorizon() {
  const el = $('horizon');
  if (!settings.horizon) { el.classList.add('hidden'); return; }
  camera.getWorldDirection(_hv);
  _hv.y = 0;
  if (_hv.lengthSq() < 1e-6) { el.classList.add('hidden'); return; }
  _hv.normalize().multiplyScalar(camera.far * 0.9).add(camera.position);
  _hv.project(camera);
  const y = (1 - _hv.y) / 2 * window.innerHeight;
  if (_hv.z > 1 || y < 0 || y > window.innerHeight) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.style.top = y + 'px';
  const heads = camera.position.y / HEAD;
  const label = `視平線 · 眼睛高度 ${heads.toFixed(1)} 頭身${camera.position.y < 0 ? '（地面以下）' : ''}`;
  if ($('horizonLabel').textContent !== label) $('horizonLabel').textContent = label;
}

// 已儲存的鏡頭視角
const CAM_KEY = 'pose-mannequin-cams';
const loadCams = () => JSON.parse(localStorage.getItem(CAM_KEY) || '[]');
const storeCams = c => localStorage.setItem(CAM_KEY, JSON.stringify(c));
function addCam() {
  const cams = loadCams();
  let n = 0;
  while (cams.some(c => c.name === `未命名-${n}`)) n++;
  cams.push({
    id: Date.now(), name: `未命名-${n}`,
    pos: camera.position.toArray(), target: controls.target.toArray(), persp: settings.persp,
  });
  storeCams(cams);
  renderCams();
  toast('已儲存目前的鏡頭視角');
}
function applyCam(c) {
  if (c.persp !== settings.persp) {
    settings.persp = c.persp; saveSettings();
    $('optPersp').value = $('numPersp').value = c.persp;
    camera.fov = perspToFov(c.persp);
    camera.updateProjectionMatrix();
    updatePerspInfo();
  }
  animateCamera(new THREE.Vector3(...c.pos), new THREE.Vector3(...c.target));
}
function renderCams() {
  const list = $('camList');
  const cams = loadCams();
  list.innerHTML = '';
  if (!cams.length) { list.innerHTML = '<div class="cam-empty">轉到喜歡的角度後按「新增」儲存。</div>'; return; }
  for (const c of cams) {
    const row = document.createElement('div');
    row.className = 'cam-item';
    const ic = document.createElement('span'); ic.textContent = '🎥';
    const name = document.createElement('span'); name.className = 'cam-name'; name.textContent = c.name;
    const ren = document.createElement('button'); ren.textContent = '✎'; ren.title = '重新命名';
    const del = document.createElement('button'); del.textContent = '✕'; del.title = '刪除';
    row.onclick = () => applyCam(c);
    ren.onclick = e => {
      e.stopPropagation();
      const v = prompt('視角名稱', c.name);
      if (!v) return;
      storeCams(loadCams().map(x => (x.id === c.id ? { ...x, name: v.trim() || x.name } : x)));
      renderCams();
    };
    del.onclick = e => {
      e.stopPropagation();
      storeCams(loadCams().filter(x => x.id !== c.id));
      renderCams();
    };
    row.append(ic, name, ren, del);
    list.append(row);
  }
}

// viewInset：畫面下方被面板（例如調整姿勢的面板）蓋住的高度。
// 用 setViewOffset 把 3D 畫面的中心往上移到沒被蓋住的區域，並稍微拉遠讓整個人偶放得下。
let viewInset = 0;
function measureInset() {
  const bar = document.getElementById('editBar');
  if (!editor?.active || !bar || bar.classList.contains('hidden')) return 0;
  return Math.max(0, window.innerHeight - bar.getBoundingClientRect().top + 8);
}
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  viewInset = measureInset();
  camera.aspect = w / h;
  if (viewInset > 0) {
    // 畫面內容往上移半個面板高，並縮小到剩下的可視高度
    camera.setViewOffset(w, h, 0, viewInset / 2, w, h);
    camera.zoom = (h - viewInset) / h;
  } else {
    camera.clearViewOffset();
    camera.zoom = 1;
  }
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------- 鏡頭傾斜校正 ----------
// 偵測結果的方向以鏡頭為準；鏡頭傾斜時把整組座標轉回來（先側傾 Z，再俯仰 X）
const tiltQ = new THREE.Quaternion();   // 最終套用的旋轉＝手動微調 × 自動水平
const manualQ = new THREE.Quaternion();
const autoQ = new THREE.Quaternion();   // 由重力感應算出的水平校正
function updateTilt() {
  const d = THREE.MathUtils.degToRad;
  manualQ.setFromEuler(new THREE.Euler(d(settings.tiltPitch), 0, d(settings.tiltRoll), 'XYZ'));
  tiltQ.copy(manualQ);
  if (levelActive()) tiltQ.multiply(autoQ);
}

// ---- 自動水平：用平板／手機的重力感應知道鏡頭往上仰多少、歪多少 ----
// 裝置座標：x＝螢幕右、y＝螢幕上、z＝從螢幕指出來
const grav = { up: null, at: 0, asked: false, granted: false };
function levelActive() {
  return settings.autoLevel && grav.up && performance.now() - grav.at < 3000;
}
function screenAngle() {
  const a = screen.orientation?.angle ?? window.orientation ?? 0;
  return THREE.MathUtils.degToRad(+a || 0);
}
// 把裝置座標的「上」轉成姿勢座標（x＝影像右、y＝影像上、z＝朝向鏡頭）
function upInPose() {
  const v = grav.up, t = screenAngle();
  const ix = v.x * Math.cos(t) - v.y * Math.sin(t);
  const iy = v.x * Math.sin(t) + v.y * Math.cos(t);
  // 後鏡頭往螢幕背面看；前鏡頭往螢幕前方看，影像左右也相反
  return facing === 'user' ? new THREE.Vector3(-ix, iy, -v.z) : new THREE.Vector3(ix, iy, v.z);
}
// 實測：MediaPipe 的 3D 姿勢本身就會把「往上仰拍」的人當成站直（仰角 0–25° 幾乎不受影響），
// 但畫面左右傾斜時，姿勢會跟著整個歪掉。所以只校正左右傾斜（繞鏡頭光軸轉），不校正仰角。
function updateAutoQ() {
  if (!grav.up) return;
  const u = upInPose();
  const len = Math.hypot(u.x, u.y);
  // iPad 幾乎平放時左右方向不可靠：漸漸停止校正
  const k = THREE.MathUtils.smoothstep(len, 0.25, 0.5);
  const roll = Math.atan2(u.x, u.y) * k;
  autoQ.setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll);
  updateTilt();
  showLevel();
}
let levelShownAt = 0;
function showLevel(force) {
  const el = $('levelInfo');
  if (!el) return;
  const now = performance.now();
  if (!force && now - levelShownAt < 300) return;
  levelShownAt = now;
  if (!settings.autoLevel) { el.textContent = '自動水平已關閉'; return; }
  if (!grav.up) { el.textContent = grav.asked ? '沒有收到重力感應資料（電腦沒有感應器，或權限被拒絕）' : '開啟相機後會啟用重力感應'; return; }
  const u = upInPose().normalize();
  const pitch = Math.round(THREE.MathUtils.radToDeg(Math.atan2(-u.z, Math.hypot(u.x, u.y))));   // 正＝鏡頭往上仰
  const roll = Math.round(THREE.MathUtils.radToDeg(Math.atan2(-u.x, u.y))) + 0;
  const flat = Math.hypot(u.x, u.y) < 0.5;
  el.textContent = flat
    ? `重力感應：iPad 幾乎平放（仰 ${pitch}°），無法判斷左右。請把 iPad 立起來，斜靠在東西上。`
    : `重力感應：左右傾斜 ${roll}°（已自動扶正）；鏡頭${pitch >= 0 ? '仰' : '俯'} ${Math.abs(pitch)}°` + (Math.abs(pitch) > 30 ? '——角度太大，請把 iPad 立直一點' : '（不需校正）');
}
function onOrient(e) {
  if (e.beta == null || e.gamma == null) return;
  grav.granted = true;
  const d = THREE.MathUtils.degToRad, b = d(e.beta), g = d(e.gamma);
  const u = new THREE.Vector3(-Math.sin(g) * Math.cos(b), Math.sin(b), Math.cos(g) * Math.cos(b));
  // 輕度平滑：放著不動時很穩，拿起來移動也能很快跟上
  if (!grav.up || grav.up.angleTo(u) > 0.35) grav.up = u; else grav.up.lerp(u, 0.15).normalize();
  grav.at = performance.now();
  updateAutoQ();
}
// iOS 13+ 需要在使用者點擊時要求權限
async function requestLevel() {
  if (!settings.autoLevel || grav.asked || typeof DeviceOrientationEvent === 'undefined') return;
  grav.asked = true;
  try {
    window.addEventListener('deviceorientation', onOrient);
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r === 'denied') toast('未允許「動作與方向」權限，自動水平無法使用', 3500);
    }
  } catch (e) { console.warn(e); }
  showLevel(true);
}
addEventListener('orientationchange', () => setTimeout(updateAutoQ, 300));
screen.orientation?.addEventListener?.('change', () => setTimeout(updateAutoQ, 300));
updateTilt();
// 只套用在即時相機；照片是別的相機拍的，不校正
const camVec = p => new THREE.Vector3(p.x, -p.y, -p.z).applyQuaternion(tiltQ);
const rawVec = p => new THREE.Vector3(p.x, -p.y, -p.z);

// 校正：收集站直時「腳踝中點 → 肩膀中點」的方向（未校正），算出讓它垂直的角度
let calib = null;
function collectCalib(res, now) {
  if (!calib || calib.phase !== 'collect') return;
  const w = res?.worldLandmarks?.[0], img = res?.landmarks?.[0];
  if (!w) return;
  // 有自動水平時，手動校正只補剩下的誤差
  const v = i => { const p = new THREE.Vector3(w[i].x, -w[i].y, -w[i].z); return levelActive() ? p.applyQuaternion(autoQ) : p; };
  const sh = v(11).add(v(12)).multiplyScalar(0.5);
  const anklesOk = (img[27].visibility ?? 1) > 0.5 && (img[28].visibility ?? 1) > 0.5;
  const base = anklesOk ? v(27).add(v(28)) : v(23).add(v(24));
  calib.sum.add(sh.sub(base.multiplyScalar(0.5)).normalize());
  calib.n++;
  if (now - calib.start > 1200 && calib.n >= 5) finishCalib();
}
// ---- 自動站直校正：開相機後偵測到「站直」1 秒，就自動算出前後傾斜 ----
// 偵測模型在仰拍時常把站直的人算成往後倒，角度又跟距離、仰角有關，只能用站直的樣子來量
const autoStand = { done: false, sum: new THREE.Vector3(), n: 0, start: 0, prev: null, sensorPitch: null };
function sensorPitch() {
  if (!levelActive()) return null;
  const u = upInPose().normalize();
  return THREE.MathUtils.radToDeg(Math.atan2(-u.z, Math.hypot(u.x, u.y)));
}
function resetAutoStand() { autoStand.done = false; autoStand.n = 0; autoStand.prev = null; }
// 在影像上看起來是不是站直（膝蓋、髖都打直，全身都看得到）
function isStanding(img, aspect) {
  const need = [11, 12, 23, 24, 25, 26, 27, 28];
  if (need.some(i => (img[i].visibility ?? 1) < 0.6 || img[i].y > 1.02 || img[i].y < -0.02)) return false;
  const p = i => new THREE.Vector2(img[i].x * aspect, img[i].y);
  const ang = (a, b, c) => { const u = p(a).sub(p(b)), v = p(c).sub(p(b)); return THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(u.dot(v) / (u.length() * v.length() || 1), -1, 1))); };
  if (ang(23, 25, 27) < 165 || ang(24, 26, 28) < 165) return false;   // 膝蓋打直
  if (ang(11, 23, 25) < 160 || ang(12, 24, 26) < 160) return false;   // 髖打直
  // 肩膀在腳踝上方（影像中接近垂直，容許鏡頭歪 30°）
  const sh = p(11).add(p(12)).multiplyScalar(0.5), an = p(27).add(p(28)).multiplyScalar(0.5);
  const d = sh.sub(an);
  return d.y < 0 && Math.abs(Math.atan2(d.x, -d.y)) < THREE.MathUtils.degToRad(30);
}
function collectAutoStand(res, now) {
  if (!settings.autoStand || calib || frozen || !stream) return;
  const sp = sensorPitch();
  if (autoStand.done) {
    // iPad 被移動過（仰角變了 5° 以上）就重新校正
    if (sp != null && autoStand.sensorPitch != null && Math.abs(sp - autoStand.sensorPitch) > 5) {
      resetAutoStand();
      toast('iPad 角度改變了，請站直 1 秒重新校正', 3000);
    }
  }
  const w = res?.worldLandmarks?.[0], img = res?.landmarks?.[0];
  if (!w || !isStanding(img, imgAspect())) { autoStand.n = 0; autoStand.prev = null; return; }
  const v = i => { const q = new THREE.Vector3(w[i].x, -w[i].y, -w[i].z); return levelActive() ? q.applyQuaternion(autoQ) : q; };
  const dir = v(11).add(v(12)).sub(v(27)).sub(v(28)).normalize();
  // 要站著不動：方向變化太大就重來
  if (autoStand.prev && autoStand.prev.angleTo(dir) > 0.08) autoStand.n = 0;
  autoStand.prev = dir;
  if (autoStand.n === 0) { autoStand.sum.set(0, 0, 0); autoStand.start = now; }
  autoStand.sum.add(dir); autoStand.n++;
  if (now - autoStand.start < 1000 || autoStand.n < 4) return;
  const u = autoStand.sum.clone().normalize();
  const pitch = THREE.MathUtils.radToDeg(Math.atan2(-u.z, Math.hypot(u.x, u.y)));
  const roll = THREE.MathUtils.radToDeg(Math.atan2(u.x, u.y));
  if (autoStand.done) {
    // 已校正過：之後每次站直都慢慢微調（偵測結果會隨時間飄移）
    const cur = dir.clone(), ip = THREE.MathUtils.radToDeg(Math.atan2(-cur.z, Math.hypot(cur.x, cur.y)));
    settings.tiltPitch = +THREE.MathUtils.clamp(settings.tiltPitch + (ip - settings.tiltPitch) * 0.08, -60, 60).toFixed(2);
    updateTilt();
    if (now - (autoStand.savedAt || 0) > 2000) { autoStand.savedAt = now; saveSettings(); syncTiltUI(); }
    return;
  }
  autoStand.done = true;
  autoStand.sensorPitch = sp;
  settings.tiltPitch = +THREE.MathUtils.clamp(pitch, -60, 60).toFixed(1);
  // 有重力感應時左右已經扶正了，只補前後
  if (sp == null) settings.tiltRoll = +THREE.MathUtils.clamp(roll, -45, 45).toFixed(1);
  saveSettings(); syncTiltUI(); updateTilt();
  beep(1320, 0.2);
  toast(`偵測到你站直，已自動校正前後傾斜 ${settings.tiltPitch}°`, 3000);
}
function finishCalib() {
  const u = calib.sum.normalize();
  calib = null;
  $('countdown').classList.add('hidden');
  // 先繞 Z 消掉 x 分量，再繞 X 消掉 z 分量
  const roll = Math.atan2(u.x, u.y);
  const y1 = Math.hypot(u.x, u.y);
  const pitch = Math.atan2(-u.z, y1);
  settings.tiltRoll = +THREE.MathUtils.radToDeg(roll).toFixed(1);
  settings.tiltPitch = +THREE.MathUtils.radToDeg(pitch).toFixed(1);
  autoStand.done = true; autoStand.sensorPitch = sensorPitch();
  saveSettings();
  syncTiltUI();
  updateTilt();
  beep(1320, 0.3);
  toast(`校正完成：前後 ${settings.tiltPitch}°、左右 ${settings.tiltRoll}°`, 3500);
}
async function startCalib() {
  if (!stream) { toast('請先開啟相機'); return; }
  if (calib) return;
  closeSheets();
  setFrozen(false);
  calib = { phase: 'wait' };
  const el = $('countdown');
  el.classList.remove('hidden');
  for (let n = 3; n > 0; n--) {
    el.textContent = n;
    beep(660);
    await new Promise(r => setTimeout(r, 1000));
    if (!calib) return;
  }
  el.textContent = '站直';
  calib = { phase: 'collect', sum: new THREE.Vector3(), n: 0, start: performance.now() };
  // 太久沒偵測到人就放棄
  setTimeout(() => {
    if (calib && calib.phase === 'collect') {
      calib = null; el.classList.add('hidden');
      toast('校正失敗：請讓全身（至少到臀部）進入畫面再試一次', 4000);
    }
  }, 6000);
}
function syncTiltUI() {
  $('optTiltPitch').value = settings.tiltPitch;
  $('optTiltRoll').value = settings.tiltRoll;
  $('valTiltPitch').textContent = settings.tiltPitch + '°';
  $('valTiltRoll').textContent = settings.tiltRoll + '°';
}

// ---------- 姿勢平滑 ----------
let smoothPose = defaultPose().map(a => new THREE.Vector3(...a));
function applyPose(arr, hands) {
  smoothPose = arr.map(a => (a.isVector3 ? a.clone() : new THREE.Vector3(...a)));
  const h = hands || { l: defaultHand('l'), r: defaultHand('r') };
  mannequin.setHands(h);
  for (const s of ['l', 'r']) {
    handState[s].dirs = h[s].dirs.map(f => f.map(v => new THREE.Vector3(...v)));
    handState[s].lastSeen = -1e9;
  }
  mannequin.update(smoothPose);
}

// ---------- 手指 ----------
const HAND_LOST_BASE = 600; // 超過這個時間沒看到手，手掌方向改回用全身姿勢估算
// 每隻手大約每 2～4 格才更新一次，畫面慢時要等久一點，否則手掌方向會一直跳來跳去
const handLostMs = () => Math.max(HAND_LOST_BASE, 6000 / Math.max(fps, 1));
const newHandState = s => ({
  x: null, y: null, lastSeen: -1e9,
  dirs: defaultHand(s).dirs.map(f => f.map(v => new THREE.Vector3(...v))),
});
const handState = { l: newHandState('l'), r: newHandState('r') };

// 把偵測到的手分配給人物的左／右手（看哪隻手腕比較近）
function assignHands(handRes, poseRes) {
  const cands = handRes.worldLandmarks.map((w, i) => ({
    w, img: handRes.landmarks[i], label: handRes.handedness?.[i]?.[0]?.categoryName,
  }));
  const assigned = {};
  const poseImg = poseRes?.landmarks?.[0];
  if (poseImg) {
    const pairs = [];
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    cands.forEach((c, i) => {
      pairs.push({ i, s: 'l', d: dist(c.img[0], poseImg[15]) });
      pairs.push({ i, s: 'r', d: dist(c.img[0], poseImg[16]) });
    });
    pairs.sort((a, b) => a.d - b.d);
    const used = new Set();
    for (const p of pairs) {
      if (p.d > 0.25 || used.has(p.i) || assigned[p.s]) continue;
      assigned[p.s] = cands[p.i];
      used.add(p.i);
    }
  } else {
    // 沒有全身姿勢時退回用左右手標籤（MediaPipe 的標籤以鏡像畫面為準，所以要反過來）
    for (const c of cands) {
      const s = c.label === 'Left' ? 'r' : 'l';
      if (!assigned[s]) assigned[s] = c;
    }
  }
  return assigned;
}

function ingestHands(handRes, poseRes, now, instant = false) {
  if (handRes?.worldLandmarks?.length) ingestAssigned(assignHands(handRes, poseRes), now, instant);
  pushHands(now);
}

// 把已經分配好左右的手（{ l: { w: worldLandmarks }, r: … }）寫進手部狀態
function ingestAssigned(assigned, now, instant = false) {
  {
    const a = instant ? 1 : 1 - settings.smooth * 0.8;
    for (const s of ['l', 'r']) {
      const c = assigned[s];
      if (!c) continue;
      const W = c.w.map(instant ? rawVec : camVec);
      const Y = W[9].clone().sub(W[0]).normalize();
      const X0 = W[5].clone().sub(W[17]);
      const X = X0.addScaledVector(Y, -X0.dot(Y)).normalize();
      const Z = new THREE.Vector3().crossVectors(X, Y);
      const st = handState[s];
      const fresh = !st.x || instant || now - st.lastSeen > handLostMs();
      if (fresh) { st.x = X.clone(); st.y = Y.clone(); }
      else { st.x.lerp(X, a).normalize(); st.y.lerp(Y, a).normalize(); }
      FINGER_CHAINS.forEach((ch, f) => {
        for (let k = 0; k < 3; k++) {
          const d = W[ch[k + 1]].clone().sub(W[ch[k]]).normalize();
          const loc = new THREE.Vector3(d.dot(X), d.dot(Y), d.dot(Z));
          if (fresh) st.dirs[f][k].copy(loc); else st.dirs[f][k].lerp(loc, a).normalize();
        }
      });
      st.lastSeen = now;
    }
  }
}

// ---------- 手部特寫偵測：依全身姿勢的手腕位置裁切，每隻手各自偵測 ----------
// 全身入鏡時手在畫面中很小，整張畫面偵測常常找不到，或把別的東西誤認成手、配錯左右。
// 先用全身姿勢找出手的位置，裁切放大後再偵測（同 MediaPipe Holistic 的作法）。
const cropCanvas = document.createElement('canvas');
cropCanvas.width = cropCanvas.height = 256;
const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: false });
const HAND_IDX = { l: { elb: 13, wr: 15, pinky: 17, index: 19, label: 'Right' }, r: { elb: 14, wr: 16, pinky: 18, index: 20, label: 'Left' } };
function handCropRect(lm, s, W, H) {
  const k = HAND_IDX[s];
  const P = i => [lm[i].x * W, lm[i].y * H];
  if ((lm[k.wr].visibility ?? 1) < 0.3) return null;
  const E = P(k.elb), Wr = P(k.wr), K = [(P(k.index)[0] + P(k.pinky)[0]) / 2, (P(k.index)[1] + P(k.pinky)[1]) / 2];
  const fore = Math.hypot(Wr[0] - E[0], Wr[1] - E[1]);
  const palm = Math.hypot(K[0] - Wr[0], K[1] - Wr[1]);
  const size = Math.min(Math.max(fore * 1.8, palm * 6, 72), Math.max(W, H));
  // 中心放在手掌（手腕往指尖方向一點）
  return { cx: Wr[0] + (K[0] - Wr[0]) * 0.9, cy: Wr[1] + (K[1] - Wr[1]) * 0.9, size, wr: Wr };
}
// 回傳 { w: worldLandmarks, img: 原畫面座標的 landmarks } 或 null
function detectHandCrop(task, source, lm, s, W, H) {
  const r = handCropRect(lm, s, W, H);
  if (!r) return null;
  const x0 = r.cx - r.size / 2, y0 = r.cy - r.size / 2;
  cropCtx.fillStyle = '#000';
  cropCtx.fillRect(0, 0, 256, 256);
  cropCtx.drawImage(source, x0, y0, r.size, r.size, 0, 0, 256, 256);
  let res;
  try { res = task.detect(cropCanvas); } catch (e) { console.warn(e); return null; }
  let best = null;
  res.landmarks.forEach((l, i) => {
    const img = l.map(p => ({ x: (x0 + p.x * r.size) / W, y: (y0 + p.y * r.size) / H, z: p.z }));
    // 偵測到的手腕要靠近全身姿勢的手腕，左右標籤也要一致（信心夠高時）
    const d = Math.hypot(img[0].x * W - r.wr[0], img[0].y * H - r.wr[1]) / r.size;
    const h = res.handedness[i]?.[0];
    if (d > 0.45) return;
    if (h && h.score > 0.85 && h.categoryName !== HAND_IDX[s].label) return;
    if (!best || d < best.d) best = { d, w: res.worldLandmarks[i], img };
  });
  return best;
}
const handOverlay = { l: null, r: null };

function pushHands(now, useBasis = true) {
  const out = {};
  for (const s of ['l', 'r']) {
    const st = handState[s];
    const live = useBasis && settings.hands && st.x && now - st.lastSeen <= handLostMs();
    out[s] = {
      basis: live ? { x: st.x.toArray(), y: st.y.toArray(), z: [0, 0, 0] } : null,
      dirs: st.dirs.map(f => f.map(v => v.toArray())),
    };
  }
  mannequin.setHands(out);
}

const smoothImg = [];
// 目前偵測來源的寬高比（相機或照片）
const imgAspect = () => (stream && video.videoWidth ? video.videoWidth / video.videoHeight : photo.naturalWidth ? photo.naturalWidth / photo.naturalHeight : 1);
function ingestResult(res, instant = false) {
  if (!res || !res.worldLandmarks || !res.worldLandmarks.length) return false;
  const world = res.worldLandmarks[0];
  const img = res.landmarks[0];
  const a = instant ? 1 : 1 - settings.smooth;
  for (let i = 0; i < 33; i++) {
    const vis = img[i].visibility ?? 1;
    // 2D 影像座標也平滑一份（接觸判斷用）
    if (!smoothImg[i] || instant) smoothImg[i] = { x: img[i].x, y: img[i].y };
    else { smoothImg[i].x += (img[i].x - smoothImg[i].x) * a; smoothImg[i].y += (img[i].y - smoothImg[i].y) * a; }
    const inFrame = img[i].x > -0.05 && img[i].x < 1.05 && img[i].y > -0.05 && img[i].y < 1.05;
    // 只跳過畫面外（或幾乎確定不存在）的點；被身體擋住的點（例如抓在身後的腳）仍然更新
    if (settings.onlyVisible && !instant && (vis < 0.2 || !inFrame)) continue;
    const w = world[i];
    smoothPose[i].lerp(instant ? rawVec(w) : camVec(w), a);
  }
  mannequin.update(smoothPose);
  // 手碰到腳／膝蓋／頭／另一隻手時，讓人偶也真的碰到（人偶骨長和真人不同）
  contacts.apply(mannequin, smoothPose, settings.contacts, smoothImg, imgAspect());
  return true;
}

// ---------- MediaPipe ----------
let fileset = null;
const tasks = {};   // 'pose:VIDEO' → landmarker
const loading = {};

async function getTask(kind, mode) {
  const key = kind + ':' + mode;
  if (tasks[key]) return tasks[key];
  if (loading[key]) return loading[key];
  loading[key] = (async () => {
    setStatus(kind === 'pose' ? '載入姿勢偵測模型中…' : '載入手指偵測模型中…');
    if (!fileset) fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    const opts = delegate => kind === 'pose' ? {
      baseOptions: { modelAssetPath: MODEL_URL(settings.model), delegate },
      runningMode: mode, numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    } : {
      baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
      runningMode: mode, numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    };
    const Task = kind === 'pose' ? PoseLandmarker : HandLandmarker;
    let t;
    try { t = await Task.createFromOptions(fileset, opts('GPU')); }
    catch (e) { console.warn('GPU 失敗，改用 CPU', e); t = await Task.createFromOptions(fileset, opts('CPU')); }
    tasks[key] = t;
    loading[key] = null;
    return t;
  })();
  try { return await loading[key]; }
  catch (e) { loading[key] = null; throw e; }
}
const getLandmarker = mode => getTask('pose', mode);

function resetLandmarkers(kind = 'pose') {
  for (const k of Object.keys(tasks)) {
    if (k.startsWith(kind + ':')) { tasks[k].close(); delete tasks[k]; }
  }
}

// ---------- 相機 ----------
const video = $('video');
const photo = $('photo');
const overlay = $('overlay');
const octx = overlay.getContext('2d');
const draw = new DrawingUtils(octx);
const pip = $('pip');

let stream = null;
let facing = 'user';
let frozen = false;
let lastVideoTime = -1;
let lastDetectAt = 0;
let fps = 0;

async function startCamera() {
  if (!window.isSecureContext) {
    toast('相機需要 HTTPS 網址（或 localhost）才能使用', 4000);
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) { toast('這個瀏覽器不支援相機'); return; }
  stopCamera();
  await requestLevel();
  try {
    setStatus('開啟相機中…');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      // 開啟手指偵測時用較高解析度，遠一點的手也比較容易抓到
      video: settings.hands
        ? { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 } },
    });
  } catch (e) {
    stream = null;
    setStatus('無法開啟相機');
    toast(e.name === 'NotAllowedError' ? '相機權限被拒絕，請在瀏覽器設定中允許' : '無法開啟相機：' + e.message, 4000);
    return;
  }
  video.srcObject = stream;
  poseHistory = [];
  resetAutoStand();
  await video.play().catch(() => {});
  photo.classList.add('hidden');
  video.classList.remove('hidden');
  pip.classList.remove('hidden');
  pip.classList.toggle('mirror', facing === 'user');
  // 前鏡頭預設鏡像
  setMirror(facing === 'user');
  $('btnCamera').classList.add('on');
  ['btnFlip', 'btnFreeze', 'btnTimer'].forEach(id => { $(id).disabled = false; });
  setFrozen(false);
  try {
    await getLandmarker('VIDEO');
    if (settings.hands) await Promise.all([getTask('hand', 'IMAGE'), getTask('hand', 'VIDEO')]).catch(e => { console.warn(e); toast('手指模型載入失敗，只偵測全身'); });
    setStatus('偵測中… 退後讓全身入鏡效果最好');
  } catch (e) {
    console.error(e);
    setStatus('模型載入失敗');
    toast('姿勢偵測模型載入失敗，請檢查網路連線', 4000);
  }
}

function stopCamera() {
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null;
  video.srcObject = null;
  $('btnCamera').classList.remove('on');
  ['btnFlip', 'btnFreeze', 'btnTimer'].forEach(id => { $(id).disabled = true; });
  lastVideoTime = -1;
  $('rewind').classList.add('hidden');
  resetStill();
}

function setFrozen(on) {
  frozen = on;
  if (!on && editor?.active) editor.setActive(false); // 繼續偵測時離開手動調整
  resetStill();
  if (typeof showRewind === 'function') showRewind(on && !!stream);
  const b = $('btnFreeze');
  b.classList.toggle('on', on);
  b.querySelector('.ic').textContent = on ? '▶️' : '⏸';
  b.querySelector('span:last-child').textContent = on ? '繼續' : '凍結';
  if (stream) setStatus(on ? '姿勢已凍結：拖曳旋轉來觀察' : '偵測中…');
}

function setMirror(on) {
  settings.mirror = on;
  $('optMirror').checked = on;
  mannequin.setMirror(on);
}

function drawOverlay(res, handRes, w, h) {
  if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
  octx.clearRect(0, 0, w, h);
  if (!settings.skeleton) return;
  const lw = Math.max(2, w / 200);
  if (res?.landmarks?.length) {
    draw.drawConnectors(res.landmarks[0], PoseLandmarker.POSE_CONNECTIONS, { color: '#e0a24a', lineWidth: lw });
    draw.drawLandmarks(res.landmarks[0], { color: '#fff', fillColor: '#e0a24a', radius: lw * 1.2, lineWidth: 1 });
  }
  for (const hl of handRes?.landmarks || []) {
    draw.drawConnectors(hl, HandLandmarker.HAND_CONNECTIONS, { color: '#5fd0ff', lineWidth: lw * 0.7 });
    draw.drawLandmarks(hl, { color: '#fff', fillColor: '#5fd0ff', radius: lw * 0.6, lineWidth: 1 });
  }
}

let frameNo = 0, handTick = 0;
let lastHandRes = null;
function detectFrame(now) {
  const lm = tasks['pose:VIDEO'];
  if (!stream || !lm || video.readyState < 2) return;
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  let res;
  try { res = lm.detectForVideo(video, now); }
  catch (e) { console.warn(e); return; }
  // 手指偵測：有全身姿勢時，每格輪流裁切一隻手來偵測；沒有全身（手部特寫）時才偵測整個畫面
  const poseLm = res?.landmarks?.[0];
  let handRes = null, cropHand = null, cropSide = null;
  // 裝置夠快時每格偵測一隻手（左右輪流）；變慢時改成隔一格才偵測，讓全身偵測維持流暢
  const handTurn = fps > 18 || (handTick++ % 2 === 0);
  if (settings.hands && poseLm && tasks['hand:IMAGE'] && handTurn) {
    cropSide = frameNo++ % 2 === 0 ? 'l' : 'r';
    cropHand = detectHandCrop(tasks['hand:IMAGE'], video, poseLm, cropSide, video.videoWidth, video.videoHeight);
    handOverlay[cropSide] = cropHand ? { img: cropHand.img, t: now } : null;
    lastHandRes = null;
  } else if (settings.hands && !poseLm && tasks['hand:VIDEO'] && (frameNo++ % 2 === 0)) {
    try { handRes = tasks['hand:VIDEO'].detectForVideo(video, now); lastHandRes = handRes; }
    catch (e) { console.warn(e); }
    handOverlay.l = handOverlay.r = null;
  }
  if (!settings.hands) { lastHandRes = null; handOverlay.l = handOverlay.r = null; }
  const overlayHands = lastHandRes?.landmarks?.length ? lastHandRes
    : { landmarks: ['l', 'r'].map(k => handOverlay[k]).filter(o => o && now - o.t < handLostMs()).map(o => o.img) };
  drawOverlay(res, overlayHands, video.videoWidth, video.videoHeight);
  const dt = now - lastDetectAt; lastDetectAt = now;
  fps = fps * 0.9 + (1000 / Math.max(dt, 1)) * 0.1;
  collectCalib(res, now);
  collectAutoStand(res, now);
  if (!frozen) {
    if (cropHand) { ingestAssigned({ [cropSide]: cropHand }, now); pushHands(now); }
    else if (handRes) ingestHands(handRes, res, now); else pushHands(now);
    let ok = ingestResult(res);
    const handSeen = settings.hands && lastHandRes?.landmarks?.length;
    if (!ok && handSeen) {
      // 只拍到手（手靠近鏡頭特寫）：只更新手指彎曲，手掌方向沿用目前姿勢
      pushHands(now, false);
      mannequin.update(smoothPose);
      setStatus(`手指特寫中 · ${fps.toFixed(0)} fps`);
      return;
    }
    if (ok) { recordHistory(now); checkStill(now); }
    if (!frozen) setStatus(ok ? `偵測中 · ${fps.toFixed(0)} fps` : '找不到人物，請讓身體進入畫面');
  }
}

// ---------- 姿勢回放（保留最近 20 秒） ----------
const HISTORY_MS = 20000;
let poseHistory = [];
function recordHistory(now) {
  poseHistory.push({ t: now, pose: mannequin.serialize(), hands: mannequin.serializeHands() });
  while (poseHistory.length && now - poseHistory[0].t > HISTORY_MS) poseHistory.shift();
}
function showRewind(on) {
  const el = $('rewind');
  if (!on || poseHistory.length < 2) { el.classList.add('hidden'); return; }
  const r = $('rewindRange');
  r.max = poseHistory.length - 1;
  r.value = poseHistory.length - 1;
  $('rewindLabel').textContent = '現在';
  el.classList.remove('hidden');
}
$('rewindRange').addEventListener('input', e => {
  const i = +e.target.value;
  const h = poseHistory[i];
  if (!h) return;
  applyPose(h.pose, h.hands);
  const dt = (poseHistory[poseHistory.length - 1].t - h.t) / 1000;
  $('rewindLabel').textContent = dt < 0.05 ? '現在' : `-${dt.toFixed(1)} 秒`;
});

// ---------- 靜止自動凍結 ----------
// 關鍵關節（頭、手腕、手肘、膝蓋、腳踝）移動超過門檻就重新計時；動過之後保持靜止 N 秒才凍結
const STILL_JOINTS = [0, 13, 14, 15, 16, 25, 26, 27, 28];
const STILL_EPS = 0.06; // 公尺
let still = { anchor: null, since: 0, moved: false };
function resetStill() { still = { anchor: null, since: 0, moved: false }; $('stillRing').classList.add('hidden'); }
function checkStill(now) {
  const ring = $('stillRing');
  if (!settings.autoStill || timerRunning) { ring.classList.add('hidden'); return; }
  const cur = STILL_JOINTS.map(i => smoothPose[i].clone());
  if (!still.anchor) { still.anchor = cur; still.since = now; return; }
  const disp = Math.max(...cur.map((v, k) => v.distanceTo(still.anchor[k])));
  if (disp > STILL_EPS) {
    still.anchor = cur; still.since = now;
    if (disp > STILL_EPS * 2) still.moved = true;
    ring.classList.add('hidden');
    return;
  }
  if (!still.moved) return;
  const p = (now - still.since) / (settings.stillSec * 1000);
  // 靜止超過一半時間才顯示進度圈，避免一直閃
  if (p > 0.35) { ring.classList.remove('hidden'); ring.style.setProperty('--p', Math.min(100, p * 100).toFixed(0)); }
  if (p >= 1) {
    ring.classList.add('hidden');
    freezeWithEffect('偵測到你保持靜止，已自動凍結');
  }
}

function freezeWithEffect(msg) {
  beep(1320, 0.3);
  setFrozen(true);
  const f = $('flash');
  f.classList.add('on');
  requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
  toast(msg + '　可在下方「回放」選回之前的姿勢', 3500);
}

// ---------- 照片 ----------
async function detectPhoto(file) {
  const url = URL.createObjectURL(file);
  photo.src = url;
  await photo.decode().catch(() => {});
  stopCamera();
  video.classList.add('hidden');
  photo.classList.remove('hidden');
  pip.classList.remove('hidden');
  pip.classList.remove('mirror');
  setMirror(false);
  try {
    const lm = await getLandmarker('IMAGE');
    setStatus('分析照片中…');
    const res = lm.detect(photo);
    let handRes = null, crops = {};
    if (settings.hands) {
      try {
        const task = await getTask('hand', 'IMAGE');
        const poseLm = res?.landmarks?.[0];
        if (poseLm) {
          // 有全身：每隻手各自裁切偵測
          for (const k of ['l', 'r']) { const c = detectHandCrop(task, photo, poseLm, k, photo.naturalWidth, photo.naturalHeight); if (c) crops[k] = c; }
          handRes = { landmarks: Object.values(crops).map(c => c.img) };
        } else handRes = task.detect(photo); // 只有手：整張照片偵測
      } catch (e) { console.warn(e); }
    }
    drawOverlay(res, handRes, photo.naturalWidth, photo.naturalHeight);
    applyPose(smoothPose); // 先把手指重設為預設，再套用照片
    if (Object.keys(crops).length) { ingestAssigned(crops, performance.now(), true); pushHands(performance.now()); }
    else if (handRes?.worldLandmarks) ingestHands(handRes, res, performance.now(), true);
    if (ingestResult(res, true)) { setView('front'); setStatus('已從照片套用姿勢'); toast('已套用照片中的姿勢'); }
    else if (handRes?.landmarks?.length) {
      // 沒有手臂可參考：只套用手指彎曲，手掌方向沿用目前姿勢
      for (const k of ['l', 'r']) handState[k].lastSeen = -1e9;
      pushHands(performance.now());
      mannequin.update(smoothPose);
      setStatus('已套用照片中的手勢');
      toast('照片中只找到手，已套用手勢到目前的姿勢');
    } else { setStatus('照片中找不到人物'); toast('照片中找不到人物，請換一張全身照'); }
  } catch (e) {
    console.error(e);
    setStatus('分析失敗');
    toast('照片分析失敗：' + e.message, 4000);
  }
}

// ---------- 倒數 ----------
let timerRunning = false;
let audioCtx = null;
function beep(freq = 880, dur = 0.12) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(audioCtx.destination);
    g.gain.setValueAtTime(0.25, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch { /* 無音效也沒關係 */ }
}
let timerToken = 0;
async function runTimer() {
  if (!stream) return;
  const el = $('countdown');
  if (timerRunning) { // 再按一次＝取消倒數
    timerToken++; timerRunning = false;
    el.classList.add('hidden');
    toast('已取消倒數');
    return;
  }
  const token = ++timerToken;
  timerRunning = true;
  setFrozen(false);
  el.classList.remove('hidden');
  for (let n = settings.timer; n > 0; n--) {
    el.textContent = n;
    // 最後 3 秒用較高的提示音
    beep(n <= 3 ? 880 : 660);
    await new Promise(r => setTimeout(r, 1000));
    if (token !== timerToken) return;
  }
  el.classList.add('hidden');
  timerRunning = false;
  freezeWithEffect('姿勢已凍結！');
}

// ---------- 姿勢庫 ----------
const GALLERY_KEY = 'pose-mannequin-gallery';
const loadGallery = () => JSON.parse(localStorage.getItem(GALLERY_KEY) || '[]');
const storeGallery = g => {
  try { localStorage.setItem(GALLERY_KEY, JSON.stringify(g)); return true; }
  catch { toast('儲存空間已滿，請刪除一些姿勢'); return false; }
};

function thumbnail() {
  renderer.render(scene, camera);
  const src = renderer.domElement;
  const c = document.createElement('canvas');
  c.width = 150; c.height = 200;
  const cx = c.getContext('2d');
  cx.fillStyle = settings.bg; cx.fillRect(0, 0, 150, 200);
  const sw = src.width, sh = src.height;
  const scale = Math.max(150 / sw, 200 / sh);
  const w = 150 / scale, h = 200 / scale;
  cx.drawImage(src, (sw - w) / 2, (sh - h) / 2, w, h, 0, 0, 150, 200);
  return c.toDataURL('image/jpeg', 0.75);
}

function savePose() {
  const g = loadGallery();
  const now = new Date();
  g.unshift({
    id: Date.now(),
    name: `姿勢 ${g.length + 1} · ${now.getMonth() + 1}/${now.getDate()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    pose: mannequin.serialize(),
    hands: mannequin.serializeHands(),
    thumb: thumbnail(),
  });
  if (storeGallery(g)) toast('已存入姿勢庫');
}

function renderGallery() {
  const grid = $('galleryGrid');
  const g = loadGallery();
  grid.innerHTML = '';
  if (!g.length) {
    grid.innerHTML = '<div class="g-empty">還沒有儲存的姿勢。<br>擺好姿勢後按「存姿勢」。</div>';
    return;
  }
  for (const item of g) {
    const d = document.createElement('div');
    d.className = 'g-item';
    const img = document.createElement('img');
    img.src = item.thumb; img.alt = item.name;
    const name = document.createElement('div');
    name.className = 'g-name'; name.textContent = item.name;
    const del = document.createElement('button');
    del.className = 'g-del'; del.textContent = '✕'; del.title = '刪除';
    del.onclick = e => {
      e.stopPropagation();
      if (!confirm(`刪除「${item.name}」？`)) return;
      storeGallery(loadGallery().filter(x => x.id !== item.id));
      renderGallery();
    };
    d.onclick = () => {
      if (stream) setFrozen(true);
      showRewind(false);
      applyPose(item.pose, item.hands);
      setView('front');
      closeSheets();
      toast('已載入：' + item.name);
    };
    d.append(img, name, del);
    grid.append(d);
  }
}

function exportGallery() {
  const blob = new Blob([JSON.stringify(loadGallery())], { type: 'application/json' });
  downloadBlob(blob, 'poses.json');
}
async function importGallery(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data)) throw new Error('格式錯誤');
    const valid = data.filter(x => Array.isArray(x.pose) && x.pose.length === 33);
    const g = loadGallery();
    const ids = new Set(g.map(x => x.id));
    for (const x of valid) { if (!ids.has(x.id)) g.push(x); }
    if (storeGallery(g)) toast(`已匯入 ${valid.length} 個姿勢`);
    renderGallery();
  } catch (e) { toast('匯入失敗：' + e.message); }
}

// ---------- 截圖 ----------
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function compositeCanvas() {
  renderer.render(scene, camera);
  const src = renderer.domElement;
  if (!(ref.src && ref.show) || ref.mode === 'world') return src; // 場景模式的照片已畫在 3D 畫面裡
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const cx = c.getContext('2d');
  const k = src.width / window.innerWidth;
  const drawRef = () => {
    // 與 applyRefTransform 的 CSS transform 相同的順序
    cx.save();
    cx.globalAlpha = ref.opacity;
    cx.setTransform(k, 0, 0, k, 0, 0);
    cx.translate(ref.x, ref.y);
    cx.rotate(ref.rot);
    cx.scale(ref.s * (ref.flip ? -1 : 1), ref.s);
    cx.translate(-ref.w / 2, -ref.h / 2);
    cx.drawImage(refImg, 0, 0, ref.w, ref.h);
    cx.restore();
  };
  if (ref.front) { cx.drawImage(src, 0, 0); drawRef(); }
  else { cx.fillStyle = settings.bg; cx.fillRect(0, 0, c.width, c.height); drawRef(); cx.drawImage(src, 0, 0); }
  return c;
}

function screenshot() {
  compositeCanvas().toBlob(async blob => {
    const name = `pose-${Date.now()}.png`;
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: '姿勢人偶' }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    downloadBlob(blob, name);
    toast('已下載截圖');
  }, 'image/png');
}

// ---------- 參考照片 ----------
const refImg = $('refImg');

// --- 場景模式：照片是一塊 3D 平面 ---
function refMesh() {
  if (!ref.mesh) {
    const mat = new THREE.MeshBasicMaterial({
      transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
    });
    ref.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    ref.mesh.visible = false;
    scene.add(ref.mesh);
  }
  return ref.mesh;
}
function setRefTexture() {
  const m = refMesh();
  m.material.map?.dispose();
  const tex = new THREE.Texture(refImg);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  m.material.map = tex;
  m.material.needsUpdate = true;
}
const camBasis = () => ({
  fwd: camera.getWorldDirection(new THREE.Vector3()),
  right: new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
  up: new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion),
});
// 在相機前方深度 D 的平面上，一個螢幕像素等於多少公尺
const pxUnit = D => (2 * D * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / window.innerHeight;
function defaultDepth() {
  const dist = camera.position.distanceTo(controls.target);
  return ref.front ? dist * 0.55 : dist + 1.2;
}

// 螢幕上的照片 → 放進場景（從目前視角看起來完全一樣）
function anchorToWorld(depth = defaultDepth()) {
  controls.update();
  camera.updateMatrixWorld();
  const m = refMesh();
  const { fwd, right, up } = camBasis();
  const u = pxUnit(depth);
  m.position.copy(camera.position)
    .addScaledVector(fwd, depth)
    .addScaledVector(right, (ref.x - window.innerWidth / 2) * u)
    .addScaledVector(up, -(ref.y - window.innerHeight / 2) * u);
  m.quaternion.copy(camera.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -ref.rot));
  ref.ws = ref.s * u;
  ref.wsFit = ref.fit * u;
  ref.depth = depth;
  ref.view = { pos: camera.position.clone(), target: controls.target.clone() };
}

// 場景中的照片 → 換算成螢幕上的位置（會變成面向相機）
function worldToScreen() {
  controls.update();
  camera.updateMatrixWorld();
  const m = refMesh();
  const { fwd, right, up } = camBasis();
  const rel = m.position.clone().sub(camera.position);
  const depth = Math.max(0.05, rel.dot(fwd));
  const u = pxUnit(depth);
  ref.x = window.innerWidth / 2 + rel.dot(right) / u;
  ref.y = window.innerHeight / 2 - rel.dot(up) / u;
  ref.s = ref.ws / u;
  const pUp = new THREE.Vector3(0, 1, 0).applyQuaternion(m.quaternion);
  ref.rot = Math.atan2(pUp.dot(right), pUp.dot(up));
  ref.depth = depth;
}

function applyRefTransform() {
  const visible = !!(ref.src && ref.show);
  const world = ref.mode === 'world';
  refImg.style.opacity = ref.opacity;
  refImg.style.width = ref.w + 'px';
  refImg.style.height = ref.h + 'px';
  const fx = ref.flip ? -1 : 1;
  // 以照片中心為基準：平移 → 旋轉 → 縮放 → 翻轉
  refImg.style.transform =
    `translate(${ref.x}px, ${ref.y}px) rotate(${ref.rot}rad) scale(${ref.s * fx}, ${ref.s}) translate(${-ref.w / 2}px, ${-ref.h / 2}px)`;
  refImg.classList.toggle('front', ref.front);
  refImg.classList.toggle('hidden', !visible || world);
  if (ref.mesh || world) {
    const m = refMesh();
    m.visible = visible && world;
    m.material.opacity = ref.opacity;
    m.scale.set(ref.w * ref.ws * fx, ref.h * ref.ws, 1);
    // 「蓋在上面」永遠畫在人偶前面；「在後面」按真實深度，轉到背後時照片也可能擋住人偶
    m.material.depthTest = !ref.front;
    m.renderOrder = ref.front ? 999 : -1;
  }
  const pct = world ? ref.ws / ref.wsFit : ref.s / ref.fit;
  $('refOpacityVal').textContent = Math.round(ref.opacity * 100) + '%';
  $('refScaleVal').textContent = Math.round(pct * 100) + '%';
  $('refScale').value = Math.round(pct * 100);
  document.querySelectorAll('#refSheet [data-layer]').forEach(b => b.classList.toggle('on', (b.dataset.layer === 'front') === ref.front));
  document.querySelectorAll('#refSheet [data-refmode]').forEach(b => b.classList.toggle('on', b.dataset.refmode === ref.mode));
  $('refSheet').classList.toggle('world', world);
  $('btnRef').classList.toggle('on', visible);
  applyBg();
}

function setRefMode(mode) {
  if (mode === ref.mode) return;
  if (ref.src) {
    if (mode === 'world') anchorToWorld();
    else worldToScreen();
  }
  ref.mode = mode;
  settings.refMode = mode;
  saveSettings();
  applyRefTransform();
}

function fitRef() {
  const vw = window.innerWidth, vh = window.innerHeight;
  ref.fit = Math.min(vw / ref.w, vh / ref.h);
  ref.s = ref.fit; ref.rot = 0;
  ref.x = vw / 2; ref.y = vh / 2;
  if (ref.mode === 'world') anchorToWorld();
  applyRefTransform();
}

async function loadRef(file) {
  if (ref.src) URL.revokeObjectURL(ref.src);
  ref.src = URL.createObjectURL(file);
  refImg.src = ref.src;
  try { await refImg.decode(); } catch { toast('無法讀取這張照片'); return; }
  ref.w = refImg.naturalWidth; ref.h = refImg.naturalHeight;
  setRefTexture();
  ref.show = true; ref.flip = false;
  $('refShow').checked = true;
  $('refControls').classList.remove('hidden');
  fitRef();
  toast('已加入參考照片，旋轉人偶來對齊照片');
}

function removeRef() {
  if (ref.src) URL.revokeObjectURL(ref.src);
  ref.src = null;
  refImg.removeAttribute('src');
  if (ref.mesh) ref.mesh.visible = false;
  $('refControls').classList.add('hidden');
  setRefEdit(false);
  applyRefTransform();
}

// 移動／縮放照片模式：攔截觸控，不讓人偶視角跟著轉
const refTouch = $('refTouch');
const pointers = new Map();
let gesture = null;
let editFromWorld = false;
function setRefEdit(on) {
  if (on && ref.mode === 'world') {
    worldToScreen();
    editFromWorld = true;
    ref.mode = 'screen';
    applyRefTransform();
  } else if (!on && editFromWorld) {
    editFromWorld = false;
    ref.mode = 'world';
    anchorToWorld(ref.depth);
    applyRefTransform();
  }
  refTouch.classList.toggle('hidden', !on);
  $('refEditBar').classList.toggle('hidden', !on);
  controls.enabled = !on;
  if (on) closeSheets();
}
function gestureState() {
  const pts = [...pointers.values()];
  if (pts.length === 1) return { cx: pts[0].x, cy: pts[0].y, dist: 0, ang: 0, n: 1 };
  const [a, b] = pts;
  return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.hypot(b.x - a.x, b.y - a.y), ang: Math.atan2(b.y - a.y, b.x - a.x), n: 2 };
}
function startGesture() {
  if (!pointers.size) { gesture = null; return; }
  gesture = { g: gestureState(), x: ref.x, y: ref.y, s: ref.s, rot: ref.rot };
}
refTouch.addEventListener('pointerdown', e => {
  refTouch.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  startGesture();
});
refTouch.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const g = gestureState();
  if (g.n !== gesture.g.n) { startGesture(); return; }
  let s1 = gesture.s, r1 = gesture.rot;
  if (g.n === 2 && gesture.g.dist > 0) {
    s1 = gesture.s * (g.dist / gesture.g.dist);
    r1 = gesture.rot + (g.ang - gesture.g.ang);
  }
  // 以手指中心為縮放／旋轉中心
  const k = s1 / gesture.s, dr = r1 - gesture.rot;
  const ox = gesture.x - gesture.g.cx, oy = gesture.y - gesture.g.cy;
  const cos = Math.cos(dr), sin = Math.sin(dr);
  ref.x = g.cx + (ox * cos - oy * sin) * k;
  ref.y = g.cy + (ox * sin + oy * cos) * k;
  ref.s = s1; ref.rot = r1;
  applyRefTransform();
});
const endPointer = e => { pointers.delete(e.pointerId); startGesture(); };
refTouch.addEventListener('pointerup', endPointer);
refTouch.addEventListener('pointercancel', endPointer);
refTouch.addEventListener('wheel', e => {
  e.preventDefault();
  const k = Math.exp(-e.deltaY * 0.0015);
  ref.x = e.clientX + (ref.x - e.clientX) * k;
  ref.y = e.clientY + (ref.y - e.clientY) * k;
  ref.s *= k;
  applyRefTransform();
}, { passive: false });

ref.mode = settings.refMode === 'screen' ? 'screen' : 'world';
$('btnRef').onclick = () => { applyRefTransform(); toggleSheet('refSheet'); };
$('btnRefPick').onclick = () => $('refInput').click();
$('refInput').onchange = e => { const f = e.target.files[0]; if (f) loadRef(f); e.target.value = ''; };
$('refShow').onchange = e => { ref.show = e.target.checked; applyRefTransform(); };
$('refOpacity').oninput = e => { ref.opacity = e.target.value / 100; applyRefTransform(); };
$('refScale').oninput = e => {
  if (ref.mode === 'world') ref.ws = ref.wsFit * e.target.value / 100;
  else ref.s = ref.fit * e.target.value / 100;
  applyRefTransform();
};
document.querySelectorAll('#refSheet [data-refmode]').forEach(b => { b.onclick = () => setRefMode(b.dataset.refmode); });
$('btnRefFace').onclick = () => { worldToScreen(); anchorToWorld(ref.depth); applyRefTransform(); };
$('btnRefBack').onclick = () => { if (ref.view) animateCamera(ref.view.pos, ref.view.target); };
document.querySelectorAll('#refSheet [data-layer]').forEach(b => {
  b.onclick = () => {
    const front = b.dataset.layer === 'front';
    if (front === ref.front) return;
    ref.front = front;
    // 場景模式：在目前畫面位置不變的前提下，把照片移到人偶前面或後面的深度
    if (ref.mode === 'world' && ref.src) { worldToScreen(); anchorToWorld(); }
    applyRefTransform();
  };
});
$('btnRefMove').onclick = () => { if (ref.src) setRefEdit(true); };
$('btnRefDone').onclick = () => setRefEdit(false);
$('btnRefFit').onclick = fitRef;
$('btnRefFlip').onclick = () => { ref.flip = !ref.flip; applyRefTransform(); };
$('btnRefRemove').onclick = removeRef;

// ---------- UI ----------
let toastTimer;
function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function setStatus(s) { $('status').textContent = s; }

function closeSheets() {
  document.querySelectorAll('.sheet').forEach(s => s.classList.add('hidden'));
  document.body.classList.remove('sheet-open');
}
function toggleSheet(id) {
  const el = $(id);
  const open = el.classList.contains('hidden');
  closeSheets();
  if (open) { el.classList.remove('hidden'); document.body.classList.add('sheet-open'); }
}
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = closeSheets; });

$('btnCamera').onclick = () => (stream ? (stopCamera(), setStatus('相機已關閉'), pip.classList.add('hidden')) : startCamera());
$('btnFlip').onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; updateAutoQ(); startCamera(); };
$('btnFreeze').onclick = () => setFrozen(!frozen);
$('btnTimer').onclick = runTimer;
$('btnPhoto').onclick = () => $('fileInput').click();
$('fileInput').onchange = e => { const f = e.target.files[0]; if (f) detectPhoto(f); e.target.value = ''; };
$('btnSave').onclick = savePose;
$('btnGallery').onclick = () => { renderGallery(); toggleSheet('gallery'); };
$('btnShot').onclick = screenshot;
$('btnSettings').onclick = () => toggleSheet('settings');
$('btnExport').onclick = exportGallery;
$('btnImport').onclick = () => $('importInput').click();
$('importInput').onchange = e => { const f = e.target.files[0]; if (f) importGallery(f); e.target.value = ''; };
$('pipToggle').onclick = () => pip.classList.toggle('big');
$('btnReset').onclick = () => { if (stream) setFrozen(true); showRewind(false); applyPose(defaultPose()); setView('front'); toast('已重設為站姿'); };
document.querySelectorAll('#viewSheet [data-view]').forEach(b => { b.onclick = () => setView(b.dataset.view); });
document.querySelectorAll('#focusChips [data-focus]').forEach(b => { b.onclick = () => focusPart(b.dataset.focus); });
$('btnView').onclick = () => { renderCams(); toggleSheet('viewSheet'); };
$('btnAddCam').onclick = addCam;
function onPerspInput(v, from) {
  v = Math.round(Math.min(100, Math.max(0, +v || 0)));
  settings.persp = v;
  if (from !== 'range') $('optPersp').value = v;
  if (from !== 'num') $('numPersp').value = v;
  setPersp(v);
  saveSettings();
}
$('optPersp').addEventListener('input', e => onPerspInput(e.target.value, 'range'));
$('numPersp').addEventListener('change', e => onPerspInput(e.target.value));
$('btnPerspReset').onclick = () => onPerspInput(DEFAULT_PERSP);
$('optPersp').value = $('numPersp').value = settings.persp;
updatePerspInfo();

// 設定面板
const optPreset = $('optPreset');
for (const [k, v] of Object.entries(PRESETS)) optPreset.add(new Option(v.name, k));
const optMaterial = $('optMaterial');
for (const [k, v] of Object.entries(MATERIALS)) optMaterial.add(new Option(v.name, k));
optMaterial.add(new Option('模型原本材質（GLB）', 'original'));

function bindSetting(id, key, onChange, { type = 'value', label, fmt } = {}) {
  const el = $(id);
  const read = () => (type === 'checked' ? el.checked : el.type === 'range' || type === 'number' ? +el.value : el.value);
  if (type === 'checked') el.checked = settings[key]; else el.value = settings[key];
  const show = () => { if (label) $(label).textContent = fmt ? fmt(settings[key]) : settings[key]; };
  show();
  el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
    settings[key] = read();
    show();
    onChange?.(settings[key]);
    saveSettings();
  });
}

bindSetting('optPreset', 'preset', v => { mannequin.setPreset(v); updateLight(); setView('front'); });
bindSetting('optMaterial', 'material', v => mannequin.setMaterial(v));
bindSetting('optGuides', 'guides', v => mannequin.setGuides(v), { type: 'checked' });
bindSetting('optMirror', 'mirror', v => mannequin.setMirror(v), { type: 'checked' });
bindSetting('optSmooth', 'smooth', null, { label: 'valSmooth', fmt: v => Math.round(v * 100) + '%' });
bindSetting('optTiltPitch', 'tiltPitch', updateTilt, { label: 'valTiltPitch', fmt: v => v + '°' });
bindSetting('optTiltRoll', 'tiltRoll', updateTilt, { label: 'valTiltRoll', fmt: v => v + '°' });
bindSetting('optAutoStand', 'autoStand', v => { resetAutoStand(); if (v) toast('開相機後站直 1 秒，會自動校正前後傾斜', 3000); }, { type: 'checked' });
bindSetting('optAutoLevel', 'autoLevel', v => { if (v) requestLevel(); updateTilt(); showLevel(true); }, { type: 'checked' });
showLevel(true);
$('btnCalib').onclick = startCalib;
$('btnTiltReset').onclick = () => { settings.tiltPitch = 0; settings.tiltRoll = 0; saveSettings(); syncTiltUI(); updateTilt(); toast('已清除傾斜校正'); };
bindSetting('optStill', 'autoStill', v => { resetStill(); if (v) toast(`動起來擺好姿勢，靜止 ${settings.stillSec} 秒就會自動凍結`); }, { type: 'checked' });
bindSetting('optStillSec', 'stillSec', null, { label: 'valStill', fmt: v => v + ' 秒' });
bindSetting('optTimer', 'timer', v => { $('timerLabel').textContent = `倒數 ${v}s`; }, { type: 'number' });
bindSetting('optLightAz', 'lightAz', updateLight, { label: 'valLightAz', fmt: v => v + '°' });
bindSetting('optLightEl', 'lightEl', updateLight, { label: 'valLightEl', fmt: v => v + '°' });
bindSetting('optShadow', 'shadow', v => { keyLight.castShadow = v; ground.visible = v; }, { type: 'checked' });
bindSetting('optGridXZ', 'gridXZ', v => { grid.visible = v; }, { type: 'checked' });
bindSetting('optGridXY', 'gridXY', v => { gridXY.visible = v; }, { type: 'checked' });
bindSetting('optGridYZ', 'gridYZ', v => { gridYZ.visible = v; }, { type: 'checked' });
bindSetting('optHorizon', 'horizon', null, { type: 'checked' });
// 背景：預設選單、亮度滑桿（黑→白的灰階）、自訂顏色，三者同步
function syncBgUI() {
  const sel = $('optBg');
  sel.value = [...sel.options].some(o => o.value === settings.bg) ? settings.bg : 'custom';
  $('optBgColor').value = settings.bg;
  const l = Math.round(new THREE.Color(settings.bg).getHSL({}).l * 100);
  $('optBgLevel').value = l;
  $('valBgLevel').textContent = l + '%';
}
function setBg(hex) { settings.bg = hex; applyBg(); syncBgUI(); saveSettings(); }
$('optBg').addEventListener('change', e => {
  if (e.target.value === 'custom') { $('optBgColor').click(); syncBgUI(); return; }
  setBg(e.target.value);
});
$('optBgLevel').addEventListener('input', e => {
  const v = Math.round(+e.target.value / 100 * 255).toString(16).padStart(2, '0');
  setBg('#' + v + v + v);
});
$('optBgColor').addEventListener('input', e => setBg(e.target.value));
syncBgUI();
bindSetting('optSkeleton', 'skeleton', null, { type: 'checked' });
bindSetting('optVisible', 'onlyVisible', null, { type: 'checked' });
bindSetting('optContacts', 'contacts', () => { contacts.reset(); mannequin.update(smoothPose); contacts.apply(mannequin, smoothPose, settings.contacts, smoothImg.length ? smoothImg : null, imgAspect()); }, { type: 'checked' });
bindSetting('optHands', 'hands', v => {
  if (stream) startCamera(); // 重新開相機以切換解析度與載入模型
  else if (!v) pushHands(performance.now());
}, { type: 'checked' });
bindSetting('optModel', 'model', () => {
  resetLandmarkers('pose');
  if (stream) getLandmarker('VIDEO').then(() => setStatus('已切換模型')).catch(() => toast('模型載入失敗'));
});

// 套用初始設定
settings.timer = +settings.timer;
$('timerLabel').textContent = `倒數 ${settings.timer}s`;
mannequin.setMaterial(settings.material);
mannequin.setPreset(settings.preset);
mannequin.setGuides(settings.guides);
mannequin.setMirror(settings.mirror);
keyLight.castShadow = settings.shadow; ground.visible = settings.shadow;
grid.visible = settings.gridXZ;
gridXY.visible = settings.gridXY;
gridYZ.visible = settings.gridYZ;
applyBg();
updateLight();
setView('front', false);

// ---------- 手動調整姿勢 ----------
var editor = createEditor({
  camera, renderer, controls, toast,
  getMannequin: () => mannequin,
  getPose: () => mannequin.pose || smoothPose, // 人偶目前顯示的姿勢（含接觸修正）
  setPose: arr => { smoothPose = arr; mannequin.update(smoothPose); },
  onToggle: () => resize(),
  beforeEnter: () => {
    if (stream && !frozen) setFrozen(true);
    closeSheets();
    showRewind(false);
    toast('點圓圈後拖曳來調整：拖手腕／腳踝整條手腳會跟著動，拖到腳或另一隻手附近會自動對齊', 3000);
  },
});

// ---------- 主迴圈 ----------
function loop(now) {
  detectFrame(now);
  stepCameraAnim(now);
  controls.update();
  updateClipping();
  updateHorizon();
  renderer.render(scene, camera);
  editor.update();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

syncTiltUI();
if (![...Object.keys(FIGURES), 'builtin'].includes(settings.figure)) settings.figure = 'male';
$('optModel3d').value = settings.figure;
$('optModel3d').addEventListener('change', async e => {
  const v = e.target.value;
  if (v === 'custom') { e.target.value = figure; $('glbInput').click(); return; }
  if (v === 'custom-loaded') { await switchModel('custom', customBuf); return; }
  if (await switchModel(v)) { settings.figure = v; saveSettings(); }
});
$('glbInput').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const buf = await f.arrayBuffer();
  if (await switchModel('custom', buf)) {
    customBuf = buf;
    toast('已載入自己的模型：' + f.name);
    const sel = $('optModel3d');
    if (![...sel.options].some(o => o.value === 'custom-loaded')) sel.add(new Option('自己的模型：' + f.name, 'custom-loaded'), sel.options.length - 1);
    else [...sel.options].find(o => o.value === 'custom-loaded').text = '自己的模型：' + f.name;
    sel.value = figure;
  }
};
if (settings.figure !== 'builtin') switchModel(settings.figure);

// 給測試/除錯用
window.__pose = { get mannequin() { return mannequin; }, contacts, switchModel, applyPose, compositeCanvas, setView, focusPart, setPersp, ingestResult, ingestHands, getTask, getLandmarker, camera, controls, settings, grav, tiltQ, onOrient, autoStand };
