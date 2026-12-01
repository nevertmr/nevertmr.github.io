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
let width, height, radius, cx, cy, textures, animation;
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
  return {x: cx + dx * radius, y: cy + dy * radius, z, visible: z >= 0 || dx * dx + dy * dy >= 1};
}

function station(lat, lon) {
  const a = lat * radians, b = lon * radians - longitude;
  return {x: cx + radius * Math.cos(a) * Math.sin(b),
    y: cy - radius * (Math.sin(a) * cosLat - Math.cos(a) * Math.cos(b) * sinLat)};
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
    network.save();
    network.translate(sat.x, sat.y);
    network.rotate(Math.atan2(next.y - sat.y, next.x - sat.x));
    network.fillStyle = "#7dabc2";
    network.fillRect(-9, -2, 6, 4);
    network.fillRect(3, -2, 6, 4);
    network.fillStyle = "#e4f4fa";
    network.fillRect(-2, -2.8, 4, 5.6);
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
