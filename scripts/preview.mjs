import http from "node:http";
import { readFile } from "node:fs/promises";
import { read, gateway, probe, checkEntry } from "./project.mjs";
import { destinationFor } from "./entry-response.mjs";
const port = Number(process.env.PORT || 4187);
const server = http.createServer(async (req, res) => {
  function send(status, type, body) {
    res.writeHead(status, {
      "Content-Type": type + "; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
  }
  try {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    if (path === "/") return send(200, "text/html", await read("site/home.html"));
    if (["/assets/earth-day.webp", "/assets/earth-night.webp"].includes(path)) {
      const bytes = await readFile(new URL("../site/" + path.split("/").at(-1), import.meta.url));
      res.writeHead(200, {"Content-Type": "image/webp"});
      return res.end(bytes);
    }
    if (["/assets/gateway.css", "/assets/gateway.js", "/assets/orbit.js"].includes(path)) {
      const file = path.split("/").at(-1);
      return send(
        200,
        file.endsWith(".js") ? "text/javascript" : "text/css",
        await read("site/" + file),
      );
    }
    if (path === "/__preview/status") {
      const route = url.searchParams.get("route");
      const id = url.searchParams.get("request");
      if (
        !/^[a-z0-9-]{1,64}$/i.test(id || "")
      )
        return send(400, "text/plain", "Bad request");
      const service = destinationFor(route);
      if (!service) return send(200, "text/javascript",
        "window.gatewayStatus(" + JSON.stringify({request: id, status: "missing"}) + ");");
      const demo = url.searchParams.get("demo");
      let status;
      if (url.searchParams.get("stage") === "entry") {
        status =
          demo === "unrouted" ? "unrouted" : demo === "edge-down"
            ? "no-response"
            : ["up", "down"].includes(demo)
              ? "reached"
              : demo === "unknown"
                ? "unverified"
                : await checkEntry(service);
      } else {
        status =
          ["unrouted", "edge-down"].includes(demo)
            ? "down"
            : ["up", "down", "unknown"].includes(demo)
              ? demo
              : await probe(service);
      }
      const result = { request: id, status };
      if (status === "up") result.url = service.url;
      return send(
        200,
        "text/javascript",
        "window.gatewayStatus(" + JSON.stringify(result) + ");",
      );
    }
    // Match Pages: every unmatched URL gets the same gateway document with HTTP 404.
    const demo = url.searchParams.get("demo");
    const endpoint = "/__preview/status" +
      (["up", "down", "unknown", "edge-down", "unrouted"].includes(demo) ? "?demo=" + demo : "");
    return send(404, "text/html", await gateway(endpoint));
  } catch (err) {
    console.error(err.message);
    send(500, "text/plain", "Preview unavailable");
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log("http://127.0.0.1:" + port + "/"),
);
