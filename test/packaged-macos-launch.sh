#!/usr/bin/env bash
set -euo pipefail

image=$1
scratch=$(mktemp -d)
mountpoint="$scratch/mounted"
app="$scratch/Applications/WhiteMaxMac.app"
log="$scratch/launch.log"
attached=false
pid=

cleanup() {
  if [ -n "$pid" ]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  if [ "$attached" = true ]; then
    hdiutil detach -quiet "$mountpoint" || true
  fi
  rm -rf "$scratch"
}
trap cleanup EXIT

mkdir -p "$mountpoint" "$scratch/Applications"
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$mountpoint" "$image"
attached=true
ditto "$mountpoint/WhiteMaxMac.app" "$app"
hdiutil detach -quiet "$mountpoint"
attached=false

"$app/Contents/MacOS/WhiteMaxMac" \
  --user-data-dir="$scratch/profile" --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=0 --enable-logging=stderr > "$log" 2>&1 &
pid=$!

for ((attempt = 0; attempt < 30; attempt++)); do
  if ! kill -0 "$pid" 2>/dev/null; then
    break
  fi

  port=$(sed -n 's@^DevTools listening on ws://127\.0\.0\.1:\([0-9]*\)/.*@\1@p' "$log")
  if [ -n "$port" ] && curl -fsS --max-time 2 "http://127.0.0.1:$port/json/list" \
      | node -e 'const targets = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
        process.exit(targets.some(target => target.type === "page" &&
          target.url.endsWith("/src/shell/index.html")) ? 0 : 1);' 2>/dev/null; then
    echo "WhiteMaxMac opened its window from the installed DMG on macOS $(sw_vers -productVersion)."
    exit 0
  fi
  sleep 1
done

cat "$log"
echo 'The application window did not open from the DMG.' >&2
exit 1
