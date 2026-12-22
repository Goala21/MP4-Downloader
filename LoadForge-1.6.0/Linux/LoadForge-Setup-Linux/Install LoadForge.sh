#!/bin/bash
# LoadForge installer for Linux.
# Installs for the current user (no password needed): the app in your own folders, a menu entry,
# an optional desktop shortcut, and a folder for your videos.
#
# For scripted installs: DM_YES=1 (accept the defaults without asking), DM_INSTALL_DIR=..., DM_VIDEOS=...,
# DM_DESKTOP=yes|no, DM_OPEN=no (do not open the app at the end).

cd "$(dirname "$0")" || exit 1
HERE="$(pwd)"
APP_NAME="LoadForge"
VERSION="1.6.0"
ELECTRON="45.7.0"
SHA_X64="12d485d751fd7b301898d7186704f8826e639d9d246be12edc7f3bb0090e768d"
SHA_ARM64="34f0aa414768e9703a00dc64fcd9e318ed4a65fa182e4ccac5e6b2e86c1121a8"
DM_YES="${DM_YES:-0}"

GUI=""
if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && [ "$DM_YES" != 1 ]; then
  if command -v zenity >/dev/null 2>&1; then GUI=zenity
  elif command -v kdialog >/dev/null 2>&1; then GUI=kdialog; fi
fi

say() { echo "$@"; }
note() { # a message the person must see
  case "$GUI" in
    zenity) zenity --info --no-markup --title="$APP_NAME setup" --width=420 --text="$1" 2>/dev/null ;;
    kdialog) kdialog --title "$APP_NAME setup" --msgbox "$1" 2>/dev/null ;;
  esac
  [ -z "$GUI" ] && [ ! -t 1 ] && command -v notify-send >/dev/null 2>&1 && notify-send "$APP_NAME setup" "$1" 2>/dev/null
  echo "$1"
}
fail() {
  note "Setup could not finish.

$1"
  [ -t 0 ] && read -r -p "Press Return to close. " _
  exit 1
}
ask_yes_no() { # question, default (y or n)
  if [ "$DM_YES" = 1 ] || { [ -z "$GUI" ] && [ ! -t 0 ]; }; then [ "$2" = y ]; return; fi
  case "$GUI" in
    zenity) zenity --question --no-markup --title="$APP_NAME setup" --width=460 --text="$1" 2>/dev/null; return ;;
    kdialog) kdialog --title "$APP_NAME setup" --yesno "$1" 2>/dev/null; return ;;
  esac
  local hint="Y/n"; [ "$2" = n ] && hint="y/N"
  read -r -p "$1 [$hint] " a
  a="${a:-$2}"
  case "$a" in [Yy]*) return 0 ;; *) return 1 ;; esac
}
ask_folder() { # prompt, default -> prints the chosen folder
  local choice=""
  case "$GUI" in
    zenity) choice="$(zenity --file-selection --directory --title="$1" --filename="$2/" 2>/dev/null)" ;;
    kdialog) choice="$(kdialog --getexistingdirectory "$2" --title "$1" 2>/dev/null)" ;;
    *) if [ -t 0 ]; then read -r -p "$1 [$2] " choice; fi ;;
  esac
  echo "${choice:-$2}"
}

[ -d "$HERE/app" ] && [ -f "$HERE/app/main.js" ] || fail "Please extract the whole zip first and run this file from the extracted folder."

case "$(uname -m)" in
  x86_64|amd64) ARCH="x64"; SHA="$SHA_X64" ;;
  aarch64|arm64) ARCH="arm64"; SHA="$SHA_ARM64" ;;
  *) fail "This computer type ($(uname -m)) is not supported. LoadForge needs a 64-bit PC or an ARM64 computer." ;;
esac

DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
say "== $APP_NAME $VERSION setup =="

# ---- where to install ----
INSTALL="${DM_INSTALL_DIR:-$DATA/$APP_NAME}"
if [ -z "${DM_INSTALL_DIR:-}" ] && ! ask_yes_no "Install $APP_NAME in this folder?

