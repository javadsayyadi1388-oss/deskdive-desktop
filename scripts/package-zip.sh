#!/usr/bin/env bash
# Package a clean DeskDive Desktop source zip (no node_modules, dist,
# Rust target dirs, .git, or previous release zips) and print its SHA256.
#
# Usage:
#   scripts/package-zip.sh [output.zip]
#
# Default output: release/deskdive-desktop-<version>-src.zip
# (<version> is read from package.json).
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

VERSION="$(grep -m1 '"version"' package.json | sed -E 's/.*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/')"
VERSION="${VERSION:-0.0.0}"

OUT="${1:-release/deskdive-desktop-${VERSION}-src.zip}"
mkdir -p "$(dirname "$OUT")"
# Resolve to an absolute path so the zip step can run from the repo root.
case "$OUT" in
  /*) ;;
  *) OUT="$ROOT/$OUT" ;;
esac
rm -f "$OUT"

# Paths excluded from the source package, relative to the repo root.
EXCLUDE_DIRS=(node_modules dist target .git release coverage .vite)
# Also exclude nested build dirs such as src-tauri/target.

if command -v zip >/dev/null 2>&1; then
  EXCLUDES=()
  for d in "${EXCLUDE_DIRS[@]}"; do
    EXCLUDES+=(-x "$d/*" -x "*/$d/*")
  done
  zip -r -q "$OUT" . "${EXCLUDES[@]}" -x "*.zip" -x ".DS_Store" -x "*/.DS_Store"
else
  # Fallback: python3 is available on most systems without zip.
  OUT="$OUT" EXCLUDE_DIRS="${EXCLUDE_DIRS[*]}" python3 - <<'PY'
import os, zipfile

out = os.environ["OUT"]
exclude = set(os.environ["EXCLUDE_DIRS"].split())
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
    for dirpath, dirnames, filenames in os.walk("."):
        dirnames[:] = [d for d in dirnames if d not in exclude]
        for name in filenames:
            if name.endswith(".zip") or name == ".DS_Store":
                continue
            path = os.path.join(dirpath, name)
            zf.write(path, os.path.relpath(path, "."))
PY
fi

echo "Created: $OUT"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$OUT"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "$OUT"
else
  echo "SHA256: (no sha256sum/shasum found; compute it before publishing)"
fi
