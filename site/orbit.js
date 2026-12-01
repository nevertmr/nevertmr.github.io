// Orthographic view centred on East Asia. The textured surface is drawn only
// when the viewport changes; the transparent foreground carries the moving links.
const surface = document.querySelector("#earth");
const overlay = document.querySelector("#satellites");
const sky = surface.getContext("2d");
const network = overlay.getContext("2d");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const radians = Math.PI / 180;
const tau = 2 * Math.PI;
const latitude = 28 * radians;
const longitude = 113 * radians;
const cosLat = Math.cos(latitude);
const sinLat = Math.sin(latitude);
const tracks = [
  { tilt: -.48, pitch: .23, phase: 2.15, speed: .016, altitude: 1.19 },
  { tilt: .75, pitch: .52, phase: .74, speed: .011, altitude: 1.12 },
  { tilt: -1.03, pitch: .34, phase: 2.94, speed: .013, altitude: 1.25 },
];
let width, height, radius, cx, cy, textures, animation, satUnit, satellite;
let elapsed = 0, lastFrame;

async function loadTexture(file) {
  const image = new Image();
  image.src = "/assets/" + file;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, image.width, image.height);
}

function globeBitmap() {
  const globe = document.createElement("canvas");
  const size = Math.min(1100, Math.ceil(radius * 2 * Math.min(devicePixelRatio, 1.6)));
  globe.width = globe.height = size;
  const ctx = globe.getContext("2d");
  const bitmap = ctx.createImageData(size, size);
  const [day, night] = textures;
  for (let y = 0; y < size; y++) {
    const north = 1 - (y + .5) * 2 / size;
    for (let x = 0; x < size; x++) {
      const east = (x + .5) * 2 / size - 1;
      const flat = east * east + north * north;
      if (flat >= 1) continue;
      const near = Math.sqrt(1 - flat);
      const lat = Math.asin(north * cosLat + near * sinLat);
      const lon = longitude + Math.atan2(east, near * cosLat - north * sinLat);
      const u = (lon / tau + 1.5) % 1;
      const v = .5 - lat / Math.PI;
      const source = 4 * (Math.min(day.height - 1, Math.floor(v * day.height)) * day.width + Math.floor(u * day.width));
      const i = (y * size + x) * 4;
      const light = Math.max(0, -.54 * east + .72 * north + .28 * near);
      const relief = (.27 * day.data[source] + .57 * day.data[source + 1] + .16 * day.data[source + 2]) * (.15 + .59 * light);
      const city = night.data[source] * (.48 - .32 * light);
      const rim = Math.pow(1 - near, 4) * (.32 + .68 * light);
      bitmap.data[i] = 5 + relief * .54 + city + 62 * rim;
      bitmap.data[i + 1] = 18 + relief * .81 + city * .84 + 130 * rim;
      bitmap.data[i + 2] = 29 + relief + city * .6 + 169 * rim;
      bitmap.data[i + 3] = Math.min(255, (1 - Math.sqrt(flat)) * size * 160);
    }
  }
  ctx.putImageData(bitmap, 0, 0);
  return globe;
}

function drawSky() {
  sky.clearRect(0, 0, width, height);
  for (let i = 1; i <= Math.min(170, width / 6); i++) {
    const starX = ((i * .61803399) % 1) * width;
    const starY = ((i * i * .41421356) % 1) * height;
    sky.fillStyle = 'rgba(189,211,228,' + (.12 + (i % 5) * .06) + ')';
    sky.beginPath();
    sky.arc(starX, starY, i % 9 === 0 ? .95 : .6, 0, tau);
    sky.fill();
  }
  const glow = sky.createRadialGradient(cx, cy, radius * .96, cx, cy, radius * 1.11);
  glow.addColorStop(0, "rgba(91,175,228,.3)");
  glow.addColorStop(.32, "rgba(91,175,228,.07)");
  glow.addColorStop(1, "rgba(91,175,228,0)");
  sky.fillStyle = glow;
  sky.fillRect(cx - radius * 1.12, cy - radius * 1.12, 2.24 * radius, 2.24 * radius);
  if (textures) sky.drawImage(globeBitmap(), cx - radius, cy - radius, radius * 2, radius * 2);
}

