#!/bin/zsh
# 发布 Mac 版：打包、签名、公证、写更新清单、打 tag、建 GitHub Release。
# 已安装的记账本会从 Release 里的 latest.json 发现新版本并自动更新。
#
# 用法：
#   SIGN="Developer ID Application: 你的名字 (TEAMID)" \
#   PROFILE=/path/to/autoledger.provisionprofile \
#   NOTARY_PROFILE=autoledger \
#   zsh scripts/release-mac.zsh
#
# 准备（只做一次）：
#   1. Developer ID Application 证书装进钥匙串；带 iCloud 权限的 Developer ID 描述文件（.provisionprofile）。
#      没有它们，带 iCloud 权限的包一启动就会被系统终止（退出码 137）。
#   2. xcrun notarytool store-credentials autoledger   # 存公证用的凭据
#   3. 可选：nsh keygen keys/update，把 keys/update.pub 的内容写进 nsh.json 的 updater.publicKey，
#      并设 UPDATE_KEY=keys/update.secret。keys/ 已在 .gitignore 里，私钥不要进仓库。
# 每次发布前：改 nsh.json 的 version（要比上一版大）和 build，写好 CHANGES.md，提交并推送。
set -euo pipefail
cd "${0:A:h}/.."

: "${SIGN:?先设 SIGN：Developer ID Application 证书的名字}"
: "${PROFILE:?先设 PROFILE：带 iCloud 权限的 .provisionprofile}"
: "${NOTARY_PROFILE:?先设 NOTARY_PROFILE：notarytool store-credentials 存的名字}"
REPO="muse-z/autoledger"
VERSION=$(sed -n 's/^ *"version": *"\(.*\)",*$/\1/p' nsh.json | head -1)
TAG="v$VERSION"
OUT=.nsh/release
NOTES=CHANGES.md

[[ -f $NOTES ]] || { echo "缺少 $NOTES（这一版改了什么）"; exit 1; }
[[ -z "$(git status --porcelain)" ]] || { echo "工作区有未提交的改动，先提交"; exit 1; }
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then echo "tag $TAG 已存在：先改 nsh.json 的 version"; exit 1; fi

rm -rf $OUT && mkdir -p $OUT
nsh package --target macos --sign "$SIGN" --profile "$PROFILE" -o $OUT

APP=$(print -l $OUT/*.app | head -1)
ARCHIVE=$(print -l $OUT/*-macos-*.tar.gz | head -1)

# 公证并把票据钉在 app 上，再按原名重新打更新包
ditto -c -k --keepParent "$APP" $OUT/notarize.zip
xcrun notarytool submit $OUT/notarize.zip --keychain-profile "$NOTARY_PROFILE" --wait
xcrun stapler staple "$APP"
rm $OUT/notarize.zip
tar -czf "$ARCHIVE" -C $OUT "${APP:t}"
# 给第一次安装的人：一个可以直接下载解压的 zip
ditto -c -k --keepParent "$APP" "$OUT/AutoLedger-$VERSION-mac.zip"

nsh update-manifest "$ARCHIVE" --notes $NOTES ${UPDATE_KEY:+--key $UPDATE_KEY} \
  --base-url "https://github.com/$REPO/releases/download/$TAG" -o $OUT

git tag -a "$TAG" -m "记账本 $VERSION"
git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push origin "$TAG"
gh release create "$TAG" -R $REPO --title "记账本 $VERSION" --notes-file $NOTES \
  "$ARCHIVE" $OUT/latest.json $OUT/latest.json.sig(N) $OUT/notes.*.md(N) "$OUT/AutoLedger-$VERSION-mac.zip"
echo "已发布 $TAG"
