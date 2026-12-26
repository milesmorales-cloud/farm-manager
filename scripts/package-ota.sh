#!/usr/bin/env bash
# Builds the web app and packages dist/ as an OTA bundle for @capgo/capacitor-updater.
# Usage: npm run ota:pack [version]   (defaults to package.json version)
set -euo pipefail

cd "$(dirname "$0")/.."

VERSION="${1:-$(node -p "require('./package.json').version")}"
BASE_URL="${OTA_BASE_URL:-https://github.com/milesmorales-cloud/farm-manager/releases/download/v${VERSION}}"
ZIP="farm-manager-${VERSION}.zip"

npm run build

mkdir -p releases
rm -f "releases/${ZIP}"
(cd dist && zip -qr "../releases/${ZIP}" .)

if command -v sha256sum >/dev/null 2>&1; then
  CHECKSUM="$(sha256sum "releases/${ZIP}" | cut -d' ' -f1)"
else
  CHECKSUM="$(shasum -a 256 "releases/${ZIP}" | cut -d' ' -f1)"
fi
CHECKSUM="$(printf '%s' "$CHECKSUM" | tr 'A-F' 'a-f')"

cat > releases/version.json <<JSON
{ "version": "${VERSION}", "url": "${BASE_URL}/${ZIP}", "checksum": "${CHECKSUM}" }
JSON

echo "Created releases/${ZIP} ($(du -h "releases/${ZIP}" | cut -f1))"
echo "Wrote releases/version.json -> ${BASE_URL}/${ZIP} (sha256 ${CHECKSUM})"
echo "Upload both files to GitHub Releases / Cloudflare Pages, then point VITE_OTA_MANIFEST_URL at version.json."