function orbit(track, angle) {
  const x = Math.cos(angle), y = Math.sin(angle) * track.pitch;
  const z = Math.sin(angle) * Math.sqrt(1 - track.pitch ** 2);
  const dx = (x * Math.cos(track.tilt) - y * Math.sin(track.tilt)) * track.altitude;
  const dy = (x * Math.sin(track.tilt) + y * Math.cos(track.tilt)) * track.altitude;
  return {x: cx + dx * radius, y: cy + dy * radius, z, dx, dy, visible: z >= 0 || dx * dx + dy * dy >= 1};
}

function station(lat, lon) {
  const a = lat * radians, b = lon * radians - longitude;
  return {x: cx + radius * Math.cos(a) * Math.sin(b),
    y: cy - radius * (Math.sin(a) * cosLat - Math.cos(a) * Math.cos(b) * sinLat)};
}

function roundPath(g, x, y, w, h, r) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, r);
  else {
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
}

// A small relay spacecraft in orbit-local units: a three-module bus with
// sensor, antenna, and thruster, plus hinged solar wings with a cell grid.
// It is painted once per resize into a device-resolution sprite, so the frame
// loop only blits it with rotation and depth fading.
function paintSatellite(g) {
  for (const dir of [-1, 1]) {
    const px = dir < 0 ? -10.2 : 3.6;
    g.fillStyle = "#5d89a0";
    g.fillRect(dir < 0 ? -3.5 : 2.0, -0.22, 1.5, 0.44);
    g.fillStyle = "#46688a";
    g.beginPath();
    g.arc(3.5 * dir, 0, 0.5, 0, tau);
    g.fill();
    g.fillStyle = "rgba(228,244,252,.7)";
    g.beginPath();
    g.arc(3.36 * dir, -0.14, 0.15, 0, tau);
    g.fill();
    const wing = g.createLinearGradient(0, -1.7, 0, 1.7);
    wing.addColorStop(0, "#9dc7dd");
    wing.addColorStop(0.5, "#7dabc2");
    wing.addColorStop(1, "#597f97");
    g.fillStyle = wing;
    roundPath(g, px, -1.7, 6.6, 3.4, 0.3);
    g.fill();
    g.fillStyle = "rgba(255,255,255,.08)";
    g.fillRect(px + 0.15, -1.55, 6.3, 1.45);
    g.strokeStyle = "rgba(26,52,74,.55)";
    g.lineWidth = 0.22;
    roundPath(g, px, -1.7, 6.6, 3.4, 0.3);
    g.stroke();
    g.strokeStyle = "rgba(20,46,66,.3)";
    g.lineWidth = 0.18;
    g.beginPath();
    for (const cell of [px + 2.2, px + 4.4]) {
      g.moveTo(cell, -1.45);
      g.lineTo(cell, 1.45);
    }
    g.moveTo(px + 0.25, 0);
    g.lineTo(px + 6.35, 0);
    g.stroke();
  }
  const hull = g.createLinearGradient(0, -3.6, 0, 3.6);
  hull.addColorStop(0, "#f4f9fc");
  hull.addColorStop(0.55, "#dfeef5");
  hull.addColorStop(1, "#c2d8e4");
  g.fillStyle = hull;
  roundPath(g, -2, -3.6, 4, 7.2, 0.9);
  g.fill();
  g.strokeStyle = "rgba(63,100,124,.4)";
  g.lineWidth = 0.18;
  g.beginPath();
  g.moveTo(-1.7, -1.15);
  g.lineTo(1.7, -1.15);
  g.moveTo(-1.7, 1.15);
  g.lineTo(1.7, 1.15);
  g.stroke();
  g.strokeStyle = "rgba(63,100,124,.3)";
  g.lineWidth = 0.14;
  g.beginPath();
  for (const tick of [1.85, 2.2, 2.55]) {
    g.moveTo(-0.9, tick);
    g.lineTo(0.9, tick);
  }
  g.stroke();
  g.lineCap = "round";
  g.strokeStyle = "rgba(255,255,255,.5)";
  g.lineWidth = 0.3;
  g.beginPath();
  g.moveTo(1.82, -3.1);
  g.lineTo(1.82, 3.1);
  g.stroke();
  g.strokeStyle = "rgba(18,38,58,.3)";
  g.lineWidth = 0.24;
  g.beginPath();
  g.moveTo(-1.84, -3.05);
  g.lineTo(-1.84, 3.05);
  g.stroke();
  g.lineCap = "butt";
  g.fillStyle = "#213b52";
  g.beginPath();
  g.arc(1.05, -2.1, 0.72, 0, tau);
  g.fill();
  g.strokeStyle = "rgba(230,246,255,.85)";
  g.lineWidth = 0.2;
  g.beginPath();
  g.arc(1.05, -2.1, 0.72, Math.PI * 1.02, Math.PI * 1.5);
  g.stroke();
  g.fillStyle = "rgba(255,255,255,.85)";
  g.beginPath();
  g.arc(0.82, -2.34, 0.15, 0, tau);
  g.fill();
  g.fillStyle = "#a9c6d8";
  g.beginPath();
  g.moveTo(-0.18, -3.5);
  g.lineTo(-0.1, -5.2);
  g.lineTo(0.1, -5.2);
  g.lineTo(0.18, -3.5);
  g.closePath();
  g.fill();
  g.fillRect(-0.55, -5.32, 1.1, 0.18);
  const cone = g.createLinearGradient(0, 3.6, 0, 4.6);
  cone.addColorStop(0, "#6b93b3");
  cone.addColorStop(1, "#3f5f7b");
  g.fillStyle = cone;
  g.beginPath();
  g.moveTo(-0.8, 3.55);
  g.lineTo(0.8, 3.55);
  g.lineTo(0.45, 4.55);
  g.lineTo(-0.45, 4.55);
  g.closePath();
  g.fill();
  g.fillStyle = "#22405c";
  g.fillRect(-0.3, 4.38, 0.6, 0.2);
}

