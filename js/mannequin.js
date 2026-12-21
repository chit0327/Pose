// 3D 繪畫人偶：以「頭身」為單位建立固定比例的木製人偶，
// 並用偵測到的關節方向來擺姿勢（骨長永遠維持選定的比例）。
import * as THREE from 'three';

export const HEAD = 0.23; // 一個頭身在場景中的長度（公尺）

// 比例預設（單位：頭高）
export const PRESETS = {
  male: {
    name: '寫實男性（7.5 頭身）',
    head: 1, headW: 0.74, headD: 0.88, headOffset: 0.48, neck: 0.38, neckR: 0.19,
    torso: 2.2, shoulderW: 2.05, hipW: 0.95,
    chest: [1.72, 1.45, 1.0], abdomen: [1.3, 1.1, 0.85], pelvis: [1.42, 0.95, 0.95],
    upperArm: 1.45, forearm: 1.25, hand: 0.72,
    thigh: 1.95, shin: 1.8, ankleH: 0.25, foot: [0.36, 0.3, 1.05],
    rUpperArm: [0.24, 0.18], rForearm: [0.19, 0.13], rThigh: [0.36, 0.24], rShin: [0.25, 0.14],
    jShoulder: 0.25, jElbow: 0.16, jWrist: 0.12, jHip: 0.3, jKnee: 0.2, jAnkle: 0.14,
    palm: [0.42, 0.55, 0.18], thumb: 0.32,
  },
  female: {
    name: '寫實女性（7.5 頭身）',
    head: 1, headW: 0.72, headD: 0.86, headOffset: 0.48, neck: 0.42, neckR: 0.15,
    torso: 2.2, shoulderW: 1.75, hipW: 1.1,
    chest: [1.5, 1.4, 0.95], abdomen: [1.12, 1.1, 0.78], pelvis: [1.62, 1.05, 1.0],
    upperArm: 1.4, forearm: 1.2, hand: 0.68,
    thigh: 1.95, shin: 1.8, ankleH: 0.25, foot: [0.32, 0.28, 0.98],
    rUpperArm: [0.2, 0.15], rForearm: [0.16, 0.11], rThigh: [0.38, 0.22], rShin: [0.23, 0.12],
    jShoulder: 0.21, jElbow: 0.14, jWrist: 0.1, jHip: 0.3, jKnee: 0.18, jAnkle: 0.12,
    palm: [0.38, 0.5, 0.16], thumb: 0.3,
  },
  hero: {
    name: '英雄比例（8 頭身）',
    head: 1, headW: 0.74, headD: 0.88, headOffset: 0.48, neck: 0.4, neckR: 0.22,
    torso: 2.3, shoulderW: 2.4, hipW: 0.95,
    chest: [2.0, 1.55, 1.1], abdomen: [1.35, 1.15, 0.9], pelvis: [1.4, 0.95, 0.95],
    upperArm: 1.55, forearm: 1.35, hand: 0.78,
    thigh: 2.1, shin: 1.95, ankleH: 0.25, foot: [0.38, 0.3, 1.1],
    rUpperArm: [0.28, 0.2], rForearm: [0.22, 0.14], rThigh: [0.38, 0.25], rShin: [0.27, 0.15],
    jShoulder: 0.29, jElbow: 0.17, jWrist: 0.12, jHip: 0.3, jKnee: 0.21, jAnkle: 0.14,
    palm: [0.44, 0.58, 0.19], thumb: 0.34,
  },
  chibi: {
    name: 'Q 版（3 頭身）',
    head: 1, headW: 0.95, headD: 0.92, headOffset: 0.5, neck: 0.1, neckR: 0.12,
    torso: 0.85, shoulderW: 0.95, hipW: 0.48,
    chest: [0.85, 0.62, 0.6], abdomen: [0.72, 0.45, 0.55], pelvis: [0.8, 0.45, 0.6],
    upperArm: 0.42, forearm: 0.38, hand: 0.28,
    thigh: 0.5, shin: 0.45, ankleH: 0.1, foot: [0.24, 0.16, 0.42],
    rUpperArm: [0.12, 0.1], rForearm: [0.1, 0.09], rThigh: [0.17, 0.14], rShin: [0.14, 0.11],
    jShoulder: 0.12, jElbow: 0.095, jWrist: 0.08, jHip: 0.16, jKnee: 0.13, jAnkle: 0.1,
    palm: [0.22, 0.24, 0.12], thumb: 0.12,
  },
};

