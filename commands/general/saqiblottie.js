/**
 * ALI-MD BOT :: SAQIB Lottie Animated Sticker, Premium Sticker Vault (Slots 1-10)
 * & Personal Sticker React Command Suite
 */

const { saqibLottieCommand } = require('../../lib/saqibLottieEngine');
const { savePremiumCommand, reactPremiumCommand } = require('../../lib/premiumStickerEngine');
const {
  saveStickerCommand,
  repeatReactCommand,
  sendSavedStickerCommand,
} = require('../../lib/stickerReactEngine');

module.exports = [
  {
    name: 'saqib',
    aliases: [
      'saq',
      'saqibsticker',
      'saqsticker',
      'saqibsend',
      'saqsend',
      'sendlottie',
      'saqibdirect',
      'saqdirect',
      'saqibreact',
      'saqreact',
      'saqibofc',
      'lottie2',
      'was2',
      'premiumsticker',
      'lottiesticker',
    ],
    category: 'general',
    description: 'Send or react with SAQIB Premium Lottie Animated Sticker (standalone, reply react, direct number, or save to vault)',
    usage: '.saqib [save <name> | info | <phone>] | .saqibsend | .saqibreact',
    async execute(sock, msg, args, extra) {
      const from = extra?.from || msg?.key?.remoteJid;
      const invoked = String(extra?.commandName || 'saqib').toLowerCase();
      return saqibLottieCommand(sock, from, msg, args, invoked);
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
    description: 'React or send from your private Premium Sticker Slots 1-10 (Slot 1 defaults to SAQIB Lottie)',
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
    aliases: ['rs10', 'sreact', 'was'],
    category: 'general',
    description: 'React to a replied message with your saved personal stickers (supports repeat count up to 10)',
    usage: '.rs [name|num] [count 1-10] | .was [name] | .rs10 (reply to message)',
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
