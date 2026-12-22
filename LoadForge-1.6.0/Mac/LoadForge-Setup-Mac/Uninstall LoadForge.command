#!/bin/bash
# Removes LoadForge from this Mac. Your videos are never deleted.
APP_NAME="LoadForge"
DM_YES="${DM_YES:-0}"
ask() { [ "$DM_YES" = 1 ] && return 1
  local r; r="$(osascript -e 'on run argv' -e 'button returned of (display dialog (item 1 of argv) with title "LoadForge" buttons {(item 3 of argv), (item 2 of argv)} default button (item 3 of argv))' -e 'end run' "$1" "$2" "$3" 2>/dev/null)" || return 1
  [ "$r" = "$2" ]; }
if pgrep -f "$APP_NAME.app/Contents/MacOS" >/dev/null 2>&1; then echo "$APP_NAME is open. Please quit it and run this again."; exit 1; fi
if ask "Remove $APP_NAME from this Mac?

Your videos are not deleted." "Remove" "Cancel"; then :; elif [ "$DM_YES" != 1 ]; then exit 0; fi
for dir in "/Applications" "$HOME/Applications"; do
  [ -d "$dir/$APP_NAME.app" ] && rm -rf "$dir/$APP_NAME.app" && echo "Removed $dir/$APP_NAME.app"
done
[ -L "$HOME/Desktop/$APP_NAME" ] && rm -f "$HOME/Desktop/$APP_NAME" && echo "Removed the Desktop shortcut"
DATA="$HOME/Library/Application Support/$APP_NAME"
rm -rf "$DATA/app-updates" # updates LoadForge downloaded for itself
if [ -d "$DATA" ] && ask "Also remove your settings, download list and downloaded video tools (about 300 MB)?" "Remove them" "Keep them"; then
  rm -rf "$DATA"; echo "Removed your settings"
fi
echo "$APP_NAME was removed. Your videos were not touched."
