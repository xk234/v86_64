#!/usr/bin/env node
// Assembles a static Cloudflare Pages site in _site/ from a release build (make all).
// Configured machine images are downloaded and verified at build time, then split into static
// chunks so the browser can serve normal byte-range requests without Functions or an image server.
//
//   make all build/v86-fallback.wasm && node pages/build.mjs [--out _site] [--catalogue <url>]

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const args = process.argv.slice(2);
const arg = (name, def) => {
    const i = args.indexOf(name);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};

const site = JSON.parse(fs.readFileSync(path.join(here, "site.json"), "utf8"));
const out = path.resolve(arg("--out", path.join(root, "_site")));
const catalogue = arg("--catalogue", process.env.V86_CATALOGUE_URL || site.catalogue_url);
const site_url = (process.env.V86_SITE_URL || site.site_url).replace(/\/?$/, "/");

const FILES = [
    "v86.css",
    "build/v86_all.js",
    "build/v86.wasm",
    "build/v86-mem64.wasm",
    "build/v86-fallback.wasm",
    "build/xterm.js",
    "vm-chunk-sw.js",
    "bios/seabios.bin",
    "bios/vgabios.bin",
    "icons/favicon.svg",
    "icons/icon-32.png",
    "icons/icon-180.png",
    "icons/icon-192.png",
    "icons/icon-512.png",
];
const REQUIRED = new Set(["v86.css", "build/v86_all.js", "build/v86.wasm", "bios/seabios.bin", "bios/vgabios.bin"]);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for(const file of FILES)
{
    const src = path.join(root, file);
    if(!fs.existsSync(src))
    {
        if(REQUIRED.has(file)) throw new Error(`${file} is missing: run make all first`);
        console.warn(`skipping ${file} (not built)`);
        continue;
    }
    fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
    fs.copyFileSync(src, path.join(out, file));
}
const has_image = fs.existsSync(path.join(here, site.image));
if(has_image) fs.copyFileSync(path.join(here, site.image), path.join(out, site.image));
else console.warn(`pages/${site.image} is missing: no preview image`);
// serve files starting with an underscore as they are
fs.writeFileSync(path.join(out, ".nojekyll"), "");

// Download and verify source images at build time, then split them into static Pages-safe chunks.
// No image host is needed at runtime. Each deployed chunk stays below Pages' 25 MiB file limit.
const cache = path.join(here, ".cache");
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const CHUNK_SIZE = 20 * 1024 * 1024;
const chunk_manifest = { version: 1, files: {} };
const bundled_profiles = [];
for(const item of site.bundle || [])
{
    if(path.basename(item.file) !== item.file) throw new Error(`Invalid bundled image filename: ${item.file}`);
    const cached = path.join(cache, item.file);
    if(!fs.existsSync(cached) || sha256(cached) !== item.sha256)
    {
        console.log(`downloading ${item.url}`);
        const response = await fetch(item.url);
        if(!response.ok) throw new Error(`${item.url}: HTTP ${response.status}`);
        fs.mkdirSync(cache, { recursive: true });
        fs.writeFileSync(cached, Buffer.from(await response.arrayBuffer()));
        const actual = sha256(cached);
        if(actual !== item.sha256)
        {
            fs.rmSync(cached);
            throw new Error(`${item.file}: checksum mismatch (expected ${item.sha256}, got ${actual})`);
        }
    }

    const data = fs.readFileSync(cached);
    const chunk_dir = path.join(out, "_chunks", item.file);
    fs.mkdirSync(chunk_dir, { recursive: true });
    const chunks = [];
    for(let offset = 0, part = 0; offset < data.length; offset += CHUNK_SIZE, part++)
    {
        const name = String(part).padStart(5, "0") + ".bin";
        const relative = `_chunks/${item.file}/${name}`;
        const bytes = data.subarray(offset, Math.min(offset + CHUNK_SIZE, data.length));
        if(bytes.length >= 25 * 1024 * 1024) throw new Error(`${relative}: exceeds Cloudflare Pages' per-file limit`);
        fs.writeFileSync(path.join(chunk_dir, name), bytes);
        chunks.push(relative);
    }
    chunk_manifest.files[`images/${item.file}`] = {
        size: data.length,
        chunkSize: CHUNK_SIZE,
        chunks,
        contentType: item.content_type || "application/octet-stream",
        etag: `"${item.sha256}"`,
    };

    fs.mkdirSync(path.join(out, "profiles"), { recursive: true });
    fs.copyFileSync(path.join(root, "profiles", item.profile), path.join(out, "profiles", item.profile));
    bundled_profiles.push(item.profile);
}

