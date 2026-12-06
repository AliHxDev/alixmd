function canAllocate(_bytes = 0) {
  // Artificial memory limit removed for full-speed media & command execution on Heroku
  return true;
}

module.exports = { canAllocate };
