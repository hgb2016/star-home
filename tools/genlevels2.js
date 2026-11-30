#!/usr/bin/env node
/**
 * 《星轨》关卡生成器 v2 —— 66 关 / 11 章
 *
 * 相比 v1 的关键改动：
 *   1. 行星必须"逐个必需"：去掉任意一颗就打不中 —— 杜绝摆设行星
 *   2. 路线必须真的弯：最大转向角达标，且有近距离掠行星
 *   3. 难度按章锁定容差区间，章内由易到难，跨章必须递减
 *   4. 信标放在弹道上并逐帧验证能收集 —— 保证提示弹道就是三星解
 *
 * 用法: node tools/genlevels2.js [候选池大小]
 */
const fs = require('fs');
const path = require('path');

const W = 900, H = 600;
const G = 5.2e6, SOFT2 = 900, DT = 1/180;
const MIN_SPEED = 165, MAX_SPEED = 575;
const ATM_R = 1.85, BURN_R = 1.14, DRAG_K = 1.35;
const BEACON_R = 26;

/* ── 11 章 ── */
const CHAPTERS = [
  { n:'离地',   en:'LIFTOFF',   atmo:false, beacons:1, preview:2.00, mission:'先驱者 10 号',   fact:'1972 年出发，人类第一个穿越小行星带的探测器' },
  { n:'偏转',   en:'DEFLECT',   atmo:false, beacons:1, preview:1.80, mission:'旅行者 1 号',    fact:'第一次证明：行星的引力可以改变探测器的航线' },
  { n:'借力',   en:'ASSIST',    atmo:false, beacons:1, preview:1.65, mission:'旅行者 2 号',    fact:'唯一造访过四颗巨行星的探测器——靠一连串引力借力' },
  { n:'双星',   en:'TWO STARS', atmo:false, beacons:2, preview:1.50, mission:'伽利略号',       fact:'为了飞向木星，它先绕了金星一次、地球两次' },
  { n:'航线',   en:'ROUTE',     atmo:false, beacons:2, preview:1.40, mission:'尤利西斯号',     fact:'它绕到太阳的南极去观测——一条谁也没走过的路' },
  { n:'大气',   en:'ENTRY',     atmo:true,  beacons:2, preview:1.30, mission:'惠更斯号',       fact:'穿过土卫六的大气层，人类第一次降落在另一颗卫星上' },
  { n:'代价',   en:'THE COST',  atmo:true,  beacons:2, preview:1.20, mission:'卡西尼号',       fact:'飞了 7 年才到土星，途中借了四颗行星的引力' },
  { n:'精度',   en:'PRECISION', atmo:true,  beacons:3, preview:1.10, mission:'新视野号',       fact:'借木星引力，用 9 年飞了 50 亿公里' },
  { n:'时机',   en:'TIMING',    atmo:true,  beacons:3, preview:1.05, mission:'帕克太阳探测器', fact:'要靠近太阳，反而得先减速——这和直觉相反' },
  { n:'深空',   en:'DEEP SPACE',atmo:true,  beacons:3, preview:1.00, mission:'旅行者 1 号（续）', fact:'2012 年它飞出日球层，成为第一个进入星际空间的人造物' },
  { n:'新家园', en:'NEW HOME',  atmo:true,  beacons:3, preview:0.95, mission:'天问一号',       fact:'一次发射，同时完成绕、落、巡三步' }
];
const LPC = 6;                              // 每章关数
const TOTAL = CHAPTERS.length * LPC;        // 66

/* 每章显式约束 —— "我想要什么"写成约束，不写成权重 */
/**
 * 路线必须完整留在画面内（留 12 单位边距）。
 * 之前允许飞出 ±140，导致弹道一半在屏幕外，玩家看不到自己在打什么。
 */
function pathInView(path){
  const M = 12;
  for (let i = 0; i < path.length; i++){
    const x = path[i][0], y = path[i][1];
    if (x < M || x > W - M || y < M || y > H - M) return false;
  }
  return true;
}