function buildSatellite(unit, ratio) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(22.4 * unit * ratio);
  canvas.height = Math.ceil(12 * unit * ratio);
  const g = canvas.getContext("2d");
  g.setTransform(unit * ratio, 0, 0, unit * ratio, canvas.width / 2, canvas.height / 2);
  paintSatellite(g);
  return { canvas, w: 22.4 * unit, h: 12 * unit };
}

function drawNetwork(seconds) {
  network.clearRect(0, 0, width, height);
  const sites = [station(37.5, 127), station(1.3, 103.8), station(35.7, 139.7)];
  for (const [i, track] of tracks.entries()) {
    network.beginPath();
    let connected = false;
    for (let k = 0; k <= 240; k++) {
      const point = orbit(track, k / 240 * tau);
      if (point.visible) {
        if (connected) network.lineTo(point.x, point.y);
        else network.moveTo(point.x, point.y);
      }
      connected = point.visible;
    }
    network.strokeStyle = "rgba(163,205,226,.32)";
    network.lineWidth = .8;
    network.stroke();
    const angle = track.phase + seconds * track.speed;
    const sat = orbit(track, angle);
    if (!sat.visible) continue;
    const site = sites[i];
    if (sat.z > .28) {
      network.beginPath();
      network.moveTo(site.x, site.y);
      network.lineTo(sat.x, sat.y);
      network.strokeStyle = "rgba(126,220,219,.49)";
      network.stroke();
      const t = (seconds / 6 + i * .3) % 1;
      network.beginPath();
      network.arc(site.x + (sat.x - site.x) * t, site.y + (sat.y - site.y) * t, 1.7, 0, tau);
      network.fillStyle = "#b2ffed";
      network.fill();
      network.beginPath();
      network.arc(site.x, site.y, 3.4, 0, tau);
      network.stroke();
    }
    const next = orbit(track, angle + .01);
    let fade = 1, zoom = 1;
    if (sat.z < 0) {
      // Start at full opacity where the track turns behind the globe, dim with
      // depth, and vanish just before the satellite reaches the disc edge.
      const depth = Math.min(1, -sat.z);
      const limb = Math.hypot(sat.dx, sat.dy);
      const edge = Math.min(1, Math.max(0, (limb - 1.04) / (track.altitude - 1.04)));
      fade = edge * (1 - 0.58 * depth);
      zoom = 1 - 0.09 * depth;
      if (fade < 0.02) continue;
    }
    // Fly along the track with the antenna (local -y) facing the globe.
    let heading = Math.atan2(next.y - sat.y, next.x - sat.x);
    if (Math.sin(heading) * (cx - sat.x) - Math.cos(heading) * (cy - sat.y) < 0) heading += Math.PI;
    const blink = 0.5 + 0.5 * Math.sin(seconds * 2.3 + i * 2.1);
    network.save();
    network.translate(sat.x, sat.y);
    network.rotate(heading);
    network.scale(zoom, zoom);
    network.globalAlpha = fade;
    network.drawImage(satellite.canvas, -satellite.w / 2, -satellite.h / 2, satellite.w, satellite.h);
    const beam = -5.6 * satUnit;
    network.globalAlpha = fade * (0.3 + 0.55 * blink);
    const halo = network.createRadialGradient(0, beam, 0, 0, beam, 1.5 * satUnit);
    halo.addColorStop(0, "rgba(178,255,237,.9)");
    halo.addColorStop(1, "rgba(178,255,237,0)");
    network.fillStyle = halo;
    network.beginPath();
    network.arc(0, beam, 1.5 * satUnit, 0, tau);
    network.fill();
    network.globalAlpha = fade * (0.45 + 0.55 * blink);
    network.fillStyle = "#d9fff6";
    network.beginPath();
    network.arc(0, beam, 0.55 * satUnit, 0, tau);
    network.fill();
    network.restore();
  }
}

