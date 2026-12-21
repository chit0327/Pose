// 產生 models/mannequin.glb：以 MakeHuman 的專業基礎人體網格（CC0）為底，
// 轉成 Mixamo 命名骨架＋原本手繪的蒙皮權重，輸出 glTF Binary。
//
// 來源資料（CC0，© Data Collection AB, Joel Palmius, Jonas Hauquier，2020 年釋出為 CC0）：
//   https://github.com/makehumancommunity/makehuman  makehuman/data/3dobjs/base.obj
//                                                     makehuman/data/rigs/default.mhskel
//                                                     makehuman/data/rigs/default_weights.mhw
// 先用 `npm run fetch:makehuman` 下載到 tools/makehuman/（不放進版本庫）。
//
// 用法：
//   npm install && npm run fetch:makehuman
//   node tools/build-mannequin-glb.mjs                 → models/mannequin.glb
//   node tools/build-mannequin-glb.mjs --twist out.glb → 每根骨頭隨機初始方向（測試用：驗證驅動不依賴骨骼局部軸）
//   選項：--preset male|female|male-heavy|female-heavy|neutral（體型，預設 male）  --subdiv 0（Loop 細分次數）
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result = r; this.onloadend?.(); this.onload?.({ target: this }); }); }
  readAsDataURL(blob) { blob.arrayBuffer().then(r => { this.result = 'data:application/octet-stream;base64,' + Buffer.from(r).toString('base64'); this.onloadend?.(); }); }
};

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? +args[i + 1] : def; };
const twist = args.includes('--twist');
const SUBDIV = opt('subdiv', 0);
const PRESET = (() => { const i = args.indexOf('--preset'); return i >= 0 ? args[i + 1] : 'male'; })();
const out = resolve(args.find((a, i) => !a.startsWith('--') && !(i > 0 && /^--(subdiv|preset)$/.test(args[i - 1]))) || 'models/mannequin.glb');
// 體型：MakeHuman 的 macro targets（性別、肌肉、理想比例），數值是套用比例
const PRESETS = {
  neutral: {},
  male: {
    'caucasian-male-young': 1, 'universal-male-young-maxmuscle-averageweight': 0.45,
    'male-young-averagemuscle-averageweight-idealproportions': 0.7, 'male-young-averagemuscle-averageweight-maxheight': 0.25,
  },
  'male-heavy': { // 肥胖（男）
    'caucasian-male-young': 1, 'universal-male-young-averagemuscle-maxweight': 1.0, 'universal-male-young-minmuscle-maxweight': 0.7,
    'male-young-averagemuscle-averageweight-maxheight': 0.1,
  },
  'female-heavy': { // 肥胖（女）
    'caucasian-female-young': 1, 'universal-female-young-averagemuscle-maxweight': 1.0, 'universal-female-young-minmuscle-maxweight': 0.6,
  },
  female: {
    'caucasian-female-young': 1, 'universal-female-young-maxmuscle-averageweight': 0.2,
    'female-young-averagemuscle-averageweight-idealproportions': 0.7, 'female-young-averagemuscle-averageweight-maxheight': 0.2,
  },
};
if (!PRESETS[PRESET]) { console.error('未知的體型：' + PRESET); process.exit(1); }
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), 'makehuman');
for (const f of ['base.obj', 'default.mhskel', 'default_weights.mhw']) {
  if (!existsSync(resolve(SRC, f))) { console.error(`找不到 ${SRC}/${f}，請先執行 npm run fetch:makehuman`); process.exit(1); }
}
const UNIT = 0.1; // MakeHuman 單位是公寸

