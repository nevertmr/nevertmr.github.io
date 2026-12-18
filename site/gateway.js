const main = document.querySelector("main");
const title = main.querySelector("h1");
const detail = document.querySelector("#detail");
const retry = document.querySelector("#retry");
const next = document.querySelector("#continue");
const backup = document.querySelector("#backup");
const statusPage = document.querySelector("#status-page");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// AbortSignal.timeout needs Safari 16; older iOS still visits shared links.
function timeout(ms) {
  if (AbortSignal.timeout) return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

function show(state, heading, message) {
  main.dataset.state = state;
  title.textContent = heading;
  detail.textContent = message;
  retry.hidden = !["down", "unknown"].includes(state);
  next.hidden = state !== "up";
  backup.hidden = state !== "backup";
  statusPage.hidden = true;
}

// The Cloudflare Worker monitor answers with JSON: {status, url?, backup?}.
async function requestStatus(stage) {
  const url = new URL(monitor.href);
  url.searchParams.set("route", route);
  url.searchParams.set("stage", stage);
  // The Worker gives up on the home server after about 10 seconds.
  const response = await fetch(url, { cache: "no-store", signal: timeout(14000) });
  if (!response.ok) throw new Error("Monitor unavailable");
  const data = await response.json();
  if (typeof data?.status !== "string") throw new Error("Unexpected monitor response");
  return data;
}

// The monitor only includes a backup address when a check failed.
async function openBackup(result, layer) {
  let url;
  try {
    url = new URL(result.backup);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (layer) url.searchParams.set("offline", layer);
  backup.href = url.href;
  const cause = {
    proxy: "The reverse proxy server is not responding.",
    route: "The reverse proxy server is online, but it has no route for this site.",
    origin: "The origin server is not responding.",
  }[layer] || "The site could not be reached.";
  show("backup", "Opening a backup copy", cause + " A backup copy of this site will open in a few seconds. It may be missing recent updates.");
  // The preview's backup address is a placeholder, so it stays on this page.
  if (!preview) {
    await wait(reduced.matches ? 2000 : 3500);
    location.replace(url.href);
  }
  return true;
}

// An open incident explains a failed check only if it could stop the Worker from answering.
// Minor, long-running incidents (for example, a delayed event feed) do not count.
function relevant(incident) {
  if (incident.status === "monitoring") return false;
  const workers = (incident.components || []).filter((component) => /^workers$/i.test(component.name));
  if (workers.some((component) => /outage/.test(component.status || ""))) return true;
  if (incident.impact === "critical") return true;
  return incident.impact === "major" && (workers.length > 0 || /\bworkers\b/i.test(incident.name || ""));
}

// cloudflarestatus.com is hosted outside Cloudflare, so it still answers during a Cloudflare outage.
async function cloudflareIncident() {
  try {
    const response = await fetch("https://www.cloudflarestatus.com/api/v2/incidents/unresolved.json", {
      cache: "no-store",
      signal: timeout(6000),
    });
    if (!response.ok) return null;
    const { incidents } = await response.json();
    return (incidents || []).find(relevant) || null;
  } catch {
    return null;
  }
}

async function monitorFailed() {
  setStep("home", "unknown", "Unverified", "No health check result is available.");
  const incident = await cloudflareIncident();
  if (!incident) {
    show("unknown", "Status unknown", "The connection check did not answer. The site itself may still be working.");
  } else {
    show("unknown", "Cloudflare is reporting a problem",
      "The connection check runs on Cloudflare Workers, and Cloudflare reports: " + incident.name +
      ". The site itself may still be working.");
    statusPage.href = /^https:\/\//.test(incident.shortlink || "") ? incident.shortlink : "https://www.cloudflarestatus.com/";
    statusPage.hidden = false;
  }
  // Without the check there is no backup address, but the site may still open directly.
  next.href = "https://" + route + ".nevertmr.synology.me/";
  next.hidden = false;
}

function setStep(id, state, status, note) {
  const row = document.getElementById(id);
  row.dataset.state = state;
  row.querySelector(".status").textContent = status;
  row.querySelector(".note").textContent = note;
}

const route = location.pathname.match(/^\/([a-z0-9-]{1,64})\/?$/)?.[1];
const monitor = new URL(document.querySelector('meta[name="monitor"]').content, location.href);
const preview = monitor.origin === location.origin && monitor.pathname === "/__preview/status";
const holdSuccess = preview && monitor.searchParams.get("demo") === "up";
setStep("page", "passed", preview ? "Local preview" : "Loaded",
  preview ? "The gateway page loaded locally." : "Your browser loaded the gateway page.");

async function connect() {
  show("checking", "Checking connection", "Checking the route to the origin server.");
  setStep("edge", "active", "Checking", "Contacting the public HTTPS endpoint.");
  setStep("home", "waiting", "Waiting", "Next in the connection path.");

  let entry;
  try {
    [entry] = await Promise.all([requestStatus("entry"), wait(reduced.matches ? 0 : 250)]);
  } catch {
    // The monitor itself did not answer, so asking it again for the next stage would only add a wait.
    setStep("edge", "unknown", "Unverified", "The connection check did not answer.");
    await monitorFailed();
    return;
  }
  const entryStatus = entry.status;
  if (entryStatus === "missing") {
    showMissing();
    return;
  }
  const entryResults = {
    unrouted: ["failed", "Route unavailable", "The proxy is online, but this address has no matching route."],
    reached: ["passed", "Reached", "The public HTTPS endpoint responded."],
    verified: ["passed", "Verified", "The proxy returned its expected response."],
    "no-response": ["failed", "No response", "The gateway received no response over HTTPS."],
  };
  setStep("edge", ...(entryResults[entryStatus] || ["unknown", "Unverified", "The gateway could not verify the reverse proxy server."]));
  if (entryStatus === "unrouted" || entryStatus === "no-response") {
    setStep("home", "waiting", "Not reached", "The request did not reach the origin server.");
    if (await openBackup(entry, entryStatus === "unrouted" ? "route" : "proxy")) return;
    show("down", entryStatus === "unrouted" ? "Site not found at this address" : "Cannot reach this site",
      entryStatus === "unrouted" ? "The page may no longer exist. Check the spelling of the shared link." : "The address may not exist, or the reverse proxy server may be offline.");
    return;
  }
  setStep("home", "active", "Checking", "Requesting the destination page.");
  let result;
  try {
    [result] = await Promise.all([requestStatus("service"), wait(reduced.matches ? 0 : 250)]);
  } catch {
    await monitorFailed();
    return;
  }
  const proxyAnswered = entryStatus === "reached" || entryStatus === "verified";
  if (result.status === "down") {
    setStep("home", "failed", "Unavailable", "The expected page was not available.");
    if (await openBackup(result, proxyAnswered ? "origin" : null)) return;
    if (proxyAnswered)
      show("down", "Origin server unavailable", "The reverse proxy server responded, but the requested page could not be loaded from the origin server.");
    else
      show("down", "Destination unreachable", "The gateway could not identify which layer failed.");
  } else if (result.status === "up" && /^https:\/\//.test(result.url || "")) {
    setStep("home", "passed", "Verified", "The requested page is available.");
    next.href = result.url;
    show("up", "Connection established", holdSuccess ? "The destination is ready to open." : "Redirecting you to the site.");
    if (!holdSuccess) {
      // The longest pause, so the finished check and all three green steps are seen before leaving.
      await wait(700);
      location.replace(result.url);
    }
  } else if (result.status === "missing") {
    showMissing();
  } else {
    await monitorFailed();
  }
}
function showMissing() {
  document.querySelector(".stages").hidden = true;
  show("missing", "Link not found", "Check the address of the shared link.");
}
retry.addEventListener("click", connect);
if (location.protocol === "http:" && location.hostname.endsWith(".github.io")) {
  const secure = new URL(location.href);
  secure.protocol = "https:";
  location.replace(secure.href);
} else if (route) connect();
else showMissing();
