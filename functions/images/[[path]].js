const UPSTREAM = "https://v86-64.qrsnap.io";

export async function onRequest({ request, params }) {
    const parts = Array.isArray(params.path) ? params.path : [params.path].filter(Boolean);
    if (!parts.length || parts.some(part => part === "." || part === ".." || part.includes("/") || part.includes("\\\\"))) {
        return new Response("Not found", { status: 404 });
    }

    const target = UPSTREAM + "/images/" + parts.map(encodeURIComponent).join("/");
    const headers = new Headers();
    for (const name of ["Range", "If-Range", "If-None-Match", "If-Modified-Since"]) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
    }

    let upstream;
    try {
        upstream = await fetch(target, {
            method: request.method === "HEAD" ? "HEAD" : "GET",
            headers,
            redirect: "error",
        });
    } catch {
        return new Response("Image upstream unavailable", { status: 502 });
    }

    const responseHeaders = new Headers();
    for (const name of [
        "Content-Type", "Content-Length", "Content-Range", "Accept-Ranges",
        "ETag", "Last-Modified", "Cache-Control",
    ]) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("Access-Control-Allow-Origin", "*");
    responseHeaders.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
    responseHeaders.set("X-Content-Type-Options", "nosniff");

    return new Response(request.method === "HEAD" ? null : upstream.body, {
        status: upstream.status,
        headers: responseHeaders,
    });
}
