/**
 * Update Command - fetch the latest code from a ZIP link (main owner only)
 * Same code as the automatic update (lib/updater.js): keeps node_modules, sessions, data, database, tmp,
 * commands/custom, config.js and .env; runs npm install only if dependencies changed; restores old files on failure.
 */
const config = require('../../config');
const updater = require('../../lib/updater');

module.exports = {
  name: 'update',
  aliases: ['upgrade'],
  category: 'owner',
  description: 'Update bot from configured ZIP URL (Owner Only)',
  usage: '.update [optional_zip_url]',
  ownerOnly: true,
  globalOwnerOnly: true, // only the main owner from config.js

  async execute(sock, msg, args, extra) {
    const chatId = msg.key.remoteJid;
    const zipUrl = (args[0] || require('../../lib/features').updateUrl() || config.updateZipUrl || process.env.UPDATE_ZIP_URL || '').trim();
    if (!zipUrl) return extra.reply('❌ No update URL configured. Set UPDATE_ZIP_URL in .env or pass a URL: `.update <zip_url>`');
    if (!/^https:\/\/\S+$/i.test(zipUrl)) return extra.reply('❌ The update link must start with https://');

    try {
      await extra.reply('🔄 Updating the bot, please wait…');
      const r = await updater.applyUrl(zipUrl);
      await sock.sendMessage(chatId, { text: `✅ Update complete. Files updated: ${r.files}${r.installed ? ' (packages installed)' : ''}\nRestarting…` }, { quoted: msg });
      setTimeout(() => updater.restartProcess(), 800);
    } catch (error) {
      console.error('Update failed:', error);
      await sock.sendMessage(chatId, { text: `❌ Update failed:\n${String(error.message || error)}` }, { quoted: msg });
    }
  },
};
