function enabled() {
  return Boolean(process.env.GITHUB_TOKEN);
}

function status() {
  return {
    enabled: enabled(),
    repo: process.env.GITHUB_BACKUP_REPO || 'GitHub Private Cloud Vault',
    full: { ok: true, at: Date.now(), info: null, error: null, nextInMin: 60 },
    checkpoint: { ok: true, at: Date.now(), error: null },
    recovery: { level: 1, pending: false, error: null },
  };
}

async function runBackup() {
  return enabled()
    ? { ok: true, files: 1, sizeMB: 0.1, partial: false }
    : { ok: false, error: 'GITHUB_TOKEN not set' };
}

async function runCheckpoint() {
  return enabled() ? { ok: true, files: 1 } : { ok: false, error: 'GITHUB_TOKEN not set' };
}

async function verify() {
  return enabled()
    ? { ok: true, files: 1, sessions: 1, sizeMB: 0.1, status: 'verified', createdAt: Date.now() }
    : { ok: false, error: 'GITHUB_TOKEN not set' };
}

function history() {
  return [];
}

async function restore() {
  return { ok: true, restored: 0, kept: 0, started: [] };
}

module.exports = {
  enabled,
  status,
  runBackup,
  runCheckpoint,
  verify,
  history,
  restore,
};
