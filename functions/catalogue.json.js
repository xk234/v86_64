const UPSTREAM = "https://v86-64.qrsnap.io";

export async function onRequest({ request }) {
    const upstream = await fetch(UPSTREAM + "/catalogue.json", {
        headers: { "Accept": "application/json" },
        cf: { cacheTtl: 30, cacheEverything: true },
    });
    if (!upstream.ok) {
        return new Response(JSON.stringify({
            error: "Upstream machine catalogue unavailable",
            upstream_status: upstream.status,
        }), {
            status: 502,
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
        });
    }

    let catalogue;
    try {
        catalogue = await upstream.json();
    } catch {
        return new Response(JSON.stringify({ error: "Upstream returned invalid catalogue JSON" }), {
            status: 502,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    // Route subsequent disk-image requests through this Pages site too. This avoids
    // depending on CORS headers from the third-party image host.
    const url = new URL(request.url);
    catalogue.image_base = url.origin + "/images/";

    return new Response(JSON.stringify(catalogue), {
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=30",
            "X-Content-Type-Options": "nosniff",
        },
    });
}
