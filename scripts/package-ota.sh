#!/usr/bin/env bash
# Builds the web app and packages dist/ as an OTA bundle for @capgo/capacitor-updater.
# Usage: npm run ota:pack [version]   (defaults to package.json version)
set -euo pipefail

cd "$(dirname "$0")/.."

VERSION="${1:-$(node -p "require('./package.json').version")}"
BASE_URL="${OTA_BASE_URL:-https://example.com/releases}"
ZIP="farm-manager-${VERSION}.zip"

npm run build

mkdir -p releases
rm -f "releases/${ZIP}"
(cd dist && zip -qr "../releases/${ZIP}" .)

cat > releases/version.json <<JSON
{ "version": "${VERSION}", "url": "${BASE_URL}/${ZIP}" }
JSON

echo "Created releases/${ZIP} ($(du -h "releases/${ZIP}" | cut -f1))"
echo "Wrote releases/version.json -> ${BASE_URL}/${ZIP}"
echo "Upload both files to GitHub Releases / Cloudflare Pages, then point VITE_OTA_MANIFEST_URL at version.json."
