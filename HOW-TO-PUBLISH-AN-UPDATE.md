# How to publish a DownloadMe update on GitHub

DownloadMe 1.4 and newer look at your GitHub repository's **latest release** about every six hours (and when someone presses *Check for updates* in Settings). For the update popup to work, each release needs:

1. **A tag that is the version number**, for example `v1.4.1`. It must be higher than the version people have.
2. **The update file attached**, named exactly `DownloadMe-<version>-update.zip` (for example `DownloadMe-1.4.1-update.zip`). GitHub records each file's checksum, and DownloadMe refuses a file that doesn't match it.
3. **"Set as the latest release" ticked**, and the release **published** (not a draft, not a pre-release).

The release description is shown under *What's new* in the popup, so write it for your users.

Steps on github.com:

1. Open your repository, then **Releases**, then **Draft a new release**.
2. Under *Choose a tag*, type the new tag (for example `v1.4.1`) and choose *Create new tag*.
3. Give it a title and a short "What's new" description.
4. Drag in the update zip plus the three Setup files (for new users).
5. Make sure *Set as the latest release* is ticked, then press **Publish release**.

The repository must be public, because DownloadMe checks it without signing in.

People on 1.3.0 or older don't have the updater yet, so they need to install 1.4.0 once with its Setup file.
