# Releases

A release of tau is one page on GitHub, `v<version>`, with everything in it:

| File | For |
|---|---|
| `tau-server-<version>.tar.gz`, `install.sh` | The server (docs/deploy.md) |
| `tau-server-<version>-arm64.tar.gz` | The same for ARM: only the tools it makes extensions with differ |
| `tau.dmg` | The Mac app, to install it the first time |
| `tau-<version>-macos-aarch64.tar.gz` | The Mac app, as installed copies update themselves |
| `tau-setup.exe` | The Windows app, to install it the first time |
| `tau-<version>-windows-x86_64.zip` | The Windows app, as installed copies update themselves |
| `latest.json`, `latest.json.sig` | What both apps read to find an update, and its signature |

`tau upgrade`, `install.sh` and the app all read the repository's latest release, so each release has all of them. The
iOS app goes through TestFlight (`ios/scripts/testflight.sh`).

## Making one

1. Set the version in `desktop/nsh.json`, and put its notes at the top of `CHANGES.md`. The release page and
   `latest.json` show them.
2. Commit and push to main.
3. `scripts/release.sh`. With `--build-only` it stops before publishing, with the files in `dist/v<version>/`.

It checks the desktop client and the extension host, builds the server here and the apps over ssh, on a Mac (`$TAU_MAC`, or the host in
`~/.config/tau/mac`) and on Windows (`$TAU_WINDOWS`, or `~/.config/tau/windows`), and publishes only once every file is
there. On the Mac, `desktop/scripts/package-mac.sh` signs the app, has
Apple notarize it, and starts it once in a home of its own. `~/.config/tau/release.env` there, if there is one, sets the
environment it builds in.

The server's part needs Rust and Zig here, for the NSH that goes with it. Windows needs NSH, Rust, Visual Studio's Build Tools (C++ and the Windows SDK) and Inno Setup 6, and a user who is an
administrator with PowerShell as the ssh shell. `desktop/scripts/package-windows.ps1` packages the app there and starts it once, on the desktop of that user, who must be signed in.

A server must work with an app that is older, and an app with a server that is older, since each updates when its user
wants.

## Windows

The Windows app is not signed: a certificate that Windows trusts costs money every year, and new ones warn too until
enough people have run the app. So the first install says "Windows protected your PC", and goes on with More info > Run
anyway. Where Smart App Control is on, Windows refuses the app altogether. Updates are checked against `update.secret`'s
signature as on the Mac.

## Keys

All on the Mac that builds, in `~/.config/tau`, and none in the repository:

| | |
|---|---|
| `developer-id/` | The Developer ID certificate, its private key, and the password of the keychain that holds both (`tau-signing`) |
| `asc_AuthKey_<id>.p8`, `asc_issuer` | An App Store Connect API key, for the notary service |
| `update.secret` | Signs `latest.json`. The app trusts only this key (`updater.publicKey` in `desktop/nsh.json`) |

Keep a copy of the folder somewhere safe. Without `update.secret`, installed copies can never update again. Whoever has
it, and can publish releases, can run their code on every user's Mac: NSH checks that an update's code signature is
valid, but not whose it is.

## The app's updates

`desktop/core/updates.ts` checks when the app starts and once a day. It downloads a newer version quietly and installs it
when the app quits, or at once with Relaunch to Update. It starts before the rest of the app, so that a version whose
window is broken can still update.

NSH cannot go back to the version before. After a bad release, publish a higher version with the fix. Marking the
release before as the latest on GitHub meanwhile keeps others from getting the bad one.