function resize() {
  const rect = surface.getBoundingClientRect();
  width = rect.width; height = rect.height;
  if (!width || !height) return;
  const compact = innerWidth <= 700;
  radius = compact ? Math.min(width * .49, height * .42) : Math.min(width * .26, height * .40);
  cx = width * (compact ? .56 : .765);
  cy = height * (compact ? .54 : .52);
  const ratio = Math.min(devicePixelRatio, 2);
  for (const [canvas, ctx] of [[surface, sky], [overlay, network]]) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  satUnit = Math.min(2.2, Math.max(0.92, radius * 0.0058));
  satellite = buildSatellite(satUnit, ratio);
  drawSky();
  drawNetwork(elapsed);
}

function tick(now) {
  if (lastFrame === undefined || now - lastFrame >= 40) {
    if (lastFrame !== undefined) elapsed += Math.min(now - lastFrame, 150) / 1000;
    lastFrame = now;
    drawNetwork(elapsed);
  }
  animation = requestAnimationFrame(tick);
}
function syncMotion() {
  cancelAnimationFrame(animation);
  lastFrame = undefined;
  if (!document.hidden && !reduceMotion.matches) animation = requestAnimationFrame(tick);
}
if (sky && network) {
  new ResizeObserver(resize).observe(surface.parentElement);
  reduceMotion.addEventListener("change", syncMotion);
  document.addEventListener("visibilitychange", syncMotion);
  Promise.all(["earth-day.webp", "earth-night.webp"].map(loadTexture)).then(images => {
    textures = images;
    resize();
    syncMotion();
  }).catch(() => { overlay.hidden = true; });
}
