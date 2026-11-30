/**
 * Anti-Edit Message Logger Command (.antiedit)
 * Execution is intercepted by the per-session feature engine in src/server/whatsapp.ts
 * with official channel forward headers.
 */

module.exports = {
  name: 'antiedit',
  aliases: ['aedit'],
  category: 'owner',
  description: 'Detect edited messages and reveal both Original and Edited text in DM or chat',
  usage: '.antiedit <on/off/dm/chat>',
  ownerOnly: true,

  async execute(sock, msg, args, extra) {
    const p = extra.prefix || '.';
    return extra.reply(
      `✏️ *Anti-Edit Message Logger*\n\n` +
        `• *${p}antiedit on* — Enable edited message recovery\n` +
        `• *${p}antiedit off* — Disable anti-edit\n` +
        `• *${p}antiedit dm* — Send original + edited message to your DM\n` +
        `• *${p}antiedit chat* — Show original + edited message in the same chat`
    );
  },
};
