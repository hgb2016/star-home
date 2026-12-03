#!/bin/bash
# 打包独立的 H5 版本到 dist/ —— 可直接拖到 Netlify / Vercel / 任意静态服务器
set -e
cd "$(dirname "$0")/.."
rm -rf dist
mkdir -p dist/js dist/images dist/audio

# 代码
cp mini/js/*.js dist/js/
# 素材
cp -R mini/images/* dist/images/
cp -R mini/audio/* dist/audio/

# PWA 图标与配置
cp -R h5/icons dist/icons
cp h5/manifest.webmanifest dist/

# 入口页：把 ../mini/ 改成同级
sed -e "s|SH.ASSET_BASE = '../mini/';|SH.ASSET_BASE = './';|" \
    -e 's|src="../mini/js/|src="js/|g' \
    h5/index.html > dist/index.html

# Service Worker 在 dist 里资源都是同级，无需改写
cp h5/sw.js dist/sw.js

echo "dist/ 打包完成：$(du -sh dist | cut -f1)"
echo "文件数：$(find dist -type f | wc -l | tr -d ' ')"
