// 天体离屏渲染（小程序版）：wx.createOffscreenCanvas + module.exports
function offscreen(w, h){
  var c = wx.createOffscreenCanvas({ type: '2d', width: w, height: h });
  c.width = w; c.height = h;
  return c;
}


  function mulberry32(a){
    return function(){
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  const BODY_DEFS = {
    moon:    { nm:'月球',   a:'#dedacd', b:'#4f4a41', craters:16, atmo:null,                    ring:false },
    mercury: { nm:'水星',   a:'#b9a795', b:'#453c34', craters:20, atmo:null,                    ring:false },
    venus:   { nm:'金星',   a:'#f6e0a0', b:'#7d5c1c', craters:0,  atmo:'rgba(255,226,150,.55)', ring:false, clouds:true },
    mars:    { nm:'火星',   a:'#e2744a', b:'#4e1c0c', craters:9,  atmo:'rgba(255,150,100,.30)', ring:false, caps:true },
    jupiter: { nm:'木星',   a:'#ecc9a2', b:'#6d4523', craters:0,  atmo:'rgba(255,222,180,.38)', ring:false, bands:true, spot:'#c0583a' },
    saturn:  { nm:'土星',   a:'#f2dfae', b:'#755c30', craters:0,  atmo:'rgba(255,238,196,.34)', ring:true,  bands:true },
    uranus:  { nm:'天王星', a:'#c2f0f4', b:'#2c7480', craters:0,  atmo:'rgba(170,242,250,.50)', ring:false, bands:true },
    neptune: { nm:'海王星', a:'#6280ea', b:'#101a58', craters:0,  atmo:'rgba(110,160,255,.52)', ring:false, bands:true, spot:'#0b1650' },
    home:    { nm:'新家园', a:'#86cdf2', b:'#143f5e', craters:0,  atmo:'rgba(150,235,255,.62)', ring:false, land:true, clouds:true }
  };

  function hexMix(h1, h2, t){
    const P = h => [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];
    const A = P(h1), B = P(h2);
    return 'rgb(' + (A[0]+(B[0]-A[0])*t|0) + ',' + (A[1]+(B[1]-A[1])*t|0) + ',' + (A[2]+(B[2]-A[2])*t|0) + ')';
  }

  function buildBodySprite(kind, R){
    const d = BODY_DEFS[kind] || BODY_DEFS.moon;
    const pad = R*0.5 + (d.ring ? R*1.1 : 0) + (d.atmo ? R*0.42 : 0) + 6;
    const size = Math.ceil((R + pad) * 2);
    const SC = 2;
    const cvs = A.createCanvas(size*SC, size*SC);
    cvs.width = size*SC; cvs.height = size*SC;
    const g = cvs.getContext('2d');
    g.scale(SC, SC);
    const cx = size/2, cy = size/2;
    const rnd = mulberry32(kind.length*7919 + Math.round(R*7));

    function rings(half){
      g.save();
      g.beginPath();
      if (half === 'back') g.rect(0, 0, size, cy); else g.rect(0, cy, size, size-cy);
      g.clip();
      for (let k = 1.28; k <= 2.30; k += 0.012){
        const fade = k < 1.42 ? 0.22 : k < 1.52 ? 0.05 : k < 1.72 ? 0.44 : k < 1.86 ? 0.08 : 0.24;
        g.strokeStyle = 'rgba(242,228,194,' + fade + ')';
        g.lineWidth = R*0.016;
        g.beginPath(); g.ellipse(cx, cy, R*k, R*k*0.34, -0.30, 0, 7); g.stroke();
      }
      g.restore();
    }

    if (d.ring) rings('back');

    if (d.atmo){
      const ag = g.createRadialGradient(cx, cy, R*0.90, cx, cy, R*1.46);
      ag.addColorStop(0, d.atmo);
      ag.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = ag;
      g.beginPath(); g.arc(cx, cy, R*1.46, 0, 7); g.fill();
    }

    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, 7); g.clip();

    const base = g.createRadialGradient(cx-R*0.34, cy-R*0.38, R*0.05, cx, cy, R*1.26);
    base.addColorStop(0, d.a);
    base.addColorStop(0.5, hexMix(d.a, d.b, 0.5));
    base.addColorStop(1, d.b);
    g.fillStyle = base;
    g.fillRect(cx-R, cy-R, R*2, R*2);

    if (d.bands){
      for (let y = -R; y < R; y += 1.1){
        const t = y/R;
        const hw = R*Math.sqrt(Math.max(0, 1-t*t));
        const b = 0.5 + 0.5*Math.sin(t*15 + Math.sin(t*4.7)*2.3);
        g.globalAlpha = 0.07 + b*0.20;
        g.fillStyle = b > 0.5 ? d.b : '#ffffff';
        g.fillRect(cx-hw, cy+y, hw*2, 1.3);
      }
      g.globalAlpha = 1;
    }

    if (d.land){
      // 每块大陆 = 若干个重叠的圆，叠出来才像陆地，不像碎片
      for (let i = 0; i < 5; i++){
        const ang = rnd()*6.283, dist = Math.sqrt(rnd())*R*0.66;
        const px = cx + Math.cos(ang)*dist, py = cy + Math.sin(ang)*dist;
        const baseR = R*(0.16 + rnd()*0.16);
        g.fillStyle = i % 3 === 2 ? '#7d7038' : '#3f7a45';
        const lobes = 4 + Math.floor(rnd()*3);
        for (let k = 0; k < lobes; k++){
          const a2 = rnd()*6.283, dd = baseR*(0.15 + rnd()*0.75);
          g.beginPath();
          g.arc(px + Math.cos(a2)*dd, py + Math.sin(a2)*dd, baseR*(0.42 + rnd()*0.5), 0, 7);
          g.fill();
        }
      }
      // 极淡的浅色高光，只用来柔化轮廓
      g.globalAlpha = 0.10;
      g.fillStyle = '#cfeecf';
      for (let i = 0; i < 4; i++){
        const ang = rnd()*6.283, dist = Math.sqrt(rnd())*R*0.55;
        g.beginPath();
        g.arc(cx + Math.cos(ang)*dist, cy + Math.sin(ang)*dist, R*(0.16+rnd()*0.14), 0, 7);
        g.fill();
      }
      g.globalAlpha = 1;
    }

    if (d.craters){
      for (let i = 0; i < d.craters; i++){
        const ang = rnd()*6.283, dist = Math.sqrt(rnd())*R*0.95;
        const px = cx+Math.cos(ang)*dist, py = cy+Math.sin(ang)*dist;
        const cr = (R*0.035 + rnd()*R*0.10) * (1 - dist/R*0.42);
        g.fillStyle = 'rgba(0,0,0,.20)';
        g.beginPath(); g.arc(px, py, cr, 0, 7); g.fill();
        g.strokeStyle = 'rgba(255,255,255,.14)';
        g.lineWidth = Math.max(0.6, cr*0.13);
        g.beginPath(); g.arc(px-cr*0.10, py-cr*0.10, cr*0.88, 0, 7); g.stroke();
      }
    }

    if (d.spot){
      const sx = cx + R*0.20, sy = cy + R*0.24;
      const rg = g.createRadialGradient(sx, sy, 0, sx, sy, R*0.30);
      rg.addColorStop(0, d.spot);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = 0.65;
      g.fillStyle = rg;
      g.beginPath(); g.ellipse(sx, sy, R*0.30, R*0.16, 0, 0, 7); g.fill();
      g.globalAlpha = 1;
    }

    if (d.caps){
      g.fillStyle = 'rgba(255,255,255,.50)';
      g.beginPath(); g.ellipse(cx, cy-R*0.86, R*0.40, R*0.16, 0, 0, 7); g.fill();
    }

    if (d.clouds){
      // 每一簇云 = 几个极低透明度的椭圆叠合，边缘自然虚化
      for (let i = 0; i < 9; i++){
        const ang = rnd()*6.283, dist = Math.sqrt(rnd())*R*0.88;
        const px = cx + Math.cos(ang)*dist, py = cy + Math.sin(ang)*dist;
        const rr = R*(0.13 + rnd()*0.14);
        const rot = rnd()*3;
        for (let k = 0; k < 4; k++){
          g.globalAlpha = 0.05 + rnd()*0.06;
          g.fillStyle = '#ffffff';
          g.beginPath();
          g.ellipse(px + (rnd()-0.5)*rr, py + (rnd()-0.5)*rr*0.5,
                    rr*(0.9+rnd()*0.9), rr*(0.32+rnd()*0.3), rot + k*0.15, 0, 7);
          g.fill();
        }
      }
      g.globalAlpha = 1;
    }

    const sh = g.createRadialGradient(cx-R*0.32, cy-R*0.34, R*0.12, cx-R*0.02, cy, R*1.62);
    sh.addColorStop(0,    'rgba(255,250,236,.24)');
    sh.addColorStop(0.40, 'rgba(0,0,0,0)');
    sh.addColorStop(0.76, 'rgba(8,5,18,.34)');
    sh.addColorStop(1,    'rgba(3,2,9,.88)');
    g.fillStyle = sh;
    g.fillRect(cx-R, cy-R, R*2, R*2);

    g.restore();

    g.strokeStyle = 'rgba(190,215,255,.26)';
    g.lineWidth = 1;
    g.beginPath(); g.arc(cx, cy, R-0.6, 0, 7); g.stroke();

    if (d.ring) rings('front');

    return { canvas: cvs, size: size, half: size/2 };
  }

  const _spriteCache = new Map();
  function bodySprite(kind, R){
    const key = kind + '|' + Math.round(R);
    let sp = _spriteCache.get(key);
    if (!sp){ sp = buildBodySprite(kind, R); _spriteCache.set(key, sp); }
    return sp;
  }



module.exports = {
  BODY_DEFS: BODY_DEFS,
  bodySprite: bodySprite,
  BODY_KINDS: ['moon','mercury','venus','mars','jupiter','saturn','uranus','neptune','home']
};
