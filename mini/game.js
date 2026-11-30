// 微信小游戏入口
// 排查时把下面这行的注释去掉（core.js 里调试面板默认已开）：
// GameGlobal.__SH_DEBUG = true;

require('./js/levels.js');
require('./js/adapter.js');
require('./js/ui.js');
require('./js/audio.js');
require('./js/bodies.js');
require('./js/core.js');

/* ── 冗余输入通道 ──
   适配层里已经用 wx.onTouchStart 绑过一次；这里再直连一次，绕开任何可能的封装问题。
   两条通道都投递到同一个 fire()，重复投递是幂等的（_downId/_clickId 重复赋值无害）。
   同时累加 _probe，用来区分：
     _probe 也不涨 → 触摸事件根本没到（环境/模拟器问题）
     _probe 涨但 _stats 不涨 → 适配层的绑定失败
*/
(function(){
  if (typeof wx === 'undefined' || !wx.onTouchStart) return;
  var A = GameGlobal.SH.A;
  function pt(e){
    var t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
    return t ? { x: t.clientX, y: t.clientY } : null;
  }
  function inject(name, e){
    A._probe++;
    var p = pt(e);
    if (p && A._fire) A._fire(name, p.x, p.y);
  }
  wx.onTouchStart(function(e){ inject('start', e); });
  wx.onTouchMove(function(e){ inject('move', e); });
  wx.onTouchEnd(function(e){ inject('end', e); });
  wx.onTouchCancel(function(e){ inject('end', e); });
})();
