/* Static Wisp request relay. BareMux runs in the page, not this service worker. */
"use strict";

const UPSTREAM_ORIGIN = "https://v86-64.qrsnap.io";

function corsHeaders(headers) {
    const result = new Headers(headers || undefined);
    result.set("Access-Control-Allow-Origin", "*");
    result.set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Length, Content-Range, ETag, Last-Modified");
    result.set("X-Content-Type-Options", "nosniff");
    return result;
}

async function relayThroughPage(request, clientId) {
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
        return new Response("Only GET and HEAD are supported", {
            status: 405,
            headers: corsHeaders({ "Allow": "GET, HEAD, OPTIONS", "Content-Type": "text/plain; charset=utf-8" }),
        });
    }

    const client = clientId && await self.clients.get(clientId);
    if(!client) throw new Error("No page client is available to run BareMux. Reload the VM page.");

    const channel = new MessageChannel();
    const responsePromise = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Timed out waiting for the page's BareMux transport")), 60000);
        channel.port1.onmessage = event => {
            clearTimeout(timeout);
            const data = event.data || {};
            channel.port1.close();
            if(!data.ok) reject(new Error(data.error || "Page transport failed"));
            else resolve(data);
        };
        channel.port1.onmessageerror = () => {
            clearTimeout(timeout);
            reject(new Error("Invalid response from the page transport"));
        };
    });

    const headers = {};
    for(const [name, value] of request.headers) {
        if(!["cookie", "authorization", "origin", "referer", "host"].includes(name.toLowerCase())) {
            headers[name] = value;
        }
    }
    client.postMessage({
        type: "v86-transport-fetch",
        url: request.url,
        method: request.method,
        headers,
    }, [channel.port2]);

    const data = await responsePromise;
    return new Response(data.body || null, {
        status: data.status,
        statusText: data.statusText || "",
        headers: corsHeaders(data.headers),
    });
}

self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if(url.origin !== UPSTREAM_ORIGIN) return;
    event.respondWith(relayThroughPage(event.request, event.clientId).catch(error => {
        console.error("[v86 transport] Request failed:", url.href, error);
        return new Response("v86 Wisp transport failed: " + (error?.message || error), {
            status: 502,
            headers: corsHeaders({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }),
        });
    }));
});
