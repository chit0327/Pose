// 手動調整姿勢：點關節圓圈後拖曳（以上一層關節為中心轉動；手腕、腳踝用 IK，整條手臂／腿跟著動），
// 扭轉滑桿讓部位繞自己的軸旋轉，另有手勢預設與復原／重做。
import * as THREE from 'three';
import { handGesture, GESTURES } from './mannequin.js';

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const mid = (p, i, j) => p[i].clone().add(p[j]).multiplyScalar(0.5);

// mesh：圓圈顯示位置；pivotMesh：拖曳時的轉動中心
// pivot / tip：姿勢座標中的轉軸起點與終點（扭轉用）；set：會跟著轉的關節
function sideJoints(s, o, name) {
  const L = i => i + o; // 左側索引 + o（右側 o=1）
  return [
    { id: s + 'Elb', label: name + '手肘', mesh: s + 'ElbJ', pivotMesh: s + 'ShJ', pivot: p => p[L(11)], tip: p => p[L(13)], set: [13, 15, 17, 19, 21].map(L), hand: s },
    { id: s + 'Wr', label: name + '手腕（拖曳整隻手臂跟著動）', mesh: s + 'WrJ', pivotMesh: s + 'ElbJ', pivot: p => p[L(13)], tip: p => p[L(15)], set: [15, 17, 19, 21].map(L), hand: s,
      ik: { root: L(11), mid: L(13), end: L(15), rest: [17, 19, 21].map(L), meshes: [s + 'ShJ', s + 'ElbJ', s + 'WrJ'] },
      snaps: [s === 'l' ? 'rWr' : 'lWr', 'lFoot', 'rFoot', 'lAnk', 'rAnk', 'lKnee', 'rKnee', 'head'] },
    { id: s + 'Hand', label: name + '手掌', mesh: s + 'F21', near: s + 'Wr', pivotMesh: s + 'WrJ', pivot: p => p[L(15)], tip: p => mid(p, L(17), L(19)), set: [17, 19, 21].map(L), hand: s, gesture: s },
    { id: s + 'Knee', label: name + '膝蓋', mesh: s + 'KneeJ', pivotMesh: s + 'HipJ', pivot: p => p[L(23)], tip: p => p[L(25)], set: [25, 27, 29, 31].map(L) },
    { id: s + 'Ank', label: name + '腳踝（拖曳整條腿跟著動）', mesh: s + 'AnkJ', pivotMesh: s + 'KneeJ', pivot: p => p[L(25)], tip: p => p[L(27)], set: [27, 29, 31].map(L),
      ik: { root: L(23), mid: L(25), end: L(27), rest: [29, 31].map(L), meshes: [s + 'HipJ', s + 'KneeJ', s + 'AnkJ'] },
      snaps: ['lWr', 'rWr', 'lHand', 'rHand', s === 'l' ? 'rKnee' : 'lKnee', 'head'] },
    { id: s + 'Foot', label: name + '腳掌', mesh: s + 'Foot', tipOffset: 0.8, near: s + 'Ank', pivotMesh: s + 'AnkJ', pivot: p => p[L(27)], tip: p => p[L(31)], set: [29, 31].map(L) },
  ];
}
const JOINTS = [
  { id: 'root', label: '全身（拖曳旋轉／傾斜）', mesh: 'pelvis', root: true, set: range(0, 32), hand: 'both' },
  { id: 'chest', label: '上半身', mesh: 'chest', pivotMesh: 'pelvis', pivot: p => mid(p, 23, 24), tip: p => mid(p, 11, 12), set: range(0, 22), hand: 'both' },
  { id: 'head', label: '頭部', mesh: 'head', pivotMesh: 'neckJ', pivot: p => mid(p, 11, 12), tip: p => mid(p, 7, 8), set: range(0, 10) },
  ...sideJoints('l', 0, '左'),
  ...sideJoints('r', 1, '右'),
];

