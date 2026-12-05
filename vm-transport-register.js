/* Start BareMux in the page context, where SharedWorker is available.
 * The service worker forwards only catalogue/profile/image requests to this page.
 */
(() => {
    const DEFAULT_WISP = "wss://wisp.mercurywork.shop/";
    const BARE_MUX_URL = "https://cdn.jsdelivr.net/npm/@mercuryworkshop/bare-mux@2.1.9/dist/index.js";
    const EPOXY_URL = "https://cdn.jsdelivr.net/npm/@mercuryworkshop/epoxy-transport@2.1.28/dist/index.mjs";
    const params = new URLSearchParams(location.search);
    const requested = params.get("wisp");
    const wisp = requested || localStorage.getItem("v86_wisp_url") || DEFAULT_WISP;
    if(requested) localStorage.setItem("v86_wisp_url", requested);

    function loadBareMux() {
        if(window.BareMux) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = BARE_MUX_URL;
            script.onload = () => window.BareMux ? resolve() : reject(new Error("BareMux loaded without its browser API"));
            script.onerror = () => reject(new Error("Could not load BareMux from jsDelivr"));
            document.head.appendChild(script);
        });
    }

    window["__v86TransportReady"] = (async () => {
        if(!("serviceWorker" in navigator)) throw new Error("This browser does not support service workers.");
        const scope = new URL("./", location.href).pathname;
        await navigator.serviceWorker.register("./vm-transport-sw.js", { scope, updateViaCache: "none" });
        await navigator.serviceWorker.ready;

        if(!navigator.serviceWorker.controller) {
            await Promise.race([
                new Promise(resolve => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true })),
                new Promise(resolve => setTimeout(resolve, 6000)),
            ]);
        }
        if(!navigator.serviceWorker.controller) {
            const marker = "v86_transport_controller_reload";
            if(!sessionStorage.getItem(marker)) {
                sessionStorage.setItem(marker, "1");
                location.reload();
                return new Promise(() => {});
            }
            throw new Error("The service worker installed but did not take control. Reload once.");
        }

        await loadBareMux();
        const connection = new BareMux.BareMuxConnection(new URL("./bareworker.js", location.href).href);
        await connection.setTransport(EPOXY_URL, [{ wisp }]);
        const bareClient = new BareMux.BareClient();

        navigator.serviceWorker.addEventListener("message", async event => {
            const data = event.data || {};
            if(data.type !== "v86-transport-fetch" || !event.ports || !event.ports[0]) return;
            const port = event.ports[0];
            try {
                const response = await bareClient.fetch(data.url, {
                    method: data.method,
                    headers: data.headers,
                    mode: "cors",
                    credentials: "omit",
                    cache: "no-store",
                    redirect: "follow",
                });
                const headers = Array.from(response.headers.entries());
                const body = data.method === "HEAD" ? null : response.body;
                if(body) {
                    try {
                        port.postMessage({ ok: true, status: response.status, statusText: response.statusText, headers, body }, [body]);
                    } catch(transferError) {
                        const buffer = await new Response(body).arrayBuffer();
                        port.postMessage({ ok: true, status: response.status, statusText: response.statusText, headers, body: buffer }, [buffer]);
                    }
                } else {
                    port.postMessage({ ok: true, status: response.status, statusText: response.statusText, headers });
                }
            } catch(error) {
                port.postMessage({ ok: false, error: error?.message || String(error) });
            } finally {
                port.close();
            }
        });

        sessionStorage.removeItem("v86_transport_controller_reload");
        console.info("[v86 transport] Page-side BareMux ready; Wisp:", wisp);
    })();
    window["__v86TransportReady"].catch(error => console.error("[v86 transport] Initialization failed:", error));
})();
