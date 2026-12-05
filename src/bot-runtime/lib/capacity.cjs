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

function snapshot(devices = 1, connected = 1) {
  const mem = process.memoryUsage();
  const processMB = Math.round(mem.rss / (1024 * 1024));
  const totalMemMB = Math.round(os.totalmem() / (1024 * 1024));
  const freeMemMB = Math.round(os.freemem() / (1024 * 1024));
  const defaultLimitMb = process.env.RENDER === 'true' ? 512 : totalMemMB;
  const ramLimitMB = Number(process.env.RAM_LIMIT_MB || defaultLimitMb);
  const ramUsedMB = processMB;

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
    freeMemMB,
    perDeviceMB: Math.round(processMB / Math.max(1, connected)),
    cpuPercent,
    cores: os.cpus()?.length || 1,
    dataMB: dirSizeMB(dataRoot),
    diskFreeMB: null,
    canAccept: processMB < ramLimitMB * 0.9,
    uptimeSec: Math.floor(process.uptime()),
  };
}

module.exports = {
  snapshot,
};