// ═════════════ 讀 OBJ（只取身體和眼球）═════════════
const KEEP = new Set(['body', 'helper-l-eye', 'helper-r-eye']);
const V = [], faces = []; // faces: [i,j,k(,l)] 原始頂點索引
{
  let group = '';
  for (const line of readFileSync(resolve(SRC, 'base.obj'), 'utf8').split('\n')) {
    if (line.startsWith('v ')) { const [, x, y, z] = line.trim().split(/\s+/); V.push([+x * UNIT, +y * UNIT, +z * UNIT]); }
    else if (line.startsWith('g ')) group = line.slice(2).trim();
    else if (line.startsWith('f ') && KEEP.has(group)) faces.push({ g: group, v: line.trim().split(/\s+/).slice(1).map(t => parseInt(t) - 1) });
  }
}
// 套用體型 targets（每行：頂點索引 dx dy dz，公寸）
for (const [name, amount] of Object.entries(PRESETS[PRESET])) {
  const file = resolve(SRC, 'targets', name + '.target');
  if (!existsSync(file)) { console.error(`找不到 ${file}，請先執行 npm run fetch:makehuman`); process.exit(1); }
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line || line[0] === '#') continue;
    const [i, dx, dy, dz] = line.trim().split(/\s+/).map(Number);
    V[i][0] += dx * UNIT * amount; V[i][1] += dy * UNIT * amount; V[i][2] += dz * UNIT * amount;
  }
}
const skel = JSON.parse(readFileSync(resolve(SRC, 'default.mhskel'), 'utf8'));
const mhw = JSON.parse(readFileSync(resolve(SRC, 'default_weights.mhw'), 'utf8')).weights;
const jointPos = name => {
  const idx = skel.joints[name], p = [0, 0, 0];
  for (const i of idx) for (let k = 0; k < 3; k++) p[k] += V[i][k] / idx.length;
  return new THREE.Vector3(...p);
};
const head = b => jointPos(skel.bones[b].head), tail = b => jointPos(skel.bones[b].tail);

// ═════════════ MakeHuman 骨骼 → Mixamo 骨骼 ═════════════
// 權重會合併到對應的 Mixamo 骨骼；沒列出的骨骼（臉部肌肉、舌頭…）往上找最近一個有對應的祖先。
const TO_MIXAMO = {
  root: 'Hips', spine05: 'Hips', 'pelvis.L': 'Hips', 'pelvis.R': 'Hips',
  spine04: 'Spine', spine03: 'Spine1', spine02: 'Spine2', spine01: 'Spine2', 'breast.L': 'Spine2', 'breast.R': 'Spine2',
  neck01: 'Neck', neck02: 'Neck', neck03: 'Neck', head: 'Head',
};
for (const [s, S] of [['L', 'Left'], ['R', 'Right']]) {
  Object.assign(TO_MIXAMO, {
    [`clavicle.${s}`]: `${S}Shoulder`,
    [`shoulder01.${s}`]: { [`${S}Shoulder`]: 0.4, [`${S}Arm`]: 0.6 }, // 三角肌：一部分跟著手臂
    [`upperarm01.${s}`]: `${S}Arm`, [`upperarm02.${s}`]: `${S}Arm`,
    [`lowerarm01.${s}`]: `${S}ForeArm`, [`lowerarm02.${s}`]: `${S}ForeArm`,
    [`wrist.${s}`]: `${S}Hand`,
    [`upperleg01.${s}`]: `${S}UpLeg`, [`upperleg02.${s}`]: `${S}UpLeg`,
    [`lowerleg01.${s}`]: `${S}Leg`, [`lowerleg02.${s}`]: `${S}Leg`,
    [`foot.${s}`]: `${S}Foot`,
  });
  for (let m = 1; m <= 4; m++) TO_MIXAMO[`metacarpal${m}.${s}`] = `${S}Hand`;
  ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].forEach((f, i) => {
    for (let k = 1; k <= 3; k++) TO_MIXAMO[`finger${i + 1}-${k}.${s}`] = `${S}Hand${f}${k}`;
  });
  for (let t = 1; t <= 5; t++) for (let k = 1; k <= 3; k++) TO_MIXAMO[`toe${t}-${k}.${s}`] = `${S}ToeBase`;
}
const mapBone = b => { while (b && !TO_MIXAMO[b]) b = skel.bones[b]?.parent; return TO_MIXAMO[b] || 'Hips'; };

