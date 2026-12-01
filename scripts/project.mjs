import { homedir } from "node:os";
import { join } from "node:path";
import { classifyEntry, pageAvailable } from "./entry-response.mjs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export async function loadServices() {
  const source = process.env.ROUTES_JSON || await readFile(
    join(homedir(), ".config", "nevertmr-gateway", "services.json"), "utf8");
  const services = JSON.parse(source);
  for (const [slug, service] of Object.entries(services)) {
    const url = new URL(service.url);
    if (
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
      slug === "assets" ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !service.marker
    )
      throw new Error("Invalid service: " + slug);
    if (
      service.health &&
      (new URL(service.health.path, url).origin !== url.origin ||
        !service.health.arrayKey)
    )
      throw new Error("Invalid backend health check: " + slug);
    if (service.proxy) {
      const proxyUrl = new URL(service.proxy.url);
      if (
        proxyUrl.origin !== url.origin ||
        proxyUrl.username ||
        proxyUrl.password ||
        !service.proxy.marker
      )
        throw new Error("Invalid proxy health endpoint: " + slug);
    }
  }
  return services;
}

export const read = (path) =>
  readFile(new URL("../" + path, import.meta.url), "utf8");

export function monitorUrl(value) {
  if (
    !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(
      value || "",
    )
  )
    throw new Error("Set MONITOR_URL to the deployed Apps Script /exec URL.");
  return value;
}

export async function gateway(monitor) {
  return (await read("site/gateway.html"))
    .replace("{{MONITOR}}", monitor);
}

export async function probe(service, fetcher = fetch) {
  for (let i = 0; i < 2; i++) {
    try {
      const options = {
        redirect: "manual",
        signal: AbortSignal.timeout(4500),
        cache: "no-store",
      };
      const checks = [
        fetcher(service.url, options).then(
          async (r) =>
            pageAvailable(r.status, await r.text(), service.marker),
        ),
      ];
      if (service.health) {
        const url = new URL(service.health.path, service.url);
        url.searchParams.set("_gateway", Date.now().toString());
        checks.push(
          fetcher(url, options).then(async (r) => {
            if (r.status !== 200) return false;
            const rows = await r.json();
            return (
              Array.isArray(rows) &&
              rows.some(
                (row) => typeof row?.[service.health.arrayKey] === "string",
              )
            );
          }),
        );
      }
      if ((await Promise.all(checks)).every(Boolean)) return "up";
    } catch {
      /* Timeout, DNS or TLS failure. Confirm before declaring an outage. */
    }
    if (i === 0) await new Promise((resolve) => setTimeout(resolve, 650));
  }
  return "down";
}

export async function checkEntry(service, fetcher = fetch) {
  try {
    const r = await fetcher(service.proxy?.url || service.url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(4500),
      cache: "no-store",
    });
    const body = r.status === 200 ? await r.text() : "";
    return classifyEntry(r.status, body, service.proxy);
  } catch {
    return "no-response";
  }
}
