// The local preview and Apps Script monitor classify the same HTTPS response.
export function classifyEntry(code, body, proxy) {
  if (proxy) return code === 200 && body.trim() === proxy.marker ? "verified" : "unverified";
  const dsmLanding = code === 200 && body.includes('id="prefer_https"') &&
    body.includes("location.hostname") && body.includes("location.replace(");
  return dsmLanding ? "unrouted" : "reached";
}

export function destinationFor(route) {
  if (typeof route !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(route)) return null;
  // frontDoor is the reverse proxy's own address. It answers even when the site behind it does not.
  return {url: "https://" + route + ".nevertmr.synology.me/", frontDoor: "https://nevertmr.synology.me/"};
}

export function pageAvailable(code, body, marker) {
  if (code !== 200 || !body.trim() || classifyEntry(code, body) === "unrouted") return false;
  return !marker || body.includes(marker);
}
