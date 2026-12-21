// 用 GLTFLoader 載入有骨架（Mixamo 命名）的人偶模型，並用骨骼旋轉驅動它。
//
// ── 為什麼不能直接把 MediaPipe 的方向當成骨骼旋轉？ ──
// 1. 每個模型的骨骼「局部座標軸」方向都不同（Mixamo 是 Y 軸沿著骨頭，Blender 匯出的可能不是），
//    而且休息姿勢（bind pose）可能是 T-pose 或 A-pose。
// 2. 模型本身可能面向 -Z、或是 Z 朝上（FBX 轉檔常見），單位可能是公分。
// 3. MediaPipe 只給「關節位置」，不給旋轉；需要從位置推算骨頭方向。
//
// ── 做法（與骨骼的局部軸無關） ──
// 載入時把模型重設到 bind pose，量出每根骨頭在「模型空間」的休息方向 dir0
// （骨頭 → 子骨頭）與一個輔助方向 hint0（例如左右髖連線、手肘的轉軸）。
// 執行時從 MediaPipe 算出目標方向 dir1／hint1，求出把 (dir0, hint0) 轉到 (dir1, hint1)
// 的旋轉 R，骨頭在模型空間的新旋轉 = R × 休息旋轉，再換算成相對父骨頭的局部旋轉。
// 這樣不管骨頭的局部軸怎麼擺、休息姿勢是什麼，都能得到正確結果。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MATERIALS, LM, defaultHand, defaultPose } from './mannequin.js';

export const TARGET_HEIGHT = 1.75; // 公尺：載入後把模型縮放到這個身高
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

// ───────────── 對應表（也用來產生說明文件） ─────────────
// mode: basis＝主方向＋輔助方向（含扭轉）；swing＝只轉主方向（扭轉沿用父骨頭）；rest＝維持休息姿勢
// MediaPipe 編號：0 鼻 7/8 左右耳 11/12 肩 13/14 肘 15/16 腕 17/18 小指根 19/20 食指根 21/22 拇指
//                23/24 髖 25/26 膝 27/28 踝 29/30 腳跟 31/32 腳尖
export const BONE_MAP = [
  { bone: 'Hips', mode: 'basis', dir: '髖中點(23,24) → 肩中點(11,12)', hint: '右髖24 → 左髖23' },
  { bone: 'Spine', mode: 'basis', dir: '髖中點 → 肩中點', hint: '髖連線與肩連線 1/3 混合' },
  { bone: 'Spine1', mode: 'basis', dir: '髖中點 → 肩中點', hint: '髖連線與肩連線 2/3 混合' },
  { bone: 'Spine2', mode: 'basis', dir: '髖中點 → 肩中點', hint: '右肩12 → 左肩11' },
  { bone: 'Neck', mode: 'basis', dir: '肩中點 → 耳中點(7,8)（與脊椎方向混合）', hint: '右肩 → 左肩' },
  { bone: 'Head', mode: 'basis', dir: '頭頂方向＝臉前方(鼻0−耳中點) × 耳連線', hint: '右耳8 → 左耳7' },
  { bone: 'LeftShoulder / RightShoulder', mode: 'rest', dir: '（鎖骨，維持休息姿勢）', hint: '' },
  { bone: 'LeftArm', mode: 'basis', dir: '肩11 → 肘13', hint: '手肘轉軸＝上臂 × 前臂（手臂伸直時改用 swing）' },
  { bone: 'LeftForeArm', mode: 'swing', dir: '肘13 → 腕15', hint: '' },
  { bone: 'LeftHand', mode: 'basis', dir: '腕15 → 食指根19與小指根17中點（有手部偵測時用中指根）', hint: '小指根 → 食指根' },
  { bone: 'LeftHand{Thumb,Index,Middle,Ring,Pinky}1–3', mode: 'swing', dir: '手部偵測 21 點每節方向（手掌座標→模型空間）', hint: '' },
  { bone: 'LeftUpLeg', mode: 'basis', dir: '髖23 → 膝25', hint: '膝蓋轉軸＝大腿 × 小腿（腿伸直時改用 swing）' },
  { bone: 'LeftLeg', mode: 'swing', dir: '膝25 → 踝27', hint: '' },
  { bone: 'LeftFoot', mode: 'basis', dir: '踝27 → 腳尖31', hint: '小腿上方向 × 腳掌方向' },
  { bone: 'LeftToeBase', mode: 'rest', dir: '（腳趾，維持休息姿勢）', hint: '' },
  { bone: 'Right…（右側）', mode: '同左側', dir: '使用 12/14/16/18/20/22/24/26/28/30/32', hint: '' },
];