// Mixamo 骨架與關節位置（取對應 MakeHuman 骨頭的起點）
const J = [];
const add = (name, parent, p) => J.push({ name, parent, p });
add('Hips', null, head('spine05'));
add('Spine', 'Hips', head('spine04'));
add('Spine1', 'Spine', head('spine03'));
add('Spine2', 'Spine1', head('spine02'));
add('Neck', 'Spine2', head('neck01'));
add('Head', 'Neck', head('head'));
add('HeadTop_End', 'Head', tail('head'));
for (const [s, S] of [['L', 'Left'], ['R', 'Right']]) {
  add(`${S}Shoulder`, 'Spine2', head(`clavicle.${s}`));
  add(`${S}Arm`, `${S}Shoulder`, head(`upperarm01.${s}`));
  add(`${S}ForeArm`, `${S}Arm`, head(`lowerarm01.${s}`));
  add(`${S}Hand`, `${S}ForeArm`, head(`wrist.${s}`));
  ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].forEach((f, i) => {
    for (let k = 1; k <= 3; k++) add(`${S}Hand${f}${k}`, k === 1 ? `${S}Hand` : `${S}Hand${f}${k - 1}`, head(`finger${i + 1}-${k}.${s}`));
    add(`${S}Hand${f}4`, `${S}Hand${f}3`, tail(`finger${i + 1}-3.${s}`));
  });
  add(`${S}UpLeg`, 'Hips', head(`upperleg01.${s}`));
  add(`${S}Leg`, `${S}UpLeg`, head(`lowerleg01.${s}`));
  add(`${S}Foot`, `${S}Leg`, head(`foot.${s}`));
  // 腳掌前端（蹠骨球）：第 2、3 趾根部的中點，高度抬到腳背中間
  const ball = head(`toe2-1.${s}`).add(head(`toe3-1.${s}`)).multiplyScalar(0.5);
  add(`${S}ToeBase`, `${S}Foot`, ball);
  add(`${S}Toe_End`, `${S}ToeBase`, tail(`toe2-3.${s}`).setY(ball.y));
}
const byName = Object.fromEntries(J.map((j, i) => [j.name, { ...j, i }]));

// ═════════════ 頂點權重 ═════════════
const NV0 = V.length;
const W = Array.from({ length: NV0 }, () => ({}));
for (const [b, list] of Object.entries(mhw)) {
  let target = TO_MIXAMO[b] ?? mapBone(b);
  const split = typeof target === 'object' ? target : { [target]: 1 };
  for (const [vi, w] of list) for (const [m, f] of Object.entries(split)) W[vi][m] = (W[vi][m] || 0) + w * f;
}

// ═════════════ 網格整理：只留用到的頂點，四邊形切三角形 ═════════════
const used = new Int32Array(NV0).fill(-1), pos = [], wts = [];
const idx = [];
const vid = i => {
  if (used[i] < 0) { used[i] = pos.length; pos.push(new THREE.Vector3(...V[i])); wts.push(W[i]); }
  return used[i];
};
for (const f of faces) {
  const v = f.v.map(vid);
  if (f.g !== 'body') for (const i of f.v) if (!Object.keys(W[i]).length) wts[used[i]] = { Head: 1 }; // 眼球跟頭
  for (let k = 1; k + 1 < v.length; k++) idx.push(v[0], v[k], v[k + 1]);
}
console.log(`原始：${pos.length} 頂點、${idx.length / 3} 三角形`);

// ═════════════ Loop 細分（讓表面更圓滑，權重一起內插）═════════════
function loopSubdivide(P, Wt, I) {
  const nv = P.length, edgeMap = new Map(), nbr = Array.from({ length: nv }, () => new Set());
  const key = (a, b) => a < b ? a * nv + b : b * nv + a;
  const edgeOpp = new Map(); // 邊 → 對角頂點
  for (let t = 0; t < I.length; t += 3) {
    const tri = [I[t], I[t + 1], I[t + 2]];
    for (let e = 0; e < 3; e++) {
      const a = tri[e], b = tri[(e + 1) % 3], c = tri[(e + 2) % 3], k = key(a, b);
      nbr[a].add(b); nbr[b].add(a);
      (edgeOpp.get(k) || edgeOpp.set(k, []).get(k)).push(c);
    }
  }
  const boundary = new Uint8Array(nv);
  const bNbr = Array.from({ length: nv }, () => []);
  for (const [k, opp] of edgeOpp) if (opp.length === 1) { const a = Math.floor(k / nv), b = k % nv; boundary[a] = boundary[b] = 1; bNbr[a].push(b); bNbr[b].push(a); }
  const mixW = list => { const o = {}; for (const [w, f] of list) for (const [b, x] of Object.entries(w)) o[b] = (o[b] || 0) + x * f; return o; };
  // 新的舊頂點位置
  const NP = [], NW = [];
  for (let i = 0; i < nv; i++) {
    if (boundary[i] && bNbr[i].length === 2) {
      const [a, b] = bNbr[i];
      NP.push(P[i].clone().multiplyScalar(0.75).addScaledVector(P[a], 0.125).addScaledVector(P[b], 0.125));
    } else {
      const n = nbr[i].size, beta = n === 3 ? 3 / 16 : 3 / (8 * n);
      const p = P[i].clone().multiplyScalar(1 - n * beta);
      for (const j of nbr[i]) p.addScaledVector(P[j], beta);
      NP.push(p);
    }
    NW.push(Wt[i]);
  }
  // 邊上的新頂點
  for (const [k, opp] of edgeOpp) {
    const a = Math.floor(k / nv), b = k % nv;
    let p;
    if (opp.length === 2) p = P[a].clone().add(P[b]).multiplyScalar(3 / 8).addScaledVector(P[opp[0]], 1 / 8).addScaledVector(P[opp[1]], 1 / 8);
    else p = P[a].clone().add(P[b]).multiplyScalar(0.5);
    edgeMap.set(k, NP.length);
    NP.push(p);
    NW.push(mixW([[Wt[a], 0.5], [Wt[b], 0.5]]));
  }
  const NI = [];
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t], b = I[t + 1], c = I[t + 2];
    const ab = edgeMap.get(key(a, b)), bc = edgeMap.get(key(b, c)), ca = edgeMap.get(key(c, a));
    NI.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return [NP, NW, NI];
}
let P = pos, Wt = wts, I = idx;
for (let s = 0; s < SUBDIV; s++) { [P, Wt, I] = loopSubdivide(P, Wt, I); console.log(`細分 ${s + 1}：${P.length} 頂點、${I.length / 3} 三角形`); }

