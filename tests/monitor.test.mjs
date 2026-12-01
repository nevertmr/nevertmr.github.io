import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { read, probe, gateway } from "../scripts/project.mjs";

const services = { sample: { url: "https://sample.nevertmr.synology.me/", marker: "<title>Example</title>" } };

async function monitor() {
  const store = new Map([
    ["ROUTES_JSON", JSON.stringify(services)],
    ["ALERT_TO", "test@example.invalid"],
    ["MONITOR_SECRET", "test-only"],
  ]);
  const mail = [];
  let ok = false,
    time = 2000000000,
    fetches = 0;
  const props = {
    getProperty: (k) => store.get(k),
    setProperty: (k, v) => store.set(k, v),
  };
  const env = vm.createContext({
    Date: class extends Date {
      static now() {
        return time;
      }
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }),
    },
    PropertiesService: { getScriptProperties: () => props },
    Utilities: { sleep() {} },
    UrlFetchApp: {
      fetchAll() {
        fetches++;
        return [
          {
            getResponseCode: () => 200,
            getContentText: () =>
              ok ? services.sample.marker : "wrong website",
          },
          {
            getResponseCode: () => 200,
            getContentText: () => '[{"titleEn":"News"}]',
          },
        ];
      },
    },
    MailApp: {
      sendEmail(...args) {
        mail.push(args);
      },
    },
    ContentService: {
      MimeType: { JSON: "json", JAVASCRIPT: "js" },
      createTextOutput: (text) => ({ setMimeType: () => text }),
    },
    console,
  });
  vm.runInContext((await read("scripts/entry-response.mjs")).replace(/^export /gm, ""), env);
  vm.runInContext(await read("monitor/Code.gs"), env);
  return {
    env,
    store,
    mail,
    setUp(v) {
      ok = v;
    },
    advance(ms) {
      time += ms;
    },
    fetches: () => fetches,
    time: () => time,
  };
}

test("Only a configured service can be probed, with two failures and one email per outage", async () => {
  const f = await monitor();
  assert.equal(f.env.visit_("constructor").status, "missing");
  assert.equal(f.env.visit_("other").status, "missing");
  assert.equal(f.fetches(), 0);
  assert.equal(f.env.visit_("sample").status, "down");
  assert.equal(f.fetches(), 2);
  assert.equal(f.env.visit_("sample").status, "down");
  assert.equal(f.fetches(), 2);
  f.advance(20000);
  f.env.visit_("sample");
  assert.equal(f.mail.length, 1);
  f.advance(20000);
  f.setUp(true);
  assert.equal(f.env.visit_("sample").url, services.sample.url);
  f.advance(31 * 60000);
  f.setUp(false);
  f.env.visit_("sample");
  assert.equal(f.mail.length, 2);
});

test("Daily reports require the server-side secret and cannot overwrite a newer observation", async () => {
  const f = await monitor();
  const report = {
    token: "wrong",
    route: "sample",
    status: "down",
    time: f.time(),
  };
  const submit = () =>
    JSON.parse(
      f.env.doPost({ postData: { contents: JSON.stringify(report) } }),
    );
  assert.equal(submit().accepted, false);
  assert.equal(f.mail.length, 0);
  f.setUp(true);
  f.env.visit_("sample");
  report.token = "test-only";
  report.time -= 1;
  assert.equal(submit().accepted, true);
  assert.equal(f.mail.length, 0);
  report.time += 2;
  assert.equal(submit().accepted, true);
  assert.equal(f.mail.length, 1);
});

test("Monitor failure is distinct from destination failure", async () => {
  const f = await monitor();
  f.env.UrlFetchApp.fetchAll = () => {
    throw Error("Quota exceeded");
  };
  const r = f.env.doGet({ parameter: { route: "sample", request: "123" } });
  assert.match(r, /"status":"unknown"/);
  assert.equal(f.mail.length, 0);
  f.env.UrlFetchApp.fetchAll = () => [{ getResponseCode: () => 503, getContentText: () => "Bad gateway" }];
  f.env.MailApp.sendEmail = () => {
    throw Error("mail delivery failed");
  };
  assert.match(
    f.env.doGet({ parameter: { route: "sample", request: "123" } }),
    /"status":"down"/,
  );
  assert.equal(JSON.parse(f.store.get("state:sample")).notified, undefined);
});
test("A successful HTTP response must contain the expected site marker", async () => {
  assert.equal(
    await probe(services.sample, async () => new Response("unrelated site")),
    "down",
  );
  assert.equal(
    await probe(
      services.sample,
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
  const { checkEntry } = await import("../scripts/project.mjs");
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
  const {checkEntry} = await import("../scripts/project.mjs");
  const body = '<input id="prefer_https"><script>location.replace("https://" + location.hostname + ":5001")</script>';
  assert.equal(await checkEntry(services.sample, async () => new Response(body)), "unrouted");
});

test("Shared links work without registering a service and remain under the fixed domain", async () => {
  const f = await monitor();
  const check = route => f.env.doGet({parameter: {route, request: "123", stage: "service"}});
  assert.match(check("new-service"), /"url":"https:\/\/new-service.nevertmr.synology.me\/"/);
  assert.equal(f.store.has("state:new-service"), false);
  assert.match(check("-invalid"), /"status":"missing"/);
  assert.equal(f.env.destinationFor("a.b"), null);
  assert.equal(f.env.destinationFor("somewhere.invalid/path"), null);
});
