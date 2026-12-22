#!/bin/zsh
# Run on the target Mac to build a locally signed application next to the project.
set -eu
cd "${0:A:h}/../.."
src="$PWD/native/launcher"
app="$PWD/LZX Work 总启动器.app"
work=$(mktemp -d "$src/.tmp.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
contents="$work/Launcher.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" "$work/LZX.iconset"
cp "$src/Info.plist" "$contents/"
swiftc -swift-version 5 -parse-as-library -Osize -target "$(uname -m)-apple-macosx14.0" "$src/main.swift" -o "$contents/MacOS/LZXLauncher"
swift "$src/icon.swift" "$work/LZX.iconset"
iconutil -c icns "$work/LZX.iconset" -o "$contents/Resources/LZX.icns"
codesign --force --sign - "$work/Launcher.app"
codesign --verify --strict "$work/Launcher.app"
if [[ -e "$app" ]]; then
  [[ $(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist") == local.lzx.work.launcher ]] || exit 1
  mv "$app" "$work/previous.app"
fi
if ! mv "$work/Launcher.app" "$app"; then
  [[ ! -d "$work/previous.app" ]] || mv "$work/previous.app" "$app"
  exit 1
fi
echo "$app"
