#!/bin/zsh
set -eu
umask 077
cd "${0:A:h}"
worker="$HOME/Library/Application Support/com.muse-z.autoledger/worker"
label=com.muse-z.autoledger.mail
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
[[ -s "$worker/config.json" ]] || { echo "Missing worker/config.json" >&2; exit 1; }
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/../ext/mail-native/target}"
cargo build --locked
bun build merge.ts --compile --outfile="$worker/merge.new"
chmod 700 "$worker/merge.new"
mkdir -p "$HOME/Library/LaunchAgents"
install -m 700 "$CARGO_TARGET_DIR/debug/autoledger-mail" "$worker/autoledger-mail.new"
strip -x "$worker/autoledger-mail.new"
codesign --force --sign - "$worker/autoledger-mail.new"
codesign --verify "$worker/autoledger-mail.new"
cat > "$plist.new" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>$label</string>
<key>ProgramArguments</key><array><string>$worker/autoledger-mail</string></array>
<key>RunAtLoad</key><true/>
<key>StartInterval</key><integer>1800</integer>
<key>ProcessType</key><string>Background</string>
<key>Umask</key><integer>63</integer>
<key>StandardOutPath</key><string>$worker/worker.log</string>
<key>StandardErrorPath</key><string>$worker/worker.log</string>
</dict></plist>
PLIST
plutil -lint "$plist.new"
sync_label=com.muse-z.autoledger.sync
sync_plist="$HOME/Library/LaunchAgents/$sync_label.plist"
cp "$plist.new" "$sync_plist.new"
plutil -replace Label -string "$sync_label" "$sync_plist.new"
/usr/libexec/PlistBuddy -c "Add :ProgramArguments:1 string --sync" "$sync_plist.new"
plutil -replace StartInterval -integer 300 "$sync_plist.new"
plutil -replace RunAtLoad -bool NO "$sync_plist.new"
plutil -lint "$sync_plist.new"
for job in "$label" "$sync_label"; do
  if launchctl print "$domain/$job" >/dev/null 2>&1; then
    launchctl bootout "$domain/$job"
  fi
done
mv "$worker/merge.new" "$worker/merge"
mv "$worker/autoledger-mail.new" "$worker/autoledger-mail"
mv "$plist.new" "$plist"
mv "$sync_plist.new" "$sync_plist"
launchctl bootstrap "$domain" "$plist"
launchctl bootstrap "$domain" "$sync_plist"
