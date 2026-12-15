// Cloudflare Worker that checks a home-server site for the gateway page.
// Browsers cannot read another site's response, so this runs the check and reports only a status.
import { checkEntry, probe } from "../scripts/checks.mjs";
import { destinationFor } from "../scripts/entry-response.mjs";

const ALLOWED_ORIGIN = "https://nevertmr.github.io";
const FAILURES = ["no-response", "unrouted", "down"];
// Best effort within one isolate: repeated visits reuse the last result for a few seconds.
// Failures expire sooner, so a recovered site stops sending visitors to its backup quickly.
const CACHE_MS = { success: 15000, failure: 4000 };
const recent = new Map();

function setting(env, name) {
  try {
    const value = JSON.parse(env[name] || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function sameOrigin(value, origin) {
  try {
    const url = new URL(value, origin);
    return url.origin === origin && !url.username && !url.password;
  } catch {
    return false;
  }
}

// ROUTES (a Worker secret) can add a page marker, a JSON health check or a proxy endpoint per route.
// The destination itself always stays <route>.nevertmr.synology.me.
export function serviceFor(route, env) {
  const destination = destinationFor(route);
  if (!destination) return null;
  const service = { url: destination.url, frontDoor: destination.frontDoor };
  const routes = setting(env, "ROUTES");
  const extra = Object.hasOwn(routes, route) && routes[route] && typeof routes[route] === "object" ? routes[route] : {};
  const origin = new URL(destination.url).origin;
  if (typeof extra.marker === "string" && extra.marker) service.marker = extra.marker;
  if (extra.health && sameOrigin(extra.health.path, origin) && typeof extra.health.arrayKey === "string")
    service.health = { path: extra.health.path, arrayKey: extra.health.arrayKey };
  if (extra.proxy && sameOrigin(extra.proxy.url, origin) && typeof extra.proxy.marker === "string")
    service.proxy = { url: new URL(extra.proxy.url, origin).href, marker: extra.proxy.marker };
  return service;
}

// BACKUPS (a Worker secret) maps a route to a static copy. It is only revealed when a check fails.
export function backupFor(route, env) {
  const backups = setting(env, "BACKUPS");
  if (!Object.hasOwn(backups, route)) return null;
  try {
    const url = new URL(backups[route]);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

async function check(stage, route, service, fetcher) {
  const key = stage + ":" + route;
  const cached = recent.get(key);
  if (cached && Date.now() < cached.until) return cached.status;
  const status =
    stage === "entry" ? await checkEntry(service, fetcher) : await probe(service, fetcher);
  // Drop the oldest entries instead of clearing everything, so odd routes cannot flush real ones.
  recent.delete(key);
  while (recent.size >= 200) recent.delete(recent.keys().next().value);
  const ttl = FAILURES.includes(status) ? CACHE_MS.failure : CACHE_MS.success;
  recent.set(key, { status, until: Date.now() + ttl });
  return status;
}

export async function respond(request, env, fetcher = fetch) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    Vary: "Origin",
    "X-Content-Type-Options": "nosniff",
  };
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (request.method !== "GET") return reply({ status: "unknown" }, 405);
  // Browsers on other sites cannot read the answer anyway; refuse before touching the home server.
  const origin = request.headers.get("Origin");
  if (origin && origin !== ALLOWED_ORIGIN) return reply({ status: "unknown" }, 403);

  const url = new URL(request.url);
  const route = url.searchParams.get("route") || "";
  const stage = url.searchParams.get("stage") === "entry" ? "entry" : "service";
  const service = serviceFor(route, env);
  if (!service) return reply({ status: "missing" });

  const result = { status: await check(stage, route, service, fetcher) };
  if (result.status === "up") result.url = service.url;
  if (FAILURES.includes(result.status)) {
    const backup = backupFor(route, env);
    if (backup) result.backup = backup;
  }
  return reply(result);
}

export default {
  fetch: (request, env) => respond(request, env),
};
