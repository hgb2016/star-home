<script>
window.addEventListener('load', function(){
  try {
    __sim(30);                       // 让标题页先渲染几帧（按钮才会注册）
    const cv = document.getElementById('cv');
    const r = cv.getBoundingClientRect();
    const pe = function(t,x,y){ return new PointerEvent(t,{pointerId:1,clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true}); };
    const bx = window.innerWidth/2, by = window.innerHeight*0.78 + 26;
    cv.dispatchEvent(pe('pointerdown', bx, by));
    __sim(3);
    cv.dispatchEvent(pe('pointerup', bx, by));
    __sim(40);
    window.__diagText += ' screen=' + (window.SH ? window.SH.__screen() : 'noSH');
  } catch(e){ window.__diagText += ' EX:' + e.message; }
  __capture();
});
</script>
