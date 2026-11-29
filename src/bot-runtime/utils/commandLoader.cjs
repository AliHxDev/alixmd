let loaderGetter = null;

function setCommandsGetter(fn) {
  loaderGetter = typeof fn === 'function' ? fn : null;
}

function loadCommands() {
  if (loaderGetter) {
    return loaderGetter();
  }
  return new Map();
}

module.exports = {
  loadCommands,
  setCommandsGetter,
};