// Generate the catalogue in the deployed output. The source profiles/index.json is intentionally
// not copied: it may list profiles whose image files are not bundled on this static Pages site.
const local_catalogue = {
    schema: "v86-machine-catalogue/1",
    image_base: "../images/",
    profiles: bundled_profiles,
};
fs.mkdirSync(path.join(out, "profiles"), { recursive: true });
fs.writeFileSync(path.join(out, "profiles", "index.json"), JSON.stringify(local_catalogue, null, 4) + "\n");

fs.mkdirSync(path.join(out, "_chunks"), { recursive: true });
fs.writeFileSync(path.join(out, "_chunks", "manifest.json"), JSON.stringify(chunk_manifest, null, 2) + "\n");

const escape = s => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Open Graph / Twitter card tags for a page published at url
function card_tags({ url, title, description, image, image_alt, site_name = "v86_64" })
{
    const image_url = image && new URL(image, site_url).href;
    const image_type = image && (/\.png$/i.test(image) ? "image/png" : "image/jpeg");
    return [
        `<link rel="canonical" href="${escape(url)}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:locale" content="en_US">`,
        `<meta property="og:site_name" content="${escape(site_name)}">`,
        `<meta property="og:url" content="${escape(url)}">`,
        `<meta property="og:title" content="${escape(title)}">`,
        `<meta property="og:description" content="${escape(description)}">`,
        ...(image ? [
            `<meta property="og:image" content="${escape(image_url)}">`,
            `<meta property="og:image:secure_url" content="${escape(image_url)}">`,
            `<meta property="og:image:type" content="${image_type}">`,
            `<meta property="og:image:width" content="1200">`,
            `<meta property="og:image:height" content="630">`,
            `<meta property="og:image:alt" content="${escape(image_alt)}">`,
            `<meta name="twitter:image" content="${escape(image_url)}">`,
            `<meta name="twitter:image:alt" content="${escape(image_alt)}">`,
            `<meta itemprop="image" content="${escape(image_url)}">`,
            `<link rel="image_src" href="${escape(image_url)}">`,
        ] : []),
        `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`,
        `<meta name="twitter:title" content="${escape(title)}">`,
        `<meta name="twitter:description" content="${escape(description)}">`,
    ].join("\n");
}

// pages that moved elsewhere: a redirect at the old address
for(const { page, to } of site.moved || [])
{
    const target = escape(to);
    fs.mkdirSync(path.dirname(path.join(out, page)), { recursive: true });
    fs.writeFileSync(path.join(out, page), `<!doctype html>
<meta charset="utf-8">
<title>Moved</title>
<link rel="canonical" href="${target}">
<meta http-equiv="refresh" content="0; url=${target}">
<p>This page moved to <a href="${target}">${target}</a>.</p>
`);
    console.log(`moved: ${page} -> ${to}`);
}

// Prefer the local catalogue. An external catalogue is included only when explicitly configured.
const catalogues = [...(catalogue ? [catalogue] : []), ...(bundled_profiles.length ? ["profiles/index.json"] : [])];

const head = [
    `<meta name="v86-catalogue" content="${escape(catalogues.join(" "))}">`,
    `<script>
window["__v86ChunkReady"] = (async () => {
    if(!("serviceWorker" in navigator)) return false;
    try {
        await navigator.serviceWorker.register("./vm-chunk-sw.js", { scope: "./" });
        await navigator.serviceWorker.ready;
        if(!navigator.serviceWorker.controller) {
            await new Promise(resolve => {
                const changed = () => {
                    navigator.serviceWorker.removeEventListener("controllerchange", changed);
                    resolve();
                };
                navigator.serviceWorker.addEventListener("controllerchange", changed);
                // Close the race where the worker takes control just before the listener is added.
                if(navigator.serviceWorker.controller) changed();
            });
        }
        return Boolean(navigator.serviceWorker.controller);
    } catch(error) {
        console.error("[v86 chunks] Service worker registration failed:", error);
        return false;
    }
})();
</script>`,
    card_tags({ url: site_url, title: site.title, description: site.description,
                image: has_image && site.image, image_alt: site.image_alt }),
    `<meta name="theme-color" content="#04070a">`,
].join("\n");

let html = fs.readFileSync(path.join(root, "index.html"), "utf8");
if(!html.includes('<link rel="manifest"')) throw new Error("index.html: no manifest link to insert the meta tags before");
html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${escape(site.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escape(site.description)}">`)
    .replace('<link rel="manifest"', head + "\n\n<link rel=\"manifest\"");
fs.writeFileSync(path.join(out, "index.html"), html);

const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
manifest.start_url = "./";
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 4) + "\n");

console.log(`site in ${out}, catalogues: ${catalogues.join(", ")}`);
