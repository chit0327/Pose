// 產生 models/mannequin.glb：Mixamo 命名骨架（T-pose）＋剛性蒙皮的木製人偶。
// 用法：
//   npm install
//   node tools/build-mannequin-glb.mjs                 → models/mannequin.glb
//   node tools/build-mannequin-glb.mjs --twist out.glb → 每根骨頭隨機初始方向（測試用：驗證驅動不依賴骨骼局部軸）
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// GLTFExporter 在 Node 需要 FileReader
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result = r; this.onloadend?.(); this.onload?.({ target: this }); }); }
  readAsDataURL(blob) { blob.arrayBuffer().then(r => { this.result = 'data:application/octet-stream;base64,' + Buffer.from(r).toString('base64'); this.onloadend?.(); }); }
};

const args = process.argv.slice(2);
const twist = args.includes('--twist');
const out = resolve(args.find(a => !a.startsWith('--')) || 'models/mannequin.glb');

// ───── 骨架（公尺，Y 朝上，面向 +Z，人物左方＝+X）：[名稱, 父, 世界座標] ─────
const J = [];
const add = (name, parent, x, y, z) => J.push({ name, parent, p: new THREE.Vector3(x, y, z) });
add('Hips', null, 0, 0.98, 0);
add('Spine', 'Hips', 0, 1.08, 0.005);
add('Spine1', 'Spine', 0, 1.2, 0.01);
add('Spine2', 'Spine1', 0, 1.32, 0.005);
add('Neck', 'Spine2', 0, 1.49, 0);
add('Head', 'Neck', 0, 1.58, 0.01);
add('HeadTop_End', 'Head', 0, 1.8, 0.01);
for (const [S, k] of [['Left', 1], ['Right', -1]]) {
  add(S + 'Shoulder', 'Spine2', 0.05 * k, 1.44, 0);
  add(S + 'Arm', S + 'Shoulder', 0.17 * k, 1.43, 0);
  add(S + 'ForeArm', S + 'Arm', 0.45 * k, 1.43, 0);
  add(S + 'Hand', S + 'ForeArm', 0.7 * k, 1.43, 0);
  // 手指（T-pose：手指沿 ±X，掌心朝下）
  const fingers = { Thumb: [0.025, -0.015, 0.035], Index: [0.095, 0, 0.03], Middle: [0.1, 0, 0.008], Ring: [0.095, 0, -0.013], Pinky: [0.085, 0, -0.033] };
  const seg = { Thumb: [[0.03, -0.005, 0.025], [0.03, 0, 0.012], [0.025, 0, 0.006]], Index: [[0.042, 0, 0.002], [0.026, 0, 0], [0.022, 0, 0]], Middle: [[0.046, 0, 0], [0.029, 0, 0], [0.023, 0, 0]], Ring: [[0.043, 0, -0.002], [0.027, 0, 0], [0.022, 0, 0]], Pinky: [[0.034, 0, -0.004], [0.021, 0, 0], [0.019, 0, 0]] };
  for (const [f, b] of Object.entries(fingers)) {
    let p = new THREE.Vector3(0.7 * k + b[0] * k, 1.43 + b[1], b[2]);
    let parent = S + 'Hand';
    add(`${S}Hand${f}1`, parent, p.x, p.y, p.z);
    for (let i = 0; i < 3; i++) {
      const d = seg[f][i];
      p = p.clone().add(new THREE.Vector3(d[0] * k, d[1], d[2]));
      add(`${S}Hand${f}${i + 2}`, `${S}Hand${f}${i + 1}`, p.x, p.y, p.z);
    }
  }
  add(S + 'UpLeg', 'Hips', 0.09 * k, 0.93, 0);
  add(S + 'Leg', S + 'UpLeg', 0.095 * k, 0.51, 0.01);
  add(S + 'Foot', S + 'Leg', 0.1 * k, 0.09, -0.01);
  add(S + 'ToeBase', S + 'Foot', 0.105 * k, 0.025, 0.12);
  add(S + 'Toe_End', S + 'ToeBase', 0.105 * k, 0.025, 0.19);
}
const byName = Object.fromEntries(J.map((j, i) => [j.name, { ...j, i }]));

// ───── 建立骨頭（可選隨機初始旋轉） ─────
const rand = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
const bones = [], worldQ = {};
for (const j of J) {
  const b = new THREE.Bone();
  b.name = 'mixamorig:' + j.name; // GLTFLoader 會讀成 mixamorigHips
  const q = twist
    ? new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 6.28, rand() * 6.28, rand() * 6.28))
    : new THREE.Quaternion();
  worldQ[j.name] = q;
  if (j.parent) {
    const par = byName[j.parent];
    const pq = worldQ[j.parent];
    const inv = pq.clone().invert();
    b.position.copy(j.p.clone().sub(par.p).applyQuaternion(inv));
    b.quaternion.copy(inv.multiply(q));
    bones[par.i].add(b);
  } else {
    b.position.copy(j.p);
    b.quaternion.copy(q);
  }
  bones.push(b);
}

