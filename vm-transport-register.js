/* Register the small Wisp fetch transport before the VM manager loads its catalogue. */
(() => {
    const DEFAULT_WISP = "wss://wisp.mercurywork.shop/";
    const params = new URLSearchParams(location.search);
    const requested = params.get("wisp");
    const wisp = requested || localStorage.getItem("v86_wisp_url") || DEFAULT_WISP;
    if(requested) localStorage.setItem("v86_wisp_url", requested);

    window.__v86TransportReady = (async () => {
        if(!("serviceWorker" in navigator)) {
            throw new Error("This browser does not support service workers; the Wisp image transport cannot start.");
        }
        const scope = new URL("./", location.href).pathname;
        const registration = await navigator.serviceWorker.register("./vm-transport-sw.js", {
            scope,
            updateViaCache: "none",
        });
        await navigator.serviceWorker.ready;

        if(!navigator.serviceWorker.controller) {
            await Promise.race([
                new Promise(resolve => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true })),
                new Promise(resolve => setTimeout(resolve, 6000)),
            ]);
        }
        const controller = navigator.serviceWorker.controller;
        if(!controller) {
            const marker = "v86_transport_controller_reload";
            if(!sessionStorage.getItem(marker)) {
                sessionStorage.setItem(marker, "1");
                location.reload();
                return new Promise(() => {});
            }
            throw new Error("The service worker installed but did not take control. Reload once or check browser site permissions.");
        }

        const channel = new MessageChannel();
        const configured = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error("Timed out configuring the Wisp transport")), 10000);
            channel.port1.onmessage = event => {
                clearTimeout(timeout);
                if(event.data?.ok) resolve(event.data);
                else reject(new Error(event.data?.error || "Wisp configuration was rejected"));
                channel.port1.close();
            };
        });
        controller.postMessage({ type: "v86-wisp-config", wisp }, [channel.port2]);
        const result = await configured;
        sessionStorage.removeItem("v86_transport_controller_reload");
        console.info("[v86 transport] Service worker ready; Wisp:", result.wisp);
        return registration;
    })();
})();
