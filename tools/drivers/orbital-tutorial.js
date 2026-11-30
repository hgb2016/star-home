<script>
setTimeout(() => {
  __sim(12);
  const cv = document.getElementById('cv');
  const st = window.__dbg();
  const r = cv.getBoundingClientRect();
  const S = (x,y) => ({ x: r.left + x/900*r.width, y: r.top + y/600*r.height });
  const pe = (t,x,y) => new PointerEvent(t,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true});
  // 故意拉歪，展示"偏离航线"反馈
  const p0 = S(st.start.x, st.start.y);
  cv.dispatchEvent(pe('pointerdown', p0.x, p0.y));
  __sim(2);
  const p1 = S(st.start.x - 90, st.start.y - 55);
  cv.dispatchEvent(pe('pointermove', p1.x, p1.y));
  __sim(2);
  cv.dispatchEvent(pe('pointerup', p1.x, p1.y));
  __sim(300);
  window.__diagText += ' lv=' + st.li;
  __capture();
}, 0);
</script>
