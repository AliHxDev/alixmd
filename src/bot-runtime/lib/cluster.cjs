function overview() {
  return { hosts: [], totals: { pendingPairings: 0 } };
}
async function assignSession(num, target) {
  return { number: num, from: 'local', to: target || 'local' };
}
async function rebalance() {
  return { plan: null };
}
async function exec(id, action) {
  return { logs: [], worker: { id, status: 'offline', version: '1.0.0' }, assigned: [] };
}

module.exports = { overview, assignSession, rebalance, exec };
