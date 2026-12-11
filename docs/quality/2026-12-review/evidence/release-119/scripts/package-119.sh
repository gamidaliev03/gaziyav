#!/bin/zsh
set -euo pipefail

REPO="/Users/comp/Development/gaziyav-review-117/integration119"
WEB="$REPO/apps/web"
VERSION="1.0.119"
OUT_DIR="/Users/comp/Development/gaziyav-review-117/candidate-119"
APP="$OUT_DIR/Gaziyav.app"
BASE_APP="/Users/comp/Development/gaziyav-review-117/candidate-118/Gaziyav.app"

[[ -f "$WEB/.next/BUILD_ID" ]] || { echo "Missing $WEB/.next/BUILD_ID" >&2; exit 1; }
[[ -d "$WEB/.next/standalone" ]] || { echo "Missing $WEB/.next/standalone" >&2; exit 1; }
[[ -f "$WEB/public/montage-bundle/bundle.js.map" ]] || { echo "Missing montage-bundle/bundle.js.map" >&2; exit 1; }

echo "=== 1. Cloning base Electron shell from $BASE_APP ==="
[[ ! -e "$APP" ]] || { echo "Candidate already exists; inspect before retry" >&2; exit 1; }
mkdir -p "$OUT_DIR"
/bin/cp -cR "$BASE_APP" "$APP"
RES="$APP/Contents/Resources"

echo "=== 2. Refreshing desktop shell runtime (including D1 agent-host.js LOOK_PANE) ==="
cp "$REPO/desktop/main.js" "$REPO/desktop/preload.js" "$REPO/desktop/leveldb-copy.js" "$REPO/desktop/package.json" "$RES/app/"
cp "$REPO/desktop/modules/agent-host.js" "$REPO/desktop/modules/close-guard.js" "$RES/app/modules/"
touch "$RES/app/no-space"

/usr/bin/python3 -c 'import json,sys; p=sys.argv[1]; d=json.load(open(p)); d["version"]=sys.argv[2]; json.dump(d, open(p,"w"), indent="\t")' "$RES/app/package.json" "$VERSION"

PL="$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$PL"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $VERSION" "$PL"

SRC_AH_SHA=$(shasum -a 256 "$REPO/desktop/modules/agent-host.js" | awk '{print $1}')
APP_AH_SHA=$(shasum -a 256 "$RES/app/modules/agent-host.js" | awk '{print $1}')
[[ "$SRC_AH_SHA" == "$APP_AH_SHA" ]] || { echo "agent-host.js SHA mismatch!" >&2; exit 1; }
grep -q '#0d0f14' "$RES/app/modules/agent-host.js" || { echo "D1 LOOK_PANE missing in packaged agent-host.js!" >&2; exit 1; }
echo "agent-host.js SHA-256 verified: $APP_AH_SHA"
SRC_CG_SHA=$(shasum -a 256 "$REPO/desktop/modules/close-guard.js" | awk '{print $1}')
APP_CG_SHA=$(shasum -a 256 "$RES/app/modules/close-guard.js" | awk '{print $1}')
[[ "$SRC_CG_SHA" == "$APP_CG_SHA" ]] || { echo "close-guard.js SHA mismatch!" >&2; exit 1; }
echo "close-guard.js SHA-256 verified: $APP_CG_SHA"

echo "=== 3. Packaging fresh Next.js standalone + static + public + Remotion bundle ==="
rm -rf "$RES/web"
ditto "$WEB/.next/standalone" "$RES/web"
ditto "$WEB/.next/static" "$RES/web/apps/web/.next/static"
ditto "$WEB/public" "$RES/web/apps/web/public"
rm -rf "$RES/web/modal-backend" "$RES/web/apps/web/modal-backend"
rm -f "$RES/web/apps/web/"(.env*)(N)

for set in emoji3d noto-animated; do
	d="$RES/web/apps/web/public/stickers/$set"
	[[ -f "$d/cloud.json" ]] && find "$d" -type f ! -name catalog.json ! -name cloud.json ! -name LICENSE.txt -delete
done

echo "=== 4. Scrubbing build host paths inside Resources/web ==="
/usr/bin/python3 - "$RES/web" "$REPO" "$HOME" <<'PY'
import os, sys
root_dir, work, home = sys.argv[1], sys.argv[2].encode(), sys.argv[3].encode()
name = home.rsplit(b"/", 1)[-1]
swaps = [(work, b"/gaziyav" + b"/" * (len(work) - len(b"/gaziyav"))), (home + b"/", home[: -len(name)] + b"u" * len(name) + b"/")]
count = 0
for root, _, files in os.walk(root_dir):
    for f in files:
        p = os.path.join(root, f)
        if os.path.islink(p):
            continue
        with open(p, "rb") as fh:
            data = fh.read()
        if home not in data and work not in data:
            continue
        for old, new in swaps:
            data = data.replace(old, new)
        with open(p, "wb") as fh:
            fh.write(data)
        count += 1
print(f"scrubbed {count} files")
PY

echo "=== 5. Cleaning symlinks, caches, and xattrs ==="
find "$APP" -type l ! -exec test -e {} \; -delete
find "$RES" -type d -name __pycache__ -prune -exec rm -rf {} +
find "$RES" -type f -name '*.pyc' -delete
xattr -cr "$APP"

echo "=== 6. Signing inside-out and verifying ==="
SIGN_ID="${GAZIYAV_SIGN_ID:-$(security find-identity -p codesigning 2>/dev/null | grep -q '"Gaziyav Dev"' && echo "Gaziyav Dev" || printf '%s' -)}"
SIGN_TS="--timestamp=none"
SIGN_HELPER_OPTS=()
if [[ "$SIGN_ID" != "-" && "$SIGN_ID" != "Gaziyav Dev" ]]; then
	SIGN_TS="--timestamp"
	SIGN_HELPER_OPTS=(--options runtime)
fi
sign() { codesign --force --sign "$SIGN_ID" "$SIGN_TS" "$@"; }
sign_helper() {
	if file -b "$1" | grep -q "Mach-O.*executable"; then
		sign "${SIGN_HELPER_OPTS[@]}" "$1"
	else
		sign "$1"
	fi
}

find "$RES/web" -type f \( -name "*.node" -o -name "*.dylib" -o -perm +111 \) -print0 | xargs -0 file | grep "Mach-O" | cut -d: -f1 | sort -u | while read -r f; do
	sign_helper "$f"
done

FW="$APP/Contents/Frameworks"
for f in "$FW"/*.app(N); do
	sign --options runtime --entitlements "$REPO/desktop/entitlements.plist" "$f"
done
sign --options runtime --entitlements "$REPO/desktop/entitlements.plist" "$APP"

codesign --verify --deep --strict "$APP"

echo "=== 7. Candidate 1.0.119 Verification Receipt ==="
echo "APP: $APP"
echo "SIGN_ID: $SIGN_ID"
echo "PLIST_VERSION: $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$PL")"
echo "APP_PKG_VERSION: $(node -p 'require(process.argv[1]).version' "$RES/app/package.json")"
echo "WEB_BUILD_ID: $(cat "$RES/web/apps/web/.next/BUILD_ID")"
echo "AGENT_HOST_SHA256: $APP_AH_SHA"
echo "WASM_COUNT: $(find "$RES/web" -name '*.wasm' | wc -l | tr -d ' ')"
echo "MONTAGE_MAP: $(ls -lh "$RES/web/apps/web/public/montage-bundle/bundle.js.map" | awk '{print $5}')"
echo "SIZE: $(du -sh "$APP" | cut -f1)"
