/* ══════════ 平台适配层 ══════════
   同一套代码跑两种环境：
   - 微信小游戏：wx.* API，GameGlobal
   - 浏览器：DOM + PointerEvent（用于本地调试与自动化验收）
   业务代码只依赖 SH.A 暴露的接口，不直接碰平台 API。 */
(function(root){
  var SH = root.SH = root.SH || {};
  // 判定不要太死：只要任一小游戏专属 API 存在就认为是微信环境。
  // 之前写死 getSystemInfoSync，基础库升级后该 API 被移除就会误判成浏览器 → 直接崩。
  var isWX = (typeof wx !== 'undefined') &&
             !!(wx.createCanvas || wx.getWindowInfo || wx.getSystemInfoSync);

  var screenW, screenH, dpr, canvas;

  if (isWX){
    var info;
    try { info = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()); }
    catch(e){ info = wx.getSystemInfoSync(); }
    screenW = info.windowWidth;
    screenH = info.windowHeight;
    dpr = Math.min(info.pixelRatio || 1, 2);
    canvas = wx.createCanvas();
  } else {
    screenW = window.innerWidth;
    screenH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas = document.getElementById('cv');
    canvas.style.width = screenW + 'px';
    canvas.style.height = screenH + 'px';
  }
  canvas.width = Math.round(screenW * dpr);
  canvas.height = Math.round(screenH * dpr);

  var ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  var _resizeCbs = [];

  var A = SH.A = {
    isWX: isWX,

    /* 屏幕尺寸变化（H5 旋转手机 / 拖窗口）。微信端屏幕固定，不会触发。 */
    onResize: function(cb){ if (cb) _resizeCbs.push(cb); },
    _listeners: [],
    _stats: { start: 0, move: 0, end: 0 },
    _probe: 0,      // 由 game.js 的冗余通道累加，用来区分"事件没来"和"绑定失败"
    _fire: null,
    canvas: canvas,
    ctx: ctx,
    screenW: screenW,
    screenH: screenH,
    dpr: dpr,

    /* 离屏画布：天体预渲染用 */
    createCanvas: function(w, h){
      var c;
      if (isWX){
        // 新版优先 createOffscreenCanvas，没有就退回 createCanvas（后续调用即离屏）
        if (wx.createOffscreenCanvas){
          try { c = wx.createOffscreenCanvas({ type: '2d', width: w, height: h }); } catch(e){ c = null; }
        }
        if (!c) c = wx.createCanvas();
      } else {
        c = document.createElement('canvas');
      }
      c.width = w; c.height = h;
      return c;
    },

    /* 输入：统一成 start/move/end(x,y) 三个回调，支持多个监听者（UI 先、游戏后） */
    onTouch: function(h){
      A._listeners.push(h);
    },
    _bindInput: function(){
      var _listeners = A._listeners;
      A._fire = function(name, x, y){ fire(name, x, y); };
      function fire(name, x, y){
        A._stats[name]++;
        for (var i = 0; i < _listeners.length; i++){ try { _listeners[i][name](x, y); } catch(err){ A._lastErr = err; } }
      }
      if (isWX){
        wx.onTouchStart(function(e){ var t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]); if (t) fire('start', t.clientX, t.clientY); });
        wx.onTouchMove(function(e){ var t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]); if (t) fire('move', t.clientX, t.clientY); });
        wx.onTouchEnd(function(e){ var t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]); if (t) fire('end', t.clientX, t.clientY); });
        wx.onTouchCancel(function(e){ var t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]); if (t) fire('end', t.clientX, t.clientY); });
      } else {
        canvas.addEventListener('pointerdown', function(e){ fire('start', e.clientX, e.clientY); });
        canvas.addEventListener('pointermove', function(e){ fire('move', e.clientX, e.clientY); });
        canvas.addEventListener('pointerup', function(e){ fire('end', e.clientX, e.clientY); });
        canvas.addEventListener('pointercancel', function(e){ fire('end', e.clientX, e.clientY); });
      }
    },

    /* 图片 */
    createImage: function(){
      if (isWX) return wx.createImage();
      return new Image();
    },

    /* 存储 */
    get: function(key){
      try{
        if (isWX) return wx.getStorageSync(key) || null;
        return window.localStorage.getItem(key);
      }catch(e){ return null; }
    },
    set: function(key, val){
      try{
        if (isWX) wx.setStorageSync(key, val);
        else window.localStorage.setItem(key, val);
      }catch(e){}
    },

    /* 分享 */
    share: function(title){
      if (isWX && wx.shareAppMessage){
        wx.shareAppMessage({ title: title });
      } else {
        SH.UI && SH.UI.toast('（浏览器环境不触发分享）');
      }
    },

    /* 激励视频：成功看完回调 done() */
    rewardedAd: function(adUnitId, done, fail){
      function no(){ if (fail) fail(); else if (SH.UI) SH.UI.toast('广告暂不可用'); }
      if (!isWX || !wx.createRewardedVideoAd){
        // 浏览器调试：3 秒模拟，跑通完整流程
        SH.UI && SH.UI.fakeAd(done);
        return;
      }
      var ad;
      try {
        ad = wx.createRewardedVideoAd({ adUnitId: adUnitId });
      } catch(e){ no(); return; }
      var settled = false;
      function ok(){ if (!settled){ settled = true; if (done) done(); } }
      function bad(){ if (!settled){ settled = true; no(); } }
      ad.onClose(function(res){ if (res && res.isEnded) ok(); else bad(); });
      ad.onError(function(){ bad(); });
      ad.show().catch(function(){
        ad.load().then(function(){ ad.show().catch(bad); }).catch(bad);
      });
    }
  };
  /* ── H5：尺寸变化 / 横竖屏切换 ── */
  if (!isWX){
    var _lastW = screenW, _lastH = screenH;
    function relayout(){
      var w = window.innerWidth, h = window.innerHeight;
      if (w === _lastW && h === _lastH) return;
      _lastW = w; _lastH = h;
      var d2 = Math.min(window.devicePixelRatio || 1, 2);
      A.screenW = screenW = w;
      A.screenH = screenH = h;
      A.dpr = dpr = d2;
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      canvas.width = Math.round(w * d2);
      canvas.height = Math.round(h * d2);
      // 重建基础变换（canvas.width 赋值会重置变换）
      var c2 = canvas.getContext('2d');
      c2.setTransform(1, 0, 0, 1, 0, 0);
      c2.scale(d2, d2);
      A.ctx = c2;
      for (var i = 0; i < _resizeCbs.length; i++){ try { _resizeCbs[i](w, h); } catch(e){} }
    }
    window.addEventListener('resize', relayout);
    window.addEventListener('orientationchange', function(){ setTimeout(relayout, 120); });
  }

  A._bindInput();
})(typeof GameGlobal !== 'undefined' ? GameGlobal : window);
