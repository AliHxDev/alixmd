const os = require('os');
const fs = require('fs');
const path = require('path');

let lastCpu = process.cpuUsage();
let lastTime = Date.now();

function dirSizeMB(dirPath) {
  let total = 0;
  try {
    if (!fs.existsSync(dirPath)) return 0;
    const stack = [dirPath];
    let visited = 0;
    while (stack.length && visited < 400) {
      const cur = stack.pop();
      visited++;
      const entries = fs.readdirSync(cur, { withFileTypes: true });
      for (const e of entries) {
        const p = path.join(cur, e.name);
        if (e.isDirectory()) stack.push(p);
        else {
          try {
            total += fs.statSync(p).size;
          } catch {}
        }
      }
    }
  } catch {}
  return Number((total / (1024 * 1024)).toFixed(1));
}

function parseCgroupBytes(raw) {
  if (!raw) return null;
  const clean = String(raw).trim();
  if (!clean || clean === 'max') return null;
  const val = Number(clean);
  if (!Number.isFinite(val) || val < 128 * 1024 * 1024 || val > 512 * 1024 * 1024 * 1024) {
    return null;
  }
  return val;
}

function readActualContainerRamMb(totalMemMB) {
  const env = process.env;
  const explicitMb = Number(env.RAM_LIMIT_MB || env.CONTAINER_RAM_MB || env.SERVER_RAM_MB || 0);
  if (Number.isFinite(explicitMb) && explicitMb >= 256) {
    return Math.round(explicitMb);
  }

  let cgroupBytes = null;
  try {
    if (fs.existsSync('/sys/fs/cgroup/memory.max')) {
      cgroupBytes = parseCgroupBytes(fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf-8'));
    }
  } catch {}
  if (!cgroupBytes) {
    try {
      if (fs.existsSync('/sys/fs/cgroup/memory/memory.limit_in_bytes')) {
        cgroupBytes = parseCgroupBytes(fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf-8'));
      }
    } catch {}
  }

  const cgroupMb = cgroupBytes ? Math.min(Math.round(cgroupBytes / (1024 * 1024)), totalMemMB) : null;
  const herokuAvailableMb = Number(env.MEMORY_AVAILABLE || 0);
  const validHerokuMb =
    Number.isFinite(herokuAvailableMb) && herokuAvailableMb >= 256
      ? Math.min(Math.round(herokuAvailableMb), totalMemMB)
      : null;

  if (cgroupMb && validHerokuMb) {
    return Math.max(cgroupMb, validHerokuMb);
  }
  if (cgroupMb) return cgroupMb;
  if (validHerokuMb) return validHerokuMb;

  const isHeroku = Boolean(env.DYNO || env.HEROKU_APP_NAME || env.HEROKU_SLUG_COMMIT);
  const webMemMb = Number(env.WEB_MEMORY || 0);
  if (Number.isFinite(webMemMb) && webMemMb >= 256 && (!isHeroku || webMemMb > 512)) {
    return Math.min(Math.round(webMemMb), totalMemMB);
  }

  return totalMemMB;
}

function snapshot(devices = 1, connected = 1) {
  const mem = process.memoryUsage();
  const processMB = Math.round(mem.rss / (1024 * 1024));
  const totalMemMB = Math.round(os.totalmem() / (1024 * 1024));
  const ramLimitMB = readActualContainerRamMb(totalMemMB);
  const ramUsedMB = processMB;
  const freeMemMB = Math.max(0, ramLimitMB - ramUsedMB);

  const now = Date.now();
  const dtMs = Math.max(100, now - lastTime);
  const diff = process.cpuUsage(lastCpu);
  lastCpu = process.cpuUsage();
  lastTime = now;
  const cpuPercent = Math.min(100, Math.round(((diff.user + diff.system) / 1000 / dtMs) * 100));

  const dataRoot = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), 'data');

  return {
    devices: Math.max(devices, connected),
    connected,
    processMB,
    ramUsedMB,
    ramLimitMB,
    hostTotalMemMB: totalMemMB,
    freeMemMB,
    perDeviceMB: Math.round(processMB / Math.max(1, connected)),
    cpuPercent,
    cores: os.cpus()?.length || 1,
    dataMB: dirSizeMB(dataRoot),
    diskFreeMB: null,
    canAccept: true,
    uptimeSec: Math.floor(process.uptime()),
  };
}

module.exports = {
  snapshot,
};