export const MATERIALS = {
  wood: { name: '木頭', body: 0xd6ae82, joint: 0xa97c52, line: 0x5a3a1c, rough: 0.55 },
  clay: { name: '白模', body: 0xeeeae4, joint: 0xd2ccc4, line: 0x9a4a3a, rough: 0.8 },
  gray: { name: '灰模', body: 0x9aa0a8, joint: 0x6f757d, line: 0x23272c, rough: 0.6 },
  blue: { name: '藍色', body: 0x7fa6d9, joint: 0x4f73a6, line: 0x1c2d4a, rough: 0.45 },
};

// MediaPipe Pose 的 33 個關節索引
export const LM = {
  nose: 0, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lElb: 13, rElb: 14, lWr: 15, rWr: 16,
  lPinky: 17, rPinky: 18, lIndex: 19, rIndex: 20, lThumb: 21, rThumb: 22,
  lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnk: 27, rAnk: 28, lHeel: 29, rHeel: 30, lToe: 31, rToe: 32,
};

// HandLandmarker 的 21 點：每根手指 3 段（拇指從腕掌關節開始）
export const FINGER_CHAINS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
export const FINGER_NAMES = ['拇指', '食指', '中指', '無名指', '小指'];

// 手部局部座標：Y＝手腕→中指根，X＝小指→食指方向，Z＝X×Y
// 左手的 +Z 是掌心，右手的 +Z 是手背（所以用 palmar 符號區分）
export function defaultHand(side) {
  const pz = side === 'l' ? 1 : -1;
  const d2r = THREE.MathUtils.degToRad;
  const dir = (x, y, z) => { const v = new THREE.Vector3(x, y, z).normalize(); return [v.x, v.y, v.z]; };
  const fingers = [];
  // 拇指
  fingers.push([dir(0.75, 0.55, pz * 0.45), dir(0.5, 0.75, pz * 0.45), dir(0.3, 0.85, pz * 0.45)]);
  // 四指：自然放鬆的微彎
  const spread = [0.1, 0, -0.08, -0.17];
  const curl = [[18, 42, 62], [20, 46, 68], [24, 52, 74], [28, 58, 80]];
  for (let i = 0; i < 4; i++) {
    fingers.push(curl[i].map(c => dir(spread[i], Math.cos(d2r(c)), pz * Math.sin(d2r(c)))));
  }
  return { basis: null, dirs: fingers };
}

// 手勢預設（手掌局部座標的手指方向）
export const GESTURES = {
  relaxed: '放鬆', fist: '握拳', open: '張開', point: '食指', peace: '比 YA', thumbsUp: '讚', ok: 'OK',
};
export function handGesture(side, name) {
  if (name === 'relaxed' || !GESTURES[name]) return defaultHand(side);
  const pz = side === 'l' ? 1 : -1;
  const d2r = THREE.MathUtils.degToRad;
  const dir = (x, y, z) => { const v = new THREE.Vector3(x, y, z).normalize(); return [v.x, v.y, v.z]; };
  // 四指：每節的累積彎曲角度
  const curlDirs = (spread, c) => {
    let acc = 0;
    return c.map(a => { acc += a; return dir(spread, Math.cos(d2r(acc)), pz * Math.sin(d2r(acc))); });
  };
  const OPEN = [4, 4, 3], FIST = [88, 100, 72], HALF = [40, 45, 35];
  const thumbOpen = [dir(0.85, 0.45, pz * 0.25), dir(0.75, 0.65, pz * 0.1), dir(0.65, 0.75, 0)];
  const thumbFist = [dir(0.55, 0.55, pz * 0.6), dir(-0.1, 0.55, pz * 0.8), dir(-0.6, 0.25, pz * 0.75)];
  const thumbUp = [dir(0.6, 0.6, pz * 0.35), dir(0.85, 0.5, pz * 0.05), dir(0.9, 0.4, -pz * 0.05)];
  const spreadOpen = [0.2, 0.02, -0.16, -0.32], spreadClosed = [0.05, 0, -0.04, -0.08];
  const fingers = (states, spread) => states.map((st, i) => curlDirs(spread[i], st));
  let thumb, four;
  switch (name) {
    case 'fist': thumb = thumbFist; four = fingers([FIST, FIST, FIST, FIST], spreadClosed); break;
    case 'open': thumb = thumbOpen; four = fingers([OPEN, OPEN, OPEN, OPEN], spreadOpen); break;
    case 'point': thumb = thumbFist; four = fingers([OPEN, FIST, FIST, FIST], spreadClosed); break;
    case 'peace': thumb = thumbFist; four = fingers([OPEN, OPEN, FIST, FIST], [0.16, -0.1, -0.04, -0.08]); break;
    case 'thumbsUp': thumb = thumbUp; four = fingers([FIST, FIST, FIST, FIST], spreadClosed); break;
    case 'ok':
      thumb = [dir(0.6, 0.6, pz * 0.5), dir(0.25, 0.8, pz * 0.55), dir(-0.1, 0.8, pz * 0.6)];
      four = fingers([HALF, OPEN, OPEN, OPEN], [0.08, 0.02, -0.16, -0.32]);
      four[0] = curlDirs(0.08, [45, 60, 40]);
      break;
  }
  return { basis: null, dirs: [thumb, ...four] };
}

