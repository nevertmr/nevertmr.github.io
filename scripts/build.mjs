import { mkdir, writeFile, copyFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { root, read, monitorUrl, gateway } from "./project.mjs";

const generated = join(root, "generated");
await mkdir(generated, { recursive: true });
await writeFile(
  join(generated, "Code.gs"),
  (await read("scripts/entry-response.mjs")).replace(/^export /gm, "") + "\n" +
    (await read("monitor/Code.gs")),
);
await copyFile(
  join(root, "monitor/appsscript.json"),
  join(generated, "appsscript.json"),
);
if (!process.argv.includes("--monitor-only")) {
  const endpoint = monitorUrl(process.env.MONITOR_URL);
  const dist = join(root, "dist");
  await rm(dist, { recursive: true, force: true });
  await mkdir(join(dist, "assets"), { recursive: true });
  for (const name of ["gateway.js", "gateway.css", "orbit.js", "earth-day.webp", "earth-night.webp"])
    await copyFile(join(root, "site", name), join(dist, "assets", name));
  await writeFile(join(dist, "404.html"), await gateway(endpoint));
  await copyFile(join(root, "site/home.html"), join(dist, "index.html"));
  await writeFile(join(dist, ".nojekyll"), "");
  await writeFile(join(dist, "robots.txt"), "User-agent: *\nDisallow: /\n");
}
