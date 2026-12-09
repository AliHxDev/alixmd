/**
 * ALI-MD BOT :: ALI Premium Lottie Animated Sticker, Premium Sticker Vault (Slots 1-10)
 * & Personal Sticker React Command Suite (with automatic trigger message cleanup)
 */

const { aliLottieCommand } = require('../../lib/saqibLottieEngine');
const { savePremiumCommand, reactPremiumCommand } = require('../../lib/premiumStickerEngine');
const {
  saveStickerCommand,
  repeatReactCommand,
  sendSavedStickerCommand,
} = require('../../lib/stickerReactEngine');

module.exports = [
  {
    name: 'ali',
    aliases: [
      'alisticker',
      'alisend',
      'alireact',
      'alidirect',
      'alilottie',
      'aliprem',
      'aliofc',
      'lottie',
      'lottie2',
      'was2',
      'premiumsticker',
      'lottiesticker',
      'sendlottie',
    ],
    category: 'general',
    description: 'Send or react with ALI Premium Lottie Animated Sticker (auto-deletes trigger command)',
    usage: '.ali [save <name> | info | <phone>] | .alisend | .alireact',
    async execute(sock, msg, args, extra) {
      const from = extra?.from || msg?.key?.remoteJid;
      const invoked = String(extra?.commandName || 'ali').toLowerCase();
      return aliLottieCommand(sock, from, msg, args, invoked);
    },
  },
  {
    name: 'saveprem',
    aliases: ['sprem', 'setprem', 'saveprs', 'premsave'],
    category: 'general',
    description: 'Save a replied sticker into your private Premium Sticker Vault (Slots 1-10)',
    usage: '.saveprem [1-10] (reply to any sticker)',
    async execute(sock, msg, args, extra) {
      const from = extra?.from || msg?.key?.remoteJid;
      return savePremiumCommand(sock, from, msg, args);
    },
  },
  {
    name: 'prs',
    aliases: [
      'prs1',
      'prs2',
      'prs3',
      'prs4',
      'prs5',
      'prs6',
      'prs7',
      'prs8',
      'prs9',
      'prs10',
      'prem',
      'prem1',
      'prem2',
      'prem3',
      'prem4',
      'prem5',
      'prem6',
      'prem7',
      'prem8',
      'prem9',
      'prem10',
    ],
    category: 'general',
    description: 'React or send from your private Premium Sticker Slots 1-10 (Slot 1 defaults to ALI Lottie)',
    usage: '.prs [1-10 | list | del <slot>] | .prs1 .. .prs10 | .prem1 .. .prem10',
    async execute(sock, msg, args, extra) {
      const from = extra?.from || msg?.key?.remoteJid;
      const invoked = String(extra?.commandName || 'prs').toLowerCase();
      return reactPremiumCommand(sock, from, msg, args, invoked);
    },
  },
  {
    name: 'sts',
    aliases: ['savesticker'],
    category: 'general',
    description: 'Save a replied sticker to your personal Sticker React collection (or list/delete saved stickers)',
    usage: '.sts [name | list | del <name|num>] (reply to sticker)',
    async execute(sock, msg, args, extra) {
      const from = extra?.from || msg?.key?.remoteJid;
      return saveStickerCommand(sock, from, msg, args);
    },
  },
  {
    name: 'rs',
    aliases: ['rs10', 'rs20', 'sreact', 'was'],
    category: 'general',
    description: 'React to a replied message with your saved personal stickers (supports repeat count up to 20)',
    usage: '.rs [name|num] [count 1-20] | .was [name] | .rs10 | .rs20 (reply to message)',
    async execute(sock, msg, args, extra) {
      const from = extra?.from || msg?.key?.remoteJid;
      const invoked = String(extra?.commandName || 'rs').toLowerCase();
      return repeatReactCommand(sock, from, msg, args, invoked);
    },
  },
  {
    name: 'stssend',
    aliases: ['getsticker', 'sendsts'],
    category: 'general',
    description: 'Send any saved sticker from your personal Sticker React collection as a standalone sticker',
    usage: '.stssend [name | number]',
    async execute(sock, msg, args, extra) {
      const from = extra?.from || msg?.key?.remoteJid;
      return sendSavedStickerCommand(sock, from, msg, args);
    },
  },
];
