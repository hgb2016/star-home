<script>
setTimeout(() => {
  __sim(10);
  window.__goto(38);            // 第 39 关（第 7 章 · 大气层）
  __sim(6);
  const cv = document.getElementById('cv');
  const st = window.__dbg();
  const r = cv.getBoundingClientRect();
  const S = (x,y) => ({ x: r.left + x/900*r.width, y: r.top + y/600*r.height });
  const pe = (t,x,y) => new PointerEvent(t,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true});
  const pull = { x: st.solution.vx/2.5, y: st.solution.vy/2.5 };
  const p0 = S(st.start.x, st.start.y);
  cv.dispatchEvent(pe('pointerdown', p0.x, p0.y));
  __sim(2);
  const p1 = S(st.start.x - pull.x, st.start.y - pull.y);
  cv.dispatchEvent(pe('pointermove', p1.x, p1.y));
  __sim(2);
  cv.dispatchEvent(pe('pointerup', p1.x, p1.y));
  // 逐帧推进，停在"刚进入大气层"的那一刻
  let hit = false;
  for (let f=0; f<420; f++){
    __sim(1);
    const d = window.__dbg();
    if (d.won || d.failMsg) break;
    for (const pl of d.planets){
      if (Math.hypot(d.probe.x-pl.x, d.probe.y-pl.y) < pl.r*1.55){ hit = true; break; }
    }
    if (hit) break;
  }
  window.__diagText += ' atmo=' + st.atmo + ' dip=' + st.dip + ' inAtmo=' + hit;
  __capture();
}, 0);
</script>
