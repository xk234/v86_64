# Cloudflare Pages (static frontend)

Publishes the v86_64 manager and its machine images as static files.

- [site.json](site.json) defines the site URL and images to bundle.
- [build.mjs](build.mjs) downloads and verifies each configured image during the build, then splits it into **20 MiB static chunks** under `_chunks/`. No individual deployed chunk exceeds Cloudflare Pages' 25 MiB file limit.
- `vm-chunk-sw.js` intercepts only local `/images/*` requests listed in `_chunks/manifest.json`. It reconstructs normal image responses from the chunks, supports `HEAD` and byte-range requests (`206 Partial Content`), and caches fetched chunks for reuse.
- The browser and v86 continue requesting the original image URL (for example, `/images/alpine-virt-3.19.9-x86_64.iso`); they do not need to know that the file is chunked.
- The machine catalogue is generated locally at `profiles/index.json`. The failing external `qrsnap.io` catalogue and image host are not runtime dependencies.
- **No Pages Functions, Workers, server-side proxy, Wisp endpoint, or external image server is used at runtime.** This is a static Pages deployment plus a browser service worker.
- Images are fetched from their configured upstream download URL only during the GitHub Actions build, checksum-verified, and deployed as chunks. Runtime VM requests are served from this Pages site.

Locally:

```sh
make all build/v86-fallback.wasm
node pages/build.mjs --out _site
./tools/serve.mjs --root _site --port 8000
```

Use `http://localhost` (a secure context for service workers) when testing locally.