// 預設站姿（以髖部為原點，Y 向上，Z 朝向觀者，X 為人物左側）
export function defaultPose() {
  const p = Array.from({ length: 33 }, () => [0, 0.62, 0.1]);
  const set = (i, x, y, z) => { p[i] = [x, y, z]; };
  set(0, 0, 0.63, 0.1);
  set(1, 0.02, 0.67, 0.09); set(2, 0.03, 0.67, 0.09); set(3, 0.045, 0.67, 0.08);
  set(4, -0.02, 0.67, 0.09); set(5, -0.03, 0.67, 0.09); set(6, -0.045, 0.67, 0.08);
  set(9, 0.02, 0.6, 0.09); set(10, -0.02, 0.6, 0.09);
  const side = (s, base) => {
    set(base.sh, 0.18 * s, 0.5, 0);
    set(base.elb, 0.25 * s, 0.22, -0.01);
    set(base.wr, 0.29 * s, -0.03, 0.02);
    set(base.pinky, 0.31 * s, -0.11, 0.0);
    set(base.index, 0.3 * s, -0.12, 0.05);
    set(base.thumb, 0.28 * s, -0.08, 0.07);
    set(base.hip, 0.09 * s, 0, 0);
    set(base.knee, 0.1 * s, -0.43, 0.015);
    set(base.ank, 0.1 * s, -0.85, 0);
    set(base.heel, 0.1 * s, -0.9, -0.05);
    set(base.toe, 0.12 * s, -0.92, 0.13);
  };
  side(1, { sh: 11, elb: 13, wr: 15, pinky: 17, index: 19, thumb: 21, hip: 23, knee: 25, ank: 27, heel: 29, toe: 31 });
  side(-1, { sh: 12, elb: 14, wr: 16, pinky: 18, index: 20, thumb: 22, hip: 24, knee: 26, ank: 28, heel: 30, toe: 32 });
  set(7, 0.075, 0.645, 0); set(8, -0.075, 0.645, 0);
  return p;
}

// ---------- 幾何工具 ----------
function limbGeometry(len, r0, r1, bulge = 0.1) {
  const pts = [];
  const capSeg = 6;
  for (let i = 0; i <= capSeg; i++) {
    const a = (i / capSeg) * Math.PI / 2;
    pts.push(new THREE.Vector2(Math.sin(a) * r0, -Math.cos(a) * r0 * 0.6));
  }
  const N = 14;
  for (let i = 1; i < N; i++) {
    const t = i / N;
    const r = THREE.MathUtils.lerp(r0, r1, t) * (1 + bulge * Math.sin(Math.PI * t));
    pts.push(new THREE.Vector2(r, t * len));
  }
  for (let i = capSeg; i >= 0; i--) {
    const a = (i / capSeg) * Math.PI / 2;
    pts.push(new THREE.Vector2(Math.sin(a) * r1, len + Math.cos(a) * r1 * 0.6));
  }
  const g = new THREE.LatheGeometry(pts, 24);
  g.computeVertexNormals();
  return g;
}

