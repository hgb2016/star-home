/* ══════════ 天体渲染：逐像素球体 ══════════
   不是"径向渐变球 + 几团色块"，而是真的算每个像素：
   法线 → 3D 噪声地形 → 朗伯光照 → 高光 → 菲涅尔边缘光。
   每个天体只渲染一次后缓存，之后每帧只 drawImage。

   贴图支持：把图片放进 SH.TEXTURES['jupiter'] = image，就会直接用它（跳过程序化渲染）。
*/
(function(root){
  var SH = root.SH = root.SH || {};
  var A = SH.A;

  /* ── 3D 值噪声 + fBm ── */
  function makeNoise(seed){
    var p = new Uint8Array(512), i;
    for (i = 0; i < 256; i++) p[i] = i;
    var s = seed | 0;
    function rnd(){ s = (s * 1664525 + 1013904223) | 0; return ((s >>> 8) & 0xffffff) / 0x1000000; }
    for (i = 255; i > 0; i--){
      var j = Math.floor(rnd() * (i + 1));
      var t = p[i]; p[i] = p[j]; p[j] = t;
    }
    for (i = 0; i < 256; i++) p[256 + i] = p[i];
    function h(x, y, z){ return p[(p[(p[x & 255] + (y & 255)) & 255] + (z & 255)) & 255] / 255; }
    function f(x, y, z){
      var xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
      var xf = x - xi, yf = y - yi, zf = z - zi;
      var u = xf*xf*(3-2*xf), v = yf*yf*(3-2*yf), w = zf*zf*(3-2*zf);
      var c000 = h(xi,yi,zi),   c100 = h(xi+1,yi,zi);
      var c010 = h(xi,yi+1,zi), c110 = h(xi+1,yi+1,zi);
      var c001 = h(xi,yi,zi+1), c101 = h(xi+1,yi,zi+1);
      var c011 = h(xi,yi+1,zi+1), c111 = h(xi+1,yi+1,zi+1);
      var a00 = c000 + (c100-c000)*u, a10 = c010 + (c110-c010)*u;
      var a01 = c001 + (c101-c001)*u, a11 = c011 + (c111-c011)*u;
      var b0 = a00 + (a10-a00)*v, b1 = a01 + (a11-a01)*v;
      return b0 + (b1-b0)*w;
    }
    f.fbm = function(x, y, z, oct){
      var sum = 0, amp = 0.5, fr = 1, norm = 0;
      for (var i = 0; i < oct; i++){ sum += f(x*fr, y*fr, z*fr)*amp; norm += amp; amp *= 0.5; fr *= 2.03; }
      return sum / norm;
    };
    return f;
  }

  function hexRgb(h){
    return [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];
  }
  function mix3(a, b, t){
    return [a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t];
  }

  /* ── 天体材质定义 ── */
  var BODY_DEFS = {
    moon:    { nm:'月球',   mat:'rock', c1:'#dcd7ca', c2:'#5d584e', atmo:null,      rough:0.9 },
    mercury: { nm:'水星',   mat:'rock', c1:'#bdaf9d', c2:'#48403a', atmo:null,      rough:0.95 },
    venus:   { nm:'金星',   mat:'gas',  c1:'#f9e6b0', c2:'#a07c3a', atmo:'#ffd98a', rough:0.85, soft:true },
    mars:    { nm:'火星',   mat:'rock', c1:'#dd6f4b', c2:'#5e2412', atmo:'#ff9a6a', rough:0.85, caps:true },
    jupiter: { nm:'木星',   mat:'gas',  c1:'#f0d2ac', c2:'#7b5330', atmo:'#ffd9a8', rough:0.7,  bands:9,  spot:'#c2563a' },
    saturn:  { nm:'土星',   mat:'gas',  c1:'#f4e2b4', c2:'#7a6236', atmo:'#ffeec4', rough:0.7,  bands:7,  ring:true },
    uranus:  { nm:'天王星', mat:'ice',  c1:'#cdf4f6', c2:'#2f7f8c', atmo:'#a8f0f8', rough:0.5,  bands:3 },
    neptune: { nm:'海王星', mat:'ice',  c1:'#6f8cef', c2:'#101a58', atmo:'#7fa8ff', rough:0.5,  bands:4, spot:'#0c1750' },
    home:    { nm:'新家园', mat:'terra',c1:'#8fd3f4', c2:'#16455f', atmo:'#9beaff', rough:0.35, land:true, clouds:true },
    sun:     { nm:'太阳',   mat:'star', c1:'#fff2c8', c2:'#e06a18', atmo:'#ffb64a', rough:0.5, selfLit:true, halo:2.6 },
    star_blue:{ nm:'蓝巨星', mat:'star', c1:'#e8f4ff', c2:'#5b9cff', atmo:'#9cc8ff', rough:0.5, selfLit:true, halo:2.8 },
    star_red: { nm:'红巨星', mat:'star', c1:'#ffd9b0', c2:'#b02a10', atmo:'#ff7a3c', rough:0.5, selfLit:true, halo:3.0 }
  };

  /* ── 贴图 ──
     素材：Solar System Scope（CC BY 4.0），等距圆柱投影 2:1。
     逐像素按 (经度, 纬度) 采样，再走同一套光照管线 —— 不是简单贴一张平面图。*/
  var TEX_SRC = {
    moon:'images/planets/moon.jpg', mercury:'images/planets/mercury.jpg',
    venus:'images/planets/venus.jpg', mars:'images/planets/mars.jpg',
    jupiter:'images/planets/jupiter.jpg', saturn:'images/planets/saturn.jpg',
    uranus:'images/planets/uranus.jpg', neptune:'images/planets/neptune.jpg',
    home:'images/planets/home.jpg',
    sun:'images/planets/sun.jpg',
    star_blue:'images/planets/star_blue.jpg',
    star_red:'images/planets/star_red.jpg'
  };
  var TEXTURES = SH.TEXTURES = SH.TEXTURES || {};   // 手动覆盖用
  var _tex = {};                                    // kind → {data,w,h}

  function loadTextures(done){
    var base = SH.ASSET_BASE || '';
    var kinds = [], k;
    for (k in TEX_SRC) kinds.push(k);
    var left = kinds.length, fired = false;
    function tick(){
      left--;
      if (left <= 0 && !fired){ fired = true; _cache = {}; SH.texLoaded = true; if (done) done(); }
    }
    kinds.forEach(function(kk){
      var img = A.createImage();
      img.onload = function(){
        try {
          var c = A.createCanvas(img.width, img.height);
          var g = c.getContext('2d');
          g.drawImage(img, 0, 0);
          _tex[kk] = { data: g.getImageData(0, 0, img.width, img.height).data, w: img.width, h: img.height };
        } catch(e){}
        tick();
      };
      img.onerror = tick;
      img.src = base + TEX_SRC[kk];
    });
  }

  var TEX_R = 96;                        // 球体纹理半径（像素）
  var RING_MAX = 2.28;                   // 光环最外缘（× 行星半径）
  /* 留白按是否带环分别计算 —— 带环的要容得下 2.28R，
     否则光环两侧会被画布裁掉（之前就是这个 bug）。*/
  function padOf(d){
    if (d.selfLit) return TEX_R * ((d.halo || 2.4) - 1) + 12;
    return d.ring ? TEX_R * (RING_MAX - 1) + 14 : TEX_R * 0.55;
  }

  /* ── 逐像素球体 ── */
  function renderSphere(kind){
    var d = BODY_DEFS[kind] || BODY_DEFS.moon;
    var n = TEX_R * 2;
    var cvs = A.createCanvas(n, n);
    var g = cvs.getContext('2d');
    var img = g.createImageData(n, n);
    var D = img.data;

    var nz1 = makeNoise(kind.length * 7919 + kind.charCodeAt(0) * 131);
    var nz2 = makeNoise(kind.length * 104729 + 17);

    var L = [-0.52, -0.56, 0.65];
    var ll = Math.sqrt(L[0]*L[0] + L[1]*L[1] + L[2]*L[2]);
    L = [L[0]/ll, L[1]/ll, L[2]/ll];
    var H = [L[0], L[1], L[2] + 1];
    var hl = Math.sqrt(H[0]*H[0] + H[1]*H[1] + H[2]*H[2]);
    H = [H[0]/hl, H[1]/hl, H[2]/hl];

    var c1 = hexRgb(d.c1), c2 = hexRgb(d.c2);
    var atmo = d.atmo ? hexRgb(d.atmo) : null;
    var oceanDeep = hexRgb('#0d2b52'), ocean = hexRgb('#2f7fc4');
    var landLow = hexRgb('#3f7a45'), landHigh = hexRgb('#8a7a44'), ice = hexRgb('#eef6fb');

    for (var y = 0; y < n; y++){
      for (var x = 0; x < n; x++){
        var idx = (y*n + x) * 4;
        var nx = (x + 0.5 - TEX_R) / TEX_R;
        var ny = (y + 0.5 - TEX_R) / TEX_R;
        var r2 = nx*nx + ny*ny;
        if (r2 > 1){ D[idx+3] = 0; continue; }
        var nz = Math.sqrt(1 - r2);

        var col, spec = 0;
        var tex = _tex[kind];

        if (tex){
          // 等距圆柱投影采样：u ← 经度，v ← 纬度
          var uu = 0.5 + Math.atan2(nx, nz) * 0.15915494;
          var vv = 0.5 - Math.asin(ny) * 0.31830989;
          var tx = (uu * tex.w) | 0; if (tx >= tex.w) tx -= tex.w; if (tx < 0) tx += tex.w;
          var ty = (vv * tex.h) | 0; if (ty < 0) ty = 0; else if (ty >= tex.h) ty = tex.h - 1;
          var oo = (ty * tex.w + tx) << 2;
          var R0 = tex.data[oo], G0 = tex.data[oo+1], B0 = tex.data[oo+2];
          col = [R0, G0, B0];
          if (d.mat === 'terra' && B0 > R0 * 1.22 && B0 > 70) spec = 0.40;   // 海面高光
          else if (d.mat === 'gas') spec = 0.06;
          else if (d.mat === 'ice') spec = 0.22;
        } else if (d.mat === 'gas'){
          var warp = nz1.fbm(nx*1.6, ny*1.6, nz*1.6, 3) - 0.5;
          var lat = Math.asin(ny);
          var band = Math.sin(lat * (d.bands || 8) * 1.6 + warp * 3.4);
          var t = 0.5 + 0.5 * band;
          // 细微湍流
          t += (nz2.fbm(nx*7, ny*7, nz*7, 2) - 0.5) * 0.10;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          col = mix3(c2, c1, t);
          if (d.spot){
            var sx = nx - 0.26, sy = ny - 0.30;
            var sd = Math.sqrt(sx*sx/0.10 + sy*sy/0.032);
            if (sd < 1){
              var w = 1 - sd; w = w*w;
              col = mix3(col, hexRgb(d.spot), w * 0.85);
            }
          }
        } else if (d.mat === 'ice'){
          var warp2 = nz1.fbm(nx*1.5, ny*1.5, nz*1.5, 3) - 0.5;
          var lat2 = Math.asin(ny);
          var b2 = 0.5 + 0.5*Math.sin(lat2 * (d.bands || 3) * 1.5 + warp2 * 2.2);
          var h2 = nz2.fbm(nx*2.6, ny*2.6, nz*2.6, 3);
          col = mix3(c2, c1, b2*0.55 + h2*0.45);
          spec = 0.25;
          if (d.spot){
            var sx2 = nx + 0.24, sy2 = ny + 0.26;
            var sd2 = Math.sqrt(sx2*sx2/0.09 + sy2*sy2/0.030);
            if (sd2 < 1){ var w2 = (1-sd2); col = mix3(col, hexRgb(d.spot), w2*w2*0.8); }
          }
        } else if (d.mat === 'terra'){
          var h3 = nz1.fbm(nx*2.2, ny*2.2, nz*2.2, 5);
          var sea = 0.485;
          if (h3 > sea){
            var t3 = (h3 - sea) / (1 - sea);
            col = mix3(landLow, landHigh, t3 * 0.85);
          } else {
            var d3 = (sea - h3) / sea;
            col = mix3(ocean, oceanDeep, d3 * 1.5);
            spec = 0.9;
          }
          if (Math.abs(ny) > 0.80){
            var ic = (Math.abs(ny) - 0.80) / 0.20;
            col = mix3(col, ice, Math.min(1, ic * 1.3));
            spec = 0.35;
          }
        } else {
          // rock
          var h4 = nz1.fbm(nx*2.8, ny*2.8, nz*2.8, 4);
          var cr = nz2.fbm(nx*7.5, ny*7.5, nz*7.5, 3);
          var ridged = 1 - Math.abs(cr * 2 - 1);
          h4 = h4 * 0.82 + Math.pow(ridged, 5) * 0.22;
          h4 = h4 < 0 ? 0 : h4 > 1 ? 1 : h4;
          col = mix3(c2, c1, h4);
          if (d.caps && Math.abs(ny) > 0.84){
            col = mix3(col, ice, (Math.abs(ny) - 0.84) / 0.16 * 0.9);
          }
        }

        // ── 光照 ──
        var diff = nx*L[0] + ny*L[1] + nz*L[2];
        var lam = diff > 0 ? diff : 0;
        if (d.soft) lam = Math.pow(lam, 0.75);

        if (d.selfLit){
          // 恒星自发光：几乎没有暗面，中心略亮、边缘略暗（临边昏暗）
          var limb = Math.pow(nz, 0.55);
          var kk = 0.72 + limb * 0.45;
          D[idx]   = Math.min(255, col[0] * kk + 30);
          D[idx+1] = Math.min(255, col[1] * kk + 22);
          D[idx+2] = Math.min(255, col[2] * kk + 12);
          D[idx+3] = 255;
          continue;
        }

        var amb = tex ? 0.20 : 0.12;      // 贴图暗部更沉，环境光给多一点
        var k = amb + lam * 0.94;

        var R8 = col[0] * k, G8 = col[1] * k, B8 = col[2] * k;

        // 高光
        if (spec > 0 && diff > 0){
          var nh = nx*H[0] + ny*H[1] + nz*H[2];
          if (nh > 0){
            var sp = Math.pow(nh, 64) * spec * 190;
            R8 += sp; G8 += sp; B8 += sp * 0.94;
          }
        }

        // 菲涅尔边缘光（大气）
        if (atmo){
          var fres = Math.pow(1 - nz, 3.6);
          var fa = fres * (0.35 + lam * 0.65);
          R8 += atmo[0] * fa * 0.85;
          G8 += atmo[1] * fa * 0.85;
          B8 += atmo[2] * fa * 0.85;
        }

        // 晨昏线：受光面暖，背光面偏冷
        if (d.mat !== 'terra'){
          var warm = lam * 0.10;
          R8 += 255 * warm * 0.55; G8 += 210 * warm * 0.40; B8 += 160 * warm * 0.18;
        }

        D[idx]   = R8 > 255 ? 255 : R8;
        D[idx+1] = G8 > 255 ? 255 : G8;
        D[idx+2] = B8 > 255 ? 255 : B8;
        D[idx+3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return cvs;
  }

  /* ── 组装：球体 + 大气 + 光环 ── */
  function buildBodySprite(kind){
    var d = BODY_DEFS[kind] || BODY_DEFS.moon;
    var pad = padOf(d);
    var size = Math.ceil((TEX_R + pad) * 2);
    var cvs = A.createCanvas(size, size);
    var g = cvs.getContext('2d');
    var cx = size/2, cy = size/2;

    function rings(half){
      g.save();
      g.beginPath();
      if (half === 'back') g.rect(0, 0, size, cy); else g.rect(0, cy, size, size - cy);
      g.clip();
      for (var k = 1.24; k <= RING_MAX - 0.01; k += 0.008){
        var fade = k < 1.40 ? 0.20 : k < 1.50 ? 0.045 : k < 1.70 ? 0.46 : k < 1.84 ? 0.07 : 0.26;
        g.strokeStyle = 'rgba(246,232,200,' + fade + ')';
        g.lineWidth = TEX_R * 0.012;
        g.beginPath();
        g.ellipse(cx, cy, TEX_R*k, TEX_R*k*0.34, -0.30, 0, 7);
        g.stroke();
      }
      g.restore();
    }

    if (d.ring) rings('back');

    // 恒星：更强更远的光晕
    if (d.selfLit){
      var HR = TEX_R * (d.halo || 2.4);
      var hg = g.createRadialGradient(cx, cy, TEX_R*0.86, cx, cy, HR);
      hg.addColorStop(0, d.atmo);
      hg.addColorStop(0.18, d.atmo + 'cc');
      hg.addColorStop(0.45, d.atmo + '44');
      hg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = hg;
      g.beginPath(); g.arc(cx, cy, HR, 0, 7); g.fill();
    } else if (d.atmo){
      var ag = g.createRadialGradient(cx, cy, TEX_R*0.93, cx, cy, TEX_R*1.52);
      ag.addColorStop(0, d.atmo);
      ag.addColorStop(0.35, d.atmo + '66');
      ag.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = ag;
      g.beginPath(); g.arc(cx, cy, TEX_R*1.52, 0, 7); g.fill();
    }

    var tex = TEXTURES[kind];
    if (tex){
      g.save();
      g.beginPath(); g.arc(cx, cy, TEX_R, 0, 7); g.clip();
      g.drawImage(tex, cx-TEX_R, cy-TEX_R, TEX_R*2, TEX_R*2);
      g.restore();
    } else {
      var sph = renderSphere(kind);
      g.drawImage(sph, cx - TEX_R, cy - TEX_R);
    }

    // 边缘细光
    g.strokeStyle = 'rgba(200,222,255,.22)';
    g.lineWidth = 1;
    g.beginPath(); g.arc(cx, cy, TEX_R - 0.5, 0, 7); g.stroke();

    if (d.ring) rings('front');

    return { canvas: cvs, size: size, sphereR: TEX_R };
  }

  var _cache = {};
  function bodySprite(kind){
    if (!_cache[kind]) _cache[kind] = buildBodySprite(kind);
    return _cache[kind];
  }

  /* 按「想要的星球半径」绘制 —— 内部是固定尺寸纹理，按比例缩放 */
  function drawBody(ctx, sp, x, y, r){
    if (!sp) return;
    var k = r / sp.sphereR;
    var w = sp.size * k;
    ctx.drawImage(sp.canvas, x - w/2, y - w/2, w, w);
  }

  SH.loadTextures = loadTextures;
  SH.BODY_DEFS = BODY_DEFS;
  SH.bodySprite = bodySprite;
  SH.drawBody = drawBody;
  SH.BODY_KINDS = ['moon','mercury','venus','mars','jupiter','saturn','uranus','neptune','home','sun','star_blue','star_red'];
})(typeof GameGlobal !== 'undefined' ? GameGlobal : window);
