#!/usr/bin/env python3
"""《星轨》音效合成器 —— 全音调化版本

设计原则：
  1. 只用正弦 / 泛音 / 包络，不用噪声
     噪声听起来"脏"，和游戏的极简科幻感不搭
  2. 每个音都有明确的基频，靠音高和包络表达情绪
  3. 起音不要过陡（≥3ms），否则会产生宽带"咔"声
  4. 循环音首尾交叉淡化，保证无缝

用法: python3 tools/genaudio.py
"""
import numpy as np, wave, os

SR = 22050
OUT = os.path.join(os.path.dirname(__file__), '..', 'mini', 'audio')
os.makedirs(OUT, exist_ok=True)
rng = np.random.RandomState(20261127)

def t(s): return max(1, int(s * SR))
def ph(n): return np.arange(n) / SR

def sine(freq, n, phase=0.0):
    f = np.full(n, float(freq)) if np.isscalar(freq) else np.asarray(freq, float)
    return np.sin(2*np.pi*np.cumsum(f)/SR + phase)

def tone(freq, n, harmonics=(1.0,), detune=0.0):
    """基础音：freq 可为标量或数组（扫频）；harmonics 为各次谐波权重"""
    out = np.zeros(n)
    for k, w in enumerate(harmonics, start=1):
        if w == 0: continue
        out += sine(freq * k * (1 + detune*(k-1)), n) * w
    return out

def adsr(n, a=0.008, d=0.10, s=0.55, r=0.30):
    e = np.ones(n)
    ai, di, ri = min(n, t(a)), min(n, t(d)), min(n, t(r))
    if ai > 1: e[:ai] = np.linspace(0, 1, ai) ** 0.75
    if di > 1: e[ai:ai+di] = np.linspace(1, s, di)
    body = n - ai - di - ri
    if body > 0: e[ai+di:ai+di+body] = s
    if ri > 1: e[-ri:] *= np.linspace(1, 0, ri) ** 1.6
    return e

def expd(n, tau, start=0.0):
    k = np.arange(n) / SR
    return np.exp(-np.maximum(0, k - start) / tau)

def noise(n, seed=None):
    r = np.random.RandomState(seed) if seed is not None else rng
    return r.randn(n)

def bp(sig, lo, hi):
    """FFT 带通（软边缘）"""
    n = len(sig)
    S = np.fft.rfft(sig); f = np.fft.rfftfreq(n, 1/SR)
    lo_e = np.exp(-((f - lo) / (lo * 0.3 + 1)) ** 2 * 4)
    hi_e = np.exp(-((f - hi) / (hi * 0.3 + 1)) ** 2 * 4)
    band = np.minimum(np.where(f >= lo, 1.0, lo_e), np.where(f <= hi, 1.0, hi_e))
    band[f < lo * 0.5] = 0
    band[f > hi * 2] = 0
    return np.fft.irfft(S * band, n)

def lp(sig, cut):
    n = len(sig)
    S = np.fft.rfft(sig); f = np.fft.rfftfreq(n, 1/SR)
    return np.fft.irfft(S * (1 / (1 + (f / cut) ** 4)), n)

def pink(n, seed=1):
    """1/f 噪声（比白噪声柔和，接近自然界的风声）"""
    rng2 = np.random.RandomState(seed)
    w = rng2.randn(n)
    W = np.fft.rfft(w)
    f = np.fft.rfftfreq(n, 1/SR)
    f[0] = f[1] if len(f) > 1 else 1.0
    return np.fft.irfft(W / np.sqrt(f), n)

def reson(imp, freq, decay):
    """二阶谐振器：给冲激加一个衰减的共振尾音（模拟木头/橡胶的共鸣）"""
    n = len(imp)
    out = np.zeros(n)
    w = 2*np.pi*freq/SR
    r = np.exp(-1.0/(decay*SR))
    a1 = 2*r*np.cos(w); a2 = -r*r
    for i in range(2, n):
        out[i] = imp[i] + a1*out[i-1] + a2*out[i-2]
    return out

