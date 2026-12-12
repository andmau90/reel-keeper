#!/bin/sh
set -eu

ROOT=$(CDPATH= cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
if [ "$(uname -s)" != Linux ] || [ "$(uname -m)" != aarch64 ]; then
  echo "Build on Linux ARM64 with Node.js 22; native SQLite must match the NAS." >&2
  exit 1
fi
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major !== 22 || minor < 13) throw Error("Node.js 22.13+ required");'
command -v pnpm >/dev/null
command -v python3 >/dev/null

OUT=${1:-"$ROOT/reelkeeper-0.1.0-0001-rtd1296.spk"}
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac
if [ -e "$OUT" ]; then
  echo "Output already exists: $OUT" >&2
  exit 1
fi
STAGE=$(mktemp -d "${TMPDIR:-/tmp}/reelkeeper-spk.XXXXXXXX")
trap 'rm -rf "$STAGE"' EXIT HUP INT TERM
PKG="$STAGE/package"
APP="$PKG/app"
SPK="$STAGE/spk"
mkdir -p "$APP/apps/server" "$APP/apps/web" "$APP/packages/core" "$APP/packages/shared" "$SPK/scripts" "$SPK/conf"

pnpm build
cp package.json pnpm-lock.yaml pnpm-workspace.yaml "$APP/"
cp apps/server/package.json "$APP/apps/server/"
cp -R apps/server/dist apps/server/migrations "$APP/apps/server/"
cp apps/web/package.json "$APP/apps/web/"
cp packages/core/package.json "$APP/packages/core/"
cp -R packages/core/dist "$APP/packages/core/"
cp packages/shared/package.json "$APP/packages/shared/"
cp -R packages/shared/dist "$APP/packages/shared/"
cp -R apps/web/dist "$APP/web"
cp deploy/synology/spk/launcher.mjs "$APP/launcher.mjs"
cp deploy/synology/spk/package-admin.mjs deploy/synology/spk/package-admin.html "$APP/"

(
  cd "$APP"
  pnpm install --prod --frozen-lockfile
  cd apps/server
  node -e 'const D = require("better-sqlite3"); const d = new D(":memory:"); d.prepare("select 1").get(); d.close();'
)

cp -R deploy/synology/spk/ui "$PKG/ui"
cp deploy/synology/spk/INFO "$SPK/INFO"
cp deploy/synology/spk/conf/privilege "$SPK/conf/privilege"
cp deploy/synology/spk/scripts/* "$SPK/scripts/"
chmod 755 "$SPK/scripts/"*
python3 deploy/synology/spk/icons.py "$PKG"
cp "$PKG/PACKAGE_ICON.PNG" "$PKG/PACKAGE_ICON_256.PNG" "$SPK/"
rm "$PKG/PACKAGE_ICON.PNG" "$PKG/PACKAGE_ICON_256.PNG"
tar -czf "$SPK/package.tgz" -C "$PKG" .
tar -cf "$OUT" -C "$SPK" INFO PACKAGE_ICON.PNG PACKAGE_ICON_256.PNG conf scripts package.tgz
echo "Created $OUT"
