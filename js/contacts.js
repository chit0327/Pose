// 接觸保持：偵測到「手碰到腳／膝蓋／另一隻手／頭」時，用 IK 讓人偶的手真的碰到。
// 人偶的骨長是固定比例，和真人不同；只套用關節方向時，手和腳常常會差一段距離。
// 作法：先照偵測結果擺好人偶 → 在世界座標用兩節 IK 把手腕拉到目標 → 換回姿勢座標的方向。
// 手搆不到腳時，再用腿的 IK 把腳往手的方向拉。
import * as THREE from 'three';
import { LM as L } from './mannequin.js';

const V = () => new THREE.Vector3();
const mid = (a, b) => a.clone().add(b).multiplyScalar(0.5);
const ENTER = 0.24, EXIT = 0.32; // 以軀幹長為單位：接觸開始／結束的距離（有遲滯，避免閃爍）

const ARM = { l: { sh: L.lSh, elb: L.lElb, wr: L.lWr, rest: [L.lPinky, L.lIndex, L.lThumb], meshes: ['lShJ', 'lElbJ', 'lWrJ'] },
              r: { sh: L.rSh, elb: L.rElb, wr: L.rWr, rest: [L.rPinky, L.rIndex, L.rThumb], meshes: ['rShJ', 'rElbJ', 'rWrJ'] } };
const LEG = { l: { hip: L.lHip, knee: L.lKnee, ank: L.lAnk, rest: [L.lHeel, L.lToe], meshes: ['lHipJ', 'lKneeJ', 'lAnkJ'], foot: 'lFoot' },
              r: { hip: L.rHip, knee: L.rKnee, ank: L.rAnk, rest: [L.rHeel, L.rToe], meshes: ['rHipJ', 'rKneeJ', 'rAnkJ'], foot: 'rFoot' } };

// 點到線段的最近點參數 t（0～1）
function segT(p, a, b) {
  const ab = V().subVectors(b, a), l2 = ab.lengthSq();
  return l2 < 1e-10 ? 0 : THREE.MathUtils.clamp(V().subVectors(p, a).dot(ab) / l2, 0, 1);
}

// 兩節 IK（世界座標）：回傳新的中、末關節位置
export function twoBoneIK(Sw, Ew, Ww, target) {
  const A = Ew.distanceTo(Sw), B = Ww.distanceTo(Ew);
  const toT = V().subVectors(target, Sw);
  let d = toT.length();
  if (d < 1e-6) return null;
  const u = toT.divideScalar(d);
  d = THREE.MathUtils.clamp(d, Math.abs(A - B) + 1e-4, A + B - 1e-4);
  let pole = V().subVectors(Ew, Sw);
  pole.addScaledVector(u, -pole.dot(u));
  if (pole.lengthSq() < 1e-8) {
    const n = V().subVectors(Ew, Sw).cross(V().subVectors(Ww, Ew));
    pole = n.lengthSq() > 1e-10 ? n.cross(u) : new THREE.Vector3(0, 0, 1).cross(u);
    pole.addScaledVector(u, -pole.dot(u));
    if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1);
  }
  pole.normalize();
  const x = (A * A - B * B + d * d) / (2 * d), h = Math.sqrt(Math.max(A * A - x * x, 0));
  return { E: Sw.clone().addScaledVector(u, x).addScaledVector(pole, h), W: Sw.clone().addScaledVector(u, d) };
}

