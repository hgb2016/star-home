#!/usr/bin/env python3
"""
headless 截图工具：解决 Chrome headless 不合成 canvas 图层的问题。
做法：用 toDataURL 取出 canvas 真实像素，再贴回页面截图对应位置。

用法:
  python3 tools/shoot.py <game.html> <out.png> <driver.js> [budget_ms] [w] [h]
"""
import base64, io, json, os, re, subprocess, sys, tempfile
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

CLOCK = r"""
<script>
(function(){
  let t = 0; const q = []; let capturing = true;
  const realRAF = window.requestAnimationFrame.bind(window);
  const T0 = Date.now();
  performance.now = () => t;
  Date.now = () => T0 + t;          // 游戏循环用 Date.now 算 dt，必须一起接管
  window.requestAnimationFrame = cb => { if (capturing){ q.push(cb); return 0; } return realRAF(cb); };
  window.__sim = n => { for (let i=0;i<n;i++){ t += 16.6667; const cbs = q.splice(0, q.length); for (const cb of cbs) cb(t); } };
  window.__capture = () => {
    const out = { canvases: [], diag: window.__diagText || '',
                  vw: window.innerWidth, vh: window.innerHeight };
    document.querySelectorAll('canvas').forEach(cv => {
      const r = cv.getBoundingClientRect();
      out.canvases.push({ rect:[r.left, r.top, r.width, r.height], url: cv.toDataURL('image/png') });
      cv.style.visibility = 'hidden';   // 防止页面截图里再出现一份
    });
    const s = document.createElement('script');
    s.type = 'application/json'; s.id = 'CAP'; s.textContent = JSON.stringify(out);
    document.body.appendChild(s);
  };
})();
</script>
"""


def run(html_path, out_png, driver_path, budget=9000, w=1280, h=860, dpr=2, query=''):
    src = open(html_path, encoding='utf-8').read()
    driver = open(driver_path, encoding='utf-8').read() if driver_path else ""
    marker = "<script>\n(() => {"
    if '<!-- CLOCK -->' in src:
        # 浏览器壳：显式注入点，时钟必须早于游戏脚本
        diag = "<script>window.__diagText='';addEventListener('error',function(e){window.__diagText+=(e.message||'')+'@'+(e.lineno||'?')+';';});</script>"
        src = src.replace('<!-- CLOCK -->', CLOCK + diag + driver, 1)
    elif marker in src:
        inject = CLOCK + "<script>window.__diagText='';addEventListener('error',e=>{window.__diagText+=(e.message||'')+'@'+(e.lineno||'?')+';';});</script>" + driver
        src = src.replace(marker, inject + marker, 1)
    else:  # 非 IIFE 结构，直接插到 </body> 前
        src = src.replace("</body>", CLOCK + driver + "</body>", 1)

    # 临时文件必须放在源文件同目录，否则多文件项目的相对路径会全部失效
    tmp = os.path.join(os.path.dirname(html_path), "_tmp-shoot.html")
    open(tmp, 'w', encoding='utf-8').write(src)

    prof = os.path.join(ROOT, ".chrome-prof")
    subprocess.run(["rm", "-rf", prof], check=False)

    base = ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
            "--allow-file-access-from-files", "--autoplay-policy=no-user-gesture-required",
            f"--user-data-dir={prof}", f"--force-device-scale-factor={dpr}",
            f"--virtual-time-budget={budget}"]
    # dump-dom 模式的视口比 screenshot 模式矮 WINDOW_OVERHEAD（headless 的窗口装饰）。
    # 两次运行视口不一致 → 布局不同 → canvas 贴图位置会偏，把 DOM 头部盖住。
    WINDOW_OVERHEAD = 143
    dump_common = [*base, f"--window-size={w},{h + WINDOW_OVERHEAD}"]
    shot_common = [*base, f"--window-size={w},{h}"]

    # 1) 取 canvas 真值
    dom = subprocess.run([CHROME, *dump_common, "--dump-dom", "file://" + tmp + query],
                         capture_output=True, text=True, timeout=180).stdout
    m = re.search(r'<script type="application/json" id="CAP">(.*?)</script>', dom, re.S)
    if not m:
        print("!! 未捕获到 CAP，页面可能报错"); return False
    cap = json.loads(m.group(1))
    if cap.get("diag"):
        print("   JS 错误:", cap["diag"])

    # 2) 页面截图
    subprocess.run(["rm", "-rf", prof], check=False)
    subprocess.run([CHROME, *shot_common, f"--screenshot={out_png}", "file://" + tmp + query],
                   capture_output=True, timeout=180)

    # 3) 合成
    # dump-dom 与 screenshot 两次运行的视口尺寸可能不一致，按实际视口归一化坐标，
    # 否则贴图位置会偏移、把 DOM 头部盖住。
    page = Image.open(out_png).convert("RGB")
    vw = cap.get("vw") or (page.width / dpr)
    vh = cap.get("vh") or (page.height / dpr)
    kx = page.width / (vw * dpr)
    ky = page.height / (vh * dpr)
    for c in cap["canvases"]:
        b64 = c["url"].split(",", 1)[1]
        cimg = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGBA")
        x, y, cw, ch = [v * dpr for v in c["rect"]]
        x *= kx; cw *= kx; y *= ky; ch *= ky
        cimg = cimg.resize((max(1, int(cw)), max(1, int(ch))), Image.LANCZOS)
        page.paste(cimg, (int(x), int(y)), cimg)   # 用 alpha 当遮罩，否则透明区会变黑
    page.save(out_png, optimize=True)

    os.remove(tmp); subprocess.run(["rm", "-rf", prof], check=False)
    print(f"   → {os.path.relpath(out_png, ROOT)}  ({len(cap['canvases'])} canvas)")
    return True


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) < 3:
        print(__doc__); sys.exit(1)
    ok = run(os.path.join(ROOT, a[0]), os.path.join(ROOT, a[1]), a[2],
             budget=int(a[3]) if len(a) > 3 else 9000,
             w=int(a[4]) if len(a) > 4 else 1280,
             h=int(a[5]) if len(a) > 5 else 860,
             dpr=2,
             query=a[6] if len(a) > 6 else '')
    sys.exit(0 if ok else 1)
