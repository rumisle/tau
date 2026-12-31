# The root of extension packages

NSH runs only signed code in a released app. The app trusts this root (`extensions.roots` in `desktop/nsh.json`), and
each server certifies a key of its own with it, so any server can make packages for any tau.

It is public on purpose, and proves nothing: **never trust a package for its signature**. What an app trusts is the server
the user connected it to, as a browser does with a page. It takes packages only from there, over https or a private
network (`core/server.ts`).