// Mixamo 名稱正規化：mixamorig:Hips、mixamorigHips、mixamorig1:Hips → Hips
export const normBoneName = n => n.replace(/^mixamorig\d*[:_]?/i, '').replace(/[^A-Za-z0-9_]/g, '');

// ───────────── 向量工具 ─────────────
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const norm = (v, fb) => { const l = v.length(); return l < 1e-6 ? (fb ? fb.clone() : V(0, 1, 0)) : v.multiplyScalar(1 / l); };
const ortho = (v, n, fb) => norm(v.clone().addScaledVector(n, -v.dot(n)), fb);
const dirOf = (a, b, fb) => norm(V().subVectors(b, a), fb);
const mid = (a, b) => V().addVectors(a, b).multiplyScalar(0.5);

// 骨盆方向：大腿在身體下方時（站、彎腰），骨盆只跟著軀幹轉一半，其餘由腰部（脊椎）承擔；
// 坐下或躺下時（大腿不在下方）骨盆完全跟著軀幹。
function pelvisUpDir(lm, L, up) {
  const t = V().subVectors(lm[L.lKnee], lm[L.lHip]).normalize().add(V().subVectors(lm[L.rKnee], lm[L.rHip]).normalize());
  if (t.lengthSq() < 1e-6) return up.clone();
  const legUp = t.normalize().negate();
  const c = up.dot(legUp), k = Math.min(Math.max((c + 0.2) / 0.6, 0), 1);
  const w = 0.5 * k * k * (3 - 2 * k);
  return up.clone().lerp(legUp, w).normalize();
}
const basisQuat = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));

