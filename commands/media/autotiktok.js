/**
 * Auto TikTok HD (No-Watermark) Plugin Descriptor
 *
 * Runtime interception and per-session persistence are executed directly by the
 * core WhatsApp engine (src/bot/autoTiktok.ts + src/server/whatsapp.ts) so that
 * TikTok links auto-download in HD without watermark even when the bot is in Private mode.
 */

module.exports = {
  name: 'autotiktok',
  aliases: ['att', 'autott', 'tiktokauto', 'ttauto'],
  category: 'media',
  description: 'Auto-download TikTok videos in HD without watermark in any DM or Group (even in Private mode)',
  usage: '.autotiktok [on | off | dm | group | all]',

  async execute(sock, msg, args, extra) {
    const p = extra?.prefix || '.';
    return extra.reply(
      `🎵 *AUTO TIKTOK HD (NO-WATERMARK)*\n\n` +
        `Automatically downloads any TikTok video or photo slideshow link posted in your DM or Groups in HD without watermark — even in Private Mode!\n\n` +
        `📌 *Controls:*\n` +
        `• *${p}autotiktok on* — Enable in DM & Groups\n` +
        `• *${p}autotiktok off* — Disable auto-download\n` +
        `• *${p}autotiktok dm* — DMs only\n` +
        `• *${p}autotiktok group* — Groups only\n` +
        `• *${p}autotiktok all* — Both DMs & Groups`
    );
  },
};
