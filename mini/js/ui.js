/* ══════════ Canvas UI 框架（立即模式） ══════════
   微信小游戏没有 DOM/CSS，所有界面必须画在 Canvas 上。
   这里是整套 HUD 的最小可用框架：按钮、文本、面板、星星、提示、模拟广告。
   用法：每帧 beginFrame() → 调各种控件 → endFrame()。 */
(function(root){
  var SH = root.SH = root.SH || {};
  var A = SH.A;
  var ctx = A.ctx;

  var COL = SH.COL = {
    ink:    '#ece7db',
    muted:  '#7a8192',
    gold:   '#d8b26a',
    cyan:   '#6fd0e0',
    danger: '#e8845a',
    line:   'rgba(255,255,255,.09)',
    panel:  'rgba(14,19,38,.94)'
  };
  /* ── 字体栈 ──
     裸用 serif / sans-serif / monospace 在不同系统会回退成很难看的基础字体，
     必须显式指定中文字体：iOS 用 PingFang SC（黑体）/ Songti SC（宋体）。*/
  var CUSTOM_FONT = '';            // 想换字体：把 ttf 放进项目，填路径，如 'fonts/display.ttf'
  var CUSTOM_FAMILY = '';
  try {
    if (A.isWX && wx.loadFont && CUSTOM_FONT){
      CUSTOM_FAMILY = wx.loadFont(CUSTOM_FONT) || '';
    }
  } catch(e){}
  var PRE = CUSTOM_FAMILY ? '"' + CUSTOM_FAMILY + '",' : '';

  var F_TITLE = PRE + '"Songti SC","STSong","Noto Serif SC","Source Han Serif SC",serif';
  var F_UI    = PRE + '"PingFang SC","Hiragino Sans GB","Noto Sans SC","Helvetica Neue",sans-serif';
  var F_NUM   = PRE + '"SF Pro Display","Helvetica Neue","PingFang SC",sans-serif';

  SH.FONTS = { title: F_TITLE, ui: F_UI, num: F_NUM };

  var UI = SH.UI = {
    x: 0, y: 0, down: false,
    _reg: [],
    _downId: null,
    _clickId: null,
    _toasts: [],
    _ad: null
  };

  function hit(r, x, y){ return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }

  A.onTouch({
    start: function(x, y){
      UI.x = x; UI.y = y; UI.down = true; UI._downId = null;
      for (var i = UI._reg.length - 1; i >= 0; i--){
        if (hit(UI._reg[i].r, x, y)){ UI._downId = UI._reg[i].id; break; }
      }
    },
    move: function(x, y){ UI.x = x; UI.y = y; },
    end: function(x, y){
      UI.down = false;
      // 无论是否命中控件，都记录这次点击的坐标 —— 标题页的"点任意位置开始"要靠它兜底
      // 注意：坐标可能是 undefined（某些环境触摸对象字段不全），用 isFinite 挡掉，
      // 否则 _tapX=undefined 会让 `_tapX != null` 判断失效，兜底永远不触发。
      if (isFinite(x) && isFinite(y)){
        UI._tapX = x; UI._tapY = y; UI._tapAt = Date.now();
      } else {
        UI._tapX = 0; UI._tapY = -9999; UI._tapAt = Date.now();  // 坐标无效也当作一次点击
      }
      if (UI._downId){
        for (var i = 0; i < UI._reg.length; i++){
          if (UI._reg[i].id === UI._downId && hit(UI._reg[i].r, x, y)){
            UI._clickId = UI._downId;
            UI._clickAt = Date.now();
            break;
          }
        }
      }
      UI._downId = null;
    }
  });

  UI.beginFrame = function(){ UI._reg.length = 0; };
  // 注意：不在这里清空 _clickId。
  // 如果帧循环恰好停了（或很慢），点击会丢；交给下一次 button() 消费，或用超时兜底。
  UI.endFrame = function(){
    if (UI._clickId && Date.now() - UI._clickAt > 600) UI._clickId = null;
    if (UI._tapX != null && Date.now() - (UI._tapAt || 0) > 400) UI._tapX = null;
  };

  /* ── 基础绘制 ── */
  function roundRect(x, y, w, h, r){
    r = Math.min(r, w/2, h/2);
    ctx.beginPath();
    ctx.moveTo(x+r, y);
    ctx.arcTo(x+w, y,   x+w, y+h, r);
    ctx.arcTo(x+w, y+h, x,   y+h, r);
    ctx.arcTo(x,   y+h, x,   y,   r);
    ctx.arcTo(x,   y,   x+w, y,   r);
    ctx.closePath();
  }
  UI.roundRect = roundRect;

  UI.text = function(str, x, y, o){
    o = o || {};
    ctx.save();
    ctx.font = (o.weight || 400) + ' ' + (o.size || 14) + 'px ' + (o.font || F_UI);
    ctx.fillStyle = o.color || COL.ink;
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = o.baseline || 'alphabetic';
    if (o.alpha != null) ctx.globalAlpha = o.alpha;
    if (o.shadow){ ctx.shadowColor = o.shadow; ctx.shadowBlur = o.blur || 8; }
    ctx.fillText(str, x, y);
    ctx.restore();
  };

  /* 带字距的文本：小字号标签用，视觉档次差别很大 */
  UI.spaced = function(str, x, y, o){
    o = o || {};
    var sp = o.spacing == null ? 1.8 : o.spacing;
    ctx.save();
    ctx.font = (o.weight || 500) + ' ' + (o.size || 10) + 'px ' + (o.font || F_NUM);
    ctx.fillStyle = o.color || COL.muted;
    ctx.textBaseline = o.baseline || 'alphabetic';
    var total = 0, i, ws = [];
    for (i = 0; i < str.length; i++){ ws.push(ctx.measureText(str[i]).width); total += ws[i] + sp; }
    total -= sp;
    var sx = o.align === 'center' ? x - total/2 : o.align === 'right' ? x - total : x;
    for (i = 0; i < str.length; i++){
      ctx.fillText(str[i], sx, y);
      sx += ws[i] + sp;
    }
    ctx.restore();
  };

  UI.panel = function(x, y, w, h, o){
    o = o || {};
    ctx.save();
    roundRect(x, y, w, h, o.r == null ? 6 : o.r);
    var g = ctx.createLinearGradient(x, y, x, y+h);
    g.addColorStop(0, o.c0 || 'rgba(24,30,58,.97)');
    g.addColorStop(1, o.c1 || 'rgba(7,10,20,.98)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = o.border || 'rgba(216,178,106,.22)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  };

  /* ── 按钮 ── */
  UI.button = function(id, x, y, w, h, label, o){
    o = o || {};
    var r = { x: x, y: y, w: w, h: h };
    UI._reg.push({ id: id, r: r });
    var pressed = UI._downId === id;
    var primary = !!o.primary;

    ctx.save();
    if (pressed){                                    // 按下时轻微缩放，手感更"实"
      ctx.translate(x + w/2, y + h/2);
      ctx.scale(0.955, 0.955);
      ctx.translate(-(x + w/2), -(y + h/2));
    }
    roundRect(x, y, w, h, o.r == null ? 4 : o.r);
    if (primary){
      ctx.fillStyle = pressed ? '#c79f55' : COL.gold;
      ctx.fill();
    } else {
      ctx.fillStyle = pressed ? 'rgba(255,255,255,.10)' : 'rgba(255,255,255,.045)';
      ctx.fill();
      ctx.strokeStyle = o.border || COL.line;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    UI.text(label, x + w/2, y + h/2 + 1, {
      size: o.size || 14,
      weight: 600,
      font: F_UI,
      align: 'center',
      baseline: 'middle',
      color: primary ? '#11131d' : (o.color || COL.ink)
    });
    ctx.restore();

    var clicked = UI._clickId === id;
    if (clicked){
      UI._clickId = null;                 // 消费掉，避免同帧重复触发
      if (SH.Audio) SH.Audio.play('tap');
    }
    return clicked;
  };

  /* 透明点击区：自己画卡片的场合用，只注册命中不绘制 */
  UI.hitArea = function(id, x, y, w, h){
    UI._reg.push({ id: id, r: { x: x, y: y, w: w, h: h } });
    var clicked = UI._clickId === id;
    if (clicked){
      UI._clickId = null;
      if (SH.Audio) SH.Audio.play('tap');
    }
    return clicked;
  };

  /* ── 星级 ── */
  UI.stars = function(n, x, y, size, align){
    size = size || 22;
    ctx.save();
    ctx.font = size + 'px ' + F_TITLE;
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';
    for (var i = 0; i < 3; i++){
      ctx.fillStyle = i < n ? COL.gold : 'rgba(216,178,106,.16)';
      var dx = (i - 1) * size * 1.15;
      ctx.fillText('★', x + dx, y);
    }
    ctx.restore();
  };

  /* ── 顶部渐变条（让 HUD 文字压在星空上也能读） ── */
  UI.scrim = function(x, y, w, h, flip){
    ctx.save();
    var g = ctx.createLinearGradient(0, y, 0, y + h);
    if (flip){ g.addColorStop(0, 'rgba(3,4,10,0)'); g.addColorStop(1, 'rgba(3,4,10,.92)'); }
    else     { g.addColorStop(0, 'rgba(3,4,10,.92)'); g.addColorStop(1, 'rgba(3,4,10,0)'); }
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  };

  /* ── Toast ── */
  UI.toast = function(msg, ms){
    UI._toasts.push({ msg: msg, until: Date.now() + (ms || 2600) });
  };

  /* ── 模拟广告（浏览器调试 / 无广告位时） ── */
  UI.fakeAd = function(done){
    UI._ad = { left: 3.0, done: done };
  };

  UI.update = function(dt){
    if (UI._ad){
      UI._ad.left -= dt;
      if (UI._ad.left <= 0){
        var d = UI._ad.done;
        UI._ad = null;
        if (d) d();
      }
    }
    var now = Date.now(), out = [];
    for (var i = 0; i < UI._toasts.length; i++) if (UI._toasts[i].until > now) out.push(UI._toasts[i]);
    UI._toasts = out;
  };

  /* 最上层绘制：toast / 模拟广告。必须在所有界面之后调用 */
  UI.drawOverlay = function(){
    var sw = A.screenW;
    for (var i = 0; i < UI._toasts.length; i++){
      var t = UI._toasts[i];
      var tw = Math.min(sw - 40, 40 + t.msg.length * 15);
      var tx = (sw - tw) / 2, ty = 92;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (t.until - Date.now()) / 400);
      roundRect(tx, ty, tw, 38, 19);
      ctx.fillStyle = 'rgba(10,13,24,.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(216,178,106,.28)';
      ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
      UI.text(t.msg, sw/2, ty + 20, { size: 13, align: 'center', baseline: 'middle', color: '#f0e6cf' });
    }

    if (UI._ad){
      var sh = A.screenH;
      ctx.save();
      ctx.fillStyle = 'rgba(2,3,9,.88)';
      ctx.fillRect(0, 0, sw, sh);
      ctx.restore();
      UI.text('模拟激励视频', sw/2, sh/2 - 70, { size: 13, color: COL.muted, align: 'center', font: F_MONO });
      UI.text(String(Math.ceil(UI._ad.left)), sw/2, sh/2 + 10, { size: 64, color: COL.gold, align: 'center', baseline: 'middle', font: F_MONO, weight: 600 });
      UI.text('正式上架替换为 wx.createRewardedVideoAd', sw/2, sh/2 + 80, { size: 11, color: '#4b5265', align: 'center', font: F_MONO });
    }
  };
})(typeof GameGlobal !== 'undefined' ? GameGlobal : window);