$INSTALL" y; then
  PICKED="$(ask_folder "Choose where to install $APP_NAME" "$(dirname "$INSTALL")")"
  case "$(basename "$PICKED")" in "$APP_NAME") INSTALL="$PICKED" ;; *) INSTALL="${PICKED%/}/$APP_NAME" ;; esac
fi
case "$INSTALL" in /*) ;; *) fail "Please choose a full folder path (one that starts with /)." ;; esac
case "$INSTALL" in *[\"\`\$\\%]*) fail "Please choose a folder whose path does not contain the characters  \" \` \$ \\ %" ;; esac
if [ -d "$INSTALL" ] && [ ! -f "$INSTALL/.loadforge-install" ] && [ -n "$(ls -A "$INSTALL" 2>/dev/null)" ]; then
  fail "The folder $INSTALL already has other files in it.
Please run setup again and choose a new or empty folder."
fi

# ---- desktop shortcut and videos folder ----
DO_DESKTOP=0
case "${DM_DESKTOP:-ask}" in
  yes) DO_DESKTOP=1 ;;
  no) DO_DESKTOP=0 ;;
  *) if ask_yes_no "Add a shortcut to the Desktop?" y; then DO_DESKTOP=1; fi ;;
esac

VIDEOS_BASE="$(xdg-user-dir VIDEOS 2>/dev/null)"
{ [ -n "$VIDEOS_BASE" ] && [ "$VIDEOS_BASE" != "$HOME" ]; } || VIDEOS_BASE="$HOME/Videos"
VIDEOS="${DM_VIDEOS:-$VIDEOS_BASE/$APP_NAME}"
if [ -z "${DM_VIDEOS:-}" ] && ! ask_yes_no "Save your downloaded videos in this folder?

$VIDEOS

(Setup creates it. You can always pick another folder inside $APP_NAME.)" y; then
  VIDEOS="$(ask_folder "Choose the folder for your videos" "$VIDEOS_BASE")"
fi
case "$VIDEOS" in /*) ;; *) fail "Please choose a full folder path for your videos (one that starts with /)." ;; esac

# ---- stop a running copy ----
if pgrep -f "$INSTALL/loadforge" >/dev/null 2>&1; then
  note "$APP_NAME is open. Please close it, then run setup again."
  exit 1
fi

# ---- the program itself (downloaded once) ----
mkdir -p "$INSTALL" || fail "Could not create $INSTALL."
: > "$INSTALL/.loadforge-install"   # marks the folder as ours, so uninstalling can safely remove it
if [ ! -f "$INSTALL/runtime-$ELECTRON.ok" ]; then
  say "Downloading $APP_NAME (about 125 MB). This can take a few minutes..."
  TMP="$(mktemp -d)" || fail "Could not create a temporary folder."
  trap 'rm -rf "$TMP"' EXIT
  URL="https://github.com/electron/electron/releases/download/v$ELECTRON/electron-v$ELECTRON-linux-$ARCH.zip"
  if command -v curl >/dev/null 2>&1; then
    curl -L --fail --retry 3 -# -o "$TMP/electron.zip" "$URL" || fail "The download did not work. Please check your internet connection and run setup again."
  elif command -v wget >/dev/null 2>&1; then
    wget -O "$TMP/electron.zip" "$URL" || fail "The download did not work. Please check your internet connection and run setup again."
  else
    fail "Neither curl nor wget is installed. Please install one of them and run setup again."
  fi
  say "Checking the download..."
  if command -v sha256sum >/dev/null 2>&1; then GOT="$(sha256sum "$TMP/electron.zip" | cut -d' ' -f1)"
  elif command -v shasum >/dev/null 2>&1; then GOT="$(shasum -a 256 "$TMP/electron.zip" | cut -d' ' -f1)"
  else GOT="$SHA"; fi
  [ "$GOT" = "$SHA" ] || fail "The download was damaged or incomplete. Please run setup again."
  say "Unpacking..."
  rm -rf "$INSTALL.new"; mkdir -p "$INSTALL.new" || fail "Could not create $INSTALL.new."
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$TMP/electron.zip" -d "$INSTALL.new" || fail "Could not unpack the download."
  elif command -v python3 >/dev/null 2>&1; then
    python3 -I - "$TMP/electron.zip" "$INSTALL.new" <<'PY' || fail "Could not unpack the download."
import os, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
for i in z.infolist():
    z.extract(i, sys.argv[2])
    mode = i.external_attr >> 16
    if mode: os.chmod(os.path.join(sys.argv[2], i.filename), mode)
PY
  else
    fail "Neither unzip nor python3 is installed. Please install unzip and run setup again."
  fi
  # Move the new program into the install folder (an older copy is replaced).
  rm -f "$INSTALL/loadforge" "$INSTALL/electron"
  cp -a "$INSTALL.new/." "$INSTALL/" || fail "Could not copy files into $INSTALL."
  rm -rf "$INSTALL.new"
  mv "$INSTALL/electron" "$INSTALL/loadforge" || fail "Unpacked files are missing."
  rm -f "$INSTALL/resources/default_app.asar"
  chmod +x "$INSTALL/loadforge"
  : > "$INSTALL/runtime-$ELECTRON.ok"
fi

say "Installing $APP_NAME..."
rm -rf "$INSTALL/resources/app"
mkdir -p "$INSTALL/resources" && cp -R "$HERE/app" "$INSTALL/resources/app" || fail "Could not copy the app."
cp "$HERE/app/build/icon.png" "$INSTALL/LoadForge.png"
mkdir -p "$VIDEOS" || say "(Could not create $VIDEOS now; $APP_NAME will try again when it starts.)"
printf '%s\n' "$VIDEOS" > "$INSTALL/resources/videos-folder.txt"

# ---- start file: tries the normal way first, and without the extra security layer if this Linux blocks it ----
cat > "$INSTALL/start-loadforge" <<'WRAP'
#!/bin/bash
DIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
if [ -f "$DIR/.no-sandbox" ]; then exec "$DIR/loadforge" --no-sandbox "$@"; fi
"$DIR/loadforge" "$@" &
wait "$!"
RC=$?
# Stopping within a few seconds usually means this Linux does not allow the extra security layer.
# Try once more without it, and remember the answer only if that worked.
if [ "$RC" -ne 0 ] && [ "$SECONDS" -lt 6 ]; then
  "$DIR/loadforge" --no-sandbox "$@" &
  PID=$!
  sleep 3
  if kill -0 "$PID" 2>/dev/null; then : > "$DIR/.no-sandbox"; fi
  wait "$PID"
  exit $?
fi
exit "$RC"
WRAP
chmod +x "$INSTALL/start-loadforge"

# ---- menu entry and optional desktop shortcut ----
APPS="$DATA/applications"
mkdir -p "$APPS"
ENTRY="$APPS/LoadForge.desktop"
EXEC_PATH="$INSTALL/start-loadforge"
cat > "$ENTRY" <<DESK
[Desktop Entry]
Type=Application
Name=LoadForge
Comment=Paste a video link, preview it and download it
Exec="$EXEC_PATH"
Icon=$INSTALL/LoadForge.png
Terminal=false
Categories=AudioVideo;Video;Network;
StartupWMClass=LoadForge
DESK
chmod +x "$ENTRY"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" 2>/dev/null

SHORTCUT=""
if [ "$DO_DESKTOP" = 1 ]; then
  DESKTOP_DIR="$(xdg-user-dir DESKTOP 2>/dev/null)"
  { [ -n "$DESKTOP_DIR" ] && [ "$DESKTOP_DIR" != "$HOME" ]; } || DESKTOP_DIR="$HOME/Desktop"
  if mkdir -p "$DESKTOP_DIR" && cp "$ENTRY" "$DESKTOP_DIR/LoadForge.desktop"; then
    chmod +x "$DESKTOP_DIR/LoadForge.desktop"
    command -v gio >/dev/null 2>&1 && gio set "$DESKTOP_DIR/LoadForge.desktop" metadata::trusted true 2>/dev/null
    SHORTCUT="$DESKTOP_DIR/LoadForge.desktop"
  fi
fi

# ---- the old name: LoadForge used to be called DownloadMe ----
OLD="$DATA/DownloadMe"
CFG_ROOT="${XDG_CONFIG_HOME:-$HOME/.config}"
if [ -d "$CFG_ROOT/DownloadMe" ] && [ ! -f "$CFG_ROOT/LoadForge/settings.json" ]; then
  mkdir -p "$CFG_ROOT/LoadForge"
  for f in settings.json downloads.json; do [ -f "$CFG_ROOT/DownloadMe/$f" ] && cp -a "$CFG_ROOT/DownloadMe/$f" "$CFG_ROOT/LoadForge/"; done
  [ -d "$CFG_ROOT/DownloadMe/tools" ] && [ ! -d "$CFG_ROOT/LoadForge/tools" ] && cp -a "$CFG_ROOT/DownloadMe/tools" "$CFG_ROOT/LoadForge/"
  say "Brought your DownloadMe settings and download list across."
fi
if [ -f "$OLD/.downloadme-install" ] && ! pgrep -f "$OLD/downloadme" >/dev/null 2>&1; then
  rm -f "$DATA/applications/DownloadMe.desktop"
  OLD_DESKTOP="$(xdg-user-dir DESKTOP 2>/dev/null)"; { [ -n "$OLD_DESKTOP" ] && [ "$OLD_DESKTOP" != "$HOME" ]; } || OLD_DESKTOP="$HOME/Desktop"
  [ -f "$OLD_DESKTOP/DownloadMe.desktop" ] && grep -qF "$OLD/start-downloadme" "$OLD_DESKTOP/DownloadMe.desktop" && rm -f "$OLD_DESKTOP/DownloadMe.desktop"
  rm -rf "$OLD"
  say "Removed the old DownloadMe program (your videos are not touched)."
fi

# ---- uninstaller ----
cat > "$INSTALL/uninstall.sh" <<UNINST
#!/bin/bash
# Removes LoadForge. Your videos are never deleted.
INSTALL=$(printf '%q' "$INSTALL")
ENTRY=$(printf '%q' "$ENTRY")
CONFIG="\${XDG_CONFIG_HOME:-\$HOME/.config}/LoadForge"
if pgrep -f "\$INSTALL/loadforge" >/dev/null 2>&1; then echo "LoadForge is open. Please close it and run this again."; exit 1; fi
if [ -d "\$CONFIG" ]; then
  read -r -p "Also remove your settings, download list and downloaded video tools (about 300 MB)? [y/N] " a
  case "\$a" in [Yy]*) rm -rf "\$CONFIG" ;; esac
fi
[ -f "\$ENTRY" ] && grep -qF "\$INSTALL/start-loadforge" "\$ENTRY" && rm -f "\$ENTRY"
DESKTOP_DIR="\$(xdg-user-dir DESKTOP 2>/dev/null)"
{ [ -n "\$DESKTOP_DIR" ] && [ "\$DESKTOP_DIR" != "\$HOME" ]; } || DESKTOP_DIR="\$HOME/Desktop"
LINK="\$DESKTOP_DIR/LoadForge.desktop"
[ -f "\$LINK" ] && grep -qF "\$INSTALL/start-loadforge" "\$LINK" && rm -f "\$LINK"
rm -rf "\$CONFIG/app-updates"
[ -f "\$INSTALL/.loadforge-install" ] && rm -rf "\$INSTALL"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "\$(dirname "\$ENTRY")" 2>/dev/null
echo "LoadForge was removed. Your videos were not touched."
UNINST
chmod +x "$INSTALL/uninstall.sh"

note "$APP_NAME is installed.

Program: $INSTALL
Videos:  $VIDEOS
$( [ -n "$SHORTCUT" ] && echo "Desktop shortcut: added" )
You will find $APP_NAME in your applications menu.
To remove it later, run: $INSTALL/uninstall.sh"

if [ "${DM_OPEN:-yes}" != no ] && ask_yes_no "Open $APP_NAME now?" y; then
  nohup "$INSTALL/start-loadforge" >/dev/null 2>&1 &
  disown 2>/dev/null
fi
exit 0
