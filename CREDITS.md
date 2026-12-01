# 素材来源与授权

## 行星贴图

`mini/images/planets/*.jpg`

- **来源**：[Solar System Scope](https://www.solarsystemscope.com/textures/) — "Textures for 3D, graphic design and Photoshop"
- **作者**：Solar System Scope
- **授权**：[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- **处理**：由 2048×1024 等距圆柱投影原图缩放至 512×256（JPEG q82）

覆盖天体：月球、水星、金星（地表）、地球、火星、木星、土星、天王星、海王星、太阳

**派生恒星**（`star_blue` / `star_red`）：以上太阳贴图做色彩分级得到，
非独立素材，同样适用 CC BY 4.0 署名要求。

## 星空 / 星云背景

`mini/images/bg_nebula.jpg`

- **来源**：[Solar System Scope](https://www.solarsystemscope.com/textures/) — `2k_stars_milky_way.jpg`
- **授权**：[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- **处理**：2048×1024 → 1024×512，亮度 0.85，JPEG q80

> **CC BY 4.0 要求署名。** 游戏内「天体图鉴」页底部已标注，`docs/` 与商店页也应保留同样的署名。
> 若后续购买商业授权贴图，可移除该署名要求。

## 音效

**蓄力音 `charge.wav` 是真实录音**（不是合成）：

- **素材**：[Creaky light wooden door](https://opengameart.org/content/creaky-light-wooden-door)
- **作者**：fractilegames
- **授权**：[CC-BY 3.0](https://creativecommons.org/licenses/by/3.0/)
- **处理**：取 0.15~1.45s 段 → 单声道 → 22.05kHz → 低通 2.5kHz → 提升低频 → 交叉淡化循环

> **CC-BY 3.0 要求署名。** 上线时商店页需注明"音效：fractilegames (CC-BY 3.0)"。

## 背景音乐

`mini/audio/music.mp3`

- **素材**：[Ambient Loop](https://opengameart.org/content/ambient-relaxing-loop)
- **作者**：isaiah658
- **授权**：[CC0](https://creativecommons.org/publicdomain/zero/1.0/)（公共领域，无需署名）
- **处理**：24.5s 原曲 → 单声道 22.05kHz → 1 秒交叉淡化循环 → 归一化到 -3dB → MP3 64kbps（184KB）

## 音效（合成部分）

`mini/audio/*.wav`

- **来源**：本项目用 `tools/genaudio.py` 程序合成，无第三方素材、无授权要求
- **格式**：22.05kHz 单声道 WAV（循环音效需要无损接缝，不能用 MP3）
- 10 个音效：蓄力(循环) / 发射 / 飞行(循环) / 收集 / 抵达 / 撞毁 / 烧毁 / 引力掠过 / 点击 / 提示

## 程序化渲染

除行星贴图外，以下内容均为代码绘制，无第三方素材：

- 星空背景、星云
- 探测器、信标、弹道拖尾
- 大气层光晕、土星环
- 全部 UI 与字体排版（使用系统字体）

## 字体

目前使用系统字体栈（PingFang SC / Songti SC / SF Pro），未嵌入字体文件。

如需嵌入了商用字体，请在本文件补充授权信息。
