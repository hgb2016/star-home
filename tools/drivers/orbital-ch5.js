<script>
setTimeout(() => {
  __sim(10);
  window.__goto(31);            // 第 32 关（第 6 章）
  __sim(6);
  const cv = document.getElementById('cv');
  const st = window.__dbg();
  const r = cv.getBoundingClientRect();
  const S = (x,y) => ({ x: r.left + x/900*r.width, y: r.top + y/600*r.height });
  const pe = (t,x,y) => new PointerEvent(t,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true});
  // 瞄准但不发射，展示拉弓 + 预览
  const p0 = S(st.start.x, st.start.y);
  cv.dispatchEvent(pe('pointerdown', p0.x, p0.y));
  __sim(2);
  const p1 = S(st.start.x - 90, st.start.y + 70);
  cv.dispatchEvent(pe('pointermove', p1.x, p1.y));
  __sim(4);
  window.__diagText += ' lv=32 planets=' + st.planets.length;
  __capture();
}, 0);
</script>
