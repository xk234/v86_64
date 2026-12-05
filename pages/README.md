# Cloudflare Pages (static frontend)

Publishes the machine manager as a static site. The VM runtime and UI are hosted on Pages;
large disk images are served by the separate range-capable image server in [../server](../server/README.md).

- [site.json](site.json): the site's public URL, image-server catalogue URL, optional small bundled images, and link-preview metadata. The repository variables `V86_SITE_URL` and `V86_CATALOGUE_URL` override the defaults without a commit.
- [build.mjs](build.mjs): copies a release build (`make all`) into `_site/`, adds the catalogue meta tag and Open Graph / Twitter card tags.
- **Large machine images are not bundled with the Pages deployment.** Cloudflare Pages rejects individual files over 25 MiB. The Alpine ISO is about 61 MiB, so it must stay on the separate image server, which supports HTTP range requests and CORS. The page loads the machine catalogue from `V86_CATALOGUE_URL` (default: `https://v86-64.qrsnap.io/catalogue.json`).
- **Moved pages**: the Bitcoin tools now live in [wasm-bitcoin-tools](https://github.com/portlandhodl/wasm-bitcoin-tools). The pages under `moved` in `site.json` are published as redirects.
- Icons: [../icons/](../icons/) holds the favicon and PNG renders used by the page and web app manifest.
- [og.jpg](og.jpg): the 1200×630 link preview.

The image server must allow the deployed Pages origin in its `allowed_origins` CORS configuration. It must serve images with HTTP range requests and allow the custom ranged-read request headers used by the emulator.

Locally:

```sh
make all build/v86-fallback.wasm
node pages/build.mjs --catalogue http://localhost:8080/catalogue.json
./tools/serve.mjs --root _site --port 8000
```
