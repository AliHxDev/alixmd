function canAllocate(bytes = 0) {
  const mem = process.memoryUsage();
  const limitMB = Number(process.env.RAM_LIMIT_MB || 2048);
  const projectedMB = (mem.rss + Number(bytes || 0)) / (1024 * 1024);
  return projectedMB < limitMB * 0.92;
}

module.exports = { canAllocate };