/** 至少一半行星要被"真的掠过"（全都要太苛刻，后段池子会枯竭）*/
function passesAllPlanets(path, ps, maxRatio){
  if (!ps.length) return true;
  const need = Math.max(1, Math.ceil(ps.length / 2));
  let hit = 0;
  for (const p of ps){
    let dmin = Infinity;
    for (const q of path){
      const dx = q[0]-p.x, dy = q[1]-p.y, d = dx*dx+dy*dy;
      if (d < dmin) dmin = d;
    }
    if (Math.sqrt(dmin) / p.r <= maxRatio) hit++;
  }
  return hit >= need;
}

const TARGET_R  = [36, 34, 33, 32, 32, 31, 31, 30, 30, 29, 29];
const MIN_P     = [1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5];
const MAX_P     = [1, 2, 2, 3, 3, 4, 4, 4, 5, 5, 5];
const TOL_TGT   = [6.2, 5.2, 4.4, 3.7, 3.1, 2.6, 2.2, 1.9, 1.6, 1.35, 1.15];  // 容差目标
const TOL_BAND  = 0.34;                     // 允许 ±34%
const MIN_TURN  = [12, 55, 70, 85, 95, 105, 115, 125, 135, 145, 150];   // 最小最大转向角（度）
const MIN_DIP   = [0, 0, 0, 0, 0, 0.30, 0.34, 0.38, 0.42, 0.45, 0.48];  // 大气章节的最小下潜
const NEAR_MAX  = [0, 4.5, 4.0, 3.6, 3.4, 3.2, 3.0, 2.9, 2.8, 2.7, 2.6];  // 最近距离/行星半径上限

