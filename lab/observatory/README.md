# τ observatory

A read-only web page over one tau server's live state: the conversations working now (subagents under their leaders,
what each is doing), every model call of the recently active ones (context, cache, time to first token, speed, cost)
with its details, and a timeline of the calls and tool runs, drawn as Perfetto draws its tracks (the parts ported from
Perfetto, under the Apache License 2.0, are in `src/timeline/`). A playground for agent observability: panes are added
one at a time as the need shows.

It connects with tau's protocol client (`client/`) and refuses every method but the reading ones, so nothing here can
change a chat.

## Served by tau

Every tau server serves it under `/observatory/` (`scripts/observatory/build.sh` builds it into `dist/`, which a
checkout's server serves; a release carries it beside the web app). It reads that server, with the token tau's web app
keeps for it (IndexedDB, by origin): signed in to the web app, signed in here, and the other way round. A
`#token=…` link works as the web app's does.

## Developing

```sh
bun install
bun run dev        # http://127.0.0.1:5180
```

Open it with the server and token in the hash once (`#server=wss://host/socket&token=…`, kept in localStorage), or fill
in the form. React, Tailwind and shadcn/ui; Geist.
