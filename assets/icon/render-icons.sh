#!/bin/sh
# 用 Chrome 无头模式渲染 SVG（支持渐变、阴影和透明背景）。
set -e
cd "$(dirname "$0")"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
for f in icon icon-macos icon-android-fg icon-android-bg icon-android-mono; do
  size=$(sed -n 's/.*width="\([0-9]*\)".*/\1/p' "$f.svg" | head -1)
  printf '<html><body style="margin:0;background:transparent"><img src="%s.svg" width="%s" height="%s"></body></html>' "$f" "$size" "$size" > ".render-$f.html"
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
    --window-size="$size,$size" --screenshot="$PWD/$f.png" "file://$PWD/.render-$f.html" >/dev/null 2>&1
  rm ".render-$f.html"
done
ls -la *.png
