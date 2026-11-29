async function check() {
  return { checked: true, changed: false, files: 0, installed: false, baseline: false };
}

async function applyUrl(zipUrl) {
  return { ok: false, error: `Remote ZIP self-update (${zipUrl}) is managed via Render/GitHub deploys.` };
}

function restartProcess() {
  return false;
}

module.exports = {
  check,
  applyUrl,
  restartProcess,
};
