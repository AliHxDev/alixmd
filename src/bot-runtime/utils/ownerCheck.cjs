const handler = require('../handler.cjs');

module.exports = {
  isOwner: handler.isOwner,
  isSudo: handler.isSudo,
};
