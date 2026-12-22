#!/bin/bash
# LoadForge installer for Mac.
# Puts LoadForge.app in your Applications folder, optionally adds a Desktop shortcut,
# and creates a folder for your videos.
#
# For scripted installs: DM_YES=1 (accept the defaults without asking), DM_APPS_DIR=..., DM_VIDEOS=...,
# DM_DESKTOP=yes|no, DM_OPEN=no.

cd "$(dirname "$0")" || exit 1
HERE="$(pwd)"
APP_NAME="LoadForge"
VERSION="1.6.0"
ELECTRON="45.7.0"
SHA_ARM64="6ccded869a1211225ae94258a0988429fe02aedbdafd979e09fb91c9445a01b3"
SHA_X64="1c1610dd4f2176690ad8b89a4db62f1beef155c05db372bd5c5c4493f5bc3091"
DM_YES="${DM_YES:-0}"
PLISTBUDDY="${DM_PLISTBUDDY:-/usr/libexec/PlistBuddy}"
TITLE="$APP_NAME setup"

alert() { # a message the person must see
  echo "$1"
  [ "$DM_YES" = 1 ] && return
  osascript -e 'on run argv' -e 'display dialog (item 1 of argv) with title (item 2 of argv) buttons {"OK"} default button "OK"' -e 'end run' "$1" "$TITLE" >/dev/null 2>&1
}
fail() {
  alert "Setup could not finish.

$1"
  [ -t 0 ] && [ "$DM_YES" != 1 ] && read -r -p "Press Return to close. " _
  exit 1
}
ask() { # question, main button, other button -> success when the main button was pressed
  [ "$DM_YES" = 1 ] && return 0
  local r
  r="$(osascript -e 'on run argv' -e 'button returned of (display dialog (item 1 of argv) with title (item 4 of argv) buttons {(item 3 of argv), (item 2 of argv)} default button (item 2 of argv))' -e 'end run' "$1" "$2" "$3" "$TITLE" 2>/dev/null)" || return 1
  [ "$r" = "$2" ]
}
choose_folder() { # prompt, starting folder -> prints the chosen folder (or the starting one)
  local c=""
  if [ "$DM_YES" != 1 ]; then
    mkdir -p "$2" 2>/dev/null
    c="$(osascript -e 'on run argv' -e 'POSIX path of (choose folder with prompt (item 1 of argv) default location (POSIX file (item 2 of argv)))' -e 'end run' "$1" "$2" 2>/dev/null)"
  fi
  c="${c%/}"
  echo "${c:-$2}"
}

[ -f "$HERE/app/main.js" ] || fail "Please open the zip first, then run this file from the folder it unpacks into."

case "$(uname -m)" in
  arm64) ARCH="arm64"; SHA="$SHA_ARM64" ;;
  *) # a Mac with an Intel chip, or Terminal running through Rosetta on an Apple Silicon Mac
     if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then ARCH="arm64"; SHA="$SHA_ARM64"; else ARCH="x64"; SHA="$SHA_X64"; fi ;;
esac

echo "== $APP_NAME $VERSION setup =="
ask "This installs $APP_NAME on your Mac.

Setup downloads the app (about 120 MB), so please stay connected to the internet." "Continue" "Cancel" || exit 0

# ---- where to install ----
if [ -n "${DM_APPS_DIR:-}" ]; then APPS="$DM_APPS_DIR"
elif [ -w /Applications ] && ask "Where should $APP_NAME be installed?" "Applications folder" "Just for me"; then APPS="/Applications"
else APPS="$HOME/Applications"; fi
mkdir -p "$APPS" || fail "Could not create the folder $APPS."
APP="$APPS/$APP_NAME.app"

# ---- desktop shortcut and videos folder ----
DO_DESKTOP=0
case "${DM_DESKTOP:-ask}" in
  yes) DO_DESKTOP=1 ;;
  no) DO_DESKTOP=0 ;;
  *) if ask "Add a shortcut to the Desktop?" "Add shortcut" "No thanks"; then DO_DESKTOP=1; fi ;;
esac

MOVIES="$(cd "$HOME/Movies" 2>/dev/null && pwd)"; [ -n "$MOVIES" ] || MOVIES="$HOME/Movies"
VIDEOS="${DM_VIDEOS:-$MOVIES/$APP_NAME}"
if [ -z "${DM_VIDEOS:-}" ] && ! ask "Save your downloaded videos in this folder?

$VIDEOS

Setup creates it. You can always pick another folder inside $APP_NAME." "Use this folder" "Choose another..."; then
  VIDEOS="$(choose_folder "Choose the folder for your videos" "$MOVIES")"