// 蛋形頭部：下半部（下巴）收窄
function headDeform(x, y, z, w, h, d) {
  const t = y < 0 ? Math.pow(-y / 0.5, 1.6) : 0;
  return new THREE.Vector3(x * w * (1 - 0.32 * t), y * h, z * d * (1 - 0.12 * t) + (y < 0 ? 0.04 * t * d : 0));
}

// boxiness < 1 讓球形變得更方（超橢球）
function boxify(x, y, z, e) {
  if (e === 1) return [x, y, z];
  const f = c => Math.sign(c) * Math.pow(Math.abs(c) / 0.5, e) * 0.5;
  return [f(x), f(y), f(z)];
}

function deformedSphere(fn, boxiness = 1) {
  const g = new THREE.SphereGeometry(0.5, 40, 28);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = fn(...boxify(p.getX(i), p.getY(i), p.getZ(i), boxiness));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// 胸廓：上寬下窄、背面較平
function chestDeform(w, h, d) {
  return (x, y, z) => {
    const t = (y + 0.5); // 0 下 → 1 上
    const ws = 0.82 + 0.22 * Math.sin(Math.min(1, t * 1.15) * Math.PI / 2);
    const back = z < 0 ? 0.8 : 1;
    return new THREE.Vector3(x * w * ws, y * h, z * d * back);
  };
}
function pelvisDeform(w, h, d) {
  return (x, y, z) => {
    const t = (y + 0.5);
    const ws = 1 - 0.18 * t;
    return new THREE.Vector3(x * w * ws, y * h, z * d);
  };
}
function footDeform(w, h, l) {
  return (x, y, z) => {
    const f = z + 0.5; // 0 腳跟 → 1 腳尖
    const hs = 1 - 0.55 * Math.max(0, f - 0.35) / 0.65;
    const yy = y < 0 ? Math.max(y, -0.32) : y * hs;
    const ws = 0.8 + 0.3 * Math.sin(f * Math.PI * 0.85);
    return new THREE.Vector3(x * w * ws, yy * h, z * l);
  };
}

function guideTube(points, radius, mat) {
  const curve = new THREE.CatmullRomCurve3(points, true);
  return new THREE.Mesh(new THREE.TubeGeometry(curve, 96, radius, 6, true), mat);
}

// 在變形球面上取一圈截面線（作為結構線 / 中心線）
function ringOnSurface(fn, plane, scale = 1.012, offset = 0, boxiness = 1) {
  const pts = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    let x, y, z;
    if (plane === 'h') { // 水平圈
      const r = Math.sqrt(Math.max(0, 0.25 - offset * offset));
      x = Math.cos(a) * r; z = Math.sin(a) * r; y = offset;
    } else { // 垂直中線（YZ 平面）
      x = 0; y = Math.cos(a) * 0.5; z = Math.sin(a) * 0.5;
    }
    pts.push(fn(...boxify(x, y, z, boxiness)).multiplyScalar(scale));
  }
  return pts;
}

// ---------- 向量工具 ----------
const _v = () => new THREE.Vector3();
function norm(v, fallback) {
  const l = v.length();
  if (l < 1e-6) return (fallback || new THREE.Vector3(0, 1, 0)).clone();
  return v.multiplyScalar(1 / l);
}
function ortho(v, n, fallback) {
  const r = v.clone().addScaledVector(n, -v.dot(n));
  return norm(r, fallback);
}
function dirOf(a, b, fallback) { return norm(_v().subVectors(b, a), fallback); }
function mid(a, b) { return _v().addVectors(a, b).multiplyScalar(0.5); }
const Y = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();

function placeSegment(mesh, start, dir) {
  mesh.position.copy(start);
  mesh.quaternion.setFromUnitVectors(Y, dir);
}
function placeBasis(mesh, pos, x, y, z) {
  mesh.position.copy(pos);
  _m.makeBasis(x, y, z);
  mesh.quaternion.setFromRotationMatrix(_m);
}

// ---------- 人偶 ----------

// 骨盆方向：大腿在身體下方時（站、彎腰），骨盆只跟著軀幹轉一半，其餘由腰部（脊椎）承擔；
// 坐下或躺下時（大腿不在下方）骨盆完全跟著軀幹。
function pelvisUpDir(lm, L, up) {
  const t = _v().subVectors(lm[L.lKnee], lm[L.lHip]).normalize().add(_v().subVectors(lm[L.rKnee], lm[L.rHip]).normalize());
  if (t.lengthSq() < 1e-6) return up.clone();
  const legUp = t.normalize().negate();
  const c = up.dot(legUp), k = Math.min(Math.max((c + 0.2) / 0.6, 0), 1);
  const w = 0.5 * k * k * (3 - 2 * k);
  return up.clone().lerp(legUp, w).normalize();
}

