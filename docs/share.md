# Sharing to tau

`ios/TauShare` is a share extension: Share from any app, then tau, and its sheet lists the chats as avatars (Telegram's
ShareController layout), the chat list's order with pinned chats first, New Chat leading, with a search over titles and
servers. What is shared (text, a link, up to ten photos, up to ten files) shows at the bottom with a comment field; Send goes to every
chat picked, with a count on the button when it is more than one.

- **New Chat** starts a chat on the server of the latest chat, or one picked while there are several ("New chat on
  my-mac ▾"), titled by the server after its first answer.
- **A chat whose agent is working** gets the share as a steer, as Send in the chat does: what is shared is most often
  what the agent asked for (a file it cannot reach), and as a follow-up it waited for the run to end without it.
- **It sends itself**: its own WebSocket to each server (`hello`, `conversation.create`, `conversation.submit`), without
  the app. What it cannot send (the server out of reach) it leaves for the app, which sends it through its outbox the
  next time it opens, as it sends anything.

The app and the extension exchange the servers and chats, and unsent shares, in a shared keychain group
(`$(AppIdentifierPrefix)$(TAU_BUNDLE_ID).shared`), not an App Group: a free developer account's profiles allow the
team's keychain groups but not App Groups. Unsent photos are kept at most four, 1280 px a side, to fit.

Files (PDFs, archives, videos) and photos are uploaded (docs/files.md), once for all a server's chats, and named by the
messages, files in the order they were shared. Text an app gives as data or as a file is read as text; a file the app
gives no data for is said in the preview ("1 file could not be read"), not left out without a word. What the server refuses
(a file too large) the sheet says, and stays open. Unsent files are not left for the app: the keychain cannot hold
them, so the sheet says to share them again.
