import { loadServices, monitorUrl, probe } from "./project.mjs";
const services = await loadServices();
const endpoint = monitorUrl(process.env.MONITOR_URL);
const token = process.env.MONITOR_SECRET;
if (!token) throw new Error("MONITOR_SECRET is missing");
let failed = false;
for (const [route, service] of Object.entries(services)) {
  try {
    const time = Date.now();
    const status = await probe(service);
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "follow",
      signal: AbortSignal.timeout(30000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ route, time, status, token }),
    });
    if (!response.ok || !(await response.json()).accepted)
      throw new Error("Monitor did not acknowledge the report");
    console.log(route, status);
    if (status !== "up") failed = true;
  } catch (err) {
    console.error(route, err.message);
    failed = true;
  }
}
if (failed) process.exitCode = 1;
