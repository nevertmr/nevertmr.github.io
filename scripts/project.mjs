import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));

export const read = (path) =>
  readFile(new URL("../" + path, import.meta.url), "utf8");

// The gateway page asks the Cloudflare Worker monitor (worker/monitor.mjs) for each status.
export function monitorUrl(value) {
  if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/?$/.test(value || ""))
    throw new Error("Set MONITOR_URL to the deployed Worker URL (https://<name>.<subdomain>.workers.dev/).");
  return value;
}

// GitHub Pages caches assets for 10 minutes. A content hash in each URL keeps a fresh gateway
// page from running an older script against a monitor that has changed.
export async function gateway(monitor) {
  let page = (await read("site/gateway.html")).replace("{{MONITOR}}", monitor);
  for (const name of ["gateway.css", "gateway.js"]) {
    const version = createHash("sha256").update(await read("site/" + name)).digest("hex").slice(0, 10);
    page = page.replace(`/assets/${name}"`, `/assets/${name}?v=${version}"`);
  }
  return page;
}
