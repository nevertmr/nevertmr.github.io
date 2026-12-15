import test from "node:test";
import assert from "node:assert/strict";
import { gateway, monitorUrl } from "../scripts/project.mjs";
import { checkEntry, probe } from "../scripts/checks.mjs";
import { destinationFor } from "../scripts/entry-response.mjs";
import { backupFor, respond, serviceFor } from "../worker/monitor.mjs";

const services = { sample: { url: "https://sample.nevertmr.synology.me/", marker: "<title>Example</title>" } };

function ask(route, stage = "service", env = {}, fetcher) {
  const url = new URL("https://gateway-monitor.example.workers.dev/");
  url.searchParams.set("route", route);
  url.searchParams.set("stage", stage);
  return respond(new Request(url), env, fetcher).then(async (r) => ({ response: r, body: await r.json() }));
}

test("A successful HTTP response must contain the expected site marker", async () => {
  assert.equal(
    await probe(services.sample, async () => new Response("unrelated site")),
    "down",
  );
  assert.equal(
    await probe(
      { ...services.sample, health: { path: "/api/news", arrayKey: "titleEn" } },
      async (url) =>
        new Response(
          String(url).includes("/api/news")
            ? '[{"titleEn":"News"}]'
            : services.sample.marker,
        ),
    ),
    "up",
  );
  const page = await gateway("https://monitor.invalid");
  assert(!page.includes(services.sample.url));
});

test("An HTTP gateway error proves front-door reachability, not backend or proxy identity", async () => {
  const badGateway = async () =>
    new Response("upstream unavailable", { status: 502 });
  assert.equal(await checkEntry(services.sample, badGateway), "reached");
  const dedicated = {
    ...services.sample,
    proxy: { url: services.sample.url + "gateway-health", marker: "proxy-ok" },
  };
  assert.equal(await checkEntry(dedicated, badGateway), "unverified");
  assert.equal(
    await checkEntry(dedicated, async () => new Response("proxy-ok")),
    "verified",
  );
  assert.equal(
    await checkEntry(dedicated, async () => {
      throw Error("network");
    }),
    "no-response",
  );
});

test("A DSM management landing page does not confirm a configured proxy route", async () => {
  const body = '<input id="prefer_https"><script>location.replace("https://" + location.hostname + ":5001")</script>';
  assert.equal(await checkEntry(services.sample, async () => new Response(body)), "unrouted");
});

test("Shared links work without registering a service and remain under the fixed domain", async () => {
  const { response, body } = await ask("new-service", "service", {}, async () => new Response("<html>ok</html>"));
  assert.deepEqual(body, { status: "up", url: "https://new-service.nevertmr.synology.me/" });
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://nevertmr.github.io");
  assert.deepEqual((await ask("-invalid")).body, { status: "missing" });
  assert.equal(destinationFor("a.b"), null);
  assert.equal(destinationFor("somewhere.invalid/path"), null);
});

test("A backup address is revealed only when a check fails", async () => {
  const env = { BACKUPS: JSON.stringify({ about: "https://about-copy.example.pages.dev/" }) };
  const down = async () => new Response("bad gateway", { status: 502 });
  const offline = async () => { throw Error("network"); };
  assert.deepEqual((await ask("about", "service", env, down)).body,
    { status: "down", backup: "https://about-copy.example.pages.dev/" });
  assert.deepEqual((await ask("about", "entry", env, offline)).body,
    { status: "no-response", backup: "https://about-copy.example.pages.dev/" });
  const up = await ask("other", "service", { BACKUPS: JSON.stringify({ other: "https://copy.example/" }) },
    async () => new Response("<html>ok</html>"));
  assert.equal(up.body.backup, undefined);
  assert.equal(backupFor("about", { BACKUPS: '{"about":"http://insecure.example/"}' }), null);
  assert.equal(backupFor("about", { BACKUPS: "not json" }), null);
});

test("Recent results are reused instead of probing the home server again", async () => {
  let fetches = 0;
  const counted = async () => { fetches++; return new Response("<html>ok</html>"); };
  await ask("cached-route", "service", {}, counted);
  await ask("cached-route", "service", {}, counted);
  assert.equal(fetches, 1);
});

test("Route settings cannot point the checks at another host", () => {
  const env = {
    ROUTES: JSON.stringify({
      about: {
        marker: "<title>Minseo Kim",
        health: { path: "https://elsewhere.example/api/news", arrayKey: "date" },
        proxy: { url: "/gateway-health", marker: "proxy-ok" },
      },
    }),
  };
  const service = serviceFor("about", env);
  assert.equal(service.url, "https://about.nevertmr.synology.me/");
  assert.equal(service.marker, "<title>Minseo Kim");
  assert.equal(service.health, undefined);
  assert.equal(service.proxy.url, "https://about.nevertmr.synology.me/gateway-health");
});

test("The build accepts only a workers.dev monitor address", () => {
  assert.equal(monitorUrl("https://gateway-monitor.someone.workers.dev/"), "https://gateway-monitor.someone.workers.dev/");
  assert.throws(() => monitorUrl("https://script.google.com/macros/s/abc/exec"));
  assert.throws(() => monitorUrl("http://gateway-monitor.someone.workers.dev/"));
});

test("One dropped connection is retried before the entry check reports an outage", async () => {
  let calls = 0;
  const flaky = async () => {
    if (calls++ === 0) throw Error("reset");
    return new Response("<html>ok</html>");
  };
  assert.equal(await checkEntry({ url: "https://flaky.nevertmr.synology.me/" }, flaky), "reached");
});

test("A silent site behind a responding reverse proxy is reported as an origin failure", async () => {
  const service = serviceFor("hung", {});
  const hungOrigin = async (url) => {
    if (String(url) === service.frontDoor) return new Response("<html>DSM</html>");
    throw Error("timeout");
  };
  assert.equal(await checkEntry(service, hungOrigin), "reached");
  assert.equal(await checkEntry(service, async () => { throw Error("offline"); }), "no-response");
});

test("Failures are cached briefly, and other sites cannot use the monitor", async () => {
  let fetches = 0;
  const offline = async () => { fetches++; throw Error("offline"); };
  await ask("brief-failure", "service", {}, offline);
  const before = fetches;
  await ask("brief-failure", "service", {}, offline);
  assert.equal(fetches, before);

  const url = new URL("https://gateway-monitor.example.workers.dev/?route=about&stage=entry");
  let touched = false;
  const response = await respond(new Request(url, { headers: { Origin: "https://elsewhere.example" } }), {},
    async () => { touched = true; return new Response("ok"); });
  assert.equal(response.status, 403);
  assert.equal(touched, false);
});

test("The gateway page loads versioned assets", async () => {
  const page = await gateway("https://gateway-monitor.someone.workers.dev/");
  assert.match(page, /\/assets\/gateway\.js\?v=[0-9a-f]{10}"/);
  assert.match(page, /\/assets\/gateway\.css\?v=[0-9a-f]{10}"/);
});
