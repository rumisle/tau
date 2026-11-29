# Rex on tau's port

[Rex](https://www.superlogical.com/rex) is a terminal multiplexer with its own server and clients (macOS, iOS,
Windows, a CLI). With `--rex`, tau's port is a Rex server too: a Rex client given tau's address reaches the account's
own Rex server, so the machine has one address for both (`server/src/rex-proxy.ts`).

```
--rex                   the account's personal Rex server: $XDG_RUNTIME_DIR/rex/server.sock
--rex-socket PATH       another Rex server's socket (implies --rex)
```

In a Rex client, the server address is tau's with `/rex/<token>` after it:

```sh
rex -S http://<host>:7878/rex/<token> ls
rex hosts add box http://<host>:7878/rex/<token>
```

Rex has to be installed and its server running, or able to start: `rex server install` sets up `rex.socket`, which
starts the server on the first connection, the proxy's included. Until then Rex's requests get 502, and tau runs on.

## Why the token is in the path

Rex identifies callers only by how they connect (a Unix socket's user, an SSH login, a tailnet identity), and its
clients send no credentials over HTTP: no header, and they refuse a password in the URL. They do keep a path in the
server address, `/rex/<token>/api/control`, so the path carries the key. The CLI and the iOS app (November 2026)
both keep it, for the control connection and the terminal's data connections. It is tau's own token: anything either one
reaches can read the other's key (a Rex terminal reads `~/.config/tau/token`, an agent reads anything), so a second
key would only be a second thing to change.

A URL is written down in more places than a header: Rex's host list (kept on the client's home server), a shell's
history, the process list while `rex -S …` runs, and a reverse proxy's access log, which records paths but not
`Authorization`. tau's own logs show the key as `/rex/…`. Behind a TLS proxy, keep `/rex/` out of its access log.
Over plain HTTP the path crosses the network as it is, as the token does on tau's own socket: across networks you do
not trust, use `https://` through such a proxy.

Without a token (loopback only, or `--no-auth`), Rex is at `/rex/` itself.

## What the proxy does

- Every request whose path is `/rex` or under it is Rex's, WebSocket handshakes and plain requests alike. The key is
  compared in constant time; a wrong or missing one is a 404, and Rex sees nothing.
- The request head is written again with the prefix and key taken off, then both sides are piped byte for byte to
  the socket. Nothing of Rex's protocol is read: compression, pings and resumed streams stay Rex's, and a newer Rex
  needs nothing new from tau. tau's 45-second idle watchdog does not apply; Rex pings on its own.
- tau's own WebSocket takes its handshakes from the same upgrade handler, with the token checked as before.
- The server's close ends every connection piped to Rex.
- Without `--rex`, `/rex` is not special: the web app's like any path, and a WebSocket there needs tau's token.

The tests (`server/test/rex.test.ts`) run against a stand-in Rex on a temporary socket and need no Rex installed.

## Not done

- Rex's own authentication, which its documentation says is planned (with SSH keys). When it comes, the token in the
  path can go.
- `tau setup` does not add `--rex`: put it in `~/.config/tau/flags`.