export function createEditor({ camera, renderer, controls, getMannequin, getPose, setPose, beforeEnter, onToggle, toast }) {
  const MQ = () => getMannequin(); // 可切換模型，所以每次都取目前的人偶
  const $ = id => document.getElementById(id);
  const layer = $('handles');
  const bar = $('editBar');
  const twist = $('twistRange');
  let active = false;
  let selected = null;
  let undo = [], redo = [];
  let drag = null;
  let twistStart = null;

  // 圓圈
  const els = {};
  for (const j of JOINTS) {
    const el = document.createElement('div');
    el.className = 'handle' + (j.root ? ' root' : '');
    el.title = j.label;
    el.addEventListener('pointerdown', e => startDrag(e, j));
    layer.append(el);
    els[j.id] = el;
  }

  // 手勢按鈕
  const gestureRow = $('gestureRow');
  for (const [k, name] of Object.entries(GESTURES)) {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => applyGesture(k);
    gestureRow.append(b);
  }

  // ---------- 狀態 ----------
  const snapshot = () => ({ pose: getPose().map(v => v.clone()), hands: MQ().serializeHands() });
  function restore(st) {
    MQ().setHands(st.hands);
    setPose(st.pose.map(v => v.clone()));
  }
  function pushUndo() {
    undo.push(snapshot());
    if (undo.length > 80) undo.shift();
    redo = [];
    updateUndoButtons();
  }
  function updateUndoButtons() {
    $('btnUndo').disabled = !undo.length;
    $('btnRedo').disabled = !redo.length;
  }
  $('btnUndo').onclick = () => { if (!undo.length) return; redo.push(snapshot()); restore(undo.pop()); resetTwist(); updateUndoButtons(); };
  $('btnRedo').onclick = () => { if (!redo.length) return; undo.push(snapshot()); restore(redo.pop()); resetTwist(); updateUndoButtons(); };

  // 世界座標的旋轉 → 姿勢座標（人偶鏡像時 X 軸相反）
  function toPoseQuat(q) {
    return MQ().mirror ? new THREE.Quaternion(q.x, -q.y, -q.z, q.w) : q.clone();
  }

  // 把 snap 中 set 的關節繞 pivot 旋轉 q（姿勢座標），手掌方向一起轉
  function rotateSet(snap, j, pivot, q) {
    const pose = snap.pose.map(v => v.clone());
    for (const i of j.set) pose[i].sub(pivot).applyQuaternion(q).add(pivot);
    const hands = JSON.parse(JSON.stringify(snap.hands));
    const sides = j.hand === 'both' ? ['l', 'r'] : j.hand ? [j.hand] : [];
    for (const s of sides) {
      const b = hands[s].basis;
      if (!b) continue;
      b.x = new THREE.Vector3(...b.x).applyQuaternion(q).toArray();
      b.y = new THREE.Vector3(...b.y).applyQuaternion(q).toArray();
    }
    MQ().setHands(hands);
    setPose(pose);
  }

  const worldPos = name => (MQ().parts[name] || MQ().root).getWorldPosition(new THREE.Vector3());
  // 圓圈的位置：腳掌圓圈放在腳尖附近，避免和腳踝重疊
  function handlePos(j, out = new THREE.Vector3()) {
    const m = MQ().parts[j.mesh];
    if (!m) return out.set(0, -1e4, 0);
    if (j.tipOffset && m.geometry) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      return m.localToWorld(out.set(0, 0, m.geometry.boundingBox.max.z * j.tipOffset));
    }
    return m.getWorldPosition(out);
  }

  // ---------- 拖曳 ----------
  const ray = new THREE.Raycaster();
  function pointerRay(e) {
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    return ray.ray;
  }

  function startDrag(e, j) {
    e.preventDefault();
    e.stopPropagation();
    select(j);
    e.target.setPointerCapture(e.pointerId);
    const snap = snapshot();
    pushUndo();
    if (j.root) {
      drag = { j, snap, x: e.clientX, y: e.clientY, pivot: mid(snap.pose, 23, 24) };
    } else if (j.ik) {
      const [Sw, Ew, Ww] = j.ik.meshes.map(worldPos);
      const normal = camera.getWorldDirection(new THREE.Vector3());
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, Ww);
      const start = pointerRay(e).intersectPlane(plane, new THREE.Vector3()) || Ww.clone();
      drag = { j, snap, plane, Sw, Ew, Ww, grab: Ww.clone().sub(start), scr0: JSON.parse(JSON.stringify(scr)),
        pelvisW: worldPos('lHipJ').add(worldPos('rHipJ')).multiplyScalar(0.5) };
    } else {
      const handleW = handlePos(j);
      const pivotW = worldPos(j.pivotMesh);
      const normal = camera.getWorldDirection(new THREE.Vector3());
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, handleW);
      // 以手指實際按下的位置為起點（圓圈可能為了避開重疊而偏移）
      const start = pointerRay(e).intersectPlane(plane, new THREE.Vector3()) || handleW;
      const v0 = start.sub(pivotW);
      drag = {
        j, snap, pivotW, plane,
        v0: v0.lengthSq() > 1e-8 ? v0.normalize() : handleW.clone().sub(pivotW).normalize(),
        pivot: j.pivot(snap.pose).clone(),
      };
    }
    const move = ev => onDrag(ev);
    const up = () => {
      e.target.removeEventListener('pointermove', move);
      e.target.removeEventListener('pointerup', up);
      e.target.removeEventListener('pointercancel', up);
      if (drag?.snapId) toast?.('已對齊：' + JOINTS.find(x => x.id === drag.snapId).label.replace(/（.*）/, ''));
      drag = null;
      setSnapMark(null);
      resetTwist();
    };
    e.target.addEventListener('pointermove', move);
    e.target.addEventListener('pointerup', up);
    e.target.addEventListener('pointercancel', up);
  }

  // 世界方向 → 姿勢座標方向（處理鏡像、縮放）
  function toPoseDir(v) {
    const m = new THREE.Matrix3().setFromMatrix4(MQ().root.matrixWorld).invert();
    return v.clone().applyMatrix3(m).normalize();
  }
  // 兩節 IK：根關節固定，把末端拉到 target（世界座標），保留原本的彎曲方向。
  // base：{ pose, hands } 起始姿勢；Sw/Ew/Ww：起始姿勢中根、中、末關節的世界座標
  function solveIK(target, base, Sw, Ew, Ww) {
    const { j } = drag;
    const ik = j.ik;
    const A = Ew.distanceTo(Sw), B = Ww.distanceTo(Ew);
    const toT = target.clone().sub(Sw);
    let d = toT.length();
    if (d < 1e-6) return;
    const u = toT.divideScalar(d);
    d = THREE.MathUtils.clamp(d, Math.abs(A - B) + 1e-4, A + B - 1e-4);
    // 彎曲方向：原本手肘／膝蓋相對於「根→目標」軸的偏移；太直時用原本兩節的法線推算
    let pole = Ew.clone().sub(Sw);
    pole.addScaledVector(u, -pole.dot(u));
    if (pole.lengthSq() < 1e-8) {
      const n = Ew.clone().sub(Sw).cross(Ww.clone().sub(Ew));
      pole = n.lengthSq() > 1e-10 ? n.cross(u) : new THREE.Vector3(0, 0, 1).cross(u);
      pole.addScaledVector(u, -pole.dot(u));
      if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1);
    }
    pole.normalize();
    const x = (A * A - B * B + d * d) / (2 * d), h = Math.sqrt(Math.max(A * A - x * x, 0));
    const E1 = Sw.clone().addScaledVector(u, x).addScaledVector(pole, h);
    const W1 = Sw.clone().addScaledVector(u, d);
    // 換回姿勢座標：只用方向（人偶的骨長固定），長度沿用原本的姿勢
    const p0 = base.pose, pose = p0.map(v => v.clone());
    const S = p0[ik.root], a = p0[ik.mid].distanceTo(S), b = p0[ik.end].distanceTo(p0[ik.mid]);
    const oldFore = p0[ik.end].clone().sub(p0[ik.mid]).normalize();
    const upDir = toPoseDir(E1.clone().sub(Sw)), foreDir = toPoseDir(W1.clone().sub(E1));
    pose[ik.mid] = S.clone().addScaledVector(upDir, a);
    pose[ik.end] = pose[ik.mid].clone().addScaledVector(foreDir, b);
    // 手掌／腳掌跟著前臂／小腿一起轉
    const q = new THREE.Quaternion().setFromUnitVectors(oldFore, foreDir);
    for (const i of ik.rest) pose[i] = p0[i].clone().sub(p0[ik.end]).applyQuaternion(q).add(pose[ik.end]);
    const hands = JSON.parse(JSON.stringify(base.hands));
    if (j.hand && hands[j.hand].basis) {
      const bs = hands[j.hand].basis;
      bs.x = new THREE.Vector3(...bs.x).applyQuaternion(q).toArray();
      bs.y = new THREE.Vector3(...bs.y).applyQuaternion(q).toArray();
    }
    MQ().setHands(hands);
    setPose(pose);
  }
  // 手搆不到時，上半身繞骨盆往目標彎（最多 75°），讓肩膀靠近目標
  const UPPER = range(0, 22);
  function bendTorso(target, Sw, reach) {
    const pelvisW = drag.pelvisW;
    const a = Sw.clone().sub(pelvisW), t = target.clone().sub(pelvisW);
    const axis = a.clone().cross(t);
    if (axis.lengthSq() < 1e-10) return null;
    axis.normalize();
    const maxAng = Math.min(a.angleTo(t), THREE.MathUtils.degToRad(75));
    const distAt = ang => pelvisW.clone().add(a.clone().applyAxisAngle(axis, ang)).distanceTo(target);
    if (distAt(0) <= reach) return null;
    let lo = 0, hi = maxAng;
    if (distAt(hi) > reach) lo = hi; // 彎到底也搆不到：彎到最多
    else for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (distAt(m) > reach) lo = m; else hi = m; }
    const ang = lo === maxAng ? maxAng : hi;
    return new THREE.Quaternion().setFromAxisAngle(axis, ang);
  }
  function ikTo(getTarget) {
    const { j, snap } = drag;
    let base = snap;
    let [Sw, Ew, Ww] = [drag.Sw, drag.Ew, drag.Ww];
    let target = getTarget();
    if (j.hand) {
      setPose(snap.pose.map(v => v.clone())); MQ().setHands(snap.hands);
      const reach = (Ew.distanceTo(Sw) + Ww.distanceTo(Ew)) * 0.96;
      for (let it = 0; it < 8; it++) {
        const qW = bendTorso(target, drag.Sw, reach); // 一律從開始拖曳時的姿勢算
        if (!qW) break;
        // 上半身（含雙手、頭）繞骨盆中點轉
        const pose = snap.pose.map(v => v.clone());
        const pv = mid(pose, 23, 24), qP = toPoseQuat(qW);
        for (const i of UPPER) pose[i].sub(pv).applyQuaternion(qP).add(pv);
        const hands = JSON.parse(JSON.stringify(snap.hands));
        for (const s of ['l', 'r']) {
          const bs = hands[s].basis;
          if (!bs) continue;
          bs.x = new THREE.Vector3(...bs.x).applyQuaternion(qP).toArray();
          bs.y = new THREE.Vector3(...bs.y).applyQuaternion(qP).toArray();
        }
        MQ().setHands(hands);
        setPose(pose);
        base = { pose, hands };
        [Sw, Ew, Ww] = j.ik.meshes.map(worldPos);
        const t2 = getTarget(); // 吸附目標（例如腳）可能因骨盆傾斜而移動
        if (t2.distanceTo(target) < 0.005) { target = t2; break; }
        target = t2;
      }
    }
    solveIK(target, base, Sw, Ew, Ww);
  }
  // 吸附：拖到別的部位圓圈附近時，直接對齊那個部位（手抓腳、雙手合十…），不用管前後深度
  const SNAP_PX = 30;
  function findSnap(e) {
    // 已經吸附時保持住，直到手指明顯移開（目標本身可能因為身體彎曲而在畫面上移動）
    if (drag.snapId && Math.hypot(e.clientX - drag.snapAt[0], e.clientY - drag.snapAt[1]) < SNAP_PX * 2) return { id: drag.snapId, d: 0 };
    let best = null;
    for (const id of drag.j.snaps || []) {
      const p = scr[id], p0 = drag.scr0?.[id];
      if (!p || p.hide) continue;
      // 目前位置或開始拖曳時看到的位置都算（目標可能因為身體彎曲而移動）
      const d = Math.min(Math.hypot(p.x - e.clientX, p.y - e.clientY), p0 ? Math.hypot(p0.x - e.clientX, p0.y - e.clientY) : Infinity);
      if (d < SNAP_PX && (!best || d < best.d)) best = { id, d };
    }
    return best;
  }
  function setSnapMark(id) {
    for (const [k, el] of Object.entries(els)) el.classList.toggle('snap', k === id);
  }

  function onDrag(e) {
    if (!drag) return;
    const { j } = drag;
    if (j.ik) {
      const sn = findSnap(e);
      let getTarget;
      if (sn) {
        const sj = JOINTS.find(x => x.id === sn.id);
        // 手腕吸附時退後一個手掌長，讓手掌（而不是手腕）握在目標上
        const palm = j.hand ? 0.07 * MQ().height / 1.75 : 0;
        getTarget = () => {
          const t = handlePos(sj, new THREE.Vector3());
          if (!palm) return t;
          const sh = worldPos(j.ik.meshes[0]);
          return t.addScaledVector(sh.sub(t).normalize(), palm);
        };
      }
      else {
        const hit = pointerRay(e).intersectPlane(drag.plane, new THREE.Vector3());
        if (!hit) return;
        const t = hit.add(drag.grab);
        getTarget = () => t;
      }
      setSnapMark(sn?.id);
      ikTo(getTarget);
      if (sn && drag.snapId !== sn.id) { navigator.vibrate?.(15); drag.snapAt = [e.clientX, e.clientY]; }
      drag.snapId = sn?.id;
      return;
    }
    let qWorld;
    if (j.root) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      qWorld = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx * 0.01)
        .multiply(new THREE.Quaternion().setFromAxisAngle(right, dy * 0.01));
    } else {
      const hit = pointerRay(e).intersectPlane(drag.plane, new THREE.Vector3());
      if (!hit) return;
      const v1 = hit.sub(drag.pivotW);
      if (v1.lengthSq() < 1e-8) return;
      qWorld = new THREE.Quaternion().setFromUnitVectors(drag.v0, v1.normalize());
    }
    rotateSet(drag.snap, j, drag.pivot, toPoseQuat(qWorld));
  }

  // ---------- 扭轉 ----------
  function resetTwist() {
    twist.value = 0;
    $('twistVal').textContent = '0°';
    twistStart = null;
  }
  twist.addEventListener('pointerdown', () => { if (selected) pushUndo(); });
  twist.addEventListener('input', () => {
    if (!selected) return;
    if (!twistStart) twistStart = snapshot();
    const deg = +twist.value;
    $('twistVal').textContent = deg + '°';
    const p = twistStart.pose;
    let pivot, axis;
    if (selected.root) {
      pivot = mid(p, 23, 24);
      axis = new THREE.Vector3(0, 1, 0);
    } else {
      pivot = selected.pivot(p).clone();
      axis = selected.tip(p).clone().sub(pivot).normalize();
    }
    const q = new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(deg));
    rotateSet(twistStart, selected, pivot, q);
  });
  twist.addEventListener('change', () => resetTwist());

  // ---------- 手勢 ----------
  function applyGesture(name) {
    const sides = selected?.gesture ? [selected.gesture] : ['l', 'r'];
    pushUndo();
    const hands = MQ().serializeHands();
    for (const s of sides) hands[s] = { basis: hands[s].basis, dirs: handGesture(s, name).dirs };
    MQ().setHands(hands);
    setPose(getPose().map(v => v.clone()));
    toast(`${sides.length === 2 ? '雙手' : sides[0] === 'l' ? '左手' : '右手'}：${GESTURES[name]}`);
  }

  // ---------- 選取 ----------
  function select(j) {
    selected = j;
    for (const [id, el] of Object.entries(els)) el.classList.toggle('sel', j && id === j.id);
    $('editLabel').textContent = j ? j.label : '點選圓圈選擇關節';
    $('twistRow').classList.toggle('disabled', !j);
    $('gestureTitle').textContent = j?.gesture ? `${j.gesture === 'l' ? '左手' : '右手'}手勢` : '手勢（雙手，點手掌圓圈可單獨設定）';
    resetTwist();
  }

  // ---------- 每格更新圓圈位置 ----------
  const v = new THREE.Vector3();
  const scr = {};
  const MIN_GAP = 36; // 兩個圓圈至少相隔的像素
  function update() {
    if (!active) return;
    const w = window.innerWidth, h = window.innerHeight;
    for (const j of JOINTS) {
      handlePos(j, v);
      v.project(camera);
      scr[j.id] = { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, hide: v.z > 1 || v.z < -1 };
    }
    // 手掌／腳掌圓圈和手腕／腳踝重疊時（例如腳尖朝向鏡頭），往外推開
    for (const j of JOINTS) {
      if (!j.near) continue;
      const a = scr[j.near], b = scr[j.id];
      let dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d >= MIN_GAP) continue;
      if (d < 1) { dx = 0; dy = 1; } else { dx /= d; dy /= d; }
      b.x = a.x + dx * MIN_GAP; b.y = a.y + dy * MIN_GAP;
    }
    for (const j of JOINTS) {
      const el = els[j.id], p = scr[j.id];
      if (p.hide) { el.style.display = 'none'; continue; }
      el.style.display = '';
      el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
  }

  function setActive(on) {
    active = on;
    if (on) beforeEnter?.();
    layer.classList.toggle('hidden', !on);
    bar.classList.toggle('hidden', !on);
    $('btnEdit').classList.toggle('on', on);
    if (!on) { select(null); drag = null; }
    else { select(null); updateUndoButtons(); }
    onToggle?.(on);
  }
  $('btnEdit').onclick = () => setActive(!active);
  $('btnEditDone').onclick = () => setActive(false);

  return { update, setActive, get active() { return active; }, clearHistory() { undo = []; redo = []; updateUndoButtons(); } };
}