export function createContacts() {
  const active = {}; // 'l:lFoot' → true（遲滯用）
  let last = [];

  function worldPos(m, name) { return (m.parts[name] || m.root).getWorldPosition(V()); }
  function toPoseDir(m, v) {
    const inv = new THREE.Matrix3().setFromMatrix4(m.root.matrixWorld).invert();
    return v.clone().applyMatrix3(inv).normalize();
  }
  // 依 IK 結果改寫一節肢體（根→中→末）的方向，末端之後的點跟著轉
  function writeLimb(m, lm, ch, E1, W1, Sw) {
    const S = lm[ch[0]], a = lm[ch[1]].distanceTo(S), b = lm[ch[2]].distanceTo(lm[ch[1]]);
    const oldFore = V().subVectors(lm[ch[2]], lm[ch[1]]).normalize();
    const up = toPoseDir(m, V().subVectors(E1, Sw)), fore = toPoseDir(m, V().subVectors(W1, E1));
    const oldEnd = lm[ch[2]].clone();
    lm[ch[1]] = S.clone().addScaledVector(up, a);
    lm[ch[2]] = lm[ch[1]].clone().addScaledVector(fore, b);
    const q = new THREE.Quaternion().setFromUnitVectors(oldFore, fore);
    for (const i of ch[3]) lm[i] = lm[i].clone().sub(oldEnd).applyQuaternion(q).add(lm[ch[2]]);
    return q;
  }

  // 找出接觸：回傳 [{ s, kind, ... }]
  // MediaPipe 的深度（前後）估計很不準：照片裡手明明抓著腳，3D 座標裡卻可能前後差 50 公分。
  // 所以主要用 2D 影像座標判斷（img：正規化的影像座標，aspect：寬/高），3D 只做很寬鬆的檢查。
  function detect(lm, img, aspect = 1) {
    const torso3 = mid(lm[L.lSh], lm[L.rSh]).distanceTo(mid(lm[L.lHip], lm[L.rHip])) || 0.5;
    let P2 = null, scale2 = 1;
    if (img) {
      P2 = i => new THREE.Vector3(img[i].x * aspect, img[i].y, 0);
      const seg = (a, b) => P2(a).distanceTo(P2(b));
      // 2D 尺度：軀幹或大腿長（取大的，彎腰對著鏡頭時軀幹會變短）
      scale2 = Math.max(mid(P2(L.lSh), P2(L.rSh)).distanceTo(mid(P2(L.lHip), P2(L.rHip))), seg(L.lHip, L.lKnee), seg(L.rHip, L.rKnee), 1e-3);
    }
    const P = P2 || (i => lm[i]);
    const unit = P2 ? scale2 : torso3;
    const handC = (s, Q) => { const a = ARM[s]; return Q(a.wr).clone().add(Q(a.rest[0])).add(Q(a.rest[1])).divideScalar(3); };
    const found = [];
    const test = (key, d, d3, info) => {
      const lim = (active[key] ? EXIT : ENTER) * unit;
      if (d < lim && d3 < 2.2 * torso3) { found.push({ key, d: d / unit, ...info }); active[key] = true; } else delete active[key];
    };
    const Q3 = i => lm[i];
    for (const s of ['l', 'r']) {
      const h = handC(s, P), h3 = handC(s, Q3);
      for (const f of ['l', 'r']) {
        const g = LEG[f];
        const t = segT(h, P(g.ank), P(g.rest[1]));
        const p = P(g.ank).clone().lerp(P(g.rest[1]), t);
        const d3 = Math.min(h3.distanceTo(lm[g.ank]), h3.distanceTo(lm[g.rest[1]]));
        test(`${s}:foot${f}`, Math.min(h.distanceTo(p), h.distanceTo(P(g.rest[0]))), d3, { s, kind: 'foot', f, t });
        test(`${s}:knee${f}`, h.distanceTo(P(g.knee)), h3.distanceTo(lm[g.knee]), { s, kind: 'knee', f });
      }
      test(`${s}:head`, h.distanceTo(mid(P(L.lEar), P(L.rEar))), h3.distanceTo(mid(lm[L.lEar], lm[L.rEar])), { s, kind: 'head' });
    }
    test('hands', handC('l', P).distanceTo(handC('r', P)), handC('l', Q3).distanceTo(handC('r', Q3)), { s: 'both', kind: 'hands' });
    // 每隻手只保留最近的一個接觸（雙手合十另算）
    const best = {};
    for (const c of found) if (!best[c.s] || c.d < best[c.s].d) best[c.s] = c;
    // 雙手合十時，單手的其他接觸取消
    if (best.both) { delete best.l; delete best.r; }
    return Object.values(best);
  }

  // m：人偶（已用 lm 更新過）；回傳調整後的 lm（沒有接觸時回傳 null）
  // img／aspect：對應的 2D 影像座標（可省略，省略時只用 3D）
  function apply(m, lm0, enabled = true, img = null, aspect = 1) {
    if (!enabled) { last = []; return null; }
    const cs = detect(lm0, img, aspect);
    last = cs;
    if (!cs.length) return null;
    const lm = lm0.map(v => v.clone());
    const palm = 0.07 * (m.height || 1.75) / 1.75;
    const targetOf = c => {
      if (c.kind === 'foot') {
        const g = LEG[c.f];
        const ank = worldPos(m, g.meshes[2]), toe = worldPos(m, g.foot);
        return ank.lerp(toe, c.t);
      }
      if (c.kind === 'knee') return worldPos(m, LEG[c.f].meshes[1]);
      return worldPos(m, 'head');
    };
    const reachArm = (s, target) => {
      const a = ARM[s];
      const [Sw, Ew, Ww] = a.meshes.map(n => worldPos(m, n));
      const t = target.clone().addScaledVector(V().subVectors(Sw, target).normalize(), palm);
      const r = twoBoneIK(Sw, Ew, Ww, t);
      if (!r) return null;
      writeLimb(m, lm, [a.sh, a.elb, a.wr, a.rest], r.E, r.W, Sw);
      return { gap: r.W.distanceTo(t), handAt: r.W.clone().addScaledVector(V().subVectors(target, r.W).normalize(), palm) };
    };
    // 雙手合十：兩手都拉到中點
    const both = cs.find(c => c.kind === 'hands');
    if (both) {
      const mp = mid(worldPos(m, 'lWrJ'), worldPos(m, 'rWrJ'));
      for (const s of ['l', 'r']) {
        const a = ARM[s];
        const [Sw, Ew, Ww] = a.meshes.map(n => worldPos(m, n));
        const t = mp.clone().addScaledVector(V().subVectors(Sw, mp).normalize(), palm * 0.15);
        const r = twoBoneIK(Sw, Ew, Ww, t);
        if (r) writeLimb(m, lm, [a.sh, a.elb, a.wr, a.rest], r.E, r.W, Sw);
      }
    }
    for (const c of cs) {
      if (c.kind === 'hands') continue;
      const res = reachArm(c.s, targetOf(c));
      // 手搆不到腳：把腳往手拉
      if (res && c.kind === 'foot' && res.gap > 0.015) {
        m.update(lm);
        const g = LEG[c.f];
        const [Hw, Kw, Aw] = g.meshes.map(n => worldPos(m, n));
        const footPt = targetOf(c);
        const want = Aw.clone().add(V().subVectors(res.handAt, footPt)); // 腳踝跟著位移
        const r = twoBoneIK(Hw, Kw, Aw, want);
        if (r) writeLimb(m, lm, [g.hip, g.knee, g.ank, g.rest], r.E, r.W, Hw);
        m.update(lm);
        reachArm(c.s, targetOf(c));
      }
      m.update(lm);
    }
    m.update(lm);
    return lm;
  }

  return { apply, get last() { return last; }, reset() { for (const k in active) delete active[k]; last = []; } };
}
