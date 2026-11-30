/**
 * Auto Social Downloader (.autodl) Plugin Descriptor
 *
 * Runtime interception and per-session persistence are handled directly by the
 * core WhatsApp engine (src/bot/autoSocialDl.ts + src/server/whatsapp.ts) so that
 * Instagram Reels, Facebook Videos, and YouTube Shorts auto-download in HD
 * with official channel-forwarded badge even when the bot is in Private mode.
 */

module.exports = {
  name: 'autodl',
  aliases: ['adl', 'autoreels', 'autoig', 'autofb', 'autoyt'],
  category: 'media',
  description: 'Auto-download Instagram Reels, Facebook Videos & YouTube Shorts in HD with channel-forwarded badge',
  usage: '.autodl [on | off | dm | group | all]',

  async execute(sock, msg, args, extra) {
    const p = extra?.prefix || '.';
    return extra.reply(
      `🎬 *AUTO SOCIAL HD DOWNLOADER (IG / FB / YT)*\n\n` +
        `Automatically downloads any Instagram Reel, Facebook Video, or YouTube Short link posted in your DM or Groups in HD with official channel-forwarded badge — even in Private Mode!\n\n` +
        `📌 *Controls:*\n` +
        `• *${p}autodl on* — Enable in DM & Groups\n` +
        `• *${p}autodl off* — Disable auto-download\n` +
        `• *${p}autodl dm* — DMs only\n` +
        `• *${p}autodl group* — Groups only\n` +
        `• *${p}autodl all* — Both DMs & Groups`
    );
  },
};
