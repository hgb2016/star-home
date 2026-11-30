#!/usr/bin/env node
/**
 * 《星轨》关卡生成-筛选流水线
 *
 *  随机生成候选 → 搜索可行解 → 计算质量指标 → 按章挑选 → 烘焙进 index.html → 引擎内重放验证
 *
 * 用法: node tools/genlevels.js [候选池大小，默认 2400]
 *
 * ⚠️ 本文件里的物理必须与 games/03-orbital/index.html 完全一致，
 *    否则"生成器认为有解"的关卡，在游戏里会打不中或者烧毁。
 */

const fs = require('fs');
const path = require('path');

/* ══════════ 物理常量（必须与游戏一致） ══════════ */
const W = 900, H = 600;
const G = 5.2e6;
const SOFT2 = 900;
const DT = 1 / 180;
const MAX_SPEED = 575;
const MIN_SPEED = 165;

const ATM_R = 1.85;      // 大气外缘 = 行星半径 × 1.85
const BURN_R = 1.14;     // 烧毁线  = 行星半径 × 1.14
const DRAG_K = 1.35;

/* ══════════ 章节定义 ══════════ */
const CHAPTERS = [
  { n:'直线', en:'STRAIGHT',  atmo:false, beacons:1, preview:1.90, mission:'先驱者 10 号',   fact:'1972 年出发，人类第一个穿越小行星带的探测器' },
  { n:'弯曲', en:'BEND',      atmo:false, beacons:1, preview:1.65, mission:'旅行者 1 号',    fact:'1979 年借木星引力甩向土星，速度提升约 16 km/s' },
  { n:'借力', en:'ASSIST',    atmo:false, beacons:1, preview:1.45, mission:'旅行者 2 号',    fact:'唯一造访过四颗巨行星的探测器——靠一连串引力借力' },
  { n:'航线', en:'ROUTE',     atmo:false, beacons:2, preview:1.25, mission:'伽利略号',       fact:'为了飞向木星，它先绕了金星一次、地球两次' },
  { n:'代价', en:'COST',      atmo:true,  beacons:2, preview:1.15, mission:'卡西尼号',       fact:'飞了 7 年才到土星，途中借了四颗行星的引力' },
  { n:'精度', en:'PRECISION', atmo:true,  beacons:2, preview:1.00, mission:'新视野号',       fact:'借木星引力，用 9 年飞了 50 亿公里' },
  { n:'时机', en:'TIMING',    atmo:true,  beacons:3, preview:0.95, mission:'帕克太阳探测器', fact:'要靠近太阳，反而得先减速——这和直觉相反' },
  { n:'深空', en:'DEEP SPACE',atmo:true,  beacons:3, preview:0.90, mission:'天问一号',       fact:'一次发射，同时完成绕、落、巡三步' }
];
const LEVELS_PER_CHAPTER = 6;
const TOTAL = CHAPTERS.length * LEVELS_PER_CHAPTER;

/* 每章显式约束（生成系统里，"我想要什么"要写成约束，不要写成权重） */
const TARGET_R  = [34, 32, 30, 29, 29, 29, 29, 29];   // 靶面半径：只能 ≥ 验证半径 29
const MIN_P     = [1, 1, 1, 2, 2, 3, 3, 3];           // 最少行星数
const MAX_P     = [1, 2, 2, 3, 3, 4, 4, 4];           // 最多行星数
const TOL_FLOOR = [4.0, 3.2, 2.4, 2.0, 1.6, 1.3, 1.0, 0.6];   // 容差下限（度）
const DIP_MIN   = [0, 0, 0, 0, 0.30, 0.35, 0.40, 0.45];       // 大气层章节：必须真的进大气

