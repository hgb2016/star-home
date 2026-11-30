// 最小触摸测试：不依赖任何框架，只验证 wx.onTouchStart 会不会被触发
var canvas = wx.createCanvas();
var info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
var W = info.windowWidth, H = info.windowHeight, dpr = info.pixelRatio || 1;
canvas.width = W * dpr; canvas.height = H * dpr;
var ctx = canvas.getContext('2d');
ctx.scale(dpr, dpr);

var startN = 0, endN = 0, last = 'none', hasTouchObj = '?';

function draw(){
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#05060c'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6fd0e0';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('TOUCH TEST', 24, 46);

  ctx.fillStyle = '#7a8192';
  ctx.font = '13px monospace';
  ctx.fillText('window = ' + W + ' x ' + H + '   dpr = ' + dpr, 24, 80);
  ctx.fillText('canvas = ' + canvas.width + ' x ' + canvas.height, 24, 102);

  ctx.fillStyle = startN > 0 ? '#7dff9b' : '#ff8a7a';
  ctx.font = 'bold 40px monospace';
  ctx.fillText('start = ' + startN, 24, 170);

  ctx.fillStyle = '#e9e4d8';
  ctx.font = '16px monospace';
  ctx.fillText('end = ' + endN, 24, 206);
  ctx.fillText('touch对象 = ' + hasTouchObj, 24, 232);
  ctx.fillText('最后坐标 = ' + last, 24, 258);

  ctx.fillStyle = '#7a8192';
  ctx.font = '12px monospace';
  ctx.fillText('在模拟器里点一下屏幕。start 还是 0 就是环境问题。', 24, 300);
}

wx.onTouchStart(function(e){
  startN++;
  var t = e.touches && e.touches[0];
  hasTouchObj = t ? '有' : '无';
  if (t) last = Math.round(t.clientX) + ', ' + Math.round(t.clientY);
  draw();
});
wx.onTouchEnd(function(e){
  endN++;
  draw();
});

draw();
