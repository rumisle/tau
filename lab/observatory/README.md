# τ observatory

A read-only web page over one tau server's live state: the conversations working now (subagents under their leaders,
what each is doing), and every model call of the recently active ones (context, cache, time to first token, speed,
cost). A playground for agent observability: panes are added one at a time as the need shows.

It connects with tau's protocol client (`client/`) and refuses every method but the reading ones, so nothing here can
change a chat.

```sh
bun install
bun run dev        # http://127.0.0.1:5180
```

Open it with the server and token in the hash once (`#server=wss://host/socket&token=…`, kept in localStorage), or fill
in the form. React, Tailwind and shadcn/ui; Geist.
