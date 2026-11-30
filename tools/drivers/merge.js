<script>
setTimeout(() => {
  __sim(30);
  const cv = document.getElementById('cv');
  const pe = (type,x,y) => new PointerEvent(type,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true});
  const seq = [0.18,0.40,0.62,0.82,0.28,0.70,0.50,0.22,0.66,0.44,0.88,0.34,0.56,0.74,0.30,0.60,0.48,0.76];
  for (const fx of seq) {
    const r = cv.getBoundingClientRect();
    const X = r.left + r.width*fx, Y = r.top + r.height*0.9;
    cv.dispatchEvent(pe('pointerdown', X, Y));
    cv.dispatchEvent(pe('pointerup', X, Y));
    __sim(36);
  }
  __sim(300);
  __capture();
}, 0);
</script>