/* ══════════ 随机 ══════════ */
function mulberry32(a){
  return function(){
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/* ══════════ 物理（与游戏一致） ══════════ */
function accel(x, y, planets, out){
  let ax = 0, ay = 0;
  for (let i = 0; i < planets.length; i++){
    const p = planets[i];
    const dx = p.x - x, dy = p.y - y;
    const d2 = dx*dx + dy*dy + SOFT2;
    const inv = 1 / Math.sqrt(d2);
    const f = G * p.m / d2;
    ax += dx * inv * f;
    ay += dy * inv * f;
  }
  out[0] = ax; out[1] = ay;
}

function depthAt(x, y, planets){
  let best = 0;
  for (let i = 0; i < planets.length; i++){
    const p = planets[i];
    const dx = x - p.x, dy = y - p.y;
    const d = Math.sqrt(dx*dx + dy*dy);
    const atmR = p.r * ATM_R;
    if (d < atmR){
      const dep = (atmR - d) / (atmR - p.r * BURN_R);
      if (dep > best) best = dep;
    }
  }
  return best;
}

function simulate(x, y, vx, vy, planets, seconds, atmo){
  const pts = [[x, y]];
  const a = [0, 0];
  const n = Math.floor(seconds / DT);
  for (let i = 0; i < n; i++){
    accel(x, y, planets, a);
    vx += a[0] * DT; vy += a[1] * DT;
    if (atmo){
      const dep = depthAt(x, y, planets);
      if (dep >= 1){ pts.push([x, y]); break; }            // 烧毁
      if (dep > 0){
        const damp = Math.max(0, 1 - dep * dep * DRAG_K * DT);
        vx *= damp; vy *= damp;
      }
    }
    x += vx * DT; y += vy * DT;
    pts.push([x, y]);
    if (x < -80 || x > W + 80 || y < -80 || y > H + 80) break;
  }
  return pts;
}

/* ══════════ 指标 ══════════ */
function targetIndex(pts, target){
  for (let i = 0; i < pts.length; i++){
    const dx = pts[i][0] - target.x, dy = pts[i][1] - target.y;
    if (dx*dx + dy*dy < target.r * target.r) return i;
  }
  return -1;
}

function pathHitsPlanet(path, planets, margin){
  for (const p of planets){
    const rr = (p.r + margin) * (p.r + margin);
    for (let i = 0; i < path.length; i += 2){
      const dx = path[i][0] - p.x, dy = path[i][1] - p.y;
      if (dx*dx + dy*dy < rr) return true;
    }
  }
  return false;
}

function maxDip(path, planets){
  let best = 0;
  for (const p of planets){
    const atmR = p.r * ATM_R, bR = p.r * BURN_R;
    for (const q of path){
      const dx = q[0] - p.x, dy = q[1] - p.y;
      const d = Math.sqrt(dx*dx + dy*dy);
      if (d < atmR){
        const dep = (atmR - d) / (atmR - bR);
        if (dep > best) best = dep;
      }
    }
  }
  return best;
}

// 容差：把发射方向旋转 ±θ 还能命中吗？二分求最大 θ（度）
function angleTolerance(start, solution, planets, target, atmo){
  const speed = Math.hypot(solution.vx, solution.vy);
  const base = Math.atan2(solution.vy, solution.vx);
  const probe = ang => {
    const a = base + ang;
    return targetIndex(simulate(start.x, start.y, Math.cos(a)*speed, Math.sin(a)*speed, planets, 5.0, atmo), target) >= 0;
  };
  let worst = Infinity;
  for (const sign of [1, -1]){
    if (!probe(sign * 0.0015)) { worst = 0; break; }
    let lo = 0, hi = 0.22;
    for (let it = 0; it < 7; it++){
      const mid = (lo + hi) / 2;
      if (probe(sign * mid)) lo = mid; else hi = mid;
    }
    worst = Math.min(worst, lo);
  }
  return isFinite(worst) ? worst * 180 / Math.PI : 0;
}

function closestRatio(path, planets){
  let best = Infinity;
  for (const p of planets){
    let dmin = Infinity;
    for (const q of path){
      const dx = q[0] - p.x, dy = q[1] - p.y;
      const d = dx*dx + dy*dy;
      if (d < dmin) dmin = d;
    }
    best = Math.min(best, Math.sqrt(dmin) / p.r);
  }
  return best;
}

// 必要性：去掉所有行星后还能命中吗？能 → 引力没起作用
function necessity(start, solution, planets, target){
  return targetIndex(simulate(start.x, start.y, solution.vx, solution.vy, [], 5.0, false), target) < 0;
}

function spanOf(path){
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const p of path){
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  return Math.max((x1 - x0) / W, (y1 - y0) / H);
}

/* ══════════ 候选生成 ══════════ */
function makeCandidate(seed, atmo){
  const rnd = mulberry32(seed);
  const nP = 1 + Math.floor(rnd() * 4);

  for (let attempt = 0; attempt < 18; attempt++){
    const planets = [];
    let guard = 0;
    while (planets.length < nP && guard++ < 260){
      const p = {
        x: W * 0.28 + rnd() * W * 0.50,
        y: H * 0.12 + rnd() * H * 0.76,
        m: 0.7 + rnd() * 2.0,
        r: 15 + rnd() * 15
      };
      let ok = true;
      for (const q of planets) if (Math.hypot(p.x - q.x, p.y - q.y) < p.r + q.r + 72) { ok = false; break; }
      if (ok) planets.push(p);
    }
    if (planets.length < 1) continue;

    const start  = { x: W * 0.115, y: H * 0.28 + rnd() * H * 0.44 };
    const target = { x: W * 0.90,  y: H * 0.14 + rnd() * H * 0.72, r: 29 };

    let bad = false;
    for (const p of planets){
      if (Math.hypot(p.x - target.x, p.y - target.y) < p.r + target.r + 58) bad = true;
      if (Math.hypot(p.x - start.x,  p.y - start.y)  < p.r + 52) bad = true;
    }
    if (bad) continue;

    for (let k = 0; k < 3200; k++){
      const ang = (k % 2 === 0)
        ? Math.atan2(target.y - start.y, target.x - start.x) + (rnd() - 0.5) * Math.PI * 1.1
        : rnd() * Math.PI * 2;
      const spd = MIN_SPEED + rnd() * (MAX_SPEED - MIN_SPEED - 30);
      const vx = Math.cos(ang) * spd, vy = Math.sin(ang) * spd;

      const path = simulate(start.x, start.y, vx, vy, planets, 5.0, atmo);
      const ti = targetIndex(path, target);
      if (ti < 0) continue;

      const time = ti * DT;
      if (time < 1.5 || time > 5.6) continue;

      const dip = atmo ? maxDip(path, planets) : 0;
      if (atmo){
        if (dip >= 1) continue;              // 烧毁了
        if (dip < 0.25) continue;            // 没进大气层，机制没被用上
      } else {
        if (pathHitsPlanet(path, planets, 12)) continue;
      }

      const cr = closestRatio(path, planets);
      if (cr < 1.08 || cr > 6.0) continue;

      const span = spanOf(path);
      if (span < 0.42) continue;

      return { planets, start, target, solution: { vx, vy }, time, closest: cr, span, dip };
    }
  }
  return null;
}

/* ══════════ 建池 ══════════ */
function buildPool(n, seedBase, atmo){
  const pool = [];
  let rejected = 0;
  for (let i = 0; i < n; i++){
    const c = makeCandidate(seedBase + i * 7919, atmo);
    if (!c) { rejected++; continue; }

    const tol = angleTolerance(c.start, c.solution, c.planets, c.target, atmo);
    const nec = necessity(c.start, c.solution, c.planets, c.target);
    if (!nec) { rejected++; continue; }              // 引力必须起作用
    if (tol < 0.6) { rejected++; continue; }         // 太小 = 靠运气
    if (tol > 8.0) { rejected++; continue; }         // 太大 = 无脑

    pool.push({ ...c, tol, necessity: nec, atmo });
  }
  return { pool, rejected };
}

/* ══════════ 主流程 ══════════ */
function main(){
  const SIZE = parseInt(process.argv[2] || '2400', 10);
  const half = Math.floor(SIZE / 2);
  const t0 = Date.now();

  console.log(`生成候选池：无大气 ${half} + 有大气 ${half} …`);
  const A = buildPool(half, 90001, false);
  const B = buildPool(half, 500009, true);
  console.log(`  无大气池：有效 ${A.pool.length}（淘汰 ${A.rejected}）`);
  console.log(`  有大气池：有效 ${B.pool.length}（淘汰 ${B.rejected}）`);
  console.log(`  耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  if (A.pool.length < 24 || B.pool.length < 24){
    console.error('有效候选不足'); process.exit(1);
  }

  const quality = q => {
    const spanQ  = Math.min(1, q.span / 0.85);
    const timeQ  = 1 - Math.abs(q.time - 3.2) / 3.2;
    const closeQ = 1 - Math.abs(q.closest - 2.2) / 2.2;
    return spanQ * 1.0 + timeQ * 0.6 + closeQ * 0.5;
  };

  const levels = [];

  // 第 1 关：手工教学关
  levels.push({
    ch: 0, atmo: false, planets: [],
    start: { x: 240, y: 300 }, target: { x: 720, y: 300, r: 40 },
    beacons: [{ x: 480, y: 300 }], solution: { vx: 300, vy: 0 },
    preview: 2.0, tol: 99, time: 1.6
  });

  for (let ch = 0; ch < CHAPTERS.length; ch++){
    const cfg = CHAPTERS[ch];
    const src = cfg.atmo ? B.pool : A.pool;
    const want = (ch === 0) ? LEVELS_PER_CHAPTER - 1 : LEVELS_PER_CHAPTER;

    let picked = [];
    for (let relax = 0; relax < 8 && picked.length < want; relax++){
      const floor = TOL_FLOOR[ch] * Math.pow(0.78, relax);
      const pool2 = src
        .filter(q => q.planets.length >= MIN_P[ch] && q.planets.length <= MAX_P[ch]
                  && q.tol >= floor && q.dip >= DIP_MIN[ch])
        .sort((a, b) => quality(b) - quality(a));
      picked = [];
      const used = new Set();
      for (const q of pool2){
        if (picked.length >= want) break;
        const sig = q.planets.length + ':' + q.planets.map(p => Math.round(p.x/130) + ',' + Math.round(p.y/130)).join('|');
        if (used.has(sig)) continue;
        used.add(sig);
        picked.push(q);
      }
    }
    if (picked.length < want) console.warn(`  ！第 ${ch+1} 章只凑到 ${picked.length} 关`);
    picked.sort((a, b) => b.tol - a.tol);      // 章内从易到难

    for (const q of picked){
      // 信标：沿可行弹道均匀放置
      const path = simulate(q.start.x, q.start.y, q.solution.vx, q.solution.vy, q.planets, 5.0, cfg.atmo);
      const ti = targetIndex(path, q.target);
      const usable = ti > 0 ? path.slice(0, ti) : path;
      const beacons = [];
      for (let b = 0; b < cfg.beacons; b++){
        const frac = (b + 1) / (cfg.beacons + 1);
        const idx = Math.min(usable.length - 2, Math.max(10, Math.floor(usable.length * (0.18 + frac * 0.62))));
        const p0 = usable[idx], p1 = usable[Math.min(usable.length - 1, idx + 4)];
        const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
        const d = Math.hypot(dx, dy) || 1;
        const side = (b % 2 === 0) ? 1 : -1;
        const off = 12 + (b % 3) * 6;
        let bx = p0[0] + (-dy/d) * off * side;
        let by = p0[1] + ( dx/d) * off * side;
        for (const p of q.planets){
          if (Math.hypot(bx - p.x, by - p.y) < p.r + 28){ bx = p0[0]; by = p0[1]; }
        }
        beacons.push({
          x: Math.round(Math.max(26, Math.min(W - 26, bx))),
          y: Math.round(Math.max(26, Math.min(H - 26, by)))
        });
      }

      levels.push({
        ch, atmo: cfg.atmo,
        planets: q.planets.map(p => ({
          x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10,
          r: Math.round(p.r * 10) / 10, m: Math.round(p.m * 100) / 100
        })),
        start:  { x: Math.round(q.start.x * 10) / 10, y: Math.round(q.start.y * 10) / 10 },
        target: { x: Math.round(q.target.x * 10) / 10, y: Math.round(q.target.y * 10) / 10, r: TARGET_R[ch] },
        beacons,
        solution: { vx: Math.round(q.solution.vx * 100) / 100, vy: Math.round(q.solution.vy * 100) / 100 },
        preview: cfg.preview,
        tol: Math.round(q.tol * 100) / 100,
        dip: Math.round(q.dip * 100) / 100,
        time: Math.round(q.time * 100) / 100
      });
    }
  }

  console.log(`\n共 ${levels.length} 关`);
  for (let ch = 0; ch < CHAPTERS.length; ch++){
    const ls = levels.filter(l => l.ch === ch);
    const tol = ls.map(l => l.tol);
    const dip = ls.map(l => l.dip || 0);
    console.log(`  第 ${ch+1} 章 ${CHAPTERS[ch].n.padEnd(4, '　')} ${ls.length} 关` +
      `  容差 ${Math.max(...tol).toFixed(1)}°→${Math.min(...tol).toFixed(1)}°` +
      `  行星 ${ls.map(l => l.planets.length).join('/')}` +
      (CHAPTERS[ch].atmo ? `  大气 ${Math.max(...dip).toFixed(2)}~${Math.min(...dip).toFixed(2)}` : ''));
  }

  // 烘焙
  const htmlPath = path.join(__dirname, '..', 'games', '03-orbital', 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const data = JSON.stringify({ chapters: CHAPTERS, levels });
  const block = `<script id="LEVELS-DATA">\nconst LEVELS_DATA = ${data};\n</` + `script>`;
  const BEGIN = '<!-- LEVELS:BEGIN -->', END = '<!-- LEVELS:END -->';
  if (!html.includes(BEGIN)){
    console.error('找不到 LEVELS 标记'); process.exit(1);
  }
  fs.writeFileSync(htmlPath, html.replace(new RegExp(BEGIN + '[\\s\\S]*?' + END), BEGIN + '\n' + block + '\n' + END));
  console.log(`\n已烘焙进 games/03-orbital/index.html（${(block.length / 1024).toFixed(1)} KB）`);
}

main();
