<script>
setTimeout(() => {
  __sim(10);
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
  __sim(420);
  // 弹窗状态下把 canvas 移走，让结算面板单独出现在页面截图里
  setTimeout(() => { cv.remove(); __capture(); }, 1500);
}, 0);
</script>
