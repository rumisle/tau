# tau

A coding agent that runs on your own server. You use it from a Mac, a Windows PC or an iPhone.

The agent keeps working when you close your laptop, and carries on where it was if the server restarts. You get a
notification when it is done.

You can also ask it to change the app you are using. For example, it can add a page that shows what all your agents are
doing. The page appears without restarting the app.

tau is built on [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable).

## Install

### Server

You need Linux with systemd, and Node 22.18 or later.

```bash
curl -fsSL https://github.com/rumisle/tau/releases/latest/download/install.sh | sh
```

At the end it prints a link that connects the apps to this server. To reach the server from other devices, you can use
[Tailscale](https://tailscale.com).

Run `tau upgrade` to update the server, and `tau rollback` to go back to the version before.

### Apps

- [Download for Mac](https://github.com/rumisle/tau/releases/latest/download/tau.dmg) (Apple silicon, macOS 14 or later)
- [Download for Windows](https://github.com/rumisle/tau/releases/latest/download/tau-setup.exe) (Windows 11)
- iPhone: TestFlight by invitation, or [build it yourself](ios/README.md)

Open the app and paste the link from the server. Then sign in to Claude, ChatGPT or another provider in Settings >
Accounts.

The Mac and Windows apps update themselves. The Windows app is not signed yet, so Windows shows a warning the first time.
Click More info, then Run anyway.

## Docs

- [Server options](docs/deploy.md)
- [How to change the app](extension-host/README.md)
- [iPhone notifications](docs/notifications.md)
- [Using tau with Rex](docs/rex.md)
- [Development](AGENTS.md)

## License

GPL v3 or later. The iPhone app is built from [Telegram-iOS](https://github.com/TelegramMessenger/Telegram-iOS) (GPL v2 or
later) and uses Telegram Desktop's wallpaper (GPL v3).
