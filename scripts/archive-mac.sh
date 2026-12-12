#!/bin/sh
set -eu

cd "$(dirname "$0")/../src-tauri/target/release/bundle"
app="macos/Local Canvas.app"
plist="$app/Contents/Info.plist"
plutil -lint "$plist"
version=$(plutil -extract CFBundleShortVersionString raw "$plist")
executable=$(plutil -extract CFBundleExecutable raw "$plist")
binary="$app/Contents/MacOS/$executable"
test -x "$binary"
lipo "$binary" -verify_arch x86_64

# Keep earlier builds of the same version available.
output=$(mktemp -d "$PWD/archive.XXXXXX")
archive="Local-Canvas-$version-macOS-x86_64.zip"
ditto -c -k --keepParent "$app" "$output/$archive"
cd "$output"
unzip -tq "$archive"
shasum -a 256 "$archive" > "$archive.sha256"
printf 'Archive: %s/%s\n' "$output" "$archive"
cat "$archive.sha256"