export class Mannequin {
  constructor(scene) {
    this.root = new THREE.Group();
    this.inner = new THREE.Group();
    this.root.add(this.inner);
    scene.add(this.root);
    this.mirror = false;
    this.showGuides = true;
    this.materialKey = 'wood';
    this.bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.0 });
    this.jointMat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.0 });
    this.lineMat = new THREE.MeshBasicMaterial({ color: 0x5a3a1c });
    this.setMaterial('wood');
    this.parts = {};
    this.guides = [];
    this.pose = defaultPose().map(a => new THREE.Vector3(...a));
    this.hands = { l: defaultHand('l'), r: defaultHand('r') };
    this.setPreset('male');
  }

  setMaterial(key) {
    const m = MATERIALS[key] || MATERIALS.wood;
    this.materialKey = key;
    this.bodyMat.color.setHex(m.body); this.bodyMat.roughness = m.rough;
    this.jointMat.color.setHex(m.joint); this.jointMat.roughness = m.rough;
    this.lineMat.color.setHex(m.line);
  }

  setMirror(on) {
    this.mirror = on;
    this.root.scale.set(on ? -HEAD : HEAD, HEAD, HEAD);
  }

  setGuides(on) {
    this.showGuides = on;
    this.guides.forEach(g => { g.visible = on; });
  }

  get height() {
    const p = this.p;
    return (p.ankleH + p.shin + p.thigh + p.torso + p.neck + p.headOffset + p.head / 2) * HEAD;
  }

  setPreset(key) {
    this.presetKey = key;
    this.p = PRESETS[key] || PRESETS.male;
    // 清除舊模型
    this.inner.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    this.inner.clear();
    this.parts = {};
    this.guides = [];
    this.build();
    this.setMirror(this.mirror);
    this.setGuides(this.showGuides);
    this.update(this.pose);
  }

  add(name, geom, mat) {
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = true; m.receiveShadow = true;
    m.name = name;
    this.inner.add(m);
    this.parts[name] = m;
    return m;
  }

  addGuide(parent, points, r) {
    const g = guideTube(points, r, this.lineMat);
    g.visible = this.showGuides;
    parent.add(g);
    this.guides.push(g);
  }

  // 手掌與手指尺寸（頭身單位）
  handDims() {
    const p = this.p;
    const palmLen = p.hand * 0.52, palmW = p.palm[0], palmT = p.palm[2];
    const mid = p.hand * 0.48;
    const fl = [p.hand * 0.6, mid * 0.92, mid, mid * 0.95, mid * 0.76];
    const ratio = [[0.42, 0.32, 0.26], [0.46, 0.29, 0.25], [0.46, 0.29, 0.25], [0.46, 0.29, 0.25], [0.46, 0.29, 0.25]];
    const seg = fl.map((L, i) => ratio[i].map(r => L * r));
    const radius = [palmW * 0.14, palmW * 0.11, palmW * 0.115, palmW * 0.105, palmW * 0.09];
    const base = p.jWrist * 0.3;
    // 手指根部在手掌局部座標中的位置（Z 方向要依左右手換成掌心側）
    const knuckles = [
      [palmW * 0.3, base + palmLen * 0.2, palmT * 0.3],
      [palmW * 0.36, base + palmLen * 0.94, 0],
      [palmW * 0.12, base + palmLen * 0.98, 0],
      [-palmW * 0.12, base + palmLen * 0.95, 0],
      [-palmW * 0.35, base + palmLen * 0.86, 0],
    ];
    return { palmLen, palmW, palmT, seg, radius, knuckles, base };
  }

  // hands = { l: {basis: {x,y,z}|null, dirs: 5×3×[x,y,z]}, r: ... }
  setHands(hands) {
    for (const s of ['l', 'r']) {
      const h = hands?.[s];
      if (!h) continue;
      this.hands[s] = {
        basis: h.basis ? { x: [...h.basis.x], y: [...h.basis.y], z: [...h.basis.z] } : null,
        dirs: h.dirs.map(f => f.map(d => [...d])),
      };
    }
  }

  serializeHands() {
    const r = a => a.map(v => +v.toFixed(4));
    const out = {};
    for (const s of ['l', 'r']) {
      const h = this.hands[s];
      out[s] = { basis: h.basis ? { x: r(h.basis.x), y: r(h.basis.y), z: r(h.basis.z) } : null, dirs: h.dirs.map(f => f.map(r)) };
    }
    return out;
  }

  build() {
    const p = this.p;
    const B = this.bodyMat, J = this.jointMat;
    // 四肢
    for (const s of ['l', 'r']) {
      this.add(s + 'UpperArm', limbGeometry(p.upperArm, p.rUpperArm[0], p.rUpperArm[1]), B);
      this.add(s + 'Forearm', limbGeometry(p.forearm, p.rForearm[0], p.rForearm[1]), B);
      this.add(s + 'Thigh', limbGeometry(p.thigh, p.rThigh[0], p.rThigh[1]), B);
      this.add(s + 'Shin', limbGeometry(p.shin, p.rShin[0], p.rShin[1], 0.14), B);
      const sphere = r => new THREE.SphereGeometry(r, 24, 16);
      this.add(s + 'ShJ', sphere(p.jShoulder), J);
      this.add(s + 'ElbJ', sphere(p.jElbow), J);
      this.add(s + 'WrJ', sphere(p.jWrist), J);
      this.add(s + 'HipJ', sphere(p.jHip), J);
      this.add(s + 'KneeJ', sphere(p.jKnee), J);
      this.add(s + 'AnkJ', sphere(p.jAnkle), J);
      const hd = this.handDims();
      this.add(s + 'Hand', deformedSphere((x, y, z) => new THREE.Vector3(x * hd.palmW * (1 - 0.12 * (0.5 - y)), y * hd.palmLen, z * hd.palmT), 0.6), B);
      for (let f = 0; f < 5; f++) {
        for (let k = 0; k < 3; k++) {
          const r = hd.radius[f] * [1, 0.88, 0.78][k];
          this.add(`${s}F${f}${k}`, limbGeometry(hd.seg[f][k], r, r * 0.9, 0.04), B);
        }
      }
      const [fw, fh, fl] = p.foot;
      this.add(s + 'Foot', deformedSphere(footDeform(fw, fh, fl)), B);
    }
    this.add('neck', limbGeometry(p.neck + 0.15, p.neckR, p.neckR * 0.92, 0.02), B);
    this.add('neckJ', new THREE.SphereGeometry(p.neckR * 1.05, 20, 14), J);

    // 軀幹
    const [cw, ch, cd] = p.chest;
    const chestFn = chestDeform(cw, ch, cd);
    const chest = this.add('chest', deformedSphere(chestFn, 0.72), B);
    this.addGuide(chest, ringOnSurface(chestFn, 'v', 1.012, 0, 0.72), 0.012);
    this.addGuide(chest, ringOnSurface(chestFn, 'h', 1.012, -0.1, 0.72), 0.012);

    const [aw, ah, ad] = p.abdomen;
    const abd = new THREE.SphereGeometry(0.5, 28, 18);
    abd.scale(aw, ah, ad);
    this.add('abdomen', abd, B);

    const [pw, ph, pd] = p.pelvis;
    const pelvisFn = pelvisDeform(pw, ph, pd);
    const pelvis = this.add('pelvis', deformedSphere(pelvisFn, 0.8), B);
    this.addGuide(pelvis, ringOnSurface(pelvisFn, 'v', 1.012, 0, 0.8), 0.012);

    // 頭（含十字結構線：眼線 + 中心線）
    const hw = p.headW, hh = p.head, hd = p.headD;
    const headFn = (x, y, z) => headDeform(x, y, z, hw, hh, hd);
    const head = this.add('head', deformedSphere(headFn), B);
    this.addGuide(head, ringOnSurface(headFn, 'v'), 0.012);
    this.addGuide(head, ringOnSurface(headFn, 'h', 1.012, 0.0), 0.012);
    // 鼻子，指示臉的方向
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.06 * hh, 0.16 * hh, 12), B);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, -0.12 * hh, hd * 0.47);
    nose.castShadow = true;
    head.add(nose);
  }

  // lm：33 個 THREE.Vector3（以髖部為原點，Y 向上，Z 朝向鏡頭）
  update(lm) {
    this.pose = lm.map(v => v.clone());
    const p = this.p, P = this.parts;
    const L = LM;

    const hipMid = mid(lm[L.lHip], lm[L.rHip]);
    const shMid = mid(lm[L.lSh], lm[L.rSh]);
    const up = dirOf(hipMid, shMid, Y);

    const pUp = pelvisUpDir(lm, L, up);
    const hipSide = ortho(_v().subVectors(lm[L.lHip], lm[L.rHip]), pUp, new THREE.Vector3(1, 0, 0));
    const hipFwd = _v().crossVectors(hipSide, pUp).normalize();
    const shSide = ortho(_v().subVectors(lm[L.lSh], lm[L.rSh]), up, hipSide);
    const shFwd = _v().crossVectors(shSide, up).normalize();

    const pos = {};
    pos.hip = new THREE.Vector3(0, 0, 0);
    pos.lHip = hipSide.clone().multiplyScalar(p.hipW / 2);
    pos.rHip = hipSide.clone().multiplyScalar(-p.hipW / 2);
    pos.sh = up.clone().multiplyScalar(p.torso);
    pos.lSh = pos.sh.clone().addScaledVector(shSide, p.shoulderW / 2).addScaledVector(up, -0.12);
    pos.rSh = pos.sh.clone().addScaledVector(shSide, -p.shoulderW / 2).addScaledVector(up, -0.12);

    // 軀幹
    placeBasis(P.chest, pos.sh.clone().addScaledVector(up, -p.chest[1] * 0.42).addScaledVector(shFwd, 0.02), shSide, up, shFwd);
    placeBasis(P.pelvis, _v().addScaledVector(pUp, p.pelvis[1] * 0.12), hipSide, pUp, hipFwd);
    const midSide = norm(hipSide.clone().add(shSide), hipSide);
    const midSideO = ortho(midSide, up, hipSide);
    const midFwd = _v().crossVectors(midSideO, up).normalize();
    const chestBottom = p.torso - p.chest[1] * 0.85;
    const pelvisTop = p.pelvis[1] * 0.5;
    placeBasis(P.abdomen, up.clone().multiplyScalar((chestBottom + pelvisTop) / 2 + 0.05).addScaledVector(midFwd, -0.02), midSideO, up, midFwd);

    // 頸、頭
    const earMid = mid(lm[L.lEar], lm[L.rEar]);
    let neckDir = dirOf(shMid, earMid, up);
    // 頸部方向與脊椎方向混合，避免過度前傾
    neckDir = norm(neckDir.multiplyScalar(0.7).addScaledVector(up, 0.3), up);
    const neckBase = pos.sh.clone().addScaledVector(up, -0.15);
    placeSegment(P.neck, neckBase, neckDir);
    P.neckJ.position.copy(pos.sh);
    const neckTop = pos.sh.clone().addScaledVector(neckDir, p.neck);
    const headSide = norm(_v().subVectors(lm[L.lEar], lm[L.rEar]), shSide);
    const headFwd = ortho(_v().subVectors(lm[L.nose], earMid), headSide, shFwd);
    const headUp = _v().crossVectors(headFwd, headSide).normalize();
    const headPos = neckTop.clone().addScaledVector(headUp, p.headOffset).addScaledVector(headFwd, 0.04);
    placeBasis(P.head, headPos, headSide, headUp, headFwd);

    const ground = [];
    const addG = (v, r = 0) => ground.push(v.y - r);

    for (const s of ['l', 'r']) {
      const sh = pos[s + 'Sh'], hp = pos[s + 'Hip'];
      const iSh = L[s + 'Sh'], iElb = L[s + 'Elb'], iWr = L[s + 'Wr'];
      const iHip = L[s + 'Hip'], iKnee = L[s + 'Knee'], iAnk = L[s + 'Ank'];
      // 手臂
      const uaDir = dirOf(lm[iSh], lm[iElb], up.clone().negate());
      const elb = sh.clone().addScaledVector(uaDir, p.upperArm);
      const faDir = dirOf(lm[iElb], lm[iWr], uaDir);
      const wr = elb.clone().addScaledVector(faDir, p.forearm);
      placeSegment(P[s + 'UpperArm'], sh, uaDir);
      placeSegment(P[s + 'Forearm'], elb, faDir);
      P[s + 'ShJ'].position.copy(sh);
      P[s + 'ElbJ'].position.copy(elb);
      P[s + 'WrJ'].position.copy(wr);
      // 手掌：有手部偵測時用手部的方向，否則用全身姿勢的食指／小指點估算
      const hand = this.hands[s];
      let hX, hY, hZ;
      if (hand.basis) {
        hY = norm(new THREE.Vector3(...hand.basis.y), faDir);
        hX = ortho(new THREE.Vector3(...hand.basis.x), hY, shFwd);
      } else {
        const knuckle = mid(lm[L[s + 'Index']], lm[L[s + 'Pinky']]);
        hY = dirOf(lm[iWr], knuckle, faDir);
        hX = ortho(_v().subVectors(lm[L[s + 'Index']], lm[L[s + 'Pinky']]), hY, shFwd);
      }
      hZ = _v().crossVectors(hX, hY).normalize();
      const hd = this.handDims();
      const pz = s === 'l' ? 1 : -1;
      const toWorld = (lx, ly, lz) => _v().addScaledVector(hX, lx).addScaledVector(hY, ly).addScaledVector(hZ, lz);
      const handPos = wr.clone().addScaledVector(hY, hd.base + hd.palmLen * 0.5);
      placeBasis(P[s + 'Hand'], handPos, hX, hY, hZ);
      for (let f = 0; f < 5; f++) {
        const [kx, ky, kz] = hd.knuckles[f];
        let pt = wr.clone().add(toWorld(kx, ky, kz * pz));
        for (let k = 0; k < 3; k++) {
          const d = hand.dirs[f][k];
          const wd = norm(toWorld(d[0], d[1], d[2]), hY);
          placeSegment(P[`${s}F${f}${k}`], pt, wd);
          pt = pt.clone().addScaledVector(wd, hd.seg[f][k]);
        }
        addG(pt, hd.radius[f]);
      }

      // 腿
      const thDir = dirOf(lm[iHip], lm[iKnee], up.clone().negate());
      const knee = hp.clone().addScaledVector(thDir, p.thigh);
      const shDir = dirOf(lm[iKnee], lm[iAnk], thDir);
      const ank = knee.clone().addScaledVector(shDir, p.shin);
      placeSegment(P[s + 'Thigh'], hp, thDir);
      placeSegment(P[s + 'Shin'], knee, shDir);
      P[s + 'HipJ'].position.copy(hp);
      P[s + 'KneeJ'].position.copy(knee);
      P[s + 'AnkJ'].position.copy(ank);
      // 腳掌
      const legUp = shDir.clone().negate();
      let fFwd = dirOf(lm[L[s + 'Heel']], lm[L[s + 'Toe']], hipFwd);
      if (Math.abs(fFwd.dot(legUp)) > 0.97) fFwd = ortho(hipFwd.clone(), legUp, hipFwd);
      const fSide = norm(_v().crossVectors(legUp, fFwd), hipSide);
      const fUp = _v().crossVectors(fFwd, fSide).normalize();
      const [fw, fh, fl] = p.foot;
      const footPos = ank.clone().addScaledVector(fUp, -(p.ankleH - fh * 0.32)).addScaledVector(fFwd, fl * 0.27);
      placeBasis(P[s + 'Foot'], footPos, fSide, fUp, fFwd);

      // 落地點
      const bottom = footPos.clone().addScaledVector(fUp, -fh * 0.32);
      addG(bottom.clone().addScaledVector(fFwd, fl * 0.45));
      addG(bottom.clone().addScaledVector(fFwd, -fl * 0.45));
      addG(knee, p.jKnee);
      addG(elb, p.jElbow);
      addG(handPos, hd.palmT * 0.5);
      addG(hp, p.jHip);
      addG(sh, p.jShoulder);
    }
    addG(headPos, p.head * 0.5);
    addG(P.pelvis.position, p.pelvis[1] * 0.5);
    addG(P.chest.position, p.chest[1] * 0.5);

    const minY = Math.min(...ground);
    this.inner.position.y = -minY;
  }

  // 目前姿勢的序列化
  serialize() {
    return this.pose.map(v => [+v.x.toFixed(4), +v.y.toFixed(4), +v.z.toFixed(4)]);
  }
}
