/* ══════════ 音效 ══════════
   微信用 wx.createInnerAudioContext，浏览器用 Audio。
   - 一次性音效：播前 stop + seek(0)，避免叠加
   - 循环音效（蓄力 / 飞行）：单独一组，loop=true，按需开停

   素材全部由 tools/genaudio.py 程序合成，无第三方授权问题。
   采用 22.05kHz WAV —— MP3 编码会在循环里插入 20~50ms 静音缝隙。 */
(function(root){
  var SH = root.SH = root.SH || {};
  var A = SH.A;

  var BASE = 'audio/';

  /* ── 音效候选（改这里就能换）──
     charge:  a=橡皮筋黏滑摩擦  b=愤怒小鸟风低音+颗粒
              c=低频引擎震动    d=金属弹簧高频谐振
     flight:  a=风噪为主        b=低频引擎为主 */
  /* ── 音效候选 ──
     charge: 'off' = 静默（默认）；想要蓄力音就放一个 charge.wav 然后改成 'on'
     flight: 'a' = 风噪为主   'b' = 低频引擎为主 */
  var PICK = { flight: 'a' };

  var ONESHOT = ['launch','beacon','arrive','crash','burn','gravity','tap','hint'];
  var LOOPS   = ['charge','flight'];
  /* 循环音各自音量 —— 飞行要盖过环境，蓄力不能压过语音提示 */
  var VOL = { charge: 0.62, flight: 0.80 };

  var pool = {};        // 一次性音效实例
  var loops = {};       // 循环音效实例
  var music = null;     // 背景音乐（MP3，独立通道）
  var MUSIC_VOL = 0.22; // 压低，不抢音效
  var muted = false;
  var preloaded = false;

  function url(name){
    // flight 有候选后缀（flight_a / flight_b）；charge_lo / charge_hi 直接就是文件名
    var v = (name === 'flight') ? PICK.flight : null;
    var f = v ? (name + '_' + v) : name;
    return (SH.ASSET_BASE || '') + BASE + f + '.wav';
  }
  function isOff(){ return false; }

  function create(name, isLoop){
    try {
      if (A.isWX && wx.createInnerAudioContext){
        var a = wx.createInnerAudioContext();
        a.src = url(name);
        a.volume = isLoop ? (VOL[name] || 0.7) : 0.85;
        if (isLoop) a.loop = true;
        a.onError(function(){});
        return a;
      }
      var el = new Audio(url(name));
      el.preload = 'auto';
      // 浏览器默认"变速不变调"，这里要关掉 —— 我们要的是变调
      el.preservesPitch = false;
      el.mozPreservesPitch = false;
      el.webkitPreservesPitch = false;
      el.volume = isLoop ? (VOL[name] || 0.7) : 0.85;
      if (isLoop) el.loop = true;
      return el;
    } catch(e){ return null; }
  }

  function preload(){
    if (preloaded) return;
    preloaded = true;
    var i;
    for (i = 0; i < ONESHOT.length; i++) pool[ONESHOT[i]] = create(ONESHOT[i], false);
    for (i = 0; i < LOOPS.length; i++){
      if (isOff(LOOPS[i])) continue;                 // 关掉的循环不创建实例
      loops[LOOPS[i]] = create(LOOPS[i], true);
    }
  }

  function stopOne(a){
    try {
      if (a.stop) a.stop();
      if (a.seek) a.seek(0); else a.currentTime = 0;
    } catch(e){}
  }

  var Aud = SH.Audio = {
    preload: preload,

    /* 一次性音效 */
    play: function(name){
      if (muted) return;
      preload();
      var a = pool[name];
      if (!a) return;
      try {
        stopOne(a);
        var p = a.play();
        if (p && p.catch) p.catch(function(){});
      } catch(e){}
    },

    /* 循环音效开/关 */
    loop: function(name, on){
      if (isOff(name)) return;
      preload();
      var a = loops[name];
      if (!a) return;
      try {
        if (on && !muted){
          if (!a.__on){
            a.__on = true;
            var p = a.play();
            if (p && p.catch) p.catch(function(){});
          }
        } else {
          a.__on = false;
          stopOne(a);
        }
      } catch(e){}
    },

    loopVol: function(name){ var a = loops[name]; return a ? a.volume : null; },
    loopRate: function(name){ var a = loops[name]; return a ? a.playbackRate : null; },

    /* ── 背景音乐 ──
       浏览器有自动播放限制，必须等第一次用户交互后再调用。
       多次调用是幂等的。 */
    music: function(on){
      if (on && !muted){
        if (!music){
          try {
            if (A.isWX && wx.createInnerAudioContext){
              music = wx.createInnerAudioContext();
              music.src = (SH.ASSET_BASE || '') + BASE + 'music.mp3';
              music.loop = true;
              music.volume = MUSIC_VOL;
              music.onError(function(){});
            } else {
              music = new Audio((SH.ASSET_BASE || '') + BASE + 'music.mp3');
              music.loop = true;
              music.volume = MUSIC_VOL;
            }
            var p0 = music.play();
            if (p0 && p0.catch) p0.catch(function(){});
            return;
          } catch(e){ music = null; return; }
        }
        try {
          var p = music.play();
          if (p && p.catch) p.catch(function(){});
        } catch(e){}
      } else if (music){
        try { music.pause(); } catch(e){}
      }
    },

    isMusicOn: function(){ return !!(music && !music.paused); },
    __music: function(){ return music ? { paused: music.paused, ready: music.readyState, err: music.error && music.error.code, vol: music.volume, loop: music.loop, src: (music.src||'').split('/').pop() } : null; },

    /* 实时调整播放速率（音高）—— 橡皮筋"越拉越紧"的升调靠这个实现 */
    setLoopRate: function(name, r){
      var a = loops[name];
      if (!a) return;
      r = Math.max(0.5, Math.min(2.0, r));
      try { a.playbackRate = r; } catch(e){}
    },

    /* 实时调整某个循环音的音量（0~1）—— 蓄力的"渐强"靠这个实现 */
    setLoopVolume: function(name, v){
      var a = loops[name];
      if (!a) return;
      v = Math.max(0, Math.min(1, v));
      try { a.volume = v; } catch(e){}
    },

    /* 停掉所有循环（切场景/切关卡时调） */
    stopAllLoops: function(){
      for (var i = 0; i < LOOPS.length; i++){
        var a = loops[LOOPS[i]];
        if (!a) continue;
        a.__on = false;
        stopOne(a);
      }
    },

    /* 调试：当前正在播放的循环音 */
    __state: function(){
      var o = [];
      for (var k in loops) if (loops[k] && loops[k].__on) o.push(k);
      return o;
    },

    setMuted: function(m){
      muted = !!m;
      if (muted){
        Aud.stopAllLoops();
        if (music){ try { music.pause(); } catch(e){} }
      } else {
        Aud.music(true);           // 取消静音时恢复音乐
      }
    },
    isMuted: function(){ return muted; }
  };
})(typeof GameGlobal !== 'undefined' ? GameGlobal : window);
