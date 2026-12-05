/* v86_64 static Wisp transport.
 * Only the external machine catalogue/profile/image host is routed through Wisp.
 * This is a request transport, not a page proxy or browser-unblocker.
 */
"use strict";

const UPSTREAM_ORIGIN = "https://v86-64.qrsnap.io";
const DEFAULT_WISP_URL = "wss://wisp.mercurywork.shop/";
const BARE_MUX_URL = "https://cdn.jsdelivr.net/npm/@mercuryworkshop/bare-mux@2.1.9/dist/index.js";
const EPOXY_URL = "https://cdn.jsdelivr.net/npm/@mercuryworkshop/epoxy-transport@2.1.28/dist/index.mjs";

let wispUrl = DEFAULT_WISP_URL;
let bareMuxConnection = null;
let bareClientPromise = null;
let importError = null;

try {
    importScripts(BARE_MUX_URL);
} catch(error) {
    importError = error;
    console.error("[v86 transport] Could not load BareMux:", error);
}

function corsHeaders(headers) {
    const result = new Headers(headers || undefined);
    result.set("Access-Control-Allow-Origin", "*");
    result.set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Length, Content-Range, ETag, Last-Modified");
    result.set("X-Content-Type-Options", "nosniff");
    return result;
}

async function getBareClient() {
    if(importError) throw new Error("BareMux failed to load: " + importError.message);
    if(!bareClientPromise) {
        bareClientPromise = (async () => {
            if(!self.BareMux || !BareMux.BareMuxConnection || !BareMux.BareClient) {
                throw new Error("BareMux did not expose BareMuxConnection/BareClient");
            }
            const bareworker = new URL("./bareworker.js", self.location.href);
            bareworker.search = "";
            bareMuxConnection = new BareMux.BareMuxConnection(bareworker.href);
            await bareMuxConnection.setTransport(EPOXY_URL, [{ wisp: wispUrl }]);
            return new BareMux.BareClient();
        })().catch(error => {
            bareClientPromise = null;
            throw error;
        });
    }
    return bareClientPromise;
}

async function transportFetch(request) {
    if(request.method === "OPTIONS") {
        return new Response(null, {
            status: 204,
            headers: corsHeaders({
                "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
                "Access-Control-Allow-Headers": "Range, If-Range, If-None-Match, If-Modified-Since, Content-Type, Accept",
                "Access-Control-Max-Age": "86400",
            }),
        });
    }
    if(request.method !== "GET" && request.method !== "HEAD") {
        return new Response("The v86 image transport only supports GET and HEAD", {
            status: 405,
            headers: corsHeaders({ "Allow": "GET, HEAD, OPTIONS", "Content-Type": "text/plain; charset=utf-8" }),
        });
    }

    const client = await getBareClient();
    const headers = new Headers(request.headers);
    // The remote image server does not need browser cookies or the page's Origin.
    // Keep Range and conditional headers intact; v86 depends on byte-range responses.
    headers.delete("cookie");
    headers.delete("authorization");
    headers.delete("origin");
    headers.delete("referer");
    const response = await client.fetch(request.url, {
        method: request.method,
        headers,
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        redirect: "follow",
        signal: request.signal,
    });

    if(!response || response.type === "opaque" || response.status === 0) {
        throw new Error("Wisp transport returned an unreadable response");
    }

    const responseHeaders = corsHeaders(response.headers);
    // Preserve 206, Content-Range, Accept-Ranges, ETag and Content-Length.
    const noBody = request.method === "HEAD" || response.status === 204 || response.status === 304;
    return new Response(noBody ? null : response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
    });
}

self.addEventListener("install", event => {
    event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener("message", event => {
    const data = event.data || {};
    if(data.type !== "v86-wisp-config") return;
    try {
        const parsed = new URL(data.wisp);
        if(parsed.protocol !== "wss:") throw new Error("Wisp URL must use wss:// on this HTTPS site");
        wispUrl = parsed.href;
        bareClientPromise = null;
        bareMuxConnection = null;
        event.ports?.[0]?.postMessage({ ok: true, wisp: wispUrl });
    } catch(error) {
        event.ports?.[0]?.postMessage({ ok: false, error: error.message });
    }
});

self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if(url.origin !== UPSTREAM_ORIGIN) return;
    event.respondWith(transportFetch(event.request).catch(error => {
        console.error("[v86 transport] Request failed:", url.href, error);
        return new Response("v86 Wisp transport failed: " + (error?.message || error), {
            status: 502,
            headers: corsHeaders({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }),
        });
    }));
});
