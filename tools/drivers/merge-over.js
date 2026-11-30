<script>
setTimeout(() => {
  __sim(30);
  const cv = document.getElementById('cv');
  const pe = (t,x,y) => new PointerEvent(t,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true});
  // 集中往中间倒，堆到顶触发结束
  const seq = [0.5,0.5,0.5,0.5,0.48,0.52,0.5,0.5,0.46,0.54,0.5,0.5,0.5,0.49,0.51,0.5,0.5,0.5,
               0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5];
  for (const fx of seq) {
    const r = cv.getBoundingClientRect();
    const X = r.left + r.width*fx, Y = r.top + r.height*0.9;
    cv.dispatchEvent(pe('pointerdown', X, Y));
    cv.dispatchEvent(pe('pointerup', X, Y));
    __sim(30);
  }
  __sim(400);
  window.__diagText += ' veil=' + document.getElementById('veil').className;
  __capture();
}, 0);
</script>
