# DownloadMe 1.1.0

Paste a video link, preview it, choose a format, download the whole video or only parts of it.

## Downloads

| System | File | Needs |
|---|---|---|
| Windows 10 / 11 | `DownloadMe-Setup-1.1.0-Windows.exe` | Internet during setup |
| Mac | `DownloadMe-Setup-1.1.0-Mac.zip` | Internet during setup |
| Linux (64-bit or ARM64) | `DownloadMe-Setup-1.1.0-Linux.zip` | Internet during setup, curl or wget |

Setup downloads the app itself (120–150 MB) and checks it against the official checksum before installing.

## Installing

**Windows** – run the Setup file. If Windows shows a blue "Windows protected your PC" box, choose *More info*, then *Run anyway* (the installer is not code-signed). Pick the install folder, tick *Add a shortcut to the Desktop* if you want one, and choose the folder for your videos.

**Mac** – open the zip, right-click `Install DownloadMe.command`, choose *Open*, then *Open* again. If macOS only offers *Done*, open *System Settings → Privacy & Security* and click *Open Anyway*. Setup asks where to install, whether to add a Desktop shortcut, and where to save videos.

**Linux** – extract the zip and run `bash "Install DownloadMe.sh"` (or right-click it and choose *Run as a Program*). It installs for your user, adds an applications-menu entry, and asks about a Desktop shortcut and the videos folder.

Videos are saved in a `DownloadMe` folder inside Videos (Movies on Mac) unless you pick another folder during setup or later inside the app.

## Removing

Windows: *Settings → Apps → DownloadMe → Uninstall*. Mac: run `Uninstall DownloadMe.command` or drag the app to the Trash. Linux: run `~/.local/share/DownloadMe/uninstall.sh`. Your videos are never deleted.

Only download videos you own or have permission to save.
