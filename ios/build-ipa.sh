#!/bin/bash
# Compila la app de iPhone (hace falta un Mac con Xcode) y deja ios/build/Gastopolis_<versión>.ipa, sin firmar:
# la firma la pone cada uno al instalarla, con su Apple ID.
set -euo pipefail
cd "$(dirname "$0")"

version=$(node -p "require('../package.json').version")
npm --prefix .. run build
xcodebuild build -project Gastopolis.xcodeproj -scheme Gastopolis -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath build/derived CODE_SIGNING_ALLOWED=NO MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$version"

# Un .ipa es un zip con la app dentro de «Payload».
rm -rf build/Payload build/*.ipa
mkdir build/Payload
cp -R build/derived/Build/Products/Release-iphoneos/Gastopolis.app build/Payload/
(cd build && zip -qry "Gastopolis_$version.ipa" Payload && rm -rf Payload)