def qf(f, T):
    """把频率量化到 T 秒内整数个周期 —— 循环音的相位才会在接缝处闭合"""
    return max(1, round(f * T)) / T

def qsweep(f0, f1, T, n):
    """扫频也要相位闭合：(f0+f1)/2 在 T 内必须是整数周期"""
    m = (f0 + f1) / 2 * T
    f1 = 2 * round(m) / T - f0
    return np.linspace(f0, f1, n)

def seamless(sig, xf=0.15):
    n = min(t(xf), len(sig)//3)
    if n < 2: return sig
    out = sig[:-n].copy()
    a = np.linspace(0, 1, n)
    out[:n] = sig[:n]*a + sig[len(sig)-n:]*(1-a)
    return out

def norm(sig, peak=0.9):
    m = np.max(np.abs(sig))
    return sig * (peak/m) if m > 1e-9 else sig

def save(name, sig, gain=0.9):
    sig = norm(np.nan_to_num(sig), gain)
    data = (np.clip(sig, -1, 1)*32767).astype('<i2').tobytes()
    p = os.path.join(OUT, name + '.wav')
    with wave.open(p, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(data)
    print(f'  {name:10s} {os.path.getsize(p)/1024:6.1f} KB  {len(sig)/SR*1000:5.0f}ms')

# ═══ 1. 蓄力（循环）—— 生成 4 个候选，玩家自选 ═══
T = 1.0; n = t(T); p = ph(n)

# ── 候选 A：橡皮筋黏滑摩擦（物理模型）──
rngA = np.random.RandomState(7)
bedA = lp(noise(n, seed=31), 420) * 0.30
impA = np.zeros(n)
for e in range(12):
    pos = int(n*(e+0.5)/12) + rngA.randint(-40, 40)
    if pos < 2 or pos >= n-2: continue
    L = t(0.035)
    burst = bp(noise(L, seed=40+e), 700+rngA.randint(0,500), 2600) * np.exp(-np.arange(L)/(0.008*SR))
    tail = reson(np.concatenate([[1.0], np.zeros(t(0.05)-1)]), rngA.uniform(500,1100), 0.02)
    seg = np.convolve(burst, tail[:t(0.05)], mode='full')[:L]
    end = min(n, pos+len(seg)); impA[pos:end] += seg[:end-pos]*(0.55+0.45*rngA.rand())
save('charge_a', bedA*0.5 + bp(impA, 350, 3200)*1.5, 0.62)

# ── 候选 B：愤怒的小鸟风——低音 rubber + 强颗粒 ──
f0 = qf(150, T)
bodyB = (sine(f0, n)*0.45 + sine(f0*2, n)*0.28 + sine(f0*3, n)*0.16 + sine(f0*4, n)*0.10)
grainB = 0.62 + 0.38*(np.sin(2*np.pi*qf(30, T)*p)**2)
save('charge_b', (bodyB*grainB + lp(noise(n, seed=33), 700)*0.22), 0.60)

# ── 候选 C：低频引擎/能量震动（无音高感）──
engC = (sine(qf(62, T), n)*0.50 + sine(qf(93, T), n)*0.22 + sine(qf(124, T), n)*0.12)
engC *= 0.72 + 0.28*np.sin(2*np.pi*qf(7, T)*p)
shake = bp(noise(n, seed=35), 90, 320) * 0.35
save('charge_c', (engC + shake) * 0.9, 0.62)

# ── 候选 E：真实拉弓 —— 连续摩擦 + 木质共鸣 ──
# 真实拉弓不是"咚咚"的离散脉冲，而是**连续不断的吱呀声**（门轴/琴弦那种）。
# 三个要素：
#   1. 连续带通噪声（摩擦底）—— 频段 260~1900Hz，这是摩擦声的主体
#   2. 不规则包络 —— 黏滑产生的是粗糙、抖动的强弱变化，不是规律起伏
#   3. 低频木质共鸣 —— 弓身弯曲的"呜"声（140~420Hz）
# 包络用整数周期正弦叠加构造（看起来不规律，但严格周期 → 循环无缝）
T = 1.0; n = t(T); p = ph(n)
envE = (0.50 +
        0.26*np.sin(2*np.pi*qf(3, T)*p) +
        0.15*np.sin(2*np.pi*qf(7, T)*p + 1.1) +
        0.09*np.sin(2*np.pi*qf(13, T)*p + 2.3))
envE = np.clip(envE, 0.08, 1.0)

fricE  = bp(noise(n, seed=51), 260, 1900) * envE        # 摩擦主体
bodyE  = bp(noise(n, seed=55), 140, 420) * envE * 0.70  # 弓身木质共鸣
strE   = sine(qf(1250, T), n) * 0.028 * envE            # 弦的细丝声
save('charge_e', seamless(fricE*0.85 + bodyE + strE, 0.22), 0.66)

# ── 候选 F：拉橡皮筋 —— 低频嗡嗡 + 不规则颗粒 ──
# 橡皮筋拉伸的听感本质是：一根低沉的"嗡嗡"音，被粗糙的摩擦调制成"啦啦啦"。
# 三个要素缺一不可：
#   1. 低基频 110Hz + 强泛音（1:2:3:4:5）→ 发出"嗡"的橡皮肉感，不是乐器
#   2. 不规则高频颗粒（30~70Hz 随机段长）→ 摩擦的"啦啦"粗糙感
#      ★ 关键：颗粒必须**不规则**。规律的 LFO 会变成电子颤音。
#   3. 极低频底 55Hz → 橡皮被拉伸时的重量感
T = 1.0; n = t(T); p = ph(n)
rngF = np.random.RandomState(61)

# —— 基体：强泛音的低沉嗡鸣
f0 = qf(110, T)
bodyF = (sine(f0,     n) * 0.40 +
         sine(f0 * 2, n) * 0.24 +
         sine(f0 * 3, n) * 0.14 +
         sine(f0 * 4, n) * 0.08 +
         sine(f0 * 5, n) * 0.05)
subF  = sine(qf(55, T), n) * 0.16

# —— 不规则颗粒包络：随机长度段 + 平滑
seg = rngF.randint(400, 1100, size=100)           # 每段 18~50ms → 20~55Hz
raw = np.repeat(rngF.rand(100), seg)[:n]
if len(raw) < n: raw = np.pad(raw, (0, n - len(raw)), mode='wrap')
win = int(SR * 0.004)                             # 4ms 平滑，保留粗糙但去掉爆音
envF = np.convolve(raw, np.hanning(win)/np.hanning(win).sum(), mode='same')
envF = 0.30 + 0.70 * np.clip(envF * 1.6, 0, 1)    # 动态范围拉大 → 更"喇"

# —— 摩擦噪声（少量，给齿感）
fricF = bp(noise(n, seed=63), 500, 2200) * 0.12 * envF

outF = (bodyF + subF) * envF + fricF
save('charge_f', seamless(outF, 0.15), 0.68)

# ── 候选 D：金属弹簧"铮"——高频谐振 ──
rngD = np.random.RandomState(9)
met = np.zeros(n)
for e in range(9):
    pos = int(n*(e+0.5)/9)
    L = t(0.12)
    exc = np.concatenate([[1.0], np.zeros(L-1)])
    v = reson(exc, 1600 + rngD.randint(-200, 300), 0.030)
    v2 = reson(exc, 2700 + rngD.randint(-300, 400), 0.018)
    seg = (v*0.6 + v2*0.35) * (0.5+0.5*rngD.rand())
    end = min(n, pos+len(seg)); met[pos:end] += seg[:end-pos]
save('charge_d', met + lp(noise(n, seed=37), 300)*0.12, 0.55)

# ═══ 1b. 蓄力双层：底层摩擦 + 上层张力 ═══
# 单层音效无法表现"越拉越紧"。改成两层独立控制音量：
#   底层 charge_lo：始终存在，柔和低频摩擦（随拉力渐强）
#   上层 charge_hi：拉过 40% 之后才淡入的张力高音（弦绷紧的感觉）
T = 1.0; n = t(T); p = ph(n)

rngL = np.random.RandomState(71)
segL = rngL.randint(400, 1000, size=80)
rawL = np.repeat(rngL.rand(80), segL)[:n]
if len(rawL) < n: rawL = np.pad(rawL, (0, n-len(rawL)), mode='wrap')
_k = int(SR*0.005)
envL = np.convolve(rawL, np.hanning(_k)/np.hanning(_k).sum(), mode='same')
envL = 0.55 + 0.45*np.clip(envL*1.5, 0, 1)
lo_body = sine(qf(88, T), n) * 0.26 + sine(qf(132, T), n) * 0.14
lo_fric = bp(noise(n, seed=73), 120, 700) * 0.85
save('charge_lo', seamless((lo_body + lo_fric) * envL, 0.18), 0.62)

hi_tone = sine(qf(1040, T), n) * 0.50 + sine(qf(1560, T), n) * 0.30
hi_vib  = 0.72 + 0.28*np.sin(2*np.pi*qf(5.5, T)*p)
hi_air  = bp(noise(n, seed=75), 2000, 5000) * 0.10
save('charge_hi', seamless(hi_tone * hi_vib + hi_air, 0.18), 0.55)

# ═══ 2. 发射 —— 低频冲击 + 上滑 ═══
n = t(0.90); p = ph(n)
out = np.zeros(n)
# 低频冲击：220→50Hz 下扫
k = t(0.35)
out[:k] += tone(np.linspace(220, 50, k), k, (1.0, 0.25, 0.08)) * expd(k, 0.10) * 0.95
# 上滑哨音：260→1100Hz
k2 = t(0.45)
out[t(0.015):t(0.015)+k2] += tone(np.linspace(260, 1100, k2), k2, (1.0, 0.22)) \
    * adsr(k2, 0.006, 0.08, 0.5, 0.30) * 0.42
# 高音"叮"：释放瞬间的清脆点
k3 = t(0.30)
out += np.concatenate([np.zeros(t(0.01)), tone(1320, k3, (1.0, 0.35, 0.12)) * expd(k3, 0.06) * 0.30,
                       np.zeros(max(0, n - t(0.01) - k3))])[:n]
save('launch', out * adsr(n, 0.004, 0.12, 0.55, 0.40), 0.88)

# ═══ 3. 飞行（循环）—— 2 个候选 ═══
T = 1.2; n = t(T); p = ph(n)

# A：风噪为主
airA = bp(pink(n, seed=11), 200, 1500) * (0.80 + 0.20*np.sin(2*np.pi*qf(0.9, T)*p))
whA  = bp(pink(n, seed=13), 1800, 3400) * 0.12
engA = sine(qf(48, T), n)*0.16 + sine(qf(96, T), n)*0.08
save('flight_a', seamless(airA + whA + engA, 0.25), 0.70)

# B：低频引擎为主（更"飞船"，少风噪）
engB = (sine(qf(52, T), n)*0.42 + sine(qf(104, T), n)*0.20 + sine(qf(156, T), n)*0.10)
engB *= 0.80 + 0.20*np.sin(2*np.pi*qf(4.0, T)*p)
airB = bp(pink(n, seed=15), 300, 900) * 0.35
save('flight_b', seamless(engB + airB, 0.25), 0.70)

# ═══ 4. 收集信标 —— 铃声 ═══
n = t(0.60)
bell = (tone(1320, n, (1.0, 0.42, 0.18, 0.08)) * expd(n, 0.14) +
        tone(1980, n, (1.0,)) * expd(n, 0.07) * 0.18)
save('beacon', bell * adsr(n, 0.004, 0.03, 0.6, 0.25), 0.62)

# ═══ 5. 抵达 —— 冲击 + 上行琶音 + 闪花 ═══
n = t(1.60)
out = np.zeros(n)
k = t(0.30)
out[:k] += tone(np.linspace(180, 60, k), k, (1.0, 0.3)) * expd(k, 0.09) * 0.75
for i, f0 in enumerate([523.25, 659.25, 783.99, 1046.5, 1318.5, 1568]):
    m = t(1.00); st = t(0.08) + int(i*t(0.075)); e = min(n, st+m)
    if e <= st: continue
    L = e - st
    out[st:e] += tone(f0, L, (1.0, 0.34, 0.14, 0.06)) * expd(L, 0.30) * adsr(L, 0.006, 0.08, 0.6, 0.3) * 0.42
sp = t(0.55); st2 = t(0.32)
out[st2:st2+min(sp, n-st2)] += tone(3140, min(sp, n-st2), (1.0, 0.3)) * expd(min(sp, n-st2), 0.12) * 0.16
save('arrive', out, 0.80)

# ═══ 6. 撞毁 —— 闷响 + 金属碎裂 ═══
n = t(0.90)
out = np.zeros(n)
k = t(0.32)
out[:k] += tone(np.linspace(190, 42, k), k, (1.0, 0.28, 0.10)) * expd(k, 0.11) * 0.95
for f0, tau, w in [(517, 0.09, 0.30), (803, 0.07, 0.22), (1240, 0.05, 0.15), (1873, 0.04, 0.09)]:
    kk = t(0.35)
    out[:kk] += tone(f0, kk, (1.0, 0.3)) * expd(kk, tau) * w
save('crash', out * adsr(n, 0.003, 0.08, 0.5, 0.4), 0.92)

# ═══ 7. 烧毁 —— 下坠警报 ═══
n = t(1.30); p = ph(n)
f = np.linspace(880, 180, n)
sig = tone(f, n, (1.0, 0.35, 0.15, 0.06)) * 0.60
sig += tone(f*0.5, n, (1.0,)) * 0.20
sig *= 0.72 + 0.28*np.sin(2*np.pi*p*5.0)          # 5Hz 颤动，像失控
sig += tone(np.linspace(140, 45, n), n, (1.0,)) * expd(n, 0.5) * 0.35
save('burn', sig * adsr(n, 0.012, 0.15, 0.65, 0.45), 0.82)

# ═══ 8. 掠过行星 —— 双向扫频（多普勒）═══
n = t(1.25); p = ph(n)
up   = tone(np.linspace(58, 118, n), n, (1.0, 0.3, 0.1)) * 0.55
down = tone(np.linspace(118, 58, n), n, (1.0, 0.3, 0.1)) * 0.55
bell = tone(np.linspace(220, 440, n), n, (1.0, 0.25)) * (np.abs(np.sin(2*np.pi*p*0.8))**6) * 0.22
save('gravity', (up + down + bell) * adsr(n, 0.18, 0.2, 0.7, 0.45), 0.66)

# ═══ 9. 按钮 —— 短促木质点 ═══
n = t(0.10)
click = tone(1240, n, (1.0, 0.45)) + tone(1860, n, (1.0,)) * 0.35
save('tap', click * expd(n, 0.018) * adsr(n, 0.003, 0.01, 0.5, 0.05), 0.45)

# ═══ 10. 提示 —— 柔和双音 ═══
n = t(0.55)
a = tone(880, n, (1.0, 0.3, 0.1)) * 0.55 + tone(1174, n, (1.0, 0.2)) * 0.32
save('hint', a * expd(n, 0.18) * adsr(n, 0.010, 0.05, 0.6, 0.3), 0.5)

print('\n全部生成完毕（全音调化，无噪声层）')