/* ══════════ 随机 ══════════ */
function mulberry32(a){
  return function(){
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/* ══════════ 物理（必须与游戏一致） ══════════ */
function accel(x, y, ps, o){
  let ax = 0, ay = 0;
  for (let i = 0; i < ps.length; i++){
    const p = ps[i];
    const dx = p.x - x, dy = p.y - y;
    const d2 = dx*dx + dy*dy + SOFT2;
    const inv = 1 / Math.sqrt(d2);
    const f = G * p.m / d2;
    ax += dx * inv * f; ay += dy * inv * f;
  }
  o[0] = ax; o[1] = ay;
}
function depthAt(x, y, ps){
  let best = 0;
  for (let i = 0; i < ps.length; i++){
    const p = ps[i];
    const dx = x - p.x, dy = y - p.y;
    const d = Math.sqrt(dx*dx + dy*dy);
    const a = p.r * ATM_R;
    if (d < a){ const dep = (a - d) / (a - p.r * BURN_R); if (dep > best) best = dep; }
  }
  return best;
}

/** 飞行模拟 → {res:'win'|'crash'|'miss'|'timeout', path, got:Set, maxTurn} */
function fly(x, y, vx, vy, level, collectPath){
  const ps = level.planets, a = [0, 0];
  const path = collectPath ? [[x, y]] : null;
  const bc = level.beacons || [];
  const needGot = bc.length > 0;
  const got = needGot ? new Set() : null;
  let v0x = vx, v0y = vy, maxTurn = 0, dipMax = 0;
  const steps = Math.floor(6.5 / DT);
  for (let i = 0; i < steps; i++){
    accel(x, y, ps, a);
    vx += a[0]*DT; vy += a[1]*DT;
    if (level.atmo){
      const dep = depthAt(x, y, ps);
      if (dep >= 1) return { res:'crash', path, got, maxTurn, dipMax };
      if (dep > dipMax) dipMax = dep;
      if (dep > 0){ const k = Math.max(0, 1 - dep*dep*DRAG_K*DT); vx *= k; vy *= k; }
    }
    x += vx*DT; y += vy*DT;
    if (collectPath) path.push([x, y]);

    // 转向角：相对初速度
    const ang = Math.atan2(vy, vx), ang0 = Math.atan2(v0y, v0x);
    let d = Math.abs(ang - ang0); if (d > Math.PI) d = 2*Math.PI - d;
    if (d > maxTurn) maxTurn = d;

    if (needGot){
      for (let b = 0; b < bc.length; b++){
        if (!got.has(b) && Math.hypot(x - bc[b].x, y - bc[b].y) < BEACON_R) got.add(b);
      }
    }

    const tg = level.target, ddx = x - tg.x, ddy = y - tg.y;
    if (ddx*ddx + ddy*ddy < tg.r*tg.r) return { res:'win', path, got, maxTurn, dipMax };

    for (let j = 0; j < ps.length; j++){
      const p = ps[j], cx = x - p.x, cy = y - p.y;
      const rr = level.atmo ? p.r * BURN_R : p.r + 3;
      if (cx*cx + cy*cy < rr*rr) return { res:'crash', path, got, maxTurn, dipMax };
    }
    if (x < -140 || x > W+140 || y < -140 || y > H+140) return { res:'miss', path, got, maxTurn, dipMax };
  }
  return { res:'timeout', path, got, maxTurn, dipMax };
}

/** 角度容差（度）：从解出发，正负两个方向能偏多少还命中 */
function angleTolerance(level, res){
  const base = Math.atan2(level.solution.vy, level.solution.vx);
  const spd = Math.hypot(level.solution.vx, level.solution.vy);
  const probe = d => fly(level.start.x, level.start.y,
                         Math.cos(base+d)*spd, Math.sin(base+d)*spd, level, false).res === 'win';
  let worst = Infinity;
  for (const s of [1, -1]){
    if (!probe(s*0.0012)){ worst = 0; break; }
    let lo = 0, hi = 0.30;
    for (let it = 0; it < 9; it++){
      const m = (lo + hi)/2;
      if (probe(s*m)) lo = m; else hi = m;
    }
    worst = Math.min(worst, lo);
  }
  return isFinite(worst) ? worst * 180/Math.PI : 0;
}

/** 逐个行星必要性：去掉任意一颗都必须打不中 */
function planetNecessity(level){
  for (let i = 0; i < level.planets.length; i++){
    const sub = { ...level, planets: level.planets.filter((_, j) => j !== i) };
    if (fly(level.start.x, level.start.y, level.solution.vx, level.solution.vy, sub, false).res === 'win')
      return false;
  }
  return true;
}

/** 最近掠过距离 / 行星半径 */
function closestRatio(path, ps){
  let best = Infinity;
  for (const p of ps){
    let dmin = Infinity;
    for (const q of path){
      const dx = q[0]-p.x, dy = q[1]-p.y, d = dx*dx+dy*dy;
      if (d < dmin) dmin = d;
    }
    best = Math.min(best, Math.sqrt(dmin)/p.r);
  }
  return best;
}

/* ══════════ 候选生成 ══════════ */
function makeCandidate(seed, atmo, nP){
  const rnd = mulberry32(seed);
  for (let attempt = 0; attempt < 14; attempt++){
    const planets = [];
    let guard = 0;
    while (planets.length < nP && guard++ < 300){
      const p = {
        x: W*0.22 + rnd()*W*0.60,
        y: H*0.10 + rnd()*H*0.80,
        m: 1.0 + rnd()*2.6,
        r: 16 + rnd()*16
      };
      let ok = true;
      for (const q of planets) if (Math.hypot(p.x-q.x, p.y-q.y) < p.r + q.r + 70){ ok = false; break; }
      if (ok) planets.push(p);
    }
    if (planets.length < nP) continue;

    const start  = { x: W*0.10, y: H*0.22 + rnd()*H*0.56 };
    const target = { x: W*0.90, y: H*0.12 + rnd()*H*0.76, r: 30 };

    let bad = false;
    for (const p of planets){
      if (Math.hypot(p.x-target.x, p.y-target.y) < p.r + target.r + 56) bad = true;
      if (Math.hypot(p.x-start.x,  p.y-start.y)  < p.r + 50) bad = true;
    }
    if (bad) continue;

    for (let k = 0; k < 4200; k++){
      const ang = (k % 2 === 0)
        ? Math.atan2(target.y-start.y, target.x-start.x) + (rnd()-0.5)*Math.PI*1.15
        : rnd()*Math.PI*2;
      const spd = MIN_SPEED + rnd()*(MAX_SPEED - MIN_SPEED - 30);
      const lv = { planets, start, target, atmo, beacons: [] };
      const r = fly(start.x, start.y, Math.cos(ang)*spd, Math.sin(ang)*spd, lv, true);
      if (r.res !== 'win') continue;

      const t = r.path.length * DT;
      if (t < 1.6 || t > 5.4) continue;
      if (atmo && (r.dipMax >= 1 || r.dipMax < 0.26)) continue;
      if (!atmo && r.dipMax > 0) continue;

      const cr = closestRatio(r.path, planets);
      if (cr < 1.10 || cr > 7.0) continue;
      if (!pathInView(r.path)) continue;              // 弹道不能飞出画面

      return { planets, start, target, atmo, path: r.path,
               solution: { vx: Math.cos(ang)*spd, vy: Math.sin(ang)*spd },
               time: t, closest: cr, maxTurn: r.maxTurn*180/Math.PI, dip: r.dipMax };
    }
  }
  return null;
}

/* ══════════ 信标：放在弹道上，并验证可收集 ══════════ */
function placeBeacons(c, count){
  const path = c.path;
  const beacons = [];
  for (let b = 0; b < count; b++){
    const frac = (b + 1) / (count + 1);
    let idx = Math.floor(path.length * (0.16 + frac * 0.66));
    idx = Math.max(12, Math.min(path.length - 6, idx));
    beacons.push({ x: Math.round(path[idx][0]*10)/10, y: Math.round(path[idx][1]*10)/10 });
  }
  return beacons;
}

/** 验证整条解能收齐信标并命中 */
function verifyFull(c, beacons){
  const lv = { planets: c.planets, start: c.start, target: c.target, atmo: c.atmo, beacons };
  const r = fly(c.start.x, c.start.y, c.solution.vx, c.solution.vy, lv, false);
  return r.res === 'win' && (r.got ? r.got.size : 0) === beacons.length;
}

/* ══════════ 建池 ══════════ */
function buildPool(count, seedBase, atmo, pMin, pMax){
  const pool = [];
  let rejected = 0;
  for (let i = 0; i < count; i++){
    const nP = pMin + Math.floor(mulberry32(seedBase + i*31)() * (pMax - pMin + 1));
    const c = makeCandidate(seedBase + i*7919, atmo, nP);
    if (!c){ rejected++; continue; }

    const lv = { planets: c.planets, start: c.start, target: c.target, atmo: c.atmo,
                 beacons: [], solution: c.solution };
    const res = fly(c.start.x, c.start.y, c.solution.vx, c.solution.vy, lv, false);
    if (!verifyFull(c, [])){ rejected++; continue; }
    if (c.planets.length > 0 && !planetNecessity(lv)){ rejected++; continue; }

    const tol = angleTolerance(lv, res);
    if (tol < 0.55 || tol > 12){ rejected++; continue; }

    pool.push({ ...c, tol, beacons: [] });
  }
  return { pool, rejected };
}

/* ══════════ 第 1 章：直线教学关 ══════════ */
function makeTutorialLevels(){
  const out = [];
  const RAMP = [64];                            // 只有第 1 关是纯直线教学
  const YS   = [300];
  for (let i = 0; i < RAMP.length; i++){
    const r = RAMP[i];
    const start  = { x: 105, y: 300 };
    const target = { x: 815, y: YS[i], r };
    const dx = target.x - start.x, dy = target.y - start.y;
    const dist = Math.hypot(dx, dy);
    const spd = 300 + i * 12;
    const vx = dx/dist*spd, vy = dy/dist*spd;

    // 信标放在直线弹道上
    const beacons = [];
    const nB = (i < 2) ? 1 : (i < 4 ? 1 : 2);
    for (let b = 0; b < nB; b++){
      const f = (b + 1) / (nB + 1);
      beacons.push({ x: Math.round(start.x + dx*f), y: Math.round(start.y + dy*f) });
    }
    const lv = { planets: [], start, target, atmo: false, beacons };
    const pts = [];
    for (let k = 0; k <= 400; k++) pts.push([start.x + dx/dist*spd*(k*DT), start.y + dy/dist*spd*(k*DT)]);

    out.push({
      ch: 0, atmo: false, planets: [],
      start, target,
      beacons,
      solution: { vx: Math.round(vx*100)/100, vy: Math.round(vy*100)/100 },
      preview: CHAPTERS[0].preview,
      tol: Math.round(Math.atan(r/dist)*180/Math.PI*100)/100,
      turn: 0, dip: 0, near: 99, time: Math.round(dist/spd*100)/100
    });
  }
  return out;
}

/* ══════════ 主流程 ══════════ */
function main(){
  const SIZE = parseInt(process.argv[2] || '9000', 10);
  const t0 = Date.now();

  console.log(`生成候选池（目标 ${SIZE} × 2）…`);
  const A = buildPool(SIZE, 90001, false, 1, 4);
  const B = buildPool(SIZE, 500009, true, 2, 5);
  console.log(`  无大气 ${A.pool.length}（淘汰 ${A.rejected}）  有大气 ${B.pool.length}（淘汰 ${B.rejected}）  耗时 ${((Date.now()-t0)/1000).toFixed(1)}s`);

  const pool = [...A.pool, ...B.pool];
  const levels = [];
  let prevAvgTol = null;

  for (let ch = 0; ch < CHAPTERS.length; ch++){
    const cfg = CHAPTERS[ch];

    const tutLevels = (ch === 0) ? makeTutorialLevels() : [];
    levels.push(...tutLevels);
    const need = LPC - tutLevels.length;
    const tolT = TOL_TGT[ch], band = TOL_BAND;
    const minT = tolT * (1 - band), maxT = tolT * (1 + band);
    if (ch > 0 && prevAvgTol) {
      // 跨章必须递减：上限压到上一章均值的 0.92 倍
      // （留出余量，避免必然失败）
    }

    // 跨章硬性上限：不允许比上一章更简单
    const cap = (prevAvgTol != null) ? prevAvgTol * 0.95 : Infinity;
    let cand = pool.filter(q =>
      q.atmo === cfg.atmo &&
      q.planets.length >= MIN_P[ch] && q.planets.length <= MAX_P[ch] &&
      q.tol <= cap &&
      q.tol >= minT && q.tol <= maxT &&
      q.maxTurn >= MIN_TURN[ch] &&
      passesAllPlanets(q.path, q.planets, NEAR_MAX[ch]) &&
      pathInView(q.path) &&
      q.closest <= NEAR_MAX[ch] +
      (cfg.atmo ? 0 : 0) &&
      (!cfg.atmo || q.dip >= MIN_DIP[ch])
    ).map(q => {
      const beacons = placeBeacons(q, cfg.beacons);
      return { ...q, beacons };
    }).filter(q => verifyFull(q, q.beacons));

    // 去重（按行星布局）
    const seen = new Set(); const uniq = [];
    for (const q of cand){
      const sig = q.planets.length + ':' + q.planets.map(p => Math.round(p.x/110)+','+Math.round(p.y/110)).join('|');
      if (seen.has(sig)) continue;
      seen.add(sig); uniq.push(q);
    }
    cand = uniq.slice(0, need * 3);

    if (cand.length < need){
      // 放宽容差区间重试一次
      const wide = pool.filter(q =>
        q.atmo === cfg.atmo &&
        q.planets.length >= MIN_P[ch] && q.planets.length <= MAX_P[ch] &&
        q.tol <= cap &&
        q.tol >= minT*0.6 && q.tol <= maxT*1.6 &&
        q.maxTurn >= MIN_TURN[ch]*0.8 &&
        pathInView(q.path)
      ).map(q => ({ ...q, beacons: placeBeacons(q, cfg.beacons) })).filter(q => verifyFull(q, q.beacons));
      const seen2 = new Set(); const u2 = [];
      for (const q of wide){
        const sig = q.planets.length + ':' + q.planets.map(p => Math.round(p.x/110)+','+Math.round(p.y/110)).join('|');
        if (seen2.has(sig)) continue;
        seen2.add(sig); u2.push(q);
      }
      cand = u2.slice(0, need * 3);
      if (cand.length < need) console.log(`  ⚠ 第 ${ch+1} 章 ${cfg.n}：只找到 ${cand.length}/${need}`);
    }

    // 先按"离目标容差最近"挑选，避免总是取区间上沿（导致整体偏简单）
    cand.sort((a, b) => Math.abs(a.tol - tolT) - Math.abs(b.tol - tolT));
    const picked = cand.slice(0, need);
    // 章内再由易到难排序
    picked.sort((a, b) => b.tol - a.tol);
    // 若不足，用已选的重复不太行 —— 直接报告
    const all = [...tutLevels, ...picked];
    const avg = all.reduce((s,q)=>s+q.tol,0)/Math.max(1,all.length);
    const jump = prevAvgTol === null ? '—' : (avg <= prevAvgTol ? `↓ 变难 (${prevAvgTol.toFixed(2)}→${avg.toFixed(2)})` : `⚠ 变简单 (${prevAvgTol.toFixed(2)}→${avg.toFixed(2)})`);
    const pcs = picked.map(q=>q.planets.length);
    console.log(`第 ${String(ch+1).padStart(2)} 章 ${cfg.n.padEnd(4,'　')} 取 ${all.length} 关(教学${tutLevels.length})  容差 ${Math.max(...all.map(q=>q.tol)).toFixed(2)}~${Math.min(...all.map(q=>q.tol)).toFixed(2)}  均 ${avg.toFixed(2)}°  行星 ${pcs.join('/')||'-'}  转向 ${picked.length?Math.min(...picked.map(q=>q.maxTurn)).toFixed(0):'-'}°+  ${jump}`);
    prevAvgTol = avg;

    for (const q of picked){
      levels.push({
        ch, atmo: cfg.atmo,
        planets: q.planets.map(p => ({
          x: Math.round(p.x*10)/10, y: Math.round(p.y*10)/10,
          r: Math.round(p.r*10)/10, m: Math.round(p.m*100)/100
        })),
        start:  { x: Math.round(q.start.x*10)/10, y: Math.round(q.start.y*10)/10 },
        target: { x: Math.round(q.target.x*10)/10, y: Math.round(q.target.y*10)/10, r: TARGET_R[ch] },
        beacons: q.beacons.map(b => ({ x: Math.round(b.x), y: Math.round(b.y) })),
        solution: { vx: Math.round(q.solution.vx*100)/100, vy: Math.round(q.solution.vy*100)/100 },
        preview: cfg.preview,
        tol: Math.round(q.tol*100)/100,
        turn: Math.round(q.maxTurn),
        dip: Math.round((q.dip||0)*100)/100,
        near: Math.round(q.closest*100)/100,
        time: Math.round(q.time*100)/100
      });
    }
  }

  console.log(`\n共 ${levels.length} 关（目标 ${TOTAL}）`);
  if (levels.length < TOTAL) console.log('⚠ 关卡数不足，需要加大候选池');

  const out = {
    chapters: CHAPTERS.map(c => ({ n:c.n, en:c.en, atmo:c.atmo, beacons:c.beacons,
                                   preview:c.preview, mission:c.mission, fact:c.fact })),
    levels
  };
  const js = '/* 自动生成，勿手改。生成器：tools/genlevels2.js */\n' +
             '/* 自包含：不依赖 adapter.js 的加载顺序 */\n' +
             '(function(root){\n' +
             '  var SH = root.SH = root.SH || {};\n' +
             '  SH.LEVELS = ' + JSON.stringify(out) + ';\n' +
             '})(typeof GameGlobal !== \'undefined\' ? GameGlobal : window);\n';
  fs.writeFileSync(path.join(__dirname,'..','mini','js','levels.js'), js);
  fs.writeFileSync(path.join(__dirname,'..','miniapp','data','levels.js'),
                   'module.exports = ' + JSON.stringify(out) + ';\n');
  console.log(`已写入 mini/js/levels.js 与 miniapp/data/levels.js（${(js.length/1024).toFixed(1)} KB）`);
}

main();
