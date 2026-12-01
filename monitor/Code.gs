const SERVICES = JSON.parse(PropertiesService.getScriptProperties().getProperty("ROUTES_JSON") || "{}");
const CACHE_MS = 15000;
const LEASE_MS = 45000;

function locked_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3500)) throw new Error("Monitor busy");
  try {
    return work(PropertiesService.getScriptProperties());
  } finally {
    lock.releaseLock();
  }
}

function read_(props, route) {
  return JSON.parse(props.getProperty("state:" + route) || "{}");
}

function save_(props, route, state) {
  props.setProperty("state:" + route, JSON.stringify(state));
}

function record_(props, route, state, status, origin, observedAt) {
  // A slow earlier request must not overwrite a newer completed observation.
  if (state.observedAt && observedAt < state.observedAt) return state.status;
  state.observedAt = observedAt;
  state.status = status;
  if (status === "up") state.notified = false;
  if (
    status === "down" &&
    !state.notified &&
    Date.now() - (state.lastMail || 0) >= 30 * 60000
  ) {
    const to = props.getProperty("ALERT_TO");
    save_(props, route, state);
    if (!to) throw new Error("Missing alert recipient");
    MailApp.sendEmail(
      to,
      "[긴급] " + route + " 홈서버 접속 실패",
      SERVICES[route].url +
        "\n외부에서 연속 두 번 정상 페이지를 받지 못했습니다.\n확인 위치: " +
        origin +
        "\n확인 시각: " +
        new Date(observedAt).toISOString(),
    );
    state.notified = true;
    state.lastMail = Date.now();
  }
  save_(props, route, state);
  return status;
}

function probeOnce_(service) {
  try {
    const options = {
      muteHttpExceptions: true,
      followRedirects: false,
      validateHttpsCertificates: true,
      timeoutSeconds: 4,
    };
    const requests = [{ url: service.url, ...options }];
    if (service.health) {
      const origin = service.url.match(/^https:\/\/[^/]+/)[0];
      requests.push({
        url: origin + service.health.path + "?_gateway=" + Date.now(),
        ...options,
      });
    }
    const [page, api] = UrlFetchApp.fetchAll(requests);
    if (
      !pageAvailable(page.getResponseCode(), page.getContentText(), service.marker)
    )
      return false;
    if (!service.health) return true;
    if (api.getResponseCode() !== 200) return false;
    const rows = JSON.parse(api.getContentText());
    return (
      Array.isArray(rows) &&
      rows.some(
        (row) => row && typeof row[service.health.arrayKey] === "string",
      )
    );
  } catch (err) {
    // Quota and authorization errors belong to the monitor, not the destination.
    if (
      /quota|too many|limit exceeded|permission|authoriz|scope|not permitted/i.test(
        String(err),
      )
    )
      throw err;
    return false;
  }
}

function visit_(route) {
  if (!Object.prototype.hasOwnProperty.call(SERVICES, route))
    return { status: "missing" };
  const started = Date.now();
  const cached = locked_((props) => {
    const state = read_(props, route);
    if (started - (state.observedAt || 0) < CACHE_MS) return state.status;
    if (started < (state.lease || 0)) return "busy";
    state.lease = started + LEASE_MS;
    save_(props, route, state);
    return null;
  });
  let status = cached;
  if (!cached) {
    try {
      let ok = probeOnce_(SERVICES[route]);
      if (!ok) {
        Utilities.sleep(650);
        ok = probeOnce_(SERVICES[route]);
      }
      status = locked_((props) => {
        const state = read_(props, route);
        if (state.lease === started + LEASE_MS) delete state.lease;
        save_(props, route, state);
        return record_(
          props,
          route,
          state,
          ok ? "up" : "down",
          "방문 확인",
          started,
        );
      });
    } finally {
      locked_((props) => {
        const state = read_(props, route);
        if (state.lease === started + LEASE_MS) {
          delete state.lease;
          save_(props, route, state);
        }
      });
    }
  }
  return status === "up" ? { status, url: SERVICES[route].url } : { status };
}

function checkEntry_(route) {
  const service = destinationFor(route);
  if (!service) return {status: "missing"};
  const cache = CacheService.getScriptCache();
  const key = "entry:" + route;
  const cached = cache.get(key);
  if (cached) return { status: cached };
  let status;
  try {
    // UrlFetchApp supports GET. A public HTTP response proves only the front door answered.
    const response = UrlFetchApp.fetch(
      service.proxy ? service.proxy.url : service.url,
      {
        muteHttpExceptions: true,
        followRedirects: false,
        validateHttpsCertificates: true,
        timeoutSeconds: 4,
      },
    );
    const code = response.getResponseCode();
    status = classifyEntry(code, code === 200 ? response.getContentText() : "", service.proxy);
  } catch (err) {
    if (
      /quota|too many|limit exceeded|permission|authoriz|scope|not permitted/i.test(
        String(err),
      )
    )
      throw err;
    status = "no-response";
  }
  cache.put(key, status, 15);
  return { status };
}

function doGet(e) {
  const route = e.parameter.route || "";
  const request = e.parameter.request || "";
  let result = { status: "unknown" };
  if (/^[a-z0-9-]{1,64}$/.test(route) && /^[a-z0-9-]{1,64}$/i.test(request)) {
    try {
      const service = destinationFor(route);
      if (!service) result = {status: "missing"};
      else if (e.parameter.stage === "entry") {
        result = checkEntry_(route);
        if (["unrouted", "no-response"].includes(result.status) &&
            Object.prototype.hasOwnProperty.call(SERVICES, route) && SERVICES[route].url === service.url) {
          visit_(route);
        }
      }
      else if (Object.prototype.hasOwnProperty.call(SERVICES, route) && SERVICES[route].url === service.url) {
        result = visit_(route);
      } else {
        result = probeOnce_(service) ? {status: "up", url: service.url} : {status: "down"};
      }
    } catch (err) {
      console.error(String(err));
      // A notification failure must not disguise a confirmed outage as a monitor outage.
      const state = read_(PropertiesService.getScriptProperties(), route);
      if (
        e.parameter.stage !== "entry" &&
        state.status === "down" &&
        Date.now() - state.observedAt < CACHE_MS
      )
        result = { status: "down" };
    }
  }
  // Fixed callback. Only the request identifier, public state and verified destination go out.
  return ContentService.createTextOutput(
    "window.gatewayStatus(" +
      JSON.stringify({
        ...result,
        request: /^[a-z0-9-]{1,64}$/i.test(request) ? request : "",
      }) +
      ");",
  ).setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function doPost(e) {
  let result = { accepted: false };
  try {
    const data = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    const token = props.getProperty("MONITOR_SECRET");
    if (
      token &&
      data.token === token &&
      Object.prototype.hasOwnProperty.call(SERVICES, data.route) &&
      ["up", "down"].includes(data.status) &&
      Number.isFinite(data.time) &&
      Math.abs(Date.now() - data.time) < 600000
    ) {
      locked_((p) => {
        record_(
          p,
          data.route,
          read_(p, data.route),
          data.status,
          "GitHub Actions",
          data.time,
        );
      });
      result = { accepted: true };
    }
  } catch (err) {
    console.error(String(err));
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

// Run once in the Apps Script editor to grant the owner permissions before deployment.
function authorizeMonitor() {
  MailApp.getRemainingDailyQuota();
  UrlFetchApp.fetch("https://nevertmr.synology.me/", {
    muteHttpExceptions: true,
    timeoutSeconds: 4,
  });
}
