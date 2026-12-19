import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PoseLandmarker, HandLandmarker, FilesetResolver, DrawingUtils } from '@mediapipe/tasks-vision';
import { Mannequin, PRESETS, MATERIALS, defaultPose, defaultHand, FINGER_CHAINS } from './mannequin.js';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const HAND_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task';
const MODEL_URL = m => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${m}/float16/latest/pose_landmarker_${m}.task`;

const $ = id => document.getElementById(id);

// ---------- 設定（存在 localStorage） ----------
const SETTINGS_KEY = 'pose-mannequin-settings';
const settings = Object.assign({
  preset: 'male', material: 'wood', guides: true, mirror: false, smooth: 0.55, timer: 5,
  lightAz: 35, lightEl: 50, fov: 35, shadow: true, grid: true, bg: '#2a2d33',
  skeleton: true, onlyVisible: true, model: 'full', hands: true,
}, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

// ---------- Three.js 場景 ----------
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(settings.fov, 1, 0.05, 100);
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
scene.add(ground);
const grid = new THREE.GridHelper(10, 40, 0x888888, 0x555555);
grid.material.transparent = true;
grid.material.opacity = 0.35;
scene.add(grid);

const mannequin = new Mannequin(scene);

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
  scene.background = new THREE.Color(settings.bg);
  document.body.style.background = settings.bg;
  const light = new THREE.Color(settings.bg).getHSL({}).l > 0.5;
  grid.material.color.set(light ? 0x999999 : 0x777777);
}

// ---------- 視角 ----------
function setView(name) {
  // 依目前姿勢的包圍球自動取景
  const box = new THREE.Box3().setFromObject(mannequin.root);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const t = sphere.center.clone();
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const d = (sphere.radius / Math.sin(Math.min(vfov, hfov) / 2)) * 0.92;
  const dir = {
    front: [0, 0, 1], side: [1, 0, 0], back: [0, 0, -1],
    top: [0.35, 1.6, 0.9], low: [0.15, -0.3, 1],
  }[name] || [0, 0, 1];
  const v = new THREE.Vector3(...dir).normalize().multiplyScalar(d);
  // 底部工具列會遮住畫面下方，目標點稍微往下移讓人偶置中於可視區
  t.y -= sphere.radius * 0.06;
  camera.position.copy(t).add(v);
  if (camera.position.y < 0.03) camera.position.y = 0.03;
  controls.target.copy(t);
  controls.update();
}

function setFov(fov) {
  const old = camera.fov;
  const offset = camera.position.clone().sub(controls.target);
  const k = Math.tan(THREE.MathUtils.degToRad(old) / 2) / Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.position.copy(controls.target).add(offset.multiplyScalar(k));
  controls.update();
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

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
const HAND_LOST_MS = 600; // 超過這個時間沒看到手，手掌方向改回用全身姿勢估算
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
  if (handRes?.worldLandmarks?.length) {
    const assigned = assignHands(handRes, poseRes);
    const a = instant ? 1 : 1 - settings.smooth * 0.8;
    for (const s of ['l', 'r']) {
      const c = assigned[s];
      if (!c) continue;
      const W = c.w.map(p => new THREE.Vector3(p.x, -p.y, -p.z));
      const Y = W[9].clone().sub(W[0]).normalize();
      const X0 = W[5].clone().sub(W[17]);
      const X = X0.addScaledVector(Y, -X0.dot(Y)).normalize();
      const Z = new THREE.Vector3().crossVectors(X, Y);
      const st = handState[s];
      const fresh = !st.x || instant || now - st.lastSeen > HAND_LOST_MS;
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
  pushHands(now);
}

function pushHands(now, useBasis = true) {
  const out = {};
  for (const s of ['l', 'r']) {
    const st = handState[s];
    const live = useBasis && settings.hands && st.x && now - st.lastSeen <= HAND_LOST_MS;
    out[s] = {
      basis: live ? { x: st.x.toArray(), y: st.y.toArray(), z: [0, 0, 0] } : null,
      dirs: st.dirs.map(f => f.map(v => v.toArray())),
    };
  }
  mannequin.setHands(out);
}

function ingestResult(res, instant = false) {
  if (!res || !res.worldLandmarks || !res.worldLandmarks.length) return false;
  const world = res.worldLandmarks[0];
  const img = res.landmarks[0];
  const a = instant ? 1 : 1 - settings.smooth;
  for (let i = 0; i < 33; i++) {
    const vis = img[i].visibility ?? 1;
    const inFrame = img[i].x > -0.05 && img[i].x < 1.05 && img[i].y > -0.05 && img[i].y < 1.05;
    if (settings.onlyVisible && !instant && (vis < 0.5 || !inFrame)) continue;
    const w = world[i];
    smoothPose[i].lerp(new THREE.Vector3(w.x, -w.y, -w.z), a);
  }
  mannequin.update(smoothPose);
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
    if (settings.hands) await getTask('hand', 'VIDEO').catch(e => { console.warn(e); toast('手指模型載入失敗，只偵測全身'); });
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
}

function setFrozen(on) {
  frozen = on;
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

let frameNo = 0;
let lastHandRes = null;
function detectFrame(now) {
  const lm = tasks['pose:VIDEO'];
  if (!stream || !lm || video.readyState < 2) return;
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  let res;
  try { res = lm.detectForVideo(video, now); }
  catch (e) { console.warn(e); return; }
  // 手指偵測每隔一格做一次，讓全身偵測維持流暢
  const handTask = settings.hands ? tasks['hand:VIDEO'] : null;
  let handRes = null;
  if (handTask && (frameNo++ % 2 === 0)) {
    try { handRes = handTask.detectForVideo(video, now); lastHandRes = handRes; }
    catch (e) { console.warn(e); }
  }
  if (!settings.hands) lastHandRes = null;
  drawOverlay(res, lastHandRes, video.videoWidth, video.videoHeight);
  const dt = now - lastDetectAt; lastDetectAt = now;
  fps = fps * 0.9 + (1000 / Math.max(dt, 1)) * 0.1;
  if (!frozen) {
    if (handRes) ingestHands(handRes, res, now); else pushHands(now);
    let ok = ingestResult(res);
    const handSeen = settings.hands && lastHandRes?.landmarks?.length;
    if (!ok && handSeen) {
      // 只拍到手（手靠近鏡頭特寫）：只更新手指彎曲，手掌方向沿用目前姿勢
      pushHands(now, false);
      mannequin.update(smoothPose);
      setStatus(`手指特寫中 · ${fps.toFixed(0)} fps`);
      return;
    }
    setStatus(ok ? `偵測中 · ${fps.toFixed(0)} fps` : '找不到人物，請讓身體進入畫面');
  }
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
    let handRes = null;
    if (settings.hands) {
      try { handRes = (await getTask('hand', 'IMAGE')).detect(photo); }
      catch (e) { console.warn(e); }
    }
    drawOverlay(res, handRes, photo.naturalWidth, photo.naturalHeight);
    applyPose(smoothPose); // 先把手指重設為預設，再套用照片
    if (handRes) ingestHands(handRes, res, performance.now(), true);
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
async function runTimer() {
  if (!stream || timerRunning) return;
  timerRunning = true;
  setFrozen(false);
  const el = $('countdown');
  el.classList.remove('hidden');
  for (let n = settings.timer; n > 0; n--) {
    el.textContent = n;
    beep(660);
    await new Promise(r => setTimeout(r, 1000));
  }
  el.classList.add('hidden');
  beep(1320, 0.3);
  setFrozen(true);
  const f = $('flash');
  f.classList.add('on');
  requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
  toast('姿勢已凍結！可以旋轉視角或按「存姿勢」');
  timerRunning = false;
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
  const sw = src.width, sh = src.height;
  const scale = Math.max(150 / sw, 200 / sh);
  const w = 150 / scale, h = 200 / scale;
  c.getContext('2d').drawImage(src, (sw - w) / 2, (sh - h) / 2, w, h, 0, 0, 150, 200);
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
function screenshot() {
  renderer.render(scene, camera);
  renderer.domElement.toBlob(async blob => {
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

function closeSheets() { document.querySelectorAll('.sheet').forEach(s => s.classList.add('hidden')); }
function toggleSheet(id) {
  const el = $(id);
  const open = el.classList.contains('hidden');
  closeSheets();
  if (open) el.classList.remove('hidden');
}
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = closeSheets; });

$('btnCamera').onclick = () => (stream ? (stopCamera(), setStatus('相機已關閉'), pip.classList.add('hidden')) : startCamera());
$('btnFlip').onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; startCamera(); };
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
$('btnReset').onclick = () => { if (stream) setFrozen(true); applyPose(defaultPose()); setView('front'); toast('已重設為站姿'); };
document.querySelectorAll('#views button').forEach(b => { b.onclick = () => setView(b.dataset.view); });

// 設定面板
const optPreset = $('optPreset');
for (const [k, v] of Object.entries(PRESETS)) optPreset.add(new Option(v.name, k));
const optMaterial = $('optMaterial');
for (const [k, v] of Object.entries(MATERIALS)) optMaterial.add(new Option(v.name, k));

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
bindSetting('optTimer', 'timer', v => { $('timerLabel').textContent = `倒數 ${v}s`; }, { type: 'number' });
bindSetting('optLightAz', 'lightAz', updateLight, { label: 'valLightAz', fmt: v => v + '°' });
bindSetting('optLightEl', 'lightEl', updateLight, { label: 'valLightEl', fmt: v => v + '°' });
bindSetting('optFov', 'fov', setFov, { label: 'valFov', fmt: v => `${v}°（約 ${Math.round(12 / Math.tan(THREE.MathUtils.degToRad(v) / 2))}mm）` });
bindSetting('optShadow', 'shadow', v => { keyLight.castShadow = v; ground.visible = v; }, { type: 'checked' });
bindSetting('optGrid', 'grid', v => { grid.visible = v; }, { type: 'checked' });
bindSetting('optBg', 'bg', applyBg);
bindSetting('optSkeleton', 'skeleton', null, { type: 'checked' });
bindSetting('optVisible', 'onlyVisible', null, { type: 'checked' });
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
grid.visible = settings.grid;
applyBg();
updateLight();
setView('front');

// ---------- 主迴圈 ----------
function loop(now) {
  detectFrame(now);
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// 給測試/除錯用
window.__pose = { mannequin, applyPose, setView, ingestResult, ingestHands, getTask, getLandmarker, camera, controls, settings };
