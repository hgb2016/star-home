/* ══════════ 游戏核心 + Canvas HUD ══════════
   没有一行 DOM。所有界面都画在 Canvas 上，所以这套代码
   可以直接搬进微信小游戏。 */
(function(root){
  var SH = root.SH = root.SH || {};
  var A = SH.A, UI = SH.UI, COL = SH.COL, BODYS = SH.BODY_DEFS;
  var ctx = A.ctx;

  /* ── 物理常量（与关卡生成器必须完全一致） ── */
  var BUILD = 'v13.1';   // 每次修复递增，方便确认跑的是新代码
  var W = 900, H = 600;
  var G = 5.2e6, SOFT2 = 900, DT = 1/180;
  var MAX_PULL = 300, PULL_K = 1.92, MAX_SPEED = MAX_PULL * PULL_K;   // 拉得更长 = 手指位移→速度更精细
  var ATM_R = 1.85, BURN_R = 1.14, DRAG_K = 1.35;
  var TRAIL_MAX = 260;

  /* ── 叙事 ── */
  // 章节元数据来自生成器（tools/genlevels2.js），不再手写
  var CH_META = (SH.LEVELS.chapters || []).map(function(c){
    return { n: c.n, mission: c.mission, fact: c.fact, atmo: !!c.atmo, preview: c.preview };
  });
  // 每章使用哪些天体（按索引循环分配，避免同章多行星长得一样）
  var CH_BODIES = [
    ['moon'],
    ['mercury','moon'],
    ['venus','mercury'],
    ['mars','venus','mercury'],
    ['jupiter','mars','venus'],
    ['saturn','jupiter','mars'],
    ['uranus','saturn','jupiter'],
    ['neptune','uranus','saturn'],
    ['sun','mercury','venus'],
    ['star_blue','neptune','uranus','saturn'],
    ['star_red','jupiter','saturn','neptune','sun']
  ];
  var NCH = CH_META.length;

  var LV = SH.LEVELS.levels;
  var LPC = Math.round(LV.length / Math.max(1, NCH)) || 6;   // 每章关数
  var TOTAL = LV.length;

  /* ── 状态 ── */
  var S = {
    screen: 'title',        // title | play | win | codex
    li: 0,
    probe: { x:0, y:0, vx:0, vy:0 },
    flying: false, aiming: false, pullX:0, pullY:0,
    trail: [], tries: 0, won: false, deadT: 0, failMsg: '', failT: 0,
    atmoDepth: 0, timeScale: 1, flightT: 0,
    beaconGot: 0, bodies: [], stars: 0, particles: [], pops: [],
    winStars: 0
  };
  var levels = LV.map(function(l){
    return {
      ch: l.ch, atmo: !!l.atmo,
      planets: l.planets.map(function(p){ return { x:p.x, y:p.y, r:p.r, m:p.m }; }),
      start: l.start, target: l.target, solution: l.solution,
      beacons: (l.beacons||[]).map(function(b){ return { x:b.x, y:b.y, r:26, got:false }; }),
      preview: l.preview
    };
  });

  var view = { s:1, ox:0, oy:0 };

  function pad2(n){ return n < 10 ? '0' + n : '' + n; }

  function updateView(){
    var sw = A.screenW, sh = A.screenH;
    var s = Math.min(sw / W, sh / H);
    view.s = s;
    view.ox = (sw - W*s) / 2;
    view.oy = (sh - H*s) / 2;
  }
  function toWorld(sx, sy){ return { x: (sx - view.ox) / view.s, y: (sy - view.oy) / view.s }; }

  /* ── 星级存档 ── */
  /* ── 进度存档 ──
     本地存储（无云环境）。结构：
       stars    : { 'L0': 3, 'L1': 2, ... }  每关星数
       last     : 最后游玩的关卡序号（用于"继续"）
       tutDone  : 新手引导是否完成
       muted    : 静音
  */
  var SAVE_KEY = 'starhome_save_v1';
  var save = { stars: {}, last: 0, tutDone: false, muted: false, planetTip: false };
  (function loadSave(){
    try {
      var raw = A.get(SAVE_KEY);
      if (raw){
        var o = JSON.parse(raw);
        if (o && typeof o === 'object'){
          save.stars  = o.stars  || {};
          save.last   = o.last   || 0;
          save.tutDone= !!o.tutDone;
          save.muted  = !!o.muted;
          save.planetTip = !!o.planetTip;
        }
      } else {
        // 兼容旧版本只存星数的格式
        var old2 = A.get('orb_stars_v1');
        if (old2){ save.stars = JSON.parse(old2) || {}; }
      }
    } catch(e){}
  })();
  var starRec = save.stars;
  function persist(){
    save.stars = starRec;
    try { A.set(SAVE_KEY, JSON.stringify(save)); } catch(e){}
  }
  if (save.muted && SH.Audio) SH.Audio.setMuted(true);
  function starTotal(){
    var t = 0;
    for (var k in starRec) if (k.charAt(0) === 'L') t += starRec[k] || 0;
    return t;
  }

  /* ── 物理 ── */
  function accel(x, y, planets, out){
    var ax = 0, ay = 0;
    for (var i = 0; i < planets.length; i++){
      var p = planets[i];
      var dx = p.x - x, dy = p.y - y;
      var d2 = dx*dx + dy*dy + SOFT2;
      var inv = 1 / Math.sqrt(d2);
      var f = G * p.m / d2;
      ax += dx * inv * f; ay += dy * inv * f;
    }
    out[0] = ax; out[1] = ay;
  }
  function depthAt(x, y, planets){
    var best = 0;
    for (var i = 0; i < planets.length; i++){
      var p = planets[i];
      var dx = x - p.x, dy = y - p.y;
      var d = Math.sqrt(dx*dx + dy*dy);
      var atmR = p.r * ATM_R;
      if (d < atmR){
        var dep = (atmR - d) / (atmR - p.r * BURN_R);
        if (dep > best) best = dep;
      }
    }
    return best;
  }
  function simulate(x, y, vx, vy, planets, seconds, atmo){
    var pts = [[x, y]], a = [0,0];
    var n = Math.floor(seconds / DT);
    for (var i = 0; i < n; i++){
      accel(x, y, planets, a);
      vx += a[0]*DT; vy += a[1]*DT;
      if (atmo){
        var dep = depthAt(x, y, planets);
        if (dep >= 1){ pts.push([x, y]); break; }
        if (dep > 0){
          var damp = Math.max(0, 1 - dep*dep*DRAG_K*DT);
          vx *= damp; vy *= damp;
        }
      }
      x += vx*DT; y += vy*DT;
      pts.push([x, y]);
      if (x < -80 || x > W+80 || y < -80 || y > H+80) break;
    }
    return pts;
  }
  function targetIndex(pts, t){
    for (var i = 0; i < pts.length; i++){
      var dx = pts[i][0]-t.x, dy = pts[i][1]-t.y;
      if (dx*dx + dy*dy < t.r*t.r) return i;
    }
    return -1;
  }

  /* ── 关卡 ── */
  function cur(){ return levels[S.li]; }
  function prepareBodies(){
    var kinds = CH_BODIES[cur().ch] || CH_BODIES[0];
    S.bodies = cur().planets.map(function(p, i){
      var k = kinds[i % kinds.length];
      return { kind: k, sprite: SH.bodySprite(k, p.r) };
    });
  }
  function loadLevel(i){
    var want = Math.max(0, Math.min(TOTAL-1, i));
    if (!levelUnlocked(want)){
      UI.toast('需要上一章全部 ★★★');
      return;
    }
    S.li = want;
    var lv = cur();
    S.probe = { x: lv.start.x, y: lv.start.y, vx:0, vy:0 };
    S.flying = false; S.aiming = false; S.trail = []; S.tries = 0; S.won = false;
    S.deadT = 0; S.failMsg = ''; S.failT = 0; S.atmoDepth = 0; S.timeScale = 1;
    S.flightT = 0; S.beaconGot = 0; S.particles = []; S.pops = [];
    S.failCount = 0; S.cheerMsg = ''; S.cheerTip = '';
    if (SH.Audio) SH.Audio.stopAllLoops();
    S.hints = 3; S.hintPath = null; S.hintUntil = 0;
    S.releasing = false; S.relPos = null; S.snapT = 0;
    if (!levelUnlocked(S.li)) S.li = highestUnlocked();
    save.last = S.li; persist();
    S.levelAt = Date.now();          // 星球入场动画起点
    if (lv.planets.length > 0 && !save.planetTip){
      save.planetTip = true; persist();
      UI.toast('提示：点行星可以查看天体资料', 3200);
    }
    for (var b = 0; b < lv.beacons.length; b++) lv.beacons[b].got = false;
    prepareBodies();
    S.screen = 'play';
  }

  function parseTarget(){
    var lv = cur();
    return { x: lv.target.x, y: lv.target.y, r: lv.target.r };
  }

  /* ── 粒子 ── */
  function burst(x, y, color, n){
    for (var i = 0; i < n; i++){
      var a = Math.random()*6.283, sp = 30 + Math.random()*160;
      S.particles.push({ x:x, y:y, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp,
        life:1, c:color, r:1 + Math.random()*2 });
    }
  }

  /* ── 更新 ── */
  function update(dt){
    UI.update(dt);
    if (S.screen !== 'play') return;

    // 松手回弹：皮兜把飞船弹回发射点，回到原点那一刻才真正起飞
    if (S.releasing){
      S.relT += dt;
      var rk = Math.min(1, S.relT / 0.09);
      var re = 1 - Math.pow(1 - rk, 3);              // ease-out
      S.relPos = {
        x: S.relFrom.x + (S.relAim.x - S.relFrom.x) * re,
        y: S.relFrom.y + (S.relAim.y - S.relFrom.y) * re
      };
      if (rk >= 1){
        S.releasing = false;
        S.probe.vx = S.pullX * PULL_K;
        S.probe.vy = S.pullY * PULL_K;
        S.flying = true;
        S.trail = [[S.probe.x, S.probe.y]];
        S.flightT = 0; S.failMsg = ''; S.failT = 0;
        S.tries++;
        S.atmoDepth = 0;
        if (S.pendingFlightSfx && SH.Audio){ SH.Audio.loop('flight', true); S.pendingFlightSfx = false; }
      }
      return;
    }

    var lv = cur();

    // 慢镜头
    var ts = 1, slowP = null;
    if (S.flying){
      for (var i = 0; i < lv.planets.length; i++){
        var p = lv.planets[i];
        var d = Math.hypot(S.probe.x-p.x, S.probe.y-p.y);
        var near = p.r * 3.4;
        if (d < near){
          var t = 0.42 + 0.58*Math.max(0, d/near);
          if (t < ts){ ts = t; slowP = p; }
        }
      }
    }
    S.slowPlanet = slowP;
    S.timeScale += (ts - S.timeScale) * Math.min(1, dt*9);
    if (S.flying && ts < 0.72 && !S.gravSfx){
      S.gravSfx = true;
      if (SH.Audio) SH.Audio.play('gravity');
    }
    if (!S.flying || ts >= 0.95) S.gravSfx = false;

    S.acc = (S.acc || 0) + dt * S.timeScale;
    while (S.acc >= DT){
      S.acc -= DT;
      step(DT);
    }

    for (var j = 0; j < S.particles.length; j++){
      var q = S.particles[j];
      q.life -= dt*1.1; q.vx *= 0.98; q.vy *= 0.98;
      q.x += q.vx*dt; q.y += q.vy*dt;
    }
    S.particles = S.particles.filter(function(q){ return q.life > 0; });
    if (S.failT > 0) S.failT -= dt;
  }

  function step(h){
    var lv = cur();
    if (S.flying){
      var a = [0,0];
      accel(S.probe.x, S.probe.y, lv.planets, a);
      S.probe.vx += a[0]*h; S.probe.vy += a[1]*h;

      if (lv.atmo){
        S.atmoDepth = depthAt(S.probe.x, S.probe.y, lv.planets);
        if (S.atmoDepth > 0 && S.atmoDepth < 1){
          var damp = Math.max(0, 1 - S.atmoDepth*S.atmoDepth*DRAG_K*h);
          S.probe.vx *= damp; S.probe.vy *= damp;
        }
      } else S.atmoDepth = 0;

      S.probe.x += S.probe.vx*h; S.probe.y += S.probe.vy*h;
      S.trail.push([S.probe.x, S.probe.y]);
      if (S.trail.length > TRAIL_MAX) S.trail.shift();

      // 信标
      for (var i = 0; i < lv.beacons.length; i++){
        var b = lv.beacons[i];
        if (b.got) continue;
        var bx = S.probe.x-b.x, by = S.probe.y-b.y;
        if (bx*bx + by*by < b.r*b.r){
          b.got = true; S.beaconGot++;
          burst(b.x, b.y, 'rgba(111,208,224,.9)', 16);
          if (SH.Audio) SH.Audio.play('beacon');
        }
      }

      // 抵达
      var tg = lv.target;
      var dx = S.probe.x-tg.x, dy = S.probe.y-tg.y;
      if (dx*dx + dy*dy < tg.r*tg.r){
        S.flying = false; S.won = true;
        if (SH.Audio){ SH.Audio.loop('flight', false); SH.Audio.play('arrive'); }
        burst(tg.x, tg.y, 'rgba(150,235,255,.95)', 46);
        setTimeout(finish, 700);
      }

      if (S.flying){
        // 烧毁 / 撞毁
        for (var k = 0; k < lv.planets.length; k++){
          var pl = lv.planets[k];
          var cx = S.probe.x-pl.x, cy = S.probe.y-pl.y;
          var rr = lv.atmo ? pl.r*BURN_R : pl.r + 3;
          if (cx*cx + cy*cy < rr*rr){
            S.flying = false;
            S.failMsg = lv.atmo ? '烧毁 · 大气层解体' : '撞毁 · 任务失败';
            if (SH.Audio){ SH.Audio.loop('flight', false); SH.Audio.play(lv.atmo ? 'burn' : 'crash'); }
            cheer(lv.atmo ? 'burn' : 'crash');
            S.failT = 1.6; S.deadT = 1.6; S.atmoDepth = 0;
            burst(S.probe.x, S.probe.y, 'rgba(255,150,90,.9)', 30);
            break;
          }
        }
      }
      if (S.flying){
        S.flightT += h;
        if (S.flightT > 6.5){ S.flying = false; if (SH.Audio){ SH.Audio.loop('flight', false); SH.Audio.play('gravity'); } S.failMsg = '失联 · 探测器没能抵达'; cheer('lost'); S.failT = 1.6; S.deadT = 1.6; }
      }
      if (S.flying && (S.probe.x < -120 || S.probe.x > W+120 || S.probe.y < -120 || S.probe.y > H+120)){
        S.flying = false; if (SH.Audio){ SH.Audio.loop('flight', false); SH.Audio.play('gravity'); } S.failMsg = '偏离航线'; cheer('off'); S.failT = 1.4; S.deadT = 1.4;
      }
    }
    if (S.deadT > 0){
      S.deadT -= h;
      if (S.deadT <= 0){
        var lv2 = cur();
        S.probe = { x: lv2.start.x, y: lv2.start.y, vx:0, vy:0 };
        S.trail = [];
      }
    }
  }

  function finish(){
    var lv = cur();
    var key = 'L' + S.li;                       // ← 先算 key，下面要用
    var all = S.beaconGot === lv.beacons.length;
    var stars = 1 + (all ? 1 : 0) + (S.tries === 1 ? 1 : 0);
    S.winStars = stars;
    S.prevBest = starRec[key] || 0;             // 本次之前的最高星数
    S.winAt = Date.now();                       // 星级飞入动画起点
    pickPraise();
    if ((starRec[key] || 0) < stars){
      starRec[key] = stars;
      save.last = S.li; persist();
    }
    S.screen = 'win';
  }

  /* ── 世界渲染 ── */
  /* ── 星场：三层视差模拟景深 ──
     远层小而暗、几乎不动；近层大而亮、带辉光、位移明显。 */
  var starLayers = [];
  var _bgGrad = null, _veGrad = null;
  var _tintCache = null;
  /* 11 章各一层极淡色偏：从冷蓝逐渐过渡到暖橙，让每章"有季节" */
  function buildChapterTints(){
    var out = [];
    for (var i = 0; i < 11; i++){
      var k = i / 10;                                  // 0 → 1
      var r = Math.round(60 + 60 * k);
      var g = Math.round(110 - 30 * k);
      var b = Math.round(200 - 120 * k);
      out.push('rgba(' + r + ',' + g + ',' + b + ',' + (0.085 + 0.03 * k) + ')');
    }
    return out;
  }
  /* 把每层星预渲染成 W×H 的离屏画布。
     原来每帧要画 304 个 arc + 24 个径向渐变，是最大的性能开销。
     现在每层每帧只画 4 次 drawImage（平铺处理视差环绕）。 */
  function buildStarCanvas(layer, idx){
    var cvs = A.createCanvas(W, H);
    var g = cvs.getContext('2d');
    if (layer.glow){
      // 预渲染一个通用辉光贴图，逐个缩放绘制
      var GS = 32;
      var gc = A.createCanvas(GS, GS);
      var gg = gc.getContext('2d');
      var grd = gg.createRadialGradient(GS/2, GS/2, 0, GS/2, GS/2, GS/2);
      grd.addColorStop(0, 'rgba(170,205,255,0.75)');
      grd.addColorStop(0.35, 'rgba(140,180,255,0.22)');
      grd.addColorStop(1, 'rgba(140,180,255,0)');
      gg.fillStyle = grd;
      gg.beginPath(); gg.arc(GS/2, GS/2, GS/2, 0, 7); gg.fill();
      for (var i = 0; i < layer.stars.length; i++){
        var st = layer.stars[i];
        var R = st.r * 4.5;
        g.globalAlpha = st.a;
        g.drawImage(gc, st.x - R, st.y - R, R*2, R*2);
      }
    }
    for (var j = 0; j < layer.stars.length; j++){
      var s2 = layer.stars[j];
      g.globalAlpha = s2.a;
      g.fillStyle = '#e6eeff';
      g.beginPath(); g.arc(s2.x, s2.y, s2.r, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
    return cvs;
  }

  function buildStarLayers(){
    var rnd = (function(a){ return function(){ a|=0; a=a+0x6D2B79F5|0; var t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; })(20261127);
    var cfg = [
      { n: 190, r0: .25, r1: .75, a0: .10, a1: .30, par: 6,  glow: 0 },
      { n: 90,  r0: .55, r1: 1.25, a0: .22, a1: .55, par: 15, glow: 0 },
      { n: 24,  r0: 1.10, r1: 2.10, a0: .45, a1: .95, par: 30, glow: 1 }
    ];
    starLayers = [];
    for (var li = 0; li < cfg.length; li++){
      var c = cfg[li], pts = [];
      for (var i = 0; i < c.n; i++){
        pts.push({ x: rnd()*W, y: rnd()*H,
                   r: c.r0 + rnd()*(c.r1-c.r0),
                   a: c.a0 + rnd()*(c.a1-c.a0) });
      }
      var layer = { stars: pts, par: c.par, glow: c.glow };
      layer.canvas = buildStarCanvas(layer, li);
      starLayers.push(layer);
    }
  }
  buildStarLayers();

  /* 图片资源（异步加载到离屏画布，绘制更快） */
  var IMG = {};
  function loadImage(path, key){
    var img = A.createImage();
    img.onload = function(){
      try {
        var c = A.createCanvas(img.width, img.height);
        c.getContext('2d').drawImage(img, 0, 0);
        IMG[key] = c;
      } catch(e){ IMG[key] = img; }
      if (key === 'bg') S.bg = IMG[key];
    };
    img.onerror = function(){};
    img.src = (SH.ASSET_BASE || '') + path;
  }
  function loadAssets(){
    loadImage('images/bg_nebula.jpg', 'bg');
    loadImage('images/ui/beacon.png', 'beacon');
  }

  /* 弹道线
     单纯的半透明细线在深色星空上很淡，从亮色行星表面掠过时又会糊掉。
     解法：深色描边打底 → 亮色主体 → 白色细芯，三层叠出对比度。 */
  function strokeTrail(pts, rgb, o){
    if (!pts || pts.length < 2) return;
    o = o || {};
    var lw = o.width || 2.6;
    var alpha = o.alpha == null ? 0.95 : o.alpha;
    var dash = o.dash || [5, 5];
    function path(){
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(3,6,14,.60)';
    ctx.lineWidth = lw + 3.4;
    path(); ctx.stroke();

    ctx.setLineDash(dash);
    ctx.strokeStyle = rgb + alpha + ')';
    ctx.lineWidth = lw;
    path(); ctx.stroke();

    if (o.core !== false){
      ctx.strokeStyle = 'rgba(255,255,255,' + (alpha * 0.55) + ')';
      ctx.lineWidth = Math.max(1, lw * 0.42);
      path(); ctx.stroke();
    }
    ctx.restore();

    if (o.end){
      var e = pts[pts.length - 1];
      ctx.save();
      ctx.strokeStyle = rgb + '0.95)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(e[0], e[1], 5.5, 0, 7); ctx.stroke();
      ctx.fillStyle = rgb + '0.4)';
      ctx.beginPath(); ctx.arc(e[0], e[1], 2.2, 0, 7); ctx.fill();
      ctx.restore();
    }
  }

  /* 弹弓带：叉臂固定在发射点，皮兜位置由 nodX/nodY 指定 */
  function drawSlingBand(nodX, nodY, ang, pw, alpha){
    if (alpha <= 0.02) return;
    var nx = -Math.sin(ang), ny = Math.cos(ang);
    var ARM = 20;
    var ax1 = S.probe.x + nx*ARM, ay1 = S.probe.y + ny*ARM;
    var ax2 = S.probe.x - nx*ARM, ay2 = S.probe.y - ny*ARM;
    var bandW = Math.max(2.2, 5.0 - pw * 2.0);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    ctx.strokeStyle = 'rgba(3,6,14,.55)';
    ctx.lineWidth = bandW + 2.4;
    ctx.beginPath();
    ctx.moveTo(ax1, ay1);
    ctx.quadraticCurveTo((ax1+nodX)/2 + nx*8, (ay1+nodY)/2 + ny*8, nodX, nodY);
    ctx.quadraticCurveTo((ax2+nodX)/2 - nx*8, (ay2+nodY)/2 - ny*8, ax2, ay2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(230,192,126,' + (0.75 + pw*0.18) + ')';
    ctx.lineWidth = bandW;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,246,226,' + (0.28 + pw*0.34) + ')';
    ctx.lineWidth = Math.max(0.7, bandW * 0.32);
    ctx.stroke();

    for (var ai = 0; ai < 2; ai++){
      var anx = ai ? ax2 : ax1, any = ai ? ay2 : ay1;
      ctx.fillStyle = 'rgba(6,9,18,.7)';
      ctx.beginPath(); ctx.arc(anx, any, 4.6, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(216,178,106,.95)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(anx, any, 4.6, 0, 7); ctx.stroke();
      ctx.fillStyle = 'rgba(240,214,160,.9)';
      ctx.beginPath(); ctx.arc(anx, any, 1.5, 0, 7); ctx.fill();
    }
    ctx.restore();
  }

  /* 探测器：小型深空探测器（船体 + 太阳翼 + 引擎辉光），朝向速度方向 */
  function drawShip(x, y, ang){
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);

    // 引擎尾焰
    var el = 10 + (S.flying ? 5 : 0);
    var eg = ctx.createRadialGradient(-9, 0, 0, -9, 0, el);
    eg.addColorStop(0, 'rgba(150,235,255,.95)');
    eg.addColorStop(.45, 'rgba(90,190,255,.45)');
    eg.addColorStop(1, 'rgba(70,150,255,0)');
    ctx.fillStyle = eg;
    ctx.beginPath(); ctx.arc(-9, 0, el, 0, 7); ctx.fill();

    // 太阳翼
    ctx.fillStyle = '#2c5480';
    ctx.strokeStyle = 'rgba(140,205,255,.65)';
    ctx.lineWidth = 0.7;
    ctx.fillRect(-3, -14, 12, 7.5);  ctx.strokeRect(-3, -14, 12, 7.5);
    ctx.fillRect(-3, 6.5, 12, 7.5);  ctx.strokeRect(-3, 6.5, 12, 7.5);
    // 翼上格栅
    ctx.strokeStyle = 'rgba(140,205,255,.35)';
    ctx.beginPath();
    ctx.moveTo(1, -14); ctx.lineTo(1, -6.5);
    ctx.moveTo(5, -14); ctx.lineTo(5, -6.5);
    ctx.moveTo(1, 6.5); ctx.lineTo(1, 14);
    ctx.moveTo(5, 6.5); ctx.lineTo(5, 14);
    ctx.stroke();

    // 连接臂
    ctx.strokeStyle = '#93a9c2'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(0, -6.5); ctx.lineTo(0, 6.5); ctx.stroke();

    // 船体
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(3, -5);
    ctx.lineTo(-8, -4.5);
    ctx.lineTo(-8, 4.5);
    ctx.lineTo(3, 5);
    ctx.closePath();
    var bg2 = ctx.createLinearGradient(-8, -5, 12, 5);
    bg2.addColorStop(0, '#b9cde3');
    bg2.addColorStop(.55, '#eef6ff');
    bg2.addColorStop(1, '#cfdcea');
    ctx.fillStyle = bg2; ctx.fill();
    ctx.strokeStyle = 'rgba(120,165,210,.95)'; ctx.lineWidth = 0.8; ctx.stroke();

    // 高光窗
    ctx.fillStyle = 'rgba(120,200,255,.85)';
    ctx.beginPath(); ctx.arc(6.5, 0, 1.6, 0, 7); ctx.fill();

    ctx.restore();
  }

  function drawWorld(){
    var lv = cur();
    if (_tintCache === null) _tintCache = buildChapterTints();
    if (_tintCache[lv.ch]){ ctx.fillStyle = _tintCache[lv.ch]; ctx.fillRect(0, 0, W, H); }

    if (!_bgGrad){
      _bgGrad = ctx.createRadialGradient(W*.5, H*.45, 40, W*.5, H*.5, W*.75);
      _bgGrad.addColorStop(0, '#0d1734'); _bgGrad.addColorStop(.5, '#070c1e'); _bgGrad.addColorStop(1, '#020309');
    }
    ctx.fillStyle = _bgGrad; ctx.fillRect(0, 0, W, H);

    // 视差：以探测器位置为相机参考，越远的层位移越小
    var px = ((S.probe.x / W) - 0.5) * -1;
    var py = ((S.probe.y / H) - 0.5) * -1;

    // 星云（低分辨率放大 = 天然柔焦，是"远景"）
    if (S.bg){
      var bw = H * 2.0;                       // 2:1 贴图按高度铺满
      ctx.save();
      ctx.globalAlpha = 1.0;
      ctx.drawImage(S.bg, (W - bw)/2 + px*8, py*6, bw, H);
      ctx.restore();
      // 只压暗一点，保住星云层次
      if (!_veGrad){
        _veGrad = ctx.createLinearGradient(0, 0, 0, H);
        _veGrad.addColorStop(0, 'rgba(4,5,14,.34)');
        _veGrad.addColorStop(.45, 'rgba(4,5,14,.48)');
        _veGrad.addColorStop(1, 'rgba(4,5,14,.66)');
      }
      ctx.fillStyle = _veGrad; ctx.fillRect(0, 0, W, H);
    }

    // 三层星：预渲染图层 + 4 次平铺（处理视差环绕）
    for (var li = 0; li < starLayers.length; li++){
      var L = starLayers[li];
      if (!L.canvas) continue;
      var ox = ((px * L.par) % W + W) % W - W;
      var oy = ((py * L.par) % H + H) % H - H;
      ctx.drawImage(L.canvas, ox, oy);
      ctx.drawImage(L.canvas, ox + W, oy);
      ctx.drawImage(L.canvas, ox, oy + H);
      ctx.drawImage(L.canvas, ox + W, oy + H);
    }

    // 大气层
    for (var j = 0; j < lv.planets.length; j++){
      var p = lv.planets[j];
      if (!lv.atmo) continue;
      var atmR = p.r*ATM_R, bR = p.r*BURN_R;
      var g = ctx.createRadialGradient(p.x, p.y, bR, p.x, p.y, atmR);
      g.addColorStop(0, 'rgba(255,138,58,.34)');
      g.addColorStop(.35, 'rgba(255,168,96,.15)');
      g.addColorStop(1, 'rgba(120,180,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, atmR, 0, 7); ctx.fill();
      ctx.save(); ctx.setLineDash([4,7]);
      ctx.strokeStyle = 'rgba(255,120,70,.40)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p.x, p.y, bR, 0, 7); ctx.stroke();
      ctx.restore();
    }

    // 天体（入场：0.45s 内淡入 + 从 0.82 放大到 1.0）
    var entT = Math.min(1, (Date.now() - (S.levelAt || 0)) / 450);
    var entE = 1 - Math.pow(1 - entT, 3);                 // ease-out
    var entA = entE, entS = 0.82 + 0.18 * entE;
    if (entT < 1) ctx.globalAlpha = entA;
    for (var k = 0; k < lv.planets.length; k++){
      var pl = lv.planets[k], b = S.bodies[k];
      if (b) SH.drawBody(ctx, b.sprite, pl.x, pl.y, pl.r * entS);
    }
    ctx.globalAlpha = 1;

    // 信标（贴图 + 缓慢自转 + 呼吸）
    var nowMs = Date.now();
    for (var m = 0; m < lv.beacons.length; m++){
      var bc = lv.beacons[m];
      if (bc.got){
        ctx.globalAlpha = .18;
        ctx.strokeStyle = COL.cyan; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(bc.x, bc.y, bc.r*.62, 0, 7); ctx.stroke();
        ctx.globalAlpha = 1; continue;
      }
      var pu = 1 + Math.sin(nowMs/380 + bc.x*.02)*.08;
      var rot = nowMs/1600 + bc.x*.01;
      var bd = bc.r * 2.5 * pu;
      if (IMG.beacon){
        ctx.save();
        ctx.translate(bc.x, bc.y);
        ctx.rotate(rot);
        ctx.drawImage(IMG.beacon, -bd/2, -bd/2, bd, bd);
        ctx.restore();
        ctx.globalAlpha = .55 + Math.sin(nowMs/380 + bc.x*.02)*.25;
        ctx.strokeStyle = 'rgba(111,208,224,.9)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(bc.x, bc.y, bc.r*.82*pu, 0, 7); ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        ctx.strokeStyle = 'rgba(111,208,224,.85)'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(bc.x, bc.y, bc.r*.76*pu, 0, 7); ctx.stroke();
        ctx.fillStyle = '#c8f4fb';
        ctx.beginPath(); ctx.arc(bc.x, bc.y, 3.4, 0, 7); ctx.fill();
      }
    }

    // 新家园
    var tg = lv.target;
    var sp = SH.bodySprite('home');
    var gg = ctx.createRadialGradient(tg.x, tg.y, tg.r*.6, tg.x, tg.y, tg.r*2.1);
    gg.addColorStop(0, 'rgba(120,230,255,.20)');
    gg.addColorStop(1, 'rgba(120,230,255,0)');
    ctx.fillStyle = gg;
    ctx.beginPath(); ctx.arc(tg.x, tg.y, tg.r*2.1, 0, 7); ctx.fill();
    SH.drawBody(ctx, sp, tg.x, tg.y, tg.r*0.86);
    ctx.save(); ctx.setLineDash([3,9]);
    ctx.strokeStyle = 'rgba(111,208,224,.35)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(tg.x, tg.y, tg.r*2.05, 0, 7); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = 'rgba(160,240,255,.9)';
    ctx.font = '600 10px ' + SH.FONTS.title;
    ctx.textAlign = 'center';
    ctx.fillText('新家园', tg.x, tg.y - tg.r*2.2);

    // 拖尾
    if (S.trail.length > 1){
      var tgrad = ctx.createLinearGradient(S.trail[0][0], S.trail[0][1], S.probe.x, S.probe.y);
      tgrad.addColorStop(0, 'rgba(111,208,224,0)');
      tgrad.addColorStop(1, S.atmoDepth > 0 ? 'rgba(255,160,80,.95)' : 'rgba(111,208,224,.85)');
      ctx.strokeStyle = tgrad; ctx.lineJoin = 'round';
      // 先画一层更宽的柔光（残影感）
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(S.trail[0][0], S.trail[0][1]);
      for (var n0 = 1; n0 < S.trail.length; n0++) ctx.lineTo(S.trail[n0][0], S.trail[n0][1]);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(S.trail[0][0], S.trail[0][1]);
      for (var n = 1; n < S.trail.length; n++) ctx.lineTo(S.trail[n][0], S.trail[n][1]);
      ctx.stroke();
    }

    // 提示弹道（世界坐标，和关卡同一套坐标系）
    if (S.hintPath && Date.now() < S.hintUntil){
      strokeTrail(S.hintPath, 'rgba(245,205,130,', { width: 2.8, alpha: 0.95, dash: [9, 7], end: true });
    }

    // 回弹瞬间的带子（快速松弛）
    if (S.releasing && S.relPos){
      var relA = Math.atan2(S.pullY, S.pullX);
      var relK = Math.min(1, S.relT / 0.09);
      drawSlingBand(S.relPos.x, S.relPos.y, relA, (1 - relK) * Math.hypot(S.pullX, S.pullY) / MAX_PULL, 1 - relK);
    }

    // ── 蓄力瞄准 ──
    // 去掉"两根绳子"的弹弓隐喻（航天器不该被橡皮筋拉着），
    // 改成：向后一条能量束 + 向前一个方向箭头 + 弹道预览。
    if (S.aiming){
      var vlen = Math.hypot(S.pullX, S.pullY);
      var pw = Math.min(1, vlen / MAX_PULL);              // 0..1 蓄力
      // 青 → 暖金（不用红色，红色像报错）
      var cr = 111 + (240 - 111) * pw;
      var cg = 208 + (196 - 208) * pw;
      var cb = 224 + (120 - 224) * pw;
      var cc = 'rgba(' + (cr|0) + ',' + (cg|0) + ',' + (cb|0) + ',';

      var ang = Math.atan2(S.pullY, S.pullX);             // 发射方向
      var bx = S.probe.x - S.pullX, by = S.probe.y - S.pullY;   // 手指位置
      var nx = -Math.sin(ang), ny = Math.cos(ang);

      drawSlingBand(bx, by, ang, pw, 1);

      // ③ 方向箭头：明确告诉你"会往哪飞"，长度随力度增长
      var alen = 22 + pw * 34;
      var tx = S.probe.x + Math.cos(ang) * alen;
      var ty = S.probe.y + Math.sin(ang) * alen;
      ctx.save();
      ctx.lineCap = 'round';
      // 外层彩色
      ctx.strokeStyle = cc + (0.55 + pw * 0.35) + ')';
      ctx.lineWidth = 3.4 + pw * 1.8;
      ctx.beginPath();
      ctx.moveTo(S.probe.x + Math.cos(ang) * 15, S.probe.y + Math.sin(ang) * 15);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      // 内层白色高光
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.45 + pw * 0.45) + ')';
      ctx.lineWidth = 1.2 + pw * 0.8;
      ctx.beginPath();
      ctx.moveTo(S.probe.x + Math.cos(ang) * 15, S.probe.y + Math.sin(ang) * 15);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      // 箭头
      ctx.fillStyle = cc + (0.7 + pw * 0.3) + ')';
      ctx.beginPath();
      ctx.moveTo(tx + Math.cos(ang) * 8, ty + Math.sin(ang) * 8);
      ctx.lineTo(tx - Math.cos(ang - 0.46) * 11, ty - Math.sin(ang - 0.46) * 11);
      ctx.lineTo(tx - Math.cos(ang + 0.46) * 11, ty - Math.sin(ang + 0.46) * 11);
      ctx.closePath(); ctx.fill();
      ctx.restore();

      // ── 摩擦声只跟随"手的动作" ──
      //   在动 → 目标音量按拉力涨（0.10 → 0.68）
      //   停住 → 目标音量归零，130ms 后开始衰减
      //   用指数平滑避免突变产生爆音
      if (SH.Audio){
        var mv = (Date.now() - (S.lastMoveAt || 0)) < 130;
        var targetVol = mv ? (0.10 + 0.58 * pw) : 0;
        S.chargeVol += (targetVol - (S.chargeVol || 0)) * (mv ? 0.45 : 0.20);
        if (S.chargeVol < 0.004) S.chargeVol = 0;
        SH.Audio.setLoopVolume('charge', S.chargeVol);
        SH.Audio.setLoopRate('charge', 0.84 + 0.38 * pw);
      }

      // ⑤ 弹道预览
      if (vlen * PULL_K >= 60){
        var pts = simulate(S.probe.x, S.probe.y, S.pullX*PULL_K, S.pullY*PULL_K, lv.planets, lv.preview, lv.atmo);
        strokeTrail(pts, cc, { width: 2.3 + pw * 0.9, alpha: 0.92, dash: [5, 5], end: true });
      }
    }

    // 探测器
    if (!S.won){
      if (S.atmoDepth > 0 && S.flying){
        var hg = ctx.createRadialGradient(S.probe.x, S.probe.y, 0, S.probe.x, S.probe.y, 34 + S.atmoDepth*26);
        hg.addColorStop(0, 'rgba(255,196,120,' + (0.55 + S.atmoDepth*0.35) + ')');
        hg.addColorStop(1, 'rgba(255,80,20,0)');
        ctx.fillStyle = hg;
        ctx.beginPath(); ctx.arc(S.probe.x, S.probe.y, 34 + S.atmoDepth*26, 0, 7); ctx.fill();
      }
      var sx2 = S.probe.x, sy2 = S.probe.y;
      if (S.aiming){ sx2 = S.probe.x - S.pullX; sy2 = S.probe.y - S.pullY; }
      else if (S.releasing && S.relPos){ sx2 = S.relPos.x; sy2 = S.relPos.y; }
      var pang = S.flying ? Math.atan2(S.probe.vy, S.probe.vx)
               : (S.aiming ? Math.atan2(S.pullY, S.pullX) : 0);
      drawShip(sx2, sy2, pang);
    }

    // 粒子
    for (var r = 0; r < S.particles.length; r++){
      var pt = S.particles[r];
      ctx.globalAlpha = Math.max(0, pt.life);
      ctx.fillStyle = pt.c;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 失败提示
    if (S.failT > 0 && S.failMsg){
      ctx.save();
      ctx.globalAlpha = Math.min(1, S.failT*1.4);
      ctx.textAlign = 'center';
      // 鼓励语（暖色，主视觉）
      var cm = S.cheerMsg || '再来一次';
      ctx.font = '600 19px ' + SH.FONTS.ui;
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.85)';
      ctx.strokeText(cm, W/2, H*0.62);
      ctx.fillStyle = 'rgba(255,226,176,.98)';
      ctx.fillText(cm, W/2, H*0.62);
      // 失败原因（次要信息）
      ctx.font = '500 12px ' + SH.FONTS.ui;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.8)';
      ctx.strokeText(S.failMsg, W/2, H*0.675);
      ctx.fillStyle = 'rgba(150,160,182,.92)';
      ctx.fillText(S.failMsg, W/2, H*0.675);
      // 连续失败后的建议
      if (S.cheerTip){
        ctx.font = '500 11px ' + SH.FONTS.ui;
        ctx.lineWidth = 3;
        ctx.strokeText(S.cheerTip, W/2, H*0.725);
        ctx.fillStyle = 'rgba(216,178,106,.9)';
        ctx.fillText(S.cheerTip, W/2, H*0.725);
      }
      ctx.restore();
    }
  }

  /* ── HUD ── */
  function drawHUD(){
    var sw = A.screenW, sh = A.screenH;
    var lv = cur(), ch = CH_META[lv.ch] || CH_META[0];
    var pad = 22;

    var cols = [
      { k:'LEVEL',  v:(S.li+1) + ' / ' + TOTAL },
      { k:'BEACON', v:S.beaconGot + ' / ' + lv.beacons.length },
      { k:'STARS',  v:starTotal() + ' / ' + (TOTAL*3), gold:true }
    ];

    // 横屏时世界只有 3:2，两侧会留出空白 —— HUD 放进留白里，不遮挡游戏区
    var wide = view.ox > 100;
    if (wide){
      var gx = view.ox;
      UI.spaced('CHAPTER ' + pad2(lv.ch + 1) + '  ·  ' + ch.n, pad, 30,
                { size: 9, color: COL.gold, spacing: 2 });
      UI.text(ch.mission || '', pad, 58, { size: 19, weight: 600, color: COL.ink, font: SH.FONTS.title });
      UI.text(ch.fact, pad, 82, { size: 10.5, color: COL.muted, font: SH.FONTS.ui });

      var rx2 = sw - pad;
      for (var ci2 = 0; ci2 < cols.length; ci2++){
        var yy = 30 + ci2 * 46;
        UI.spaced(cols[ci2].k, rx2, yy, { size: 8.5, color: COL.muted, align: 'right', spacing: 2 });
        UI.text(cols[ci2].v, rx2, yy + 20, { size: 16, weight: 600,
          color: cols[ci2].gold ? COL.gold : COL.ink, font: SH.FONTS.num, align: 'right' });
      }
      // 本关历史最佳
      var best0 = starRec['L' + S.li] || 0;
      UI.spaced('本关最佳', rx2, 30 + cols.length * 46, { size: 8.5, color: COL.muted, align: 'right', spacing: 2 });
      drawMiniStars(best0, rx2, 30 + cols.length * 46 + 18, 7);
    } else {
      UI.scrim(0, 0, sw, 96, false);
      UI.spaced('CHAPTER ' + pad2(lv.ch + 1) + '  ·  ' + ch.n, pad, 26,
                { size: 9.5, color: COL.gold, spacing: 2.2 });
      UI.text(ch.mission || '', pad, 52, { size: 20, weight: 600, color: COL.ink, font: SH.FONTS.title });
      UI.text(ch.fact, pad, 76, { size: 11.5, color: COL.muted, font: SH.FONTS.ui });

      var rx = sw - pad, colGap = 118;
      for (var ci = 0; ci < cols.length; ci++){
        var cxr = rx - (cols.length - 1 - ci) * colGap;
        UI.spaced(cols[ci].k, cxr, 24, { size: 8.5, color: COL.muted, align: 'right', spacing: 2 });
        UI.text(cols[ci].v, cxr, 47, { size: 17, weight: 600,
          color: cols[ci].gold ? COL.gold : COL.ink, font: SH.FONTS.num, align: 'right' });
      }
      drawMiniStars(starRec['L' + S.li] || 0, rx - (cols.length - 1) * colGap, 64, 6);
    }

    // 底部按钮：蓄力/飞行时淡出，避免遮挡弹道和下方信标
    var hideP = (S.aiming || S.flying) ? 1 : 0;
    if (S.uiHide == null) S.uiHide = 0;
    S.uiHide += (hideP - S.uiHide) * 0.22;
    if (S.uiHide < 0.01) S.uiHide = 0;
    else if (S.uiHide > 0.99) S.uiHide = 1;

    if (S.uiHide < 0.96){
      ctx.save();
      ctx.globalAlpha = 1 - S.uiHide;

      UI.scrim(0, sh - 88, sw, 88, true);
      var bw = 96, bh = 42, gap = 10, by = sh - 60;
      var totalW = bw*3 + gap*2;
      var bx0 = (sw - totalW) / 2;
      if (UI.button('hint', bx0, by, bw, bh, '提示 ×' + (S.hints || 0),
                    { size: 13, border:'rgba(216,178,106,.35)' })) useHint();
      if (UI.button('retry', bx0 + bw + gap, by, bw, bh, '重试', { size: 13 })) resetShot();
      if (UI.button('home',  bx0 + (bw + gap)*2, by, bw, bh, '主页', { size: 13, color:'#9aa3b4' })){
        S.aiming = false; S.flying = false; S.trail = [];
        S.screen = 'title';
      }

      ctx.restore();
    }

  }

  function showHint(){
    var lv = cur(), sol = lv.solution;
    // 直接画出那条「已验证可行弹道」，比只给方向有用得多
    S.hintPath = simulate(lv.start.x, lv.start.y, sol.vx, sol.vy, lv.planets, 4.5, lv.atmo);
    S.hintUntil = Date.now() + 3200;
    if (SH.Audio) SH.Audio.play('hint');
    UI.toast('建议弹道');
  }
  function useHint(){
    if (S.hints > 0){ S.hints--; showHint(); return; }
    // 次数用完 → 看广告补 3 次
    A.rewardedAd('adunit-hint',
      function(){ S.hints += 3; showHint(); UI.toast('获得 3 次提示'); },
      function(){ S.hints += 1; showHint(); UI.toast('广告暂不可用 · 赠送 1 次'); });
  }

  /* 「重试」= 干净重开本关：发射次数也要清零，否则"一发命中"的星永远拿不到 */
  function resetShot(){
    if (SH.Audio) SH.Audio.stopAllLoops();
    var lv = cur();
    S.probe = { x: lv.start.x, y: lv.start.y, vx:0, vy:0 };
    S.flying = false; S.aiming = false; S.releasing = false; S.won = false;
    S.trail = []; S.deadT = 0; S.flightT = 0;
    S.failMsg = ''; S.failT = 0; S.atmoDepth = 0; S.timeScale = 1;
    S.particles = []; S.pops = [];
    S.tries = 0;                       // ← 关键：重试重置发射次数
    S.hints = 3; S.hintPath = null; S.hintUntil = 0;
    S.beaconGot = 0;
    for (var i = 0; i < lv.beacons.length; i++) lv.beacons[i].got = false;
  }

  function countCompleted(){
    var n = 0;
    for (var k in starRec) if (k.charAt(0) === 'L' && (starRec[k] || 0) > 0) n++;
    return n;
  }
  /* 章节解锁：第 0 章永远开放，其余要求"上一章全部 3 星" */
  function chapterFullStars(ch){
    for (var j = 0; j < LPC; j++){
      if ((starRec['L' + (ch * LPC + j)] || 0) < 3) return false;
    }
    return true;
  }
  function chapterUnlocked(ch){
    if (ch <= 0) return true;
    return chapterFullStars(ch - 1);
  }
  function levelUnlocked(idx){
    return chapterUnlocked(Math.floor(idx / LPC));
  }
  /* 玩家能到达的最高关卡（用于"继续"按钮和存档修正） */
  function highestUnlocked(){
    for (var i = TOTAL - 1; i >= 0; i--) if (levelUnlocked(i)) return i;
    return 0;
  }

  /* 开局入口：所有"开始/继续/点屏幕"都走这里，避免各处重复判断 */
  function startGame(){
    var hasProg = save.last > 0 || countCompleted() > 0;
    var target = hasProg ? save.last : 0;
    if (!levelUnlocked(target)) target = highestUnlocked();
    loadLevel(target);
  }

  function chapterStars(i){
    var t = 0;
    for (var j = 0; j < LPC; j++) t += starRec['L' + (i*LPC + j)] || 0;
    return t;
  }

  /* ── 章节选择 ── */
  /* ── 章节结算 ──
     打完一章最后一关后出现：本章星数汇总 + 解锁状态。 */
  /* ── 天体百科数据 ── */
  var BODY_INFO = {
    moon:    { type:'天然卫星', r:'3,474 km',  d:'距地球 38.4 万 km', t:'−173 ~ 127 ℃', g:'0.165 g', orbit:'27.3 天',
               txt:'潮汐锁定让它永远同一面朝向地球。它把地球的自转轴稳住了，没有月球，地球的气候会剧烈摆动。' },
    mercury: { type:'岩质行星', r:'4,879 km',  d:'距太阳 0.39 AU',    t:'−173 ~ 427 ℃', g:'0.378 g', orbit:'88 天',
               txt:'离太阳最近，却不是因为热度最高。它几乎没有大气，白天烤、晚上冻，昼夜温差超过 600 度。' },
    venus:   { type:'岩质行星', r:'12,104 km', d:'距太阳 0.72 AU',    t:'约 464 ℃',      g:'0.907 g', orbit:'225 天',
               txt:'温室效应失控的样本。96% 的二氧化碳大气把热量锁死，表面比水星还热，探测器最长只活了 127 分钟。' },
    mars:    { type:'岩质行星', r:'6,779 km',  d:'距太阳 1.52 AU',    t:'−140 ~ 20 ℃',   g:'0.379 g', orbit:'687 天',
               txt:'有太阳系最高的火山（奥林帕斯山 22 km）和最长的峡谷。地下存在水冰，是下一个落脚点。' },
    jupiter: { type:'气态巨行星', r:'139,820 km', d:'距太阳 5.20 AU', t:'云顶 −145 ℃',   g:'2.528 g', orbit:'11.9 年',
               txt:'质量是其余七颗行星总和的 2.5 倍。大红斑是一场刮了几百年的风暴，能装下整个地球。' },
    saturn:  { type:'气态巨行星', r:'116,460 km', d:'距太阳 9.58 AU', t:'云顶 −178 ℃',   g:'1.065 g', orbit:'29.5 年',
               txt:'平均密度比水还低——如果有足够大的水池，它能浮起来。环主要由冰块组成，厚度只有十米左右。' },
    uranus:  { type:'冰巨星',    r:'50,724 km',  d:'距太阳 19.2 AU', t:'云顶 −224 ℃',   g:'0.886 g', orbit:'84 年',
               txt:'自转轴倾斜 98 度，几乎"躺着"绕太阳滚。可能是一次远古撞击把它撞翻的。' },
    neptune: { type:'冰巨星',    r:'49,244 km',  d:'距太阳 30.1 AU', t:'云顶 −214 ℃',   g:'1.14 g',  orbit:'165 年',
               txt:'风速可达 2,100 km/h，是太阳系最狂暴的大气。它是先被数学算出来、再被望远镜找到的行星。' },
    home:    { type:'宜居行星',  r:'12,742 km',  d:'距太阳 1 AU',    t:'−89 ~ 58 ℃',    g:'1 g',     orbit:'365.25 天',
               txt:'目前已知唯一存在生命的星球。液态水、磁场、大气层和一颗大卫星，缺一不可。' },
    sun:     { type:'G 型主序星', r:'1,392,700 km', d:'距地球 1.496 亿 km', t:'表面 5,500 ℃', g:'27.9 g', orbit:'—',
               txt:'每秒把 400 万吨物质转化成能量。它已经烧了 46 亿年，还能再烧 50 亿年。' },
    star_blue:{ type:'蓝巨星',   r:'太阳的 5~10 倍', d:'—', t:'表面 20,000~40,000 ℃', g:'—', orbit:'—',
               txt:'质量大、温度高、亮度惊人，但燃料烧得极快——寿命只有几百万年，是太阳的千分之一。' },
    star_red:{ type:'红巨星',    r:'可达太阳的 100 倍', d:'—', t:'表面 3,000~4,000 ℃', g:'—', orbit:'—',
               txt:'恒星晚年的形态。太阳在 50 亿年后也会膨胀成红巨星，半径足以吞掉水星、金星和地球的轨道。' }
  };

  /* 打开天体详情：from 记录返回去向（'codex' 或 'play'） */
  function openBodyDetail(kind, from){
    S.bodyKind = kind;
    S.detailBack = from || 'codex';
    S.screen = 'bodyDetail';
  }

  /* ── 天体详情页 ── */
  function drawBodyDetail(){
    var sw = A.screenW, sh = A.screenH;
    var kind = S.bodyKind || 'moon';
    var info = BODY_INFO[kind] || BODY_INFO.moon;
    var nm = (SH.BODY_DEFS[kind] || {}).nm || kind;

    var bg = ctx.createRadialGradient(sw*.5, sh*.35, 40, sw*.5, sh*.5, sw*.75);
    bg.addColorStop(0, '#0e1836'); bg.addColorStop(.5, '#060a18'); bg.addColorStop(1, '#020309');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, sw, sh);

    if (UI.button('bdBack', 20, 16, 78, 32, '← 返回', { size: 12 })){
      S.screen = (S.detailBack === 'play') ? 'play' : 'codex';
    }

    // 左：大天体（缓慢呼吸）
    var pulse = 1 + Math.sin(Date.now() / 900) * 0.012;
    var cx = Math.min(sw * 0.27, 230), cy = sh * 0.54;
    var R = Math.min(sh * 0.30, 108) * pulse;

    var glow = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 2.2);
    glow.addColorStop(0, 'rgba(120,200,255,.16)');
    glow.addColorStop(1, 'rgba(120,200,255,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, R * 2.2, 0, 7); ctx.fill();
    SH.drawBody(ctx, SH.bodySprite(kind), cx, cy, R);

    // 右：信息面板
    var px = sw * 0.50, pw = sw - px - 40;
    UI.spaced('CELESTIAL BODY', px, 44, { size: 8.5, color: COL.gold, spacing: 2.6 });
    UI.text(nm, px, 78, { size: 30, weight: 600, font: SH.FONTS.title, color: COL.ink });
    UI.text(info.type, px, 102, { size: 12, color: COL.cyan, font: SH.FONTS.ui });

    // 数据行（两列）
    var rows = [
      ['直径', info.r], ['距离', info.d],
      ['温度', info.t], ['表面重力', info.g],
      ['公转周期', info.orbit]
    ];
    var ry = 130;
    for (var i = 0; i < rows.length; i++){
      var col = i % 2, row = Math.floor(i / 2);
      var rx = px + col * (pw / 2);
      var yy = ry + row * 30;
      UI.text(rows[i][0], rx, yy, { size: 9.5, color: COL.muted, font: SH.FONTS.num });
      UI.text(rows[i][1], rx, yy + 14, { size: 12.5, color: COL.ink, font: SH.FONTS.num });
    }

    // 科普正文（自动换行）
    var txtY = ry + 3 * 30 + 14;
    ctx.save();
    ctx.font = '12px ' + SH.FONTS.ui;
    ctx.fillStyle = '#9fb0c8';
    ctx.textAlign = 'left';
    var line = '', yy2 = txtY;
    var maxW = pw - 6;
    for (var ci = 0; ci < info.txt.length; ci++){
      var tst = line + info.txt[ci];
      if (ctx.measureText(tst).width > maxW && line.length){
        ctx.fillText(line, px, yy2);
        yy2 += 20; line = info.txt[ci];
        if (yy2 > sh - 26) break;
      } else line = tst;
    }
    if (line && yy2 <= sh - 26) ctx.fillText(line, px, yy2);
    ctx.restore();
  }

  /* ── 关卡选择（章内） ── */
  function drawLevelSelect(){
    var sw = A.screenW, sh = A.screenH;
    var ch = S.lvCh || 0;
    var meta = CH_META[ch] || CH_META[0];
    var got = chapterStars(ch), total = LPC * 3;

    var bg = ctx.createRadialGradient(sw*.5, sh*.3, 40, sw*.5, sh*.5, sw*.75);
    bg.addColorStop(0, '#0e1836'); bg.addColorStop(.5, '#060a18'); bg.addColorStop(1, '#020309');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, sw, sh);

    if (UI.button('lvBack', 20, 16, 78, 32, '← 返回', { size: 12 })){
      S.screen = 'chapters';
    }

    UI.spaced('CHAPTER ' + pad2(ch+1), sw/2, 30,
      { size: 9, color: COL.gold, align: 'center', spacing: 3 });
    UI.text(meta.n, sw/2, 58, { size: 22, weight: 600, align: 'center', font: SH.FONTS.title });
    UI.text(got + ' / ' + total + ' ★' + (chapterFullStars(ch) ? ' · 已全满' : ''),
      sw/2, 78, { size: 11, align: 'center',
        color: chapterFullStars(ch) ? COL.gold : COL.muted, font: SH.FONTS.num });

    // 6 张关卡卡：一行排开
    var n = LPC, gap = 14;
    var cw = Math.min(118, (sw - 100 - gap*(n-1)) / n);
    var chh = 132;
    var x0 = (sw - (cw*n + gap*(n-1))) / 2;
    var y0 = 104;
    for (var i = 0; i < n; i++){
      var li = ch*LPC + i;
      var st = starRec['L' + li] || 0;
      // 章内全部可选 —— 卡关时可以跳过，直接打指定的关
      var open = true;
      var cx = x0 + i*(cw+gap), cy = y0;

      ctx.save();
      UI.roundRect(cx, cy, cw, chh, 7);
      ctx.fillStyle = open ? 'rgba(22,29,58,.9)' : 'rgba(11,14,26,.7)';
      ctx.fill();
      ctx.strokeStyle = st >= 3 ? 'rgba(216,178,106,.5)'
                      : open ? 'rgba(255,255,255,.12)' : 'rgba(255,255,255,.05)';
      ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();

      ctx.save();
      if (!open) ctx.globalAlpha = 0.35;
      UI.text('第 ' + (i+1) + ' 关', cx + cw/2, cy + 34,
        { size: 13, weight: 600, align: 'center', color: COL.ink, font: SH.FONTS.ui });
      UI.stars(st, cx + cw/2, cy + 70, 17);
      UI.text(st > 0 ? (st + ' / 3') : '未通关', cx + cw/2, cy + 106,
        { size: 10, align: 'center', font: SH.FONTS.num,
          color: st >= 3 ? COL.gold : (st > 0 ? COL.muted : '#4a5165') });
      ctx.restore();

      if (open && UI.hitArea('lv' + i, cx, cy, cw, chh)){
        loadLevel(li);
        return;
      }
    }
  }

  function drawChapterDone(){
    var sw = A.screenW, sh = A.screenH;
    var ch = (S.chDoneCh == null) ? Math.floor(S.li / LPC) : S.chDoneCh;
    var meta = CH_META[ch] || CH_META[0];
    var got = chapterStars(ch), full = chapterFullStars(ch);
    var total = LPC * 3;
    var nextCh = ch + 1;
    var hasNext = nextCh < NCH;
    var nextOK = hasNext && chapterUnlocked(nextCh);

    var bg = ctx.createRadialGradient(sw*.5, sh*.3, 40, sw*.5, sh*.5, sw*.75);
    bg.addColorStop(0, '#101a3e'); bg.addColorStop(.45, '#070c1e'); bg.addColorStop(1, '#020309');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, sw, sh);

    UI.spaced('CHAPTER ' + pad2(ch+1) + ' COMPLETE', sw/2, 40,
      { size: 9.5, color: COL.gold, align: 'center', spacing: 3.2 });
    UI.text(meta.n, sw/2, 76, { size: 30, weight: 600, align: 'center', font: SH.FONTS.title });

    // 六个关卡的星数
    var n = LPC, gap = 12;
    var cw = Math.min(96, (sw - 120 - gap*(n-1)) / n);
    var x0 = (sw - (cw*n + gap*(n-1))) / 2;
    var cy0 = 132;
    for (var i = 0; i < n; i++){
      var li = ch*LPC + i;
      var st = starRec['L' + li] || 0;
      var cx = x0 + i*(cw+gap) + cw/2;
      ctx.save();
      UI.roundRect(cx - cw/2, cy0 - 22, cw, 62, 5);
      ctx.fillStyle = st > 0 ? 'rgba(24,32,58,.85)' : 'rgba(12,15,28,.6)';
      ctx.fill();
      ctx.strokeStyle = st >= 3 ? 'rgba(216,178,106,.45)' : 'rgba(255,255,255,.07)';
      ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
      UI.text('第 ' + (i+1) + ' 关', cx, cy0 - 6, { size: 9.5, color: COL.muted,
        align: 'center', font: SH.FONTS.num });
      UI.stars(st, cx, cy0 + 18, 13);
    }

    // 总数
    UI.text(got + ' / ' + total, sw/2, 218,
      { size: 26, weight: 600, align: 'center', font: SH.FONTS.num,
        color: full ? COL.gold : COL.ink });
    UI.text(full ? '本章 ★★★ 全满' : ('还需 ' + (total - got) + ' 星达成全三星'),
      sw/2, 242, { size: 11, align: 'center', color: full ? COL.gold : COL.muted });

    // 解锁提示
    var tip = !hasNext ? '全部章节完成'
            : nextOK ? ('第 ' + (nextCh+1) + ' 章「' + (CH_META[nextCh]||{}).n + '」已解锁')
            : ('第 ' + (nextCh+1) + ' 章尚未解锁 · 还差 ' + (total - got) + ' 星');
    UI.text(tip, sw/2, 268,
      { size: 12, align: 'center', color: nextOK || !hasNext ? COL.cyan : '#8a7a5a' });

    // 按钮
    var bw = 118, bh = 40, by = sh - 62;
    var bx = sw/2 - (bw*2 + 12)/2;
    if (hasNext && nextOK){
      if (UI.button('cdNext', bx, by, bw, bh, '下一章', { primary: true, size: 14 })){
        S.chDoneCh = null; loadLevel(nextCh*LPC);
      }
      if (UI.button('cdBack', bx + bw + 12, by, bw, bh, '章节选择', { size: 13 })){
        S.chDoneCh = null; S.screen = 'chapters';
      }
    } else {
      if (UI.button('cdRetry', bx, by, bw, bh, '回本章重打', { primary: true, size: 13 })){
        S.chDoneCh = null; loadLevel(ch*LPC);
      }
      if (UI.button('cdBack', bx + bw + 12, by, bw, bh, '章节选择', { size: 13 })){
        S.chDoneCh = null; S.screen = 'chapters';
      }
    }
  }

  function drawChapters(){
    var sw = A.screenW, sh = A.screenH;
    var bg = ctx.createRadialGradient(sw*.5, sh*.28, 40, sw*.5, sh*.5, sw*.72);
    bg.addColorStop(0, '#101a3e'); bg.addColorStop(.45, '#070c1e'); bg.addColorStop(1, '#020309');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, sw, sh);

    UI.spaced('SELECT CHAPTER', sw/2, 26, { size: 9, color: COL.gold, align: 'center', spacing: 3.4 });
    UI.text('章节选择', sw/2, 54, { size: 21, weight: 600, align: 'center', font: SH.FONTS.title });
    UI.text('每章全部 ★★★ 才解锁下一章 · 已完成 ' + countCompleted() + '/' + TOTAL + ' 关', sw/2, 74,
      { size: 10.5, color: COL.muted, align: 'center', font: SH.FONTS.num });

    var margin = Math.max(24, (sw - 760) / 2), gap = 14, top = 92, bottom = 74;
    var cols = NCH > 8 ? 6 : 4;
    var rows = Math.ceil(NCH / cols);
    var cardW = (sw - margin*2 - gap*(cols-1)) / cols;
    var cardH = (sh - top - bottom - gap*(rows-1)) / rows;
    var done = countCompleted();

    for (var i = 0; i < NCH; i++){
      var rr = Math.floor(i / cols), cc = i % cols;
      // 末行不满时居中，避免右侧留一大块空白
      var inRow = Math.min(cols, NCH - rr*cols);
      var rowOff = (cols - inRow) * (cardW + gap) / 2;
      var x = margin + rowOff + cc*(cardW + gap), y = top + rr*(cardH + gap);
      var unlocked = chapterUnlocked(i);
      var got = chapterStars(i);
      var meta = CH_META[i] || CH_META[0];
      var kinds = CH_BODIES[i] || CH_BODIES[0];

      ctx.save();
      UI.roundRect(x, y, cardW, cardH, 6);
      ctx.fillStyle = unlocked ? 'rgba(22,29,58,.92)' : 'rgba(11,14,26,.78)';
      ctx.fill();
      ctx.strokeStyle = unlocked ? 'rgba(216,178,106,.30)' : 'rgba(255,255,255,.055)';
      ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();

      var R = Math.min(cardH * 0.24, 20);
      ctx.save();
      if (!unlocked) ctx.globalAlpha = 0.22;
      SH.drawBody(ctx, SH.bodySprite(kinds[0]), x + cardW/2, y + R + 14, R);
      ctx.restore();

      UI.text(meta.n, x + cardW/2, y + cardH - 28,
        { size: 12.5, weight: 600, align: 'center', font: SH.FONTS.ui,
          color: unlocked ? COL.ink : '#464d5e' });
      var prevGot = i > 0 ? chapterStars(i-1) : 0;
      var prevFull = (i > 0) ? chapterFullStars(i-1) : true;
      var subTxt = unlocked
        ? (got + ' / ' + (LPC*3) + (chapterFullStars(i) ? ' ★★★' : ' ★'))
        : ('还差 ' + ((LPC*3) - prevGot) + ' 星解锁');
      UI.text(subTxt, x + cardW/2, y + cardH - 12,
        { size: 9.5, align: 'center', font: SH.FONTS.num,
          color: unlocked ? COL.gold : '#3b4252' });

      if (unlocked){
        if (UI.hitArea('ch' + i, x, y, cardW, cardH)){ S.lvCh = i; S.screen = 'levels'; return; }
      }
    }

    var bw = 116, bh = 36;
    if (UI.button('back', sw/2 - bw/2, sh - bh - 18, bw, bh, '返回', { size: 13 })) S.screen = 'title';
  }

  /* ── 失败鼓励语 ──
     失败时不只是一句"任务失败"，先给一句安慰，再给事实。
     连续失败 3 次后额外提示可以用「提示」。 */
  var CHEERS = {
    burn:  ['大气层很凶，慢一点进', '烧掉的是外壳，不是你的判断', '再稳一点，它能穿过去'],
    crash: ['把它当一次测距', '探测器没了，经验还在', '角度差一点，再来一次'],
    lost:  ['方向没错，力度再调调', '失联不代表走错，只是还没到', '就差一点点'],
    off:   ['拉得太远了，收一点', '路线跑偏了，重瞄一次', '手滑了，再来']
  };
  /* ── 成功语 ──
     按表现分四档：一发命中 / 三星 / 两星 / 勉强到达 */
  var PRAISE = {
    first:   ['一发命中！', '第一次就成了', '天赋异禀'],
    perfect: ['教科书级弹道', '一颗不多，一颗不少', '这条路线值得画进星图'],
    good:    ['漂亮', '稳得很', '这条路走得漂亮'],
    ok:      ['到了就行', '绕了点，但到了', '抵达优先']
  };
  var _lastPraise = '';
  function pickPraise(){
    var key;
    if (S.tries === 1) key = 'first';
    else if (S.winStars >= 3) key = 'perfect';
    else if (S.winStars === 2) key = 'good';
    else key = 'ok';
    var arr = PRAISE[key];
    var i = Math.floor(Math.random() * arr.length);
    var msg = arr[i];
    if (msg === _lastPraise && arr.length > 1) msg = arr[(i + 1) % arr.length];
    _lastPraise = msg;
    S.praiseMsg = msg;
  }

  var _lastCheer = '';
  function cheer(kind){
    S.failCount = (S.failCount || 0) + 1;
    var arr = CHEERS[kind] || CHEERS.crash;
    var i = Math.floor(Math.random() * arr.length);
    var msg = arr[i];
    if (msg === _lastCheer && arr.length > 1) msg = arr[(i + 1) % arr.length];
    _lastCheer = msg;
    S.cheerMsg = msg;
    S.cheerTip = (S.failCount >= 3) ? '看不清方向？点「提示」看看可行弹道' : '';
  }

  /* 迷你星级：右对齐画在 (x, y) 处，size 为单颗半径 */
  function drawMiniStars(n, x, y, size){
    if (!n) {
      UI.text('—', x, y, { size: 9, color: 'rgba(160,170,190,.55)',
        align: 'right', baseline: 'middle', font: SH.FONTS.num });
      return;
    }
    ctx.save();
    ctx.font = (size * 2) + 'px ' + SH.FONTS.title;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var step = size * 2.3;
    for (var i = 0; i < 3; i++){
      ctx.fillStyle = i < n ? COL.gold : 'rgba(216,178,106,.20)';
      ctx.fillText('★', x - (2 - i) * step, y);
    }
    ctx.restore();
  }

  /* 音效图标：手绘矢量，不用 emoji（不同系统/基础库渲染差异大） */
  function drawSoundIcon(cx, cy, on){
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = on ? COL.ink : COL.muted;
    ctx.beginPath();
    ctx.moveTo(-7, -3); ctx.lineTo(-3, -3); ctx.lineTo(2, -7);
    ctx.lineTo(2, 7); ctx.lineTo(-3, 3); ctx.lineTo(-7, 3);
    ctx.closePath(); ctx.fill();
    if (on){
      ctx.strokeStyle = COL.ink; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.arc(3, 0, 4.5, -0.95, 0.95); ctx.stroke();
      ctx.beginPath(); ctx.arc(3, 0, 8, -0.95, 0.95); ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(226,120,100,.95)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(6, -5); ctx.lineTo(12, 5);
      ctx.moveTo(12, -5); ctx.lineTo(6, 5); ctx.stroke();
    }
    ctx.restore();
  }

  /* ── 新手引导 ──
     只在第 1 关、且没完成过时出现。跟随操作状态给三步提示。 */
  function drawTutorial(){
    if (save.tutDone || S.li !== 0 || S.screen !== 'play') return;
    var sw = A.screenW, sh = A.screenH;
    var step;
    if (S.flying)          step = 2;   // 已发射
    else if (S.aiming)     step = 1;   // 正在拉
    else                   step = 0;   // 还没开始
    if (step === 2 && !S.flying) return;

    var txt = ['按住飞船，向后拖', '松手发射，靠行星的引力转弯', '看轨迹，收集信标'][step];
    var sub = ['拖得越远，飞得越快', '蓝色信标能给额外星星', ''][step];

    // 底部长条提示
    var bw = Math.min(sw - 80, 420), bh = 54;
    var bx = (sw - bw)/2, by = sh - 150;
    ctx.save();
    ctx.globalAlpha = 0.92;
    UI.panel(bx, by, bw, bh, { r: 8 });
    ctx.globalAlpha = 1;
    UI.text(txt, sw/2, by + 24, { size: 14, weight: 600, align: 'center',
      color: COL.ink, font: SH.FONTS.ui });
    if (sub) UI.text(sub, sw/2, by + 42, { size: 10.5, align: 'center',
      color: COL.muted, font: SH.FONTS.ui });
    ctx.restore();

    // 第 0 步：在飞船下方画一个向下拖动的指示箭头
    if (step === 0){
      var sx = view.ox + S.probe.x * view.s;
      var sy = view.oy + S.probe.y * view.s;
      var pulse = 0.55 + 0.45 * Math.sin(Date.now() / 420);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = 'rgba(240,214,160,.95)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      var yy = sy + 30;
      ctx.beginPath(); ctx.moveTo(sx, yy); ctx.lineTo(sx, yy + 26); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sx - 6, yy + 20); ctx.lineTo(sx, yy + 29); ctx.lineTo(sx + 6, yy + 20);
      ctx.stroke();
      ctx.restore();
    }

    // 完成标记：第一次成功发射后就不再显示
    if (S.tries > 0 && !S.flying){ save.tutDone = true; persist(); }
  }

  /* ── 各界面 ── */
  function drawTitle(){
    var sw = A.screenW, sh = A.screenH;
    var bg = ctx.createRadialGradient(sw*.5, sh*.32, 40, sw*.5, sh*.5, sw*.7);
    bg.addColorStop(0, '#101a3e'); bg.addColorStop(.45, '#070c1e'); bg.addColorStop(1, '#020309');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, sw, sh);

    // ── 底部锚定布局：按钮永远在屏幕内，不会被挤出可视区 ──
    var bw = Math.min(sw - 140, 320);
    var bh = 58;
    var codexH = 44;
    var codexY = sh - 40 - codexH;
    var startY = codexY - 14 - bh;
    var starY  = codexY + codexH + 26;

    var cx = sw / 2;

    // ── 文字块锚定在按钮上方，从下往上推 ──
    // 字号变大后如果还按"星球往下推"排，副标题会压到按钮上。
    var subY   = startY - 22;      // 副标题基线
    var titleY = subY - 36;        // 主标题基线
    var eyeY   = titleY - 40;      // 小标基线
    // 星球必须完整落在「小标上方」这块空间里：cy - R >= 12
    //   cy = eyeY - 26 - R  →  eyeY - 26 - 2R >= 12  →  R <= (eyeY - 38) / 2
    var R = Math.max(18, Math.min(sw * 0.11, (eyeY - 38) / 2));
    var cy = eyeY - 26 - R;

    var sp = SH.bodySprite('home');
    var glow = ctx.createRadialGradient(cx, cy, R*.8, cx, cy, R*2.4);
    glow.addColorStop(0, 'rgba(120,230,255,.22)');
    glow.addColorStop(1, 'rgba(120,230,255,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, R*2.4, 0, 7); ctx.fill();
    SH.drawBody(ctx, sp, cx, cy, R);

    UI.spaced('STAR HOME', cx, eyeY, { size: 10, color: COL.gold, align: 'center', spacing: 4.5 });
    UI.text('星轨 · 新家园', cx, titleY, { size: 32, weight: 600, align: 'center',
      font: SH.FONTS.title, color: COL.ink });
    UI.text('用引力弹弓穿越太阳系，为人类找到新的家园', cx, subY,
      { size: 12, align: 'center', color: COL.muted, font: SH.FONTS.ui });

    // 大按钮
    S.titleZoneY = startY - 40;                       // 这条线以下点哪都能开始
    S.codexRect = { x: cx - bw/2, y: codexY, w: bw, h: codexH };
    // 登记标题页所有可点区域，供"点任意位置开始"的兜底排除
    S.titleBtns = [
      { x: cx - bw/2, y: startY, w: bw, h: bh },
      { x: cx - bw/2, y: codexY, w: bw, h: codexH },
      { x: sw - 96, y: 16, w: 80, h: 32 }
    ];

    // 有进度就显示"继续"，否则从第 1 关开始
    var hasProg = save.last > 0 || countCompleted() > 0;
    var startLabel = hasProg ? ('继续任务 · 第 ' + (save.last + 1) + ' 关') : '开始任务';
    if (UI.button('start', cx - bw/2, startY, bw, bh, startLabel, { primary: true, size: 16 })){
      startGame(); return;
    }
    var hw = (bw - 10) / 2;
    if (UI.button('chapters', cx - bw/2, codexY, hw, codexH, '章节选择', { size: 13 })){
      S.screen = 'chapters'; return;
    }
    if (UI.button('codex', cx - bw/2 + hw + 10, codexY, hw, codexH, '天体图鉴', { size: 13 })){
      S.screen = 'codex'; return;
    }
    UI.text('已获得 ' + starTotal() + ' / ' + (TOTAL*3) + ' 星', cx, starY,
      { size: 11, color: COL.muted, align: 'center', font: SH.FONTS.num });

    // 右上角：音效开关（自绘图标，不用 emoji）
    var mbX = sw - 96, mbY = 16, mbW = 80, mbH = 32;
    ctx.save();
    UI.roundRect(mbX, mbY, mbW, mbH, 4);
    ctx.fillStyle = UI._downId === 'mute' ? 'rgba(255,255,255,.10)' : 'rgba(255,255,255,.045)';
    ctx.fill();
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
    drawSoundIcon(mbX + 20, mbY + mbH/2, !save.muted);
    UI.text(save.muted ? '关' : '开', mbX + 52, mbY + mbH/2 + 1,
      { size: 12, align: 'center', baseline: 'middle', color: COL.ink });
    if (UI.hitArea('mute', mbX, mbY, mbW, mbH)){
      save.muted = !save.muted;
      if (SH.Audio) SH.Audio.setMuted(save.muted);
      persist();
      if (!save.muted && SH.Audio) SH.Audio.play('tap');
    }

    // 兜底：标题页点屏幕任何非按钮区域也能开始（防止坐标/命中异常导致完全进不去）
    if (UI._tapX != null &&
        (UI._tapAt || 0) > (S._screenAt || 0) &&     // 必须是进入标题页之后的点击
        !hitAnyTitleBtn(UI._tapX, UI._tapY)){
      UI._tapX = null;
      startGame();
    }
  }

  function drawWin(){
    drawWorld();
    var sw = A.screenW, sh = A.screenH, lv = cur(), ch = CH_META[lv.ch] || CH_META[0];
    ctx.fillStyle = 'rgba(2,3,9,.82)';
    ctx.fillRect(0, 0, sw, sh);

    var pw = Math.min(440, sw - 60), ph = 322;
    var px = (sw - pw)/2, py = (sh - ph)/2;
    UI.panel(px, py, pw, ph);

    UI.spaced('TRAJECTORY LOCKED', sw/2, py + 34, { size: 9.5, color: COL.gold, align: 'center', spacing: 3 });
    UI.text(S.li === TOTAL-1 ? '全部任务完成' : ch.mission, sw/2, py + 70,
      { size: 25, weight: 600, align: 'center', font: SH.FONTS.title });
    UI.text(S.praiseMsg || '', sw/2, py + 98,
      { size: 15, weight: 600, color: COL.gold, align: 'center', font: SH.FONTS.ui });
    // 三颗星依次弹入
    var el = (Date.now() - (S.winAt || 0)) / 1000;
    for (var si = 0; si < 3; si++){
      var st0 = 0.10 + si * 0.13;                 // 依次延迟
      var tt = (el - st0) / 0.26;
      if (tt <= 0) continue;
      tt = Math.min(1, tt);
      // 过冲回弹：0 → 1.35 → 1.0
      var sc = tt < 0.62 ? (tt / 0.62) * 1.35 : 1.35 - (tt - 0.62) / 0.38 * 0.35;
      var baseX = sw/2 + (si - 1) * 34.5;
      ctx.save();
      ctx.translate(baseX, py + 132);
      ctx.scale(sc, sc);
      ctx.font = '30px ' + SH.FONTS.title;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var lit = si < S.winStars;
      ctx.fillStyle = lit ? COL.gold : 'rgba(216,178,106,.16)';
      ctx.fillText('★', 0, 0);
      // 刚亮起的一瞬间加白色高光
      if (lit && tt < 0.55){
        ctx.globalAlpha = 1 - tt / 0.55;
        ctx.fillStyle = '#fff8e0';
        ctx.fillText('★', 0, 0);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }
    UI.text(S.beaconGot + ' / ' + lv.beacons.length + ' 信标 · 第 ' + (S.li+1) + ' 站', sw/2, py + 170,
      { size: 12, color: COL.muted, align: 'center' });
    UI.text(ch.fact, sw/2, py + 200, { size: 11.5, color: '#9aa3b4', align: 'center' });
    var _firstClear = (S.tries === 1);
    var _prevBest = S.prevBest || 0;
    if (S.winStars > _prevBest){
      UI.text(_prevBest > 0 ? ('新纪录！上次 ' + _prevBest + ' ★') : '首次通关',
        sw/2, py + 220, { size: 11, color: COL.cyan, align: 'center', font: SH.FONTS.num });
    } else {
      UI.text('本关最佳 ' + _prevBest + ' ★',
        sw/2, py + 220, { size: 10.5, color: COL.muted, align: 'center', font: SH.FONTS.num });
    }
    if (_firstClear){
      UI.text('首发命中 · 额外 +1 ★', sw/2, py + 238,
        { size: 10.5, color: COL.cyan, align: 'center', font: SH.FONTS.num });
    }

    var bw = 150, bh = 46, by = py + ph - 68;
    var isChEnd = (S.li % LPC) === (LPC - 1);
    var nextLabel = (S.li === TOTAL-1) ? '再来一次' : (isChEnd ? '章节结算' : '下一关');
    if (UI.button('next', sw/2 - bw - 6, by, bw, bh, nextLabel, { primary: true })){
      if (isChEnd && S.li !== TOTAL-1){
        S.chDoneCh = Math.floor(S.li / LPC);
        S.screen = 'chapterDone';
      } else {
        loadLevel(S.li + 1);
      }
    }
    if (UI.button('again', sw/2 + 6, by, bw, bh, '重打本关', {})){
      loadLevel(S.li);
    }
  }

  function drawCodex(){
    var sw = A.screenW, sh = A.screenH;
    var bg = ctx.createRadialGradient(sw*.5, sh*.3, 40, sw*.5, sh*.5, sw*.7);
    bg.addColorStop(0, '#0c1430'); bg.addColorStop(.5, '#060a18'); bg.addColorStop(1, '#020309');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, sw, sh);

    // 返回键放左上角，不再压内容
    if (UI.button('back', 20, 16, 78, 32, '← 返回', { size: 12 })) S.screen = 'title';

    UI.spaced('CODEX', sw/2, 28, { size: 9, color: COL.gold, align: 'center', spacing: 3.4 });
    UI.text('天体图鉴', sw/2, 54, { size: 21, weight: 600, align: 'center', font: SH.FONTS.title });

    var kinds = SH.BODY_KINDS, facts = [
      '人类的第一个引力踏板','被太阳烤干的岩石世界','温室效应失控的地狱','下一步的落脚点',
      '质量是其余七颗行星的 2.5 倍','环的平均厚度只有约十米','躺着自转的冰巨星','风速可达 2100 km/h','我们找到的新家',
      '离我们最近的恒星，每秒烧掉 400 万吨物质','表面温度可达 4 万度，寿命只有几百万年','晚年膨胀成红巨星，半径能吞掉整条内行星轨道'
    ];

    // 3×3 自适应：按可用高度算格子，保证 9 个全部落在屏幕内
    var cols = 4, rows = Math.ceil(kinds.length / cols);
    var top = 68, bottom = 30;
    var cellH = (sh - top - bottom) / rows;
    var cellW = Math.min(190, (sw - 60) / cols);
    var x0 = (sw - cellW * cols) / 2;
    var R = Math.max(10, Math.min(cellH * 0.20, 19));

    for (var i = 0; i < kinds.length; i++){
      var cc = i % cols, rr = Math.floor(i / cols);
      var cx = x0 + cc * cellW + cellW/2;
      var ry = top + rr * cellH;
      var cyc = ry + cellH * 0.30;

      SH.drawBody(ctx, SH.bodySprite(kinds[i]), cx, cyc, R);

      UI.text(SH.BODY_DEFS[kinds[i]].nm, cx, ry + cellH * 0.66,
        { size: 12.5, weight: 600, align: 'center', font: SH.FONTS.title,
          color: kinds[i] === 'home' ? COL.cyan : COL.ink });
      UI.text(facts[i], cx, ry + cellH * 0.84,
        { size: 8.5, align: 'center', color: COL.muted, font: SH.FONTS.ui });
      if (UI.hitArea('body' + i, cx - cellW/2, ry, cellW, cellH)){
        openBodyDetail(kinds[i], 'codex');
        return;
      }
    }

    UI.text('行星贴图 © Solar System Scope · CC BY 4.0', sw/2, sh - 8,
      { size: 8, color: 'rgba(120,128,145,.7)', align: 'center', font: SH.FONTS.num });
  }
  /* ── 输入 ── */
  function hitAnyTitleBtn(x, y){
    var bs = S.titleBtns || [];
    for (var i = 0; i < bs.length; i++) if (inRect(bs[i], x, y)) return true;
    return false;
  }
  function inRect(r, x, y){ return r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }

  A.onTouch({
    start: function(sx, sy){
      // 第一次触摸后再启动背景音乐（浏览器自动播放限制）
      if (!S.musicStarted){
        S.musicStarted = true;
        if (SH.Audio) SH.Audio.music(true);
      }
      if (S.screen !== 'play' || S.flying || S.won) return;
      if (UI._downId) return;                    // 点在按钮上，不参与瞄准
      // 屏幕任意位置都能起手 —— 不再要求点中飞船
      var w = toWorld(sx, sy);
      S.dragX = w.x; S.dragY = w.y;
      // 记录手指落点是否在某颗行星上（松手时若没有形成拉弓 → 打开资料）
      S.tapPlanet = -1;
      var lvp = cur().planets;
      for (var pi = 0; pi < lvp.length; pi++){
        if (Math.hypot(w.x - lvp[pi].x, w.y - lvp[pi].y) < lvp[pi].r * 1.45){ S.tapPlanet = pi; break; }
      }
      S.aiming = true; S.pullX = 0; S.pullY = 0;
      S.lastMoveAt = 0;                     // 还没动
      S.chargeVol = 0;
      if (SH.Audio){
        SH.Audio.setLoopVolume('charge', 0);
        SH.Audio.setLoopRate('charge', 0.84);
        SH.Audio.loop('charge', true);
      }
    },
    move: function(sx, sy){
      if (!S.aiming) return;
      S.lastMoveAt = Date.now();            // 只有真正在动才有声音
      // 相对位移：拉多远 = 从起手点移动了多少，和起手位置无关
      var w = toWorld(sx, sy);
      var dx = S.dragX - w.x, dy = S.dragY - w.y;
      var d = Math.hypot(dx, dy);
      if (d > MAX_PULL){ dx = dx/d*MAX_PULL; dy = dy/d*MAX_PULL; }
      S.pullX = dx; S.pullY = dy;
    },
    end: function(sx, sy){
      // 标题页：同步开局。不等下一帧、不查命中注册、不依赖任何 UI 状态。
      if (S.screen === 'title'){
        if (!hitAnyTitleBtn(sx, sy) && (UI._tapAt || 0) > (S._screenAt || 0)){
          S.lastTap = 'sync-start@' + Math.round(sx) + ',' + Math.round(sy);
          startGame();
        }
        return;
      }
      if (!S.aiming) return;
      S.aiming = false;
      if (SH.Audio) SH.Audio.loop('charge', false);
      if (Math.hypot(S.pullX, S.pullY) * PULL_K < 60){
        // 没有形成有效拉弓 —— 如果落点在行星上，打开天体资料
        var bp = S.tapPlanet;
        if (bp != null && bp >= 0){
          var b = S.bodies[bp];
          if (b && b.kind){
            S.tapPlanet = -1;
            S.trail = [];
            openBodyDetail(b.kind, 'play');
          }
        }
        return;
      }
      // 先回弹（皮兜被松开的那一下），回弹结束才真正发射
      S.releasing = true; S.relT = 0;
      S.relFrom = { x: S.probe.x - S.pullX, y: S.probe.y - S.pullY };
      S.relAim  = { x: S.probe.x, y: S.probe.y };
      if (SH.Audio){ SH.Audio.play('launch'); }
      S.pendingFlightSfx = true;
    }
  });

  /* ── 主循环 ──
     两条铁律：
     1) 单帧异常不能杀死循环（否则画面定格、点击全部失效）
     2) 微信里改用 setTimeout 驱动 —— rAF 在小游戏/开发者工具里可能被节流，
        解谜游戏不需要 vsync，16ms 定时器更可预测 */
  var last = 0, fatal = null;
  if (root.__SH_FORCE_TIMER) S.forceTimer = true;
  S.debug = !!root.__SH_DEBUG;   // 需要排查时在 game.js 里打开   // 调试开关：强制定时器驱动

  function renderFrame(){
    UI.beginFrame();

    // 清屏。drawWorld 只填「世界矩形」（0,0,900,600 按比例缩放后），并不会清整屏，
    // 所以从标题页/结算页切到游戏时，未被世界覆盖的区域会残留上一屏的内容。
    // 竖屏尤其明显：世界只占中间一条，上下全是残影。
    ctx.save();
    ctx.setTransform(A.dpr, 0, 0, A.dpr, 0, 0);
    ctx.clearRect(0, 0, A.screenW, A.screenH);
    ctx.restore();

    if (S.screen === 'title') drawTitle();
    else if (S.screen === 'codex') drawCodex();
    else if (S.screen === 'chapters') drawChapters();
    else if (S.screen === 'chapterDone') drawChapterDone();
    else if (S.screen === 'levels') drawLevelSelect();
    else if (S.screen === 'bodyDetail') drawBodyDetail();
    else if (S.screen === 'win') drawWin();
    else {
      ctx.save();
      ctx.translate(view.ox, view.oy);
      ctx.scale(view.s, view.s);
      drawWorld();
      ctx.restore();
      drawHUD();
      drawTutorial();
    }
    UI.drawOverlay();

    // 切屏淡入：黑场 0.18s，避免生硬跳转
    var nowF = Date.now();
    if (S._lastScreen !== S.screen){
      S._lastScreen = S.screen;
      S._fadeAt = nowF;
      S._screenAt = nowF;        // 本界面的进入时刻，用于过滤跨屏残留点击
    }
    var ft = (nowF - (S._fadeAt || 0)) / 180;
    if (ft < 1){
      ctx.save();
      ctx.setTransform(A.dpr, 0, 0, A.dpr, 0, 0);
      ctx.globalAlpha = 1 - ft;
      ctx.fillStyle = '#020309';
      ctx.fillRect(0, 0, A.screenW, A.screenH);
      ctx.restore();
    }

    UI.endFrame();
  }

  function drawFatal(e){
    try {
      ctx.setTransform(A.dpr, 0, 0, A.dpr, 0, 0);
      ctx.fillStyle = '#05060c';
      ctx.fillRect(0, 0, A.screenW, A.screenH);
      ctx.fillStyle = '#ff8a7a';
      ctx.font = '13px ' + SH.FONTS.num;
      ctx.textAlign = 'left';
      var lines = (String(e && e.stack || e)).split('\n');
      ctx.fillText('运行时错误（已捕获，循环继续）', 14, 28);
      for (var i = 0; i < lines.length && i < 14; i++) ctx.fillText(lines[i].slice(0, 46), 14, 54 + i * 19);
    } catch(_){}
  }

  function loop(){
    var now = Date.now();
    var dt = last ? Math.max(0, Math.min((now - last) / 1000, 0.05)) : 0.016;
    last = now;
    S.frames = (S.frames || 0) + 1;
    if (fatal){
      drawFatal(fatal);          // 错误常驻，不再被下一帧的界面覆盖
    } else {
      try { update(dt); renderFrame(); }
      catch(e){
        fatal = e;
        drawFatal(e);
        if (A.isWX && wx.onError) setTimeout(function(){ throw e; }, 0);
      }
    }
    if (S.debug && !fatal) drawDebug();
    schedule();
  }

  function schedule(){
    if (A.isWX || S.forceTimer) setTimeout(loop, 16);
    else if (root.requestAnimationFrame) root.requestAnimationFrame(loop);
    else setTimeout(loop, 16);
  }

  function drawDebug(){
    var st = A._stats, r0 = UI._reg[0] && UI._reg[0].r;
    var W2 = 380, H2 = 172;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.78)';
    ctx.fillRect(0, 0, W2, H2);
    ctx.fillStyle = '#7dff9b';
    ctx.font = '11px monospace';
    ctx.textAlign = 'left';
    var L = [
      BUILD + '  frames=' + (S.frames||0) + '  ' + S.screen + ':' + S.li + '  isWX=' + A.isWX,
      'canvas=' + A.screenW + 'x' + A.screenH + '  dpr=' + A.dpr,
      'backing=' + A.canvas.width + 'x' + A.canvas.height,
      'touch=' + Math.round(UI.x) + ',' + Math.round(UI.y) + '  down=' + UI.down,
      '事件 start=' + st.start + ' end=' + st.end + '  冗余通道 probe=' + A._probe,
      'wx: onTouch=' + (typeof wx !== 'undefined' && !!wx.onTouchStart) +
        ' canvas=' + (typeof wx !== 'undefined' && !!wx.createCanvas),
      'reg=' + UI._reg.length + '  click=' + UI._clickId + '  downId=' + UI._downId,
      r0 ? ('btn0=' + Math.round(r0.x) + ',' + Math.round(r0.y) + ' ' + Math.round(r0.w) + 'x' + Math.round(r0.h)) : 'btn0=none'
    ];
    for (var i = 0; i < L.length; i++) ctx.fillText(L[i], 8, 18 + i * 17);
    if (A._lastErr){
      ctx.fillStyle = '#ff8a7a';
      ctx.fillText('监听异常:' + String(A._lastErr.message).slice(0,26), 8, 18 + L.length*17);
    }
    ctx.restore();

    // 触摸点可视化：点屏幕能看到一个红圈，说明事件确实到达了
    if (st.end > 0 || st.start > 0){
      ctx.save();
      ctx.strokeStyle = 'rgba(255,90,90,.9)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(UI.x, UI.y, 16, 0, 7); ctx.stroke();
      ctx.restore();
    }
  }

  SH.__frames = function(){ return S.frames || 0; };
  SH.__debug  = function(on){ S.debug = on !== false; };
  SH.__screen = function(){ return S.screen + ':' + S.li; };
  SH.__goto = function(i){ loadLevel(i); };   // 调试用：跳关
  SH.__uiReg = function(){ return UI._reg.slice(0); };
  SH.__ui = function(){ return { downId: UI._downId, clickId: UI._clickId, tapX: UI._tapX, tapY: UI._tapY }; };
  SH.__bench = function(n){ var t = (root.performance || Date).now(); for (var i = 0; i < n; i++) renderFrame(); return (root.performance || Date).now() - t; };
  SH.__chDone = function(ch){ S.chDoneCh = ch; S.screen = 'chapterDone'; };
  SH.__chUnlocked = chapterUnlocked;
  SH.__chStars = chapterStars;
  SH.__state = function(){
    return { releasing: !!S.releasing, flying: !!S.flying, aiming: !!S.aiming,
             failT: +(S.failT||0).toFixed(2), cheer: S.cheerMsg||'',
             tries: S.tries||0, stars: S.winStars||0,
             px: Math.round(S.probe.x), py: Math.round(S.probe.y),
             vx: Math.round(S.probe.vx), vy: Math.round(S.probe.vy) };
  };
  SH.__probe = function(){ return { x: S.probe.x, y: S.probe.y }; };
  SH.__view = function(){ return { s: view.s, ox: view.ox, oy: view.oy }; };
  SH.onResize = updateView;

  if (A.onResize) A.onResize(function(){ try { updateView(); } catch(e){} });

  SH.start = function(){
    updateView();
    schedule();
    // 贴图异步加载，加载完重建精灵（贴图到位后视觉立刻提升）
    loadAssets();
    if (SH.loadTextures){
      SH.loadTextures(function(){ try { prepareBodies(); } catch(e){} });
    }
  };

  SH.start();   // 自动启动：调用方不需要知道 SH 这个裸全局名
})(typeof GameGlobal !== 'undefined' ? GameGlobal : window);
