<script>
setTimeout(() => {
  const orb = document.getElementById('orb');
  const pe = (t,x,y) => new PointerEvent(t,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true});
  function click(){
    const r = orb.getBoundingClientRect();
    orb.dispatchEvent(pe('pointerdown', r.left+r.width/2, r.top+r.height/2));
  }
  function buyAll(){
    for (let pass=0; pass<50; pass++){
      const btns = [...document.querySelectorAll('.buy')];
      let done = false;
      for (let i=btns.length-1; i>=0; i--){
        if (!btns[i].disabled){ btns[i].click(); done = true; break; }
      }
      if (!done) break;
    }
  }
  __sim(20);
  // 前期靠点击起步，之后靠产出滚雪球
  for (let c=0; c<40; c++){ click(); __sim(3); }
  for (let round=0; round<150; round++){
    if (round % 6 === 0){ for (let c=0;c<8;c++){ click(); __sim(2); } }
    buyAll();
    __sim(90);
  }
  buyAll();
  __sim(30);
  window.__diagText += ' lv=' + document.querySelectorAll('.row:not(.locked)').length;
  __capture();
}, 0);
</script>
