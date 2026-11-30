// 《星轨：新家园》小程序版
// 界面全部使用小程序原生组件（WXML + button），点击由框架处理；
// Canvas 只负责渲染游戏画面本身。
const LEVELS = require('../../data/levels.js');
const BODIES = require('../../lib/bodies.js');

/* ── 物理常量（与关卡生成器一致） ── */
const W = 900, H = 600;
const G = 5.2e6, SOFT2 = 900, DT = 1/180;
const MAX_PULL = 230, PULL_K = 2.5;
const ATM_R = 1.85, BURN_R = 1.14, DRAG_K = 1.35;
const TRAIL_MAX = 260;

const CH_META = (LEVELS.chapters || []).map(c => ({ n: c.n, mission: c.mission, fact: c.fact }));
const CH_BODIES = [
  ['moon'], ['mercury'], ['venus'], ['mars'], ['jupiter'], ['saturn'],
  ['uranus'], ['neptune'], ['moon'], ['uranus'], ['home']
];

const LV = LEVELS.levels;
const TOTAL = LV.length;
const STAR_KEY = 'orb_stars_v1';

function accel(x, y, planets, out){
  let ax = 0, ay = 0;
  for (let i = 0; i < planets.length; i++){
    const p = planets[i];
    const dx = p.x - x, dy = p.y - y;
    const d2 = dx*dx + dy*dy + SOFT2;
    const inv = 1 / Math.sqrt(d2);
    const f = G * p.m / d2;
    ax += dx * inv * f; ay += dy * inv * f;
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
  const pts = [[x, y]], a = [0, 0];
  const n = Math.floor(seconds / DT);
  for (let i = 0; i < n; i++){
    accel(x, y, planets, a);
    vx += a[0]*DT; vy += a[1]*DT;
    if (atmo){
      const dep = depthAt(x, y, planets);
      if (dep >= 1){ pts.push([x, y]); break; }
      if (dep > 0){
        const damp = Math.max(0, 1 - dep*dep*DRAG_K*DT);
        vx *= damp; vy *= damp;
      }
    }
    x += vx*DT; y += vy*DT;
    pts.push([x, y]);
    if (x < -80 || x > W+80 || y < -80 || y > H+80) break;
  }
  return pts;
}

Page({
  data: {
    screen: 'title',
    li: 0, total: 0, totalStars: 0, stars: 0,
    chNo: 1, chapter: '', mission: '', fact: '',
    beaconGot: 0, beaconTotal: 0,
    winStars: 0, last: false,
    cw: 300, ch: 200
  },

  /* ── 生命周期 ── */
  onLoad(){
    this.levels = LV.map(l => ({
      ch: l.ch, atmo: !!l.atmo,
      planets: l.planets, start: l.start, target: l.target, solution: l.solution,
      beacons: (l.beacons || []).map(b => ({ x: b.x, y: b.y, r: 26, got: false })),
      preview: l.preview
    }));
    this.starRec = {};
    try { this.starRec = JSON.parse(wx.getStorageSync(STAR_KEY) || '{}') || {}; } catch(e){ this.starRec = {}; }

    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const chromeH = 52 + 56;                       // 顶部 HUD + 底部操作栏
    const availH = info.windowHeight - chromeH;
    const cw = Math.min(info.windowWidth - 16, availH * 1.5);
    const ch = cw / 1.5;
    this.setData({ cw: Math.floor(cw), ch: Math.floor(ch), total: TOTAL, totalStars: TOTAL * 3, stars: this.starTotal() });
    this.refreshLevelUI(0);
  },

  onReady(){ this.initCanvas(); },

  initCanvas(){
    wx.createSelectorQuery().select('#cv')
      .fields({ node: true, size: true })
      .exec(res => {
        if (!res || !res[0] || !res[0].node) return;
        const canvas = res[0].node;
        const dpr = Math.min((wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()).pixelRatio || 1, 2);
        canvas.width = res[0].width * dpr;
        canvas.height = res[0].height * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        this.canvas = canvas;
        this.ctx = ctx;
        this.cw = res[0].width;
        this.chh = res[0].height;
        this.scale = this.cw / W;

        this.resetProbe();
        this.loop();
      });
  },

  loop(){
    const now = Date.now();
    const dt = this.last ? Math.max(0, Math.min((now - this.last)/1000, 0.05)) : 0.016;
    this.last = now;
    try { this.update(dt); this.render(); } catch(e){ console.error(e); }
    if (this.canvas) this.canvas.requestAnimationFrame(() => this.loop());
  },

  /* ── 数据 ── */
  starTotal(){
    let t = 0;
    for (const k in this.starRec) if (k[0] === 'L') t += this.starRec[k] || 0;
    return t;
  },
  cur(){ return this.levels[this.data.li]; },

  refreshLevelUI(i){
    const lv = this.levels[i];
    const meta = CH_META[lv.ch] || CH_META[0];
    this.setData({
      li: i,
      chNo: lv.ch + 1,
      chapter: meta.n,
      mission: meta.mission,
      fact: meta.fact,
      beaconTotal: lv.beacons.length,
      beaconGot: lv.beacons.filter(b => b.got).length,
      last: i === TOTAL - 1
    });
  },

  resetProbe(){
    const lv = this.cur();
    this.probe = { x: lv.start.x, y: lv.start.y, vx: 0, vy: 0 };
    this.flying = false; this.aiming = false; this.trail = [];
    this.tries = 0; this.deadT = 0; this.failMsg = ''; this.failT = 0;
    this.atmoDepth = 0; this.timeScale = 1; this.flightT = 0;
    this.acc = 0;
    for (const b of lv.beacons) b.got = false;
    this.prepareSprites();
  },

  prepareSprites(){
    const lv = this.cur();
    const kinds = CH_BODIES[lv.ch] || CH_BODIES[0];
    this.sprites = lv.planets.map((p, i) => BODIES.bodySprite(kinds[i % kinds.length], p.r));
    this.homeSprite = BODIES.bodySprite('home', Math.max(10, Math.round(lv.target.r * 0.86)));
    this.starfield = this.starfield || (() => {
      let a = 20261127;
      const rnd = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
      const out = [];
      for (let i = 0; i < 220; i++) out.push({ x: rnd()*W, y: rnd()*H, r: rnd()*1.4+.3, a: .12+rnd()*.6 });
      return out;
    })();
  },

  /* ── 逻辑 ── */
  update(dt){
    if (this.data.screen !== 'play') return;
    const lv = this.cur();

    let ts = 1, slow = null;
    if (this.flying){
      for (const p of lv.planets){
        const d = Math.hypot(this.probe.x - p.x, this.probe.y - p.y);
        const near = p.r * 3.4;
        if (d < near){
          const t = 0.42 + 0.58 * Math.max(0, d/near);
          if (t < ts){ ts = t; slow = p; }
        }
      }
    }
    this.timeScale += (ts - this.timeScale) * Math.min(1, dt*9);
    this.acc = (this.acc || 0) + dt * this.timeScale;
    let guard = 0;
    while (this.acc >= DT && guard++ < 400){ this.acc -= DT; this.step(DT); }
    if (this.failT > 0) this.failT -= dt;
  },

  step(h){
    const lv = this.cur();
    if (this.flying){
      const a = [0, 0];
      accel(this.probe.x, this.probe.y, lv.planets, a);
      this.probe.vx += a[0]*h; this.probe.vy += a[1]*h;

      if (lv.atmo){
        this.atmoDepth = depthAt(this.probe.x, this.probe.y, lv.planets);
        if (this.atmoDepth > 0 && this.atmoDepth < 1){
          const damp = Math.max(0, 1 - this.atmoDepth*this.atmoDepth*DRAG_K*h);
          this.probe.vx *= damp; this.probe.vy *= damp;
        }
      } else this.atmoDepth = 0;

      this.probe.x += this.probe.vx*h; this.probe.y += this.probe.vy*h;
      this.trail.push([this.probe.x, this.probe.y]);
      if (this.trail.length > TRAIL_MAX) this.trail.shift();

      for (const b of lv.beacons){
        if (b.got) continue;
        const bx = this.probe.x - b.x, by = this.probe.y - b.y;
        if (bx*bx + by*by < b.r*b.r){
          b.got = true;
          this.setData({ beaconGot: lv.beacons.filter(x => x.got).length });
        }
      }

      const tg = lv.target, dx = this.probe.x - tg.x, dy = this.probe.y - tg.y;
      if (dx*dx + dy*dy < tg.r*tg.r){
        this.flying = false;
        this.finish();
        return;
      }

      for (const pl of lv.planets){
        const cx = this.probe.x - pl.x, cy = this.probe.y - pl.y;
        const rr = lv.atmo ? pl.r * BURN_R : pl.r + 3;
        if (cx*cx + cy*cy < rr*rr){
          this.flying = false;
          this.failMsg = lv.atmo ? '烧毁 · 大气层解体' : '撞毁 · 任务失败';
          this.failT = 1.6; this.deadT = 1.6; this.atmoDepth = 0;
          break;
        }
      }
      if (this.flying){
        this.flightT += h;
        if (this.flightT > 6.5){ this.flying = false; this.failMsg = '失联 · 探测器没能抵达'; this.failT = 1.6; this.deadT = 1.6; }
      }
      if (this.flying && (this.probe.x < -120 || this.probe.x > W+120 || this.probe.y < -120 || this.probe.y > H+120)){
        this.flying = false; this.failMsg = '偏离航线'; this.failT = 1.4; this.deadT = 1.4;
      }
    }
    if (this.deadT > 0){
      this.deadT -= h;
      if (this.deadT <= 0){
        const lv2 = this.cur();
        this.probe = { x: lv2.start.x, y: lv2.start.y, vx: 0, vy: 0 };
        this.trail = [];
      }
    }
  },

  finish(){
    const lv = this.cur();
    const all = lv.beacons.every(b => b.got);
    const stars = 1 + (all ? 1 : 0) + (this.tries === 1 ? 1 : 0);
    const key = 'L' + this.data.li;
    if ((this.starRec[key] || 0) < stars){
      this.starRec[key] = stars;
      try { wx.setStorageSync(STAR_KEY, JSON.stringify(this.starRec)); } catch(e){}
    }
    this.setData({
      screen: 'win', winStars: stars,
      stars: this.starTotal(),
      beaconGot: lv.beacons.filter(b => b.got).length
    });
  },

  /* ── 渲染 ── */
  render(){
    const ctx = this.ctx; if (!ctx) return;
    const lv = this.cur(), S = this.scale;
    ctx.setTransform(S, 0, 0, S, 0, 0);

    const bg = ctx.createRadialGradient(W*.5, H*.45, 40, W*.5, H*.5, W*.75);
    bg.addColorStop(0, '#0d1734'); bg.addColorStop(.5, '#070c1e'); bg.addColorStop(1, '#020309');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    for (const s of this.starfield){
      ctx.globalAlpha = s.a; ctx.fillStyle = '#dfe8ff';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 大气层
    if (lv.atmo){
      for (const p of lv.planets){
        const atmR = p.r*ATM_R, bR = p.r*BURN_R;
        const g = ctx.createRadialGradient(p.x, p.y, bR, p.x, p.y, atmR);
        g.addColorStop(0, 'rgba(255,138,58,.34)');
        g.addColorStop(.35, 'rgba(255,168,96,.15)');
        g.addColorStop(1, 'rgba(120,180,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, atmR, 0, 7); ctx.fill();
        ctx.save(); ctx.setLineDash([4, 7]);
        ctx.strokeStyle = 'rgba(255,120,70,.4)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(p.x, p.y, bR, 0, 7); ctx.stroke(); ctx.restore();
      }
    }

    // 天体
    lv.planets.forEach((p, i) => {
      const sp = this.sprites && this.sprites[i];
      if (sp) ctx.drawImage(sp.canvas, p.x - sp.half, p.y - sp.half, sp.size, sp.size);
    });

    // 信标
    for (const b of lv.beacons){
      if (b.got){
        ctx.globalAlpha = .16; ctx.strokeStyle = '#6fd0e0';
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r*.6, 0, 7); ctx.stroke();
        ctx.globalAlpha = 1; continue;
      }
      const pu = 1 + Math.sin(Date.now()/340 + b.x*.02)*.09;
      ctx.strokeStyle = 'rgba(111,208,224,.85)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r*.76*pu, 0, 7); ctx.stroke();
      ctx.fillStyle = '#c8f4fb';
      ctx.beginPath(); ctx.arc(b.x, b.y, 3.4, 0, 7); ctx.fill();
    }

    // 新家园
    const tg = lv.target;
    const gg = ctx.createRadialGradient(tg.x, tg.y, tg.r*.6, tg.x, tg.y, tg.r*2.1);
    gg.addColorStop(0, 'rgba(120,230,255,.2)');
    gg.addColorStop(1, 'rgba(120,230,255,0)');
    ctx.fillStyle = gg;
    ctx.beginPath(); ctx.arc(tg.x, tg.y, tg.r*2.1, 0, 7); ctx.fill();
    if (this.homeSprite){
      const hs = this.homeSprite;
      ctx.drawImage(hs.canvas, tg.x - hs.half, tg.y - hs.half, hs.size, hs.size);
    }
    ctx.fillStyle = 'rgba(160,240,255,.9)';
    ctx.font = '600 10px monospace'; ctx.textAlign = 'center';
    ctx.fillText('新家园', tg.x, tg.y - tg.r*2.2);

    // 拖尾
    if (this.trail.length > 1){
      const tgrad = ctx.createLinearGradient(this.trail[0][0], this.trail[0][1], this.probe.x, this.probe.y);
      tgrad.addColorStop(0, 'rgba(111,208,224,0)');
      tgrad.addColorStop(1, this.atmoDepth > 0 ? 'rgba(255,160,80,.95)' : 'rgba(111,208,224,.85)');
      ctx.strokeStyle = tgrad; ctx.lineWidth = 2; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(this.trail[0][0], this.trail[0][1]);
      for (let i = 1; i < this.trail.length; i++) ctx.lineTo(this.trail[i][0], this.trail[i][1]);
      ctx.stroke();
    }

    // 拉弓
    if (this.aiming && this.data.screen === 'play'){
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = 'rgba(216,178,106,.55)'; ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(this.probe.x, this.probe.y);
      ctx.lineTo(this.probe.x - this.pullX, this.probe.y - this.pullY);
      ctx.stroke();
      ctx.setLineDash([]);
      if (Math.hypot(this.pullX, this.pullY) * PULL_K >= 60){
        const pts = simulate(this.probe.x, this.probe.y, this.pullX*PULL_K, this.pullY*PULL_K, lv.planets, lv.preview, lv.atmo);
        ctx.setLineDash([2, 7]);
        ctx.strokeStyle = 'rgba(111,208,224,.55)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.stroke(); ctx.setLineDash([]);
      }
    }

    // 探测器
    if (this.data.screen === 'play'){
      if (this.atmoDepth > 0 && this.flying){
        const hg = ctx.createRadialGradient(this.probe.x, this.probe.y, 0, this.probe.x, this.probe.y, 34 + this.atmoDepth*26);
        hg.addColorStop(0, 'rgba(255,196,120,' + (0.55 + this.atmoDepth*0.35) + ')');
        hg.addColorStop(1, 'rgba(255,80,20,0)');
        ctx.fillStyle = hg;
        ctx.beginPath(); ctx.arc(this.probe.x, this.probe.y, 34 + this.atmoDepth*26, 0, 7); ctx.fill();
      }
      ctx.fillStyle = '#eaf7ff';
      ctx.beginPath(); ctx.arc(this.probe.x, this.probe.y, 5.5, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(160,230,255,.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(this.probe.x, this.probe.y, 20, 0, 7); ctx.stroke();
    }

    // 失败提示
    if (this.failT > 0 && this.failMsg){
      ctx.globalAlpha = Math.min(1, this.failT*1.4);
      ctx.fillStyle = 'rgba(245,158,116,.98)';
      ctx.font = '600 17px monospace'; ctx.textAlign = 'center';
      ctx.fillText(this.failMsg, W/2, H*0.68);
      ctx.globalAlpha = 1;
    }
  },

  /* ── 触摸（只作用于 canvas 内部，按钮由原生组件处理） ── */
  onTouchStart(e){
    if (this.data.screen !== 'play' || this.flying) return;
    const t = e.touches[0];
    const x = t.x / this.scale, y = t.y / this.scale;
    if (Math.hypot(x - this.probe.x, y - this.probe.y) > 120) return;
    this.aiming = true; this.pullX = 0; this.pullY = 0;
  },
  onTouchMove(e){
    if (!this.aiming) return;
    const t = e.touches[0];
    const x = t.x / this.scale, y = t.y / this.scale;
    let dx = this.probe.x - x, dy = this.probe.y - y;
    const d = Math.hypot(dx, dy);
    if (d > MAX_PULL){ dx = dx/d*MAX_PULL; dy = dy/d*MAX_PULL; }
    this.pullX = dx; this.pullY = dy;
  },
  onTouchEnd(){
    if (!this.aiming) return;
    this.aiming = false;
    if (Math.hypot(this.pullX, this.pullY) * PULL_K < 60) return;
    this.probe.vx = this.pullX * PULL_K;
    this.probe.vy = this.pullY * PULL_K;
    this.flying = true;
    this.trail = [[this.probe.x, this.probe.y]];
    this.flightT = 0; this.failMsg = ''; this.failT = 0;
    this.tries++;
  },

  /* ── 原生按钮回调 ── */
  onStart(){
    this.setData({ screen: 'play' });
    this.refreshLevelUI(0);
    this.resetProbe();
  },
  onRetry(){
    this.resetProbe();
    this.refreshLevelUI(this.data.li);
  },
  onSkip(){
    const next = (this.data.li + 1) % TOTAL;
    this.setData({ li: next });
    this.refreshLevelUI(next);
    this.resetProbe();
  },
  onNext(){
    const next = this.data.li === TOTAL - 1 ? 0 : this.data.li + 1;
    this.setData({ screen: 'play', li: next });
    this.refreshLevelUI(next);
    this.resetProbe();
  }
});
