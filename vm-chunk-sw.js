/* Static image chunk assembler for Cloudflare Pages. No Functions or runtime proxy. */
const CACHE_NAME = "v86-image-chunks-v1";
const SCOPE_URL = new URL(self.registration.scope);
const MANIFEST_URL = new URL("_chunks/manifest.json", SCOPE_URL).href;
let manifestPromise;

self.addEventListener("install", event => {
    event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
    event.waitUntil((async () => {
        await self.clients.claim();
    })());
});

function getManifest()
{
    if(!manifestPromise)
    {
        manifestPromise = fetch(MANIFEST_URL, { cache: "no-cache" }).then(response => {
            if(!response.ok) throw new Error("Chunk manifest HTTP " + response.status);
            return response.json();
        }).catch(error => {
            manifestPromise = null;
            throw error;
        });
    }
    return manifestPromise;
}

async function getChunk(relative)
{
    const url = new URL(relative, SCOPE_URL).href;
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(url);
    if(cached) return new Uint8Array(await cached.arrayBuffer());

    const response = await fetch(url);
    if(!response.ok) throw new Error("Image chunk HTTP " + response.status + ": " + url);
    const copy = response.clone();
    const bytes = new Uint8Array(await response.arrayBuffer());
    try { await cache.put(url, copy); } catch(error) { console.warn("[v86 chunks] Cache quota:", error); }
    return bytes;
}

function parseRange(value, size)
{
    if(!value) return null;
    const match = /^bytes=(\\d*)-(\\d*)$/.exec(value.trim());
    if(!match) return { invalid: true };
    let start, end;
    if(match[1] === "")
    {
        const suffix = Number(match[2]);
        if(!suffix) return { invalid: true };
        start = Math.max(0, size - suffix);
        end = size - 1;
    }
    else
    {
        start = Number(match[1]);
        end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
    }
    if(!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return { invalid: true };
    return { start, end };
}

function errorResponse(status, headers = {})
{
    return new Response(null, { status, headers });
}

async function serveImage(request, file)
{
    const method = request.method;
    if(method !== "GET" && method !== "HEAD") return fetch(request);

    const entry = file;
    const size = entry.size;
    const headers = new Headers({
        "Accept-Ranges": "bytes",
        "Content-Type": entry.contentType || "application/octet-stream",
        "Content-Length": String(size),
    });
    if(entry.etag) headers.set("ETag", entry.etag);

    let rangeHeader = request.headers.get("Range");
    const ifRange = request.headers.get("If-Range");
    if(ifRange && entry.etag && ifRange !== entry.etag) rangeHeader = null;
    const range = parseRange(rangeHeader, size);
    if(range && range.invalid)
    {
        headers.set("Content-Range", `bytes */${size}`);
        return errorResponse(416, headers);
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : size - 1;
    headers.set("Content-Length", String(Math.max(0, end - start + 1)));
    if(range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);

    if(method === "HEAD") return new Response(null, { status: range ? 206 : 200, headers });
    if(size === 0) return new Response(null, { status: 200, headers });

    let position = start;
    const stream = new ReadableStream({
        async pull(controller)
        {
            try
            {
                if(position > end)
                {
                    controller.close();
                    return;
                }
                const index = Math.floor(position / entry.chunkSize);
                const bytes = await getChunk(entry.chunks[index]);
                const chunkStart = index * entry.chunkSize;
                const from = position - chunkStart;
                const to = Math.min(bytes.length, end - chunkStart + 1);
                if(to <= from) throw new Error("Chunk manifest has an invalid size or index");
                controller.enqueue(bytes.slice(from, to));
                position = chunkStart + to;
            }
            catch(error)
            {
                console.error("[v86 chunks] Image stream failed:", error);
                controller.error(error);
            }
        },
    });
    return new Response(stream, { status: range ? 206 : 200, headers });
}

self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if(url.origin !== SCOPE_URL.origin) return;
    const basePath = SCOPE_URL.pathname.endsWith("/") ? SCOPE_URL.pathname : SCOPE_URL.pathname + "/";
    if(!url.pathname.startsWith(basePath + "images/")) return;

    event.respondWith((async () => {
        const relative = decodeURIComponent(url.pathname.slice(basePath.length));
        const manifest = await getManifest();
        const entry = manifest.files && manifest.files[relative];
        if(!entry) return fetch(event.request);
        return serveImage(event.request, entry);
    })().catch(error => {
        console.error("[v86 chunks] Request failed:", error);
        return new Response("Local image chunk error: " + error.message, {
            status: 502,
            headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
        });
    }));
});