export class GltfMannequin {
  constructor(scene) {
    this.kind = 'gltf';
    this.root = new THREE.Group();
    this.inner = new THREE.Group();
    this.orient = new THREE.Group(); // 把模型自己的「上／前」轉成場景的 +Y／+Z（處理 Z 朝上或面向 -Z 的模型）
    this.root.add(this.inner);
    this.inner.add(this.orient);
    scene.add(this.root);
    this.mirror = false;
    this.scale = 1;
    this.ready = false;
    this.parts = {};
    this.bones = {};
    this.rest = {};
    this.preciseBounds = true; // 外框要算蒙皮後的頂點
    this.bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.55 });
    this.materialKey = 'wood';
    this.presetKey = 'gltf';
    this.pose = defaultPose().map(a => V(...a));
    this.hands = { l: defaultHand('l'), r: defaultHand('r') };
    this.report = null;
  }

  // source：網址或 ArrayBuffer（使用者匯入的檔案）
  async load(source) {
    const loader = new GLTFLoader();
    const gltf = source instanceof ArrayBuffer
      ? await loader.parseAsync(source, '')
      : await loader.loadAsync(source);
    this.model = gltf.scene;
    this.orient.add(this.model);

    // 找出蒙皮網格並重設到 bind pose
    const skinned = [];
    this.model.traverse(o => {
      if (o.isSkinnedMesh) skinned.push(o);
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; o.userData.origMat = o.material; }
    });
    if (!skinned.length) throw new Error('這個 GLB 沒有骨架（找不到 SkinnedMesh）');
    for (const m of skinned) m.skeleton.pose();

    // 依 Mixamo 名稱建立骨骼表
    this.model.traverse(o => {
      if (!o.isBone) return;
      const n = normBoneName(o.name);
      if (!this.bones[n]) this.bones[n] = o;
    });
    if (!this.bones.Hips) throw new Error('找不到 Hips 骨骼：請使用 Mixamo 命名的模型');

    this.captureRest();
    this.buildParts();
    this.setMaterial(this.materialKey);
    this.ready = true;
    this.setMirror(this.mirror);
    this.update(this.pose);
    return this.report;
  }

  // ───────────── 休息姿勢（bind pose）量測 ─────────────
  captureRest() {
    const B = this.bones;
    this.root.scale.set(1, 1, 1);
    this.inner.position.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    const inv = this.model.matrixWorld.clone().invert();
    const pos = {}, quat = {};
    for (const [n, b] of Object.entries(B)) {
      const m = new THREE.Matrix4().multiplyMatrices(inv, b.matrixWorld);
      pos[n] = V().setFromMatrixPosition(m);
    }
    this.restPos = pos;
    // 模型空間的旋轉：沿父節點串乘四元數（到 gltf.scene 為止）
    this._cache = new Map();
    for (const [n, b] of Object.entries(B)) quat[n] = this.mq(b).clone();
    this._cache = null;

    const has = n => !!B[n];
    const P = n => pos[n];
    // 模型的身體座標：側向（人物左方）、上方、前方
    const side = has('LeftUpLeg') && has('RightUpLeg') ? dirOf(P('RightUpLeg'), P('LeftUpLeg'))
      : has('LeftArm') && has('RightArm') ? dirOf(P('RightArm'), P('LeftArm')) : V(1, 0, 0);
    const upTo = has('Neck') ? 'Neck' : has('Spine2') ? 'Spine2' : 'Spine';
    const up = ortho(dirOf(P('Hips'), P(upTo) || P('Hips').clone().add(V(0, 1, 0))), side);
    const fwd = V().crossVectors(side, up).normalize();
    this.restAxes = { side, up, fwd };
    // 姿勢座標（X＝人物左、Y＝上、Z＝前）→ 模型空間
    this.align = basisQuat(side, up, fwd);
    // 顯示時反過來轉，讓模型站直、面向 +Z
    this.orient.quaternion.copy(this.align).invert();

    // 每根骨頭的休息方向（骨頭 → 子骨頭），找不到子骨頭就沿用上一節方向
    const tipOf = {
      Hips: 'Spine', Spine: 'Spine1', Spine1: 'Spine2', Spine2: 'Neck', Neck: 'Head', Head: 'HeadTop_End',
    };
    for (const S of ['Left', 'Right']) {
      Object.assign(tipOf, {
        [S + 'Shoulder']: S + 'Arm', [S + 'Arm']: S + 'ForeArm', [S + 'ForeArm']: S + 'Hand', [S + 'Hand']: S + 'HandMiddle1',
        [S + 'UpLeg']: S + 'Leg', [S + 'Leg']: S + 'Foot', [S + 'Foot']: S + 'ToeBase', [S + 'ToeBase']: S + 'Toe_End',
      });
      for (const f of FINGERS) for (let k = 1; k <= 3; k++) tipOf[`${S}Hand${f}${k}`] = `${S}Hand${f}${k + 1}`;
    }
    this.tipOf = tipOf;
    const rest = {};
    for (const [n, b] of Object.entries(B)) {
      let dir;
      if (tipOf[n] && has(tipOf[n])) dir = dirOf(P(n), P(tipOf[n]));
      else {
        // 沒有末端骨（例如沒有 HeadTop_End）：沿用父骨頭 → 自己的方向
        const pn = b.parent?.isBone ? normBoneName(b.parent.name) : null;
        dir = pn && pos[pn] && P(n).distanceTo(pos[pn]) > 1e-6 ? dirOf(pos[pn], P(n)) : (n === 'Head' ? up.clone() : V(0, 1, 0));
      }
      rest[n] = {
        dir0: dir,
        restModelQuat: quat[n],
        restLocal: b.quaternion.clone(),
        dirLocal: dir.clone().applyQuaternion(quat[n].clone().invert()),
      };
    }
    // 輔助方向（決定扭轉）
    const setHint = (n, h) => { if (rest[n]) rest[n].hint0 = ortho(h.clone(), rest[n].dir0, side); };
    for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head']) setHint(n, side);
    for (const S of ['Left', 'Right']) {
      // 手肘、膝蓋的轉軸：休息姿勢若已彎曲就用實際轉軸，伸直時用「骨頭 × 前方／後方」
      const hinge = (a, b, bendDir) => {
        if (!rest[a] || !rest[b]) return;
        const c = V().crossVectors(rest[a].dir0, rest[b].dir0);
        setHint(a, c.length() > 0.2 ? c : V().crossVectors(rest[a].dir0, bendDir));
      };
      hinge(S + 'Arm', S + 'ForeArm', fwd);
      hinge(S + 'UpLeg', S + 'Leg', fwd.clone().negate());
      if (has(S + 'HandIndex1') && has(S + 'HandPinky1')) setHint(S + 'Hand', dirOf(P(S + 'HandPinky1'), P(S + 'HandIndex1')));
      setHint(S + 'Foot', side);
    }
    this.rest = rest;

    // 縮放與落地用的量測（已轉正、縮放 1 的世界座標）
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.model, true);
    this.scale = TARGET_HEIGHT / Math.max(1e-6, box.max.y - box.min.y);
    const wy = V();
    const lows = this.groundBones().map(n => B[n].getWorldPosition(wy).y);
    this.restGap = Math.min(...lows) - box.min.y; // 最低骨頭到網格底部的距離

    // 對應報告
    const wanted = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
      ...['Left', 'Right'].flatMap(S => ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].map(x => S + x)),
      ...['Left', 'Right'].flatMap(S => FINGERS.flatMap(f => [1, 2, 3].map(k => `${S}Hand${f}${k}`)))];
    const missing = wanted.filter(n => !has(n));
    this.report = { found: wanted.length - missing.length, total: wanted.length, missing, facing: fwd.toArray().map(v => +v.toFixed(2)) };
  }

  groundBones() {
    return ['LeftToeBase', 'RightToeBase', 'LeftToe_End', 'RightToe_End', 'LeftFoot', 'RightFoot', 'LeftLeg', 'RightLeg',
      'LeftHand', 'RightHand', 'LeftHandMiddle3', 'RightHandMiddle3', 'Head', 'HeadTop_End', 'Hips', 'LeftForeArm', 'RightForeArm']
      .filter(n => this.bones[n]);
  }

  // 給編輯器／對焦用的「部位」：對應到骨頭或掛在骨頭上的標記點
  buildParts() {
    const B = this.bones, P = this.parts;
    const marker = (boneName, towards, t = 0.5) => {
      const b = B[boneName];
      if (!b) return null;
      const o = new THREE.Object3D();
      const tb = B[towards];
      if (tb && tb.parent === b) o.position.copy(tb.position).multiplyScalar(t);
      b.add(o);
      return o;
    };
    const map = (k, n) => { if (B[n]) P[k] = B[n]; };
    map('pelvis', 'Hips'); map('abdomen', 'Spine1'); map('chest', B.Spine2 ? 'Spine2' : 'Spine1');
    map('neck', 'Neck'); map('neckJ', 'Neck');
    P.head = marker('Head', 'HeadTop_End', 0.45) || B.Head;
    for (const [s, S] of [['l', 'Left'], ['r', 'Right']]) {
      map(s + 'ShJ', S + 'Arm'); map(s + 'UpperArm', S + 'Arm');
      map(s + 'ElbJ', S + 'ForeArm'); map(s + 'Forearm', S + 'ForeArm');
      map(s + 'WrJ', S + 'Hand');
      P[s + 'Hand'] = marker(S + 'Hand', S + 'HandMiddle1', 0.6) || B[S + 'Hand'];
      map(s + 'HipJ', S + 'UpLeg'); map(s + 'Thigh', S + 'UpLeg');
      map(s + 'KneeJ', S + 'Leg'); map(s + 'Shin', S + 'Leg');
      map(s + 'AnkJ', S + 'Foot');
      P[s + 'Foot'] = B[S + 'ToeBase'] || B[S + 'Foot'];
      FINGERS.forEach((f, i) => [1, 2, 3].forEach((k, j) => {
        const b = B[`${S}Hand${f}${k}`];
        P[`${s}F${i}${j}`] = b || P[s + 'Hand'];
      }));
    }
    // 缺少的部位一律退回到最近的骨頭，避免編輯器出錯
    for (const k of ['pelvis', 'chest', 'abdomen', 'neck', 'neckJ', 'head']) P[k] = P[k] || B.Hips;
  }

  // 模型空間旋轉（gltf.scene 為原點），每次 update 都快取
  mq(o) {
    if (!o || o === this.model) return new THREE.Quaternion();
    const c = this._cache?.get(o);
    if (c) return c;
    const q = this.mq(o.parent).clone().multiply(o.quaternion);
    this._cache?.set(o, q);
    return q;
  }

  // 只轉主方向：從「父骨頭目前的旋轉 × 休息局部旋轉」出發，轉到目標方向
  aimSwing(n, tModel) {
    const b = this.bones[n], r = this.rest[n];
    if (!b || !r) return;
    const qParent = this.mq(b.parent);
    const qw0 = qParent.clone().multiply(r.restLocal);
    const d0 = r.dirLocal.clone().applyQuaternion(qw0);
    const swing = new THREE.Quaternion().setFromUnitVectors(d0, tModel.clone().normalize());
    const qModel = swing.multiply(qw0);
    b.quaternion.copy(qParent.clone().invert().multiply(qModel));
    this._cache.set(b, qModel);
  }

  // 主方向＋輔助方向：R 把 (dir0, hint0) 轉到 (dir1, hint1)，模型旋轉 = R × 休息旋轉
  aimBasis(n, dir1, hint1) {
    const b = this.bones[n], r = this.rest[n];
    if (!b || !r) return;
    if (!hint1 || !r.hint0) return this.aimSwing(n, dir1);
    const d1 = dir1.clone().normalize();
    const h1raw = hint1.clone().addScaledVector(d1, -hint1.dot(d1));
    if (h1raw.length() < 0.2) return this.aimSwing(n, dir1);
    const h1 = h1raw.normalize();
    const q0 = basisQuat(r.dir0, r.hint0, V().crossVectors(r.dir0, r.hint0));
    const q1 = basisQuat(d1, h1, V().crossVectors(d1, h1));
    const qModel = q1.multiply(q0.invert()).multiply(r.restModelQuat);
    b.quaternion.copy(this.mq(b.parent).clone().invert().multiply(qModel));
    this._cache.set(b, qModel);
  }

  keepRest(n) {
    const b = this.bones[n], r = this.rest[n];
    if (!b || !r) return;
    b.quaternion.copy(r.restLocal);
    this._cache.delete(b);
  }

  // lm：33 個姿勢座標點（X＝人物左、Y＝上、Z＝前，與內建人偶相同）
  update(lm) {
    this.pose = lm.map(v => v.clone());
    if (!this.ready) return;
    this._cache = new Map();
    const A = this.align;
    const M = v => v.clone().applyQuaternion(A); // 姿勢座標 → 模型空間
    const L = LM;

    const hipMid = mid(lm[L.lHip], lm[L.rHip]);
    const shMid = mid(lm[L.lSh], lm[L.rSh]);
    const up = dirOf(hipMid, shMid, V(0, 1, 0));
    const pUp = pelvisUpDir(lm, L, up);
    const hipSide = ortho(V().subVectors(lm[L.lHip], lm[L.rHip]), pUp, V(1, 0, 0));
    const shSide = ortho(V().subVectors(lm[L.lSh], lm[L.rSh]), up, hipSide);
    const lerpSide = (t, u) => ortho(norm(hipSide.clone().lerp(shSide, t), hipSide), u, hipSide);
    // 脊椎各節從骨盆方向漸變到軀幹方向（彎腰時腰部彎曲）；下段多彎一點，讓胸口整體仍朝軀幹方向
    const spineUp = t => norm(pUp.clone().lerp(up, t), up);

    // 軀幹
    this.aimBasis('Hips', M(pUp), M(hipSide));
    this.aimBasis('Spine', M(spineUp(1.1)), M(lerpSide(1 / 3, spineUp(1.1))));
    this.aimBasis('Spine1', M(spineUp(1.05)), M(lerpSide(2 / 3, spineUp(1.05))));
    this.aimBasis('Spine2', M(up), M(shSide));

    // 頸、頭
    const earMid = mid(lm[L.lEar], lm[L.rEar]);
    const neckDir = norm(dirOf(shMid, earMid, up).multiplyScalar(0.7).addScaledVector(up, 0.3), up);
    this.aimBasis('Neck', M(neckDir), M(shSide));
    const headSide = norm(V().subVectors(lm[L.lEar], lm[L.rEar]), shSide);
    const headFwd = ortho(V().subVectors(lm[L.nose], earMid), headSide, V().crossVectors(shSide, up));
    const headUp = V().crossVectors(headFwd, headSide).normalize();
    this.aimBasis('Head', M(headUp), M(headSide));

    for (const [s, S] of [['l', 'Left'], ['r', 'Right']]) {
      const i = k => L[s + k];
      this.keepRest(S + 'Shoulder');
      // 手臂
      const ua = dirOf(lm[i('Sh')], lm[i('Elb')], up.clone().negate());
      const fa = dirOf(lm[i('Elb')], lm[i('Wr')], ua);
      this.aimBasis(S + 'Arm', M(ua), M(V().crossVectors(ua, fa)));
      this.aimSwing(S + 'ForeArm', M(fa));
      // 手掌：有手部偵測就用它的方向，否則用全身姿勢的食指／小指點
      const hand = this.hands[s];
      let hX, hY;
      if (hand.basis) {
        hY = norm(V(...hand.basis.y), fa);
        hX = ortho(V(...hand.basis.x), hY, V(1, 0, 0));
      } else {
        const knuckle = mid(lm[i('Index')], lm[i('Pinky')]);
        hY = dirOf(lm[i('Wr')], knuckle, fa);
        hX = ortho(V().subVectors(lm[i('Index')], lm[i('Pinky')]), hY, V(1, 0, 0));
      }
      const hZ = V().crossVectors(hX, hY).normalize();
      this.aimBasis(S + 'Hand', M(hY), M(hX));
      // 手指：手掌局部方向 → 姿勢座標 → 模型空間
      FINGERS.forEach((f, fi) => {
        for (let k = 0; k < 3; k++) {
          const d = hand.dirs[fi][k];
          const w = V().addScaledVector(hX, d[0]).addScaledVector(hY, d[1]).addScaledVector(hZ, d[2]);
          this.aimSwing(`${S}Hand${f}${k + 1}`, M(w));
        }
      });
      // 腿
      const th = dirOf(lm[i('Hip')], lm[i('Knee')], up.clone().negate());
      const sh = dirOf(lm[i('Knee')], lm[i('Ank')], th);
      this.aimBasis(S + 'UpLeg', M(th), M(V().crossVectors(th, sh)));
      this.aimSwing(S + 'Leg', M(sh));
      // 腳掌：方向＝腳踝→腳尖，輔助＝小腿上方向 × 腳掌方向（＝人物左方）
      let ff = dirOf(lm[i('Ank')], lm[i('Toe')], V().crossVectors(hipSide, up));
      const legUp = sh.clone().negate();
      if (Math.abs(ff.dot(legUp)) > 0.97) ff = ortho(V().crossVectors(hipSide, up), legUp);
      this.aimBasis(S + 'Foot', M(ff), M(V().crossVectors(legUp, ff)));
      this.keepRest(S + 'ToeBase');
    }
    this._cache = null;
    this.ground();
  }

  // 讓最低的骨頭（扣掉休息姿勢時骨頭到網格底部的距離）貼地
  ground() {
    this.inner.position.y = 0;
    this.root.updateMatrixWorld(true);
    const v = V();
    let minY = Infinity;
    for (const n of this.groundBones()) minY = Math.min(minY, this.bones[n].getWorldPosition(v).y);
    this.inner.position.y = -(minY - this.restGap * this.scale) / this.scale;
    this.root.updateMatrixWorld(true);
  }

  // ───────────── 與內建人偶相同的介面 ─────────────
  get height() { return TARGET_HEIGHT; }
  setMirror(on) {
    this.mirror = on;
    const s = this.scale;
    this.root.scale.set(on ? -s : s, s, s);
  }
  setGuides() { /* GLB 模型沒有結構線 */ }
  setPreset(key) { this.presetKey = key; /* 比例由模型決定 */ }
  setMaterial(key) {
    this.materialKey = key;
    if (!this.model) return;
    const m = MATERIALS[key];
    if (m) { this.bodyMat.color.setHex(m.body); this.bodyMat.roughness = m.rough; }
    this.model.traverse(o => {
      if (!o.isMesh) return;
      o.material = key === 'original' || !m ? o.userData.origMat : this.bodyMat;
    });
  }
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
  serialize() {
    return this.pose.map(v => [+v.x.toFixed(4), +v.y.toFixed(4), +v.z.toFixed(4)]);
  }
  dispose() {
    this.root.parent?.remove(this.root);
    this.root.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  }
}
