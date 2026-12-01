const main = document.querySelector("main");
const title = main.querySelector("h1");
const detail = document.querySelector("#detail");
const retry = document.querySelector("#retry");
const next = document.querySelector("#continue");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function show(state, heading, message) {
  main.dataset.state = state;
  title.textContent = heading;
  detail.textContent = message;
  retry.hidden = !["down", "unknown"].includes(state);
  next.hidden = state !== "up";
}

function requestStatus(stage) {
  return new Promise((resolve, reject) => {
    const url = new URL(monitor.href);
    const id = crypto.randomUUID();
    url.searchParams.set("route", route);
    url.searchParams.set("request", id);
    url.searchParams.set("stage", stage);
    const script = document.createElement("script");
    const timeout = setTimeout(() => finish(null), 20000);
    function finish(data) {
      clearTimeout(timeout);
      script.remove();
      window.gatewayStatus = () => {};
      if (data) resolve(data);
      else reject(new Error("Monitor unavailable"));
    }
    window.gatewayStatus = (data) => {
      if (data?.request === id) finish(data);
    };
    script.onerror = () => finish(null);
    script.src = url.href;
    document.head.append(script);
  });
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

  let entryStatus;
  try {
    const [edge] = await Promise.all([requestStatus("entry"), wait(reduced.matches ? 0 : 420)]);
    entryStatus = edge.status;
  } catch {
    entryStatus = "unverified";
  }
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
    show("down", entryStatus === "unrouted" ? "Site not found at this address" : "Cannot reach this site",
      entryStatus === "unrouted" ? "The page may no longer exist. Check the spelling of the shared link." : "The address may not exist, or the reverse proxy server may be offline.");
    return;
  }
  setStep("home", "active", "Checking", "Requesting the destination page.");
  try {
    let [result] = await Promise.all([
      requestStatus("service"),
      wait(reduced.matches ? 0 : 480),
    ]);
    for (let attempt = 0; result.status === "busy" && attempt < 3; attempt++) {
      await wait(1600);
      result = await requestStatus("service");
    }
    if (result.status === "down") {
      if (entryStatus === "reached" || entryStatus === "verified") {
        setStep("home", "failed", "Unavailable", "The expected page was not available.");
        show("down", "Origin server unavailable", "The reverse proxy server responded, but the requested page could not be loaded from the origin server.");
      } else {
        setStep("home", "failed", "Unavailable", "The expected page was not available.");
        show("down", "Destination unreachable", "The gateway could not identify which layer failed.");
      }
    } else if (result.status === "up" && new URL(result.url).protocol === "https:") {
      setStep("home", "passed", "Verified", "The requested page is available.");
      next.href = result.url;
      show("up", "Connection established", holdSuccess ? "The destination is ready to open." : "Redirecting you to the site.");
      if (!holdSuccess) {
        await wait(reduced.matches ? 1200 : 1700);
        location.replace(result.url);
      }
    } else if (result.status === "missing") {
      showMissing();
    } else {
      throw new Error("No verified status");
    }
  } catch {
    setStep("home", "unknown", "Unverified", "No health check result is available.");
    show("unknown", "Status unknown", "The monitor could not confirm the site's status.");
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
