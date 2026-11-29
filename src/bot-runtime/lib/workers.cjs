function isRunning() {
  return Boolean(process.env.WORKER_API_SECRET && process.env.WORKER_1_URL);
}
function recent() {
  return [];
}
module.exports = { isRunning, recent };
