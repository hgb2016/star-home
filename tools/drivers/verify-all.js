<script>
setTimeout(() => {
  __sim(10);
  const cv = document.getElementById('cv');
  const r = cv.getBoundingClientRect();
  const S = (x,y) => ({ x: r.left + x/900*r.width, y: r.top + y/600*r.height });
  const pe = (t,x,y) => new PointerEvent(t,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true});
  const bad = [];
  const N = window.__total();
  for (let i=0;i<N;i++){
    window.__goto(i);
    __sim(3);
    const st = window.__dbg();
    const pull = { x: st.solution.vx/2.5, y: st.solution.vy/2.5 };
    const p0 = S(st.start.x, st.start.y);
    cv.dispatchEvent(pe('pointerdown', p0.x, p0.y));
    __sim(2);
    const p1 = S(st.start.x - pull.x, st.start.y - pull.y);
    cv.dispatchEvent(pe('pointermove', p1.x, p1.y));
    __sim(2);
    cv.dispatchEvent(pe('pointerup', p1.x, p1.y));
    let ok = false;
    for (let f=0; f<40; f++){ __sim(10); if (window.__dbg().won){ ok = true; break; } }
    if (!ok) bad.push(i+1);
  }
  const d = document.createElement('div'); d.id='VR';
  d.textContent = 'checked=' + N + ' failed=' + (bad.length ? '[' + bad.join(',') + ']' : '无');
  document.body.appendChild(d);
}, 0);
</script>