fi
case "$VIDEOS" in /*) ;; *) fail "Please choose a full folder path for your videos." ;; esac

if pgrep -f "$APP/Contents/MacOS" >/dev/null 2>&1; then fail "$APP_NAME is open. Please quit it, then run setup again."; fi

# ---- download ----
TMP="$(mktemp -d)" || fail "Could not create a temporary folder."
trap 'rm -rf "$TMP"' EXIT
echo "Downloading $APP_NAME (about 120 MB). This can take a few minutes..."
URL="https://github.com/electron/electron/releases/download/v$ELECTRON/electron-v$ELECTRON-darwin-$ARCH.zip"
curl -L --fail --retry 3 -# -o "$TMP/electron.zip" "$URL" || fail "The download did not work. Please check your internet connection and run setup again."
echo "Checking the download..."
GOT="$(shasum -a 256 "$TMP/electron.zip" | cut -d' ' -f1)"
[ "$GOT" = "$SHA" ] || fail "The download was damaged or incomplete. Please run setup again."
echo "Unpacking..."
mkdir -p "$TMP/x" && ditto -x -k "$TMP/electron.zip" "$TMP/x" && [ -d "$TMP/x/Electron.app" ] || fail "Could not unpack the download."

# ---- build LoadForge.app ----
echo "Installing $APP_NAME..."
NEW="$TMP/x/Electron.app"
cp -R "$HERE/app" "$NEW/Contents/Resources/app" || fail "Could not copy the app."
[ -f "$HERE/app/build/icon.icns" ] && cp "$HERE/app/build/icon.icns" "$NEW/Contents/Resources/electron.icns"
printf '%s\n' "$VIDEOS" > "$NEW/Contents/Resources/videos-folder.txt"
PLIST="$NEW/Contents/Info.plist"
setkey() { "$PLISTBUDDY" -c "Set :$1 \"$2\"" "$PLIST" 2>/dev/null || "$PLISTBUDDY" -c "Add :$1 string \"$2\"" "$PLIST" 2>/dev/null; }
setkey CFBundleName "$APP_NAME"
setkey CFBundleDisplayName "$APP_NAME"
setkey CFBundleIdentifier "com.loadforge.app"
setkey CFBundleShortVersionString "$VERSION"
setkey CFBundleVersion "$VERSION"
setkey NSHumanReadableCopyright "Copyright (c) 2026 Just Goala"
setkey NSAppleEventsUsageDescription "LoadForge can ask your Mac to shut down when your downloads finish, if you choose that option."
# The copy was edited, so seal it again on this Mac (a local signature with no developer name).
xattr -cr "$NEW" 2>/dev/null
codesign --force --deep --sign - "$NEW" >/dev/null 2>&1

rm -rf "$APP"
mv "$NEW" "$APP" || fail "Could not put $APP_NAME in $APPS."
mkdir -p "$VIDEOS" 2>/dev/null || echo "(Could not create $VIDEOS now; $APP_NAME will try again when it starts.)"

SHORTCUT=""
# LoadForge used to be called DownloadMe: bring its settings across and remove the old app.
SUP="$HOME/Library/Application Support"
if [ -d "$SUP/DownloadMe" ] && [ ! -f "$SUP/LoadForge/settings.json" ]; then
  mkdir -p "$SUP/LoadForge"
  for f in settings.json downloads.json; do [ -f "$SUP/DownloadMe/$f" ] && cp -p "$SUP/DownloadMe/$f" "$SUP/LoadForge/"; done
  [ -d "$SUP/DownloadMe/tools" ] && [ ! -d "$SUP/LoadForge/tools" ] && cp -Rp "$SUP/DownloadMe/tools" "$SUP/LoadForge/"
fi
for old in "/Applications/DownloadMe.app" "$HOME/Applications/DownloadMe.app"; do
  if [ -d "$old" ] && ! pgrep -f "$old/Contents/MacOS" >/dev/null 2>&1; then rm -rf "$old" && echo "Removed the old DownloadMe app (your videos are not touched)."; fi
done
[ -L "$HOME/Desktop/DownloadMe" ] && rm -f "$HOME/Desktop/DownloadMe"

if [ "$DO_DESKTOP" = 1 ]; then
  LINK="$HOME/Desktop/$APP_NAME"
  rm -f "$LINK"
  if ln -s "$APP" "$LINK" 2>/dev/null; then SHORTCUT="$LINK"; fi
fi

alert "$APP_NAME is installed.

Program: $APP
Videos:  $VIDEOS
$( [ -n "$SHORTCUT" ] && echo "Desktop shortcut: added" )
Open it from the Applications folder or Launchpad."

if [ "${DM_OPEN:-yes}" != no ] && ask "Open $APP_NAME now?" "Open" "Not now"; then open "$APP"; fi
exit 0
