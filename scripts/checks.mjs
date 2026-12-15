// HTTPS checks shared by the Cloudflare Worker monitor and the local preview.
import { classifyEntry, pageAvailable } from "./entry-response.mjs";

const request = {
  redirect: "manual",
  cache: "no-store",
};
const pause = () => new Promise((resolve) => setTimeout(resolve, 650));

export async function probe(service, fetcher = fetch) {
  for (let i = 0; i < 2; i++) {
    try {
      const checks = [
        fetcher(service.url, { ...request, signal: AbortSignal.timeout(4500) }).then(
          async (r) => pageAvailable(r.status, await r.text(), service.marker),
        ),
      ];
      if (service.health) {
        const url = new URL(service.health.path, service.url);
        url.searchParams.set("_gateway", Date.now().toString());
        checks.push(
          fetcher(url, { ...request, signal: AbortSignal.timeout(4500) }).then(async (r) => {
            if (r.status !== 200) return false;
            const rows = await r.json();
            return (
              Array.isArray(rows) &&
              rows.some((row) => typeof row?.[service.health.arrayKey] === "string")
            );
          }),
        );
      }
      if ((await Promise.all(checks)).every(Boolean)) return "up";
    } catch {
      /* Timeout, DNS or TLS failure. Confirm before declaring an outage. */
    }
    if (i === 0) await pause();
  }
  return "down";
}

export async function checkEntry(service, fetcher = fetch) {
  const attempt = async () => {
    const r = await fetcher(service.proxy?.url || service.url, {
      ...request,
      signal: AbortSignal.timeout(4500),
    });
    const body = r.status === 200 ? await r.text() : "";
    return classifyEntry(r.status, body, service.proxy);
  };
  try {
    return await attempt();
  } catch {
    await pause();
  }
  // Retry once, so one dropped connection does not count as an outage. Meanwhile ask the
  // reverse proxy's own address: if that answers, the proxy is up and the site behind it
  // failed (a hung origin keeps the proxy waiting past the timeout).
  const frontDoor = !service.proxy && service.frontDoor
    ? fetcher(service.frontDoor, { ...request, signal: AbortSignal.timeout(4500) })
        .then(async (r) => (await r.arrayBuffer(), true), () => false)
    : Promise.resolve(false);
  try {
    return await attempt();
  } catch {
    return (await frontDoor) ? "reached" : "no-response";
  }
}