// 著地：腳底貼齊 y = 0
const minY = Math.min(...P.map(p => p.y));
for (const p of P) p.y -= minY;
for (const j of J) j.p.y -= minY, byName[j.name].p = j.p;
console.log(`身高 ${(Math.max(...P.map(p => p.y))).toFixed(3)} m`);

// ═════════════ 骨頭（可選隨機初始旋轉）═════════════
const rand = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
const bones = [], worldQ = {};
for (const j of J) {
  const b = new THREE.Bone();
  b.name = 'mixamorig:' + j.name;
  const q = twist ? new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 6.28, rand() * 6.28, rand() * 6.28)) : new THREE.Quaternion();
  worldQ[j.name] = q;
  if (j.parent) {
    const par = byName[j.parent], inv = worldQ[j.parent].clone().invert();
    b.position.copy(j.p.clone().sub(par.p).applyQuaternion(inv));
    b.quaternion.copy(inv.multiply(q));
    bones[par.i].add(b);
  } else { b.position.copy(j.p); b.quaternion.copy(q); }
  bones.push(b);
}

// ═════════════ 幾何與輸出 ═════════════
const NV = P.length;
const posArr = new Float32Array(NV * 3), skinIndex = new Uint16Array(NV * 4), skinWeight = new Float32Array(NV * 4);
for (let v = 0; v < NV; v++) {
  posArr.set([P[v].x, P[v].y, P[v].z], v * 3);
  let top = Object.entries(Wt[v]).filter(e => e[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (!top.length) top = [['Hips', 1]];
  const sum = top.reduce((s, e) => s + e[1], 0);
  top.forEach(([b, w], k) => { skinIndex[v * 4 + k] = byName[b].i; skinWeight[v * 4 + k] = w / sum; });
}
const geom = new THREE.BufferGeometry();
geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
geom.setIndex(NV < 65536 ? new THREE.Uint16BufferAttribute(I, 1) : new THREE.Uint32BufferAttribute(I, 1));
geom.computeVertexNormals();
const mat = new THREE.MeshStandardMaterial({ color: 0xd9b38c, roughness: 0.6, name: 'mannequin' });
const mesh = new THREE.SkinnedMesh(geom, mat);
mesh.name = 'Mannequin';
const armature = new THREE.Group(); armature.name = 'Armature'; armature.add(bones[0]);
const scene = new THREE.Scene(); scene.add(armature, mesh);
scene.updateMatrixWorld(true);
mesh.bind(new THREE.Skeleton(bones));
const glb = await new GLTFExporter().parseAsync(scene, { binary: true });
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.from(glb));
console.log(`寫入 ${out}（${(glb.byteLength / 1024).toFixed(0)} KB，${bones.length} 根骨頭${twist ? '，隨機初始方向' : ''}）`);
