# Cloudflare Pages (static frontend)

Publishes the machine manager as a static site. The VM runtime and UI are hosted on Pages; large disk images remain on the separate range-capable image host.

- [site.json](site.json): the site's public URL, catalogue URL, optional small bundled images, and link-preview metadata.
- [build.mjs](build.mjs): copies the release build and the static Wisp transport assets into `_site/`.
- **No Pages Functions or server-side proxy are used.** The browser registers `vm-transport-sw.js`, which intercepts only requests to `https://v86-64.qrsnap.io` and sends them through BareMux + Epoxy over a Wisp WebSocket. The rest of the site remains ordinary static files.
- The transport preserves HTTP `Range` / `206 Partial Content` responses so large disk images can stream without downloading the entire ISO first.
- The default Wisp endpoint is `wss://wisp.mercurywork.shop/`. Override it with `?wisp=wss%3A%2F%2Fyour-wisp-host%2F`; the selected endpoint is remembered in localStorage. A reachable Wisp server is required.
- `bareworker.js` is the small BareMux worker from PenguinProxy. No Scramjet routing, URL rewriting, DOM rewriting, or iframe virtualization is included.
- **Large machine images are not bundled with the Pages deployment.** Cloudflare Pages rejects individual files over 25 MiB, so the Alpine ISO remains on the image host.
- **Moved pages**: the Bitcoin tools now live in [wasm-bitcoin-tools](https://github.com/portlandhodl/wasm-bitcoin-tools). The pages under `moved` in `site.json` are published as redirects.
- Icons: [../icons/](../icons/) holds the favicon and PNG renders used by the page and web app manifest.
- [og.jpg](og.jpg): the 1200×630 link preview.

Locally:

```sh
make all build/v86-fallback.wasm
node pages/build.mjs --out _site
./tools/serve.mjs --root _site --port 8000
```

For local HTTP development, use `http://localhost` (a secure context for service workers). If testing the Wisp transport, configure a reachable `wss://` endpoint.
