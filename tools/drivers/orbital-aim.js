<script>
setTimeout(() => {
  __sim(12);
  const cv = document.getElementById('cv');
  const st = window.__dbg();
  const r = cv.getBoundingClientRect();
  const S = (x,y) => ({ x: r.left + x/900*r.width, y: r.top + y/600*r.height });
  const pe = (t,x,y) => new PointerEvent(t,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true});
  const p0 = S(st.start.x, st.start.y);
  cv.dispatchEvent(pe('pointerdown', p0.x, p0.y));
  __sim(2);
  const p1 = S(st.start.x - 96, st.start.y + 62);
  cv.dispatchEvent(pe('pointermove', p1.x, p1.y));
  __sim(4);
  window.__diagText += ' li=' + st.li + ' beacons=' + (st.beacons||0);
  __capture();
}, 0);
</script>
