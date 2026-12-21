// 手動調整姿勢：點關節圓圈後拖曳（以上一層關節為中心轉動），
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
    { id: s + 'Wr', label: name + '手腕', mesh: s + 'WrJ', pivotMesh: s + 'ElbJ', pivot: p => p[L(13)], tip: p => p[L(15)], set: [15, 17, 19, 21].map(L), hand: s },
    { id: s + 'Hand', label: name + '手掌', mesh: s + 'F21', near: s + 'Wr', pivotMesh: s + 'WrJ', pivot: p => p[L(15)], tip: p => mid(p, L(17), L(19)), set: [17, 19, 21].map(L), hand: s, gesture: s },
    { id: s + 'Knee', label: name + '膝蓋', mesh: s + 'KneeJ', pivotMesh: s + 'HipJ', pivot: p => p[L(23)], tip: p => p[L(25)], set: [25, 27, 29, 31].map(L) },
    { id: s + 'Ank', label: name + '腳踝', mesh: s + 'AnkJ', pivotMesh: s + 'KneeJ', pivot: p => p[L(25)], tip: p => p[L(27)], set: [27, 29, 31].map(L) },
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

export function createEditor({ camera, renderer, controls, getMannequin, getPose, setPose, beforeEnter, toast }) {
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
      drag = null;
      resetTwist();
    };
    e.target.addEventListener('pointermove', move);
    e.target.addEventListener('pointerup', up);
    e.target.addEventListener('pointercancel', up);
  }

  function onDrag(e) {
    if (!drag) return;
    const { j } = drag;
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
  }
  $('btnEdit').onclick = () => setActive(!active);
  $('btnEditDone').onclick = () => setActive(false);

  return { update, setActive, get active() { return active; }, clearHistory() { undo = []; redo = []; updateUndoButtons(); } };
}