// ───── 剛性蒙皮的幾何（每塊綁一根骨頭） ─────
const parts = [];
function bind(geom, boneName) {
  const i = byName[boneName].i;
  const n = geom.attributes.position.count;
  const idx = new Uint16Array(n * 4), w = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) { idx[k * 4] = i; w[k * 4] = 1; }
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w, 4));
  parts.push(geom);
}
const P = n => byName[n].p;
const Y = new THREE.Vector3(0, 1, 0);
function capsule(a, b, r, bone, rEnd = r) {
  const len = a.distanceTo(b);
  const g = new THREE.CapsuleGeometry((r + rEnd) / 2, Math.max(0.001, len - (r + rEnd) * 0.6), 4, 12);
  // 粗細漸變
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.clamp(pos.getY(i) / len + 0.5, 0, 1);
    const k = THREE.MathUtils.lerp(r, rEnd, t) / ((r + rEnd) / 2);
    pos.setX(i, pos.getX(i) * k); pos.setZ(i, pos.getZ(i) * k);
  }
  g.computeVertexNormals();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, b.clone().sub(a).normalize()));
  g.translate(...a.clone().add(b).multiplyScalar(0.5).toArray());
  bind(g, bone);
}
function ellipsoid(center, sx, sy, sz, bone, q) {
  const g = new THREE.SphereGeometry(0.5, 20, 14);
  g.scale(sx, sy, sz);
  if (q) g.applyQuaternion(q);
  g.translate(center.x, center.y, center.z);
  bind(g, bone);
}
const sphere = (c, r, bone) => ellipsoid(c, r * 2, r * 2, r * 2, bone);

ellipsoid(new THREE.Vector3(0, 0.98, 0), 0.32, 0.2, 0.2, 'Hips');
ellipsoid(new THREE.Vector3(0, 1.13, 0.01), 0.27, 0.18, 0.18, 'Spine');
ellipsoid(new THREE.Vector3(0, 1.24, 0.01), 0.31, 0.2, 0.2, 'Spine1');
ellipsoid(new THREE.Vector3(0, 1.36, 0.005), 0.38, 0.24, 0.22, 'Spine2');
capsule(P('Neck'), P('Head'), 0.045, 'Neck');
ellipsoid(new THREE.Vector3(0, 1.69, 0.015), 0.17, 0.23, 0.2, 'Head');
ellipsoid(new THREE.Vector3(0, 1.66, 0.11), 0.03, 0.045, 0.04, 'Head'); // 鼻子：看得出臉的方向
for (const S of ['Left', 'Right']) {
  sphere(P(S + 'Arm'), 0.055, S + 'Arm');
  capsule(P(S + 'Arm'), P(S + 'ForeArm'), 0.048, S + 'Arm', 0.038);
  sphere(P(S + 'ForeArm'), 0.04, S + 'ForeArm');
  capsule(P(S + 'ForeArm'), P(S + 'Hand'), 0.038, S + 'ForeArm', 0.028);
  sphere(P(S + 'Hand'), 0.03, S + 'Hand');
  const hc = P(S + 'Hand').clone().lerp(P(S + 'HandMiddle1'), 0.55);
  ellipsoid(hc, 0.1, 0.03, 0.085, S + 'Hand');
  for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
    for (let k = 1; k <= 3; k++) {
      const r = f === 'Thumb' ? 0.011 : f === 'Pinky' ? 0.008 : 0.0095;
      capsule(P(`${S}Hand${f}${k}`), P(`${S}Hand${f}${k + 1}`), r * (1 - (k - 1) * 0.1), `${S}Hand${f}${k}`);
    }
  }
  sphere(P(S + 'UpLeg'), 0.075, S + 'UpLeg');
  capsule(P(S + 'UpLeg'), P(S + 'Leg'), 0.075, S + 'UpLeg', 0.055);
  sphere(P(S + 'Leg'), 0.05, S + 'Leg');
  capsule(P(S + 'Leg'), P(S + 'Foot'), 0.052, S + 'Leg', 0.035);
  sphere(P(S + 'Foot'), 0.035, S + 'Foot');
  const fc = P(S + 'Foot').clone().lerp(P(S + 'ToeBase'), 0.5).setY(0.04);
  ellipsoid(fc, 0.085, 0.07, 0.2, S + 'Foot');
  ellipsoid(P(S + 'ToeBase').clone().lerp(P(S + 'Toe_End'), 0.45).setY(0.025), 0.08, 0.045, 0.09, S + 'ToeBase');
}

const geom = mergeGeometries(parts, false);
const mat = new THREE.MeshStandardMaterial({ color: 0xd6ae82, roughness: 0.55, name: 'wood' });
const mesh = new THREE.SkinnedMesh(geom, mat);
mesh.name = 'Mannequin';
const armature = new THREE.Group();
armature.name = 'Armature';
armature.add(bones[0]);
const scene = new THREE.Scene();
scene.add(armature, mesh);
scene.updateMatrixWorld(true);
mesh.bind(new THREE.Skeleton(bones));

const glb = await new GLTFExporter().parseAsync(scene, { binary: true });
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.from(glb));
console.log(`寫入 ${out}（${(glb.byteLength / 1024).toFixed(0)} KB，${bones.length} 根骨頭${twist ? '，隨機初始方向' : ''}）`);
