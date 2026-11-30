<script>
setTimeout(() => {
  __sim(12);
  document.getElementById('btnSkip').click();   // 跳到第 2 关（有行星）
  __sim(6);
  const cv = document.getElementById('cv');
  const st = window.__dbg();
  const r = cv.getBoundingClientRect();
  const S = (x,y) => ({ x: r.left + x/900*r.width, y: r.top + y/600*r.height });
  const pe = (t,x,y) => new PointerEvent(t,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true});
  // 直冲最近的行星，制造撞毁
  let best = st.planets[0], bd = 1e9;
  for (const p of st.planets){
    const d = Math.hypot(p.x-st.start.x, p.y-st.start.y);
    if (d < bd){ bd = d; best = p; }
  }
  const ux = (best.x-st.start.x)/bd, uy = (best.y-st.start.y)/bd;
  const pull = 120;
  const p0 = S(st.start.x, st.start.y);
  cv.dispatchEvent(pe('pointerdown', p0.x, p0.y));
  __sim(2);
  const p1 = S(st.start.x - ux*pull, st.start.y - uy*pull);
  cv.dispatchEvent(pe('pointermove', p1.x, p1.y));
  __sim(2);
  cv.dispatchEvent(pe('pointerup', p1.x, p1.y));
  // 一直跑到出现失败提示为止
  for (let i=0;i<200;i++){
    __sim(6);
    if (window.__dbg().failMsg) break;
  }
  window.__diagText += ' msg=' + window.__dbg().failMsg;
  __capture();
}, 0);
</script>
