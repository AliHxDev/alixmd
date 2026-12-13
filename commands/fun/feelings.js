// plugins/feelings.js
// the bot — 40+ Emotion Commands
// Each command fetches GIF matching its exact emotion

const { define: cmd } = require('../../utils/adapter');
const axios = require('axios');
const {
    fetchPlayableGifMedia,
    buildBaileysGifMessage,
} = require('../../utils/gifToMp4');

const NEKOS_BEST = 'https://nekos.best/api/v2';
const WAIFU_PICS = 'https://api.waifu.pics/sfw';
const OTAKU_GIFS = 'https://api.otakugifs.xyz/gif';
const UA = '' + require('../../config').botName + '/3.0';

async function get(url) {
    const res = await axios.get(url, {
        timeout: 10000,
        headers: { 'User-Agent': UA }
    });
    return res.data;
}

const isUrl = v => typeof v === 'string' && /^https?:\/\//i.test(v);

const WAIFU_ALT = {
    happy: 'happy', smile: 'smile', laugh: 'happy',
    cry: 'cry', sad: 'cry', dance: 'dance', wink: 'wink',
    wave: 'wave', hug: 'hug', kiss: 'kiss', cuddle: 'cuddle',
    pat: 'pat', handhold: 'handhold', blush: 'blush',
    slap: 'slap', punch: 'bonk', kick: 'kick', bite: 'bite',
    poke: 'poke', nom: 'nom', sleep: 'sleep', yawn: 'sleep',
    stare: 'stare', smug: 'smug', think: 'think',
    tickle: 'tickle', pout: 'bully', facepalm: 'bonk',
    nope: 'bonk', shrug: 'bonk', highfive: 'highfive',
    thumbsup: 'highfive', yeet: 'yeet'
};

// ═══════════════════════════════════════════
//  GIF FETCHER — fetches & converts to WhatsApp H.264 MP4
//  Tries Nekos.best → waifu.pics → otakugifs.xyz
// ═══════════════════════════════════════════
async function fetchPlayableEmotion(category) {
    const metaByUrl = new Map();
    const providers = [
        async () => {
            const d = await get(`${NEKOS_BEST}/${encodeURIComponent(category)}?amount=1`);
            const r = d?.results?.[0];
            if (r?.url && isUrl(r.url)) {
                metaByUrl.set(r.url, { artist: r.artist_name, anime: r.anime_name });
                return r.url;
            }
            return '';
        },
        async () => {
            const d = await get(`${WAIFU_PICS}/${encodeURIComponent(category)}`);
            return d?.url && isUrl(d.url) ? d.url : '';
        },
        async () => {
            const altCat = WAIFU_ALT[category];
            if (!altCat || altCat === category) return '';
            const d = await get(`${WAIFU_PICS}/${encodeURIComponent(altCat)}`);
            return d?.url && isUrl(d.url) ? d.url : '';
        },
        async () => {
            const d = await get(`${OTAKU_GIFS}?reaction=${encodeURIComponent(category)}`);
            return d?.url && isUrl(d.url) ? d.url : '';
        },
    ];

    const media = await fetchPlayableGifMedia(providers, { timeoutMs: 14000 });
    const meta = metaByUrl.get(media.url) || {};
    return { media, anime: meta.anime, artist: meta.artist };
}

function resolveEmotionMentions(mek, ctx) {
    const ctxInfo =
        mek?.message?.extendedTextMessage?.contextInfo ||
        mek?.message?.imageMessage?.contextInfo ||
        mek?.message?.videoMessage?.contextInfo ||
        null;
    const mentioned = Array.isArray(ctxInfo?.mentionedJid) ? ctxInfo.mentionedJid : [];
    const targetJid = mentioned[0] || (ctxInfo?.stanzaId ? ctxInfo?.participant : null);
    if (!targetJid) return { targetTag: '', mentions: [] };
    const cleanNum = String(targetJid).split('@')[0].split(':')[0];
    return {
        targetTag: cleanNum ? `@${cleanNum}` : '',
        mentions: [targetJid],
    };
}

// ═══════════════════════════════════════════
//  COMMAND REGISTER HELPER
// ═══════════════════════════════════════════
function emotion(pattern, aliases, category, emoji, caption) {
    cmd({
        pattern,
        alias: aliases,
        desc: `${caption} anime GIF`,
        category: 'fun',
        react: emoji,
        use: `.${pattern}`,
        filename: __filename
    }, async (conn, mek, m, ctx) => {
        try {
            const r = await fetchPlayableEmotion(category);
            if (!r?.media) {
                return ctx.reply(`❌ *${caption}* GIF unavailable. Dobara try karo.`);
            }

            const { targetTag, mentions } = resolveEmotionMentions(mek, ctx);
            let cap = targetTag ? `${emoji} ${caption} → ${targetTag}` : `${emoji} ${caption}`;
            if (r.anime) cap += `\n📺 ${String(r.anime).slice(0, 80)}`;
            if (r.artist) cap += `\n🎨 ${String(r.artist).slice(0, 60)}`;

            return await conn.sendMessage(
                ctx.from,
                buildBaileysGifMessage(r.media, cap, mentions),
                { quoted: mek }
            );

        } catch (e) {
            console.warn(`[feelings] ${pattern}:`, e.message);
            if (/rate[-_\s]?overlimit|rate[-_\s]?limit|\b429\b/i.test(String(e?.message || ''))) {
                return ctx.reply('⏳ WhatsApp temporarily rate-limited this request. Please wait 3–5 seconds and try again.');
            }
            return ctx.reply(`❌ ${caption} GIF unavailable right now. Please try again.`);
        }
    });
}

// ═══════════════════════════════════════════
//  😄 HAPPY — 6 commands
// ═══════════════════════════════════════════
emotion('smile',     ['smiling', 'muskuray'],           'smile',     '😊', '*SMILE*');
emotion('laugh',     ['hasi', 'lol', 'laughing'],       'laugh',     '😂', '*HAHAHA!*');
emotion('wink',      ['winking', 'ankh'],               'wink',      '😉', '*WINK*');
emotion('wave',      ['hello', 'hi', 'waving'],         'wave',      '👋', '*HELLO!*');

// ═══════════════════════════════════════════
//  😢 SAD — 6 commands
// ═══════════════════════════════════════════
emotion('pout',      ['gussa', 'pouting'],              'pout',      '😤', '*POUTING*');
emotion('facepalm',  ['fp', 'facep'],                   'facepalm',  '🤦', '*FACEPALM*');
emotion('bored',     ['boring', 'meh'],                 'bored',     '😐', '*BORED...*');
emotion('nope',      ['nahi', 'no'],                    'nope',      '🙅', '*NOPE!*');

// ═══════════════════════════════════════════
//  ❤️ LOVE — 7 commands
// ═══════════════════════════════════════════
emotion('hug',       ['gale', 'hugging'],               'hug',       '🫂', '*HUG*');
emotion('kiss',      ['pyaar', 'chumma', 'kissing'],    'kiss',      '💋', '*KISS*');
emotion('cuddle',    ['cuddling', 'cud'],               'cuddle',    '🥰', '*CUDDLE*');
emotion('pat',       ['headpat', 'sehr'],               'pat',       '🖐️', '*HEADPAT*');
emotion('handhold',  ['hold', 'hand'],                  'handhold',  '🤝', '*HAND HOLD*');
emotion('blush',     ['sharma', 'blushing'],            'blush',     '😳', '*BLUSH*');
emotion('love',      ['iloveyou', 'pyar'],              'cuddle',    '❤️', '*LOVE*');

// ═══════════════════════════════════════════
//  😡 ANGRY — 6 commands
// ═══════════════════════════════════════════
emotion('slap',      ['thappar', 'slapping'],           'slap',      '👋', '*SLAP!*');
emotion('punch',     ['mukka', 'punching'],             'punch',     '👊', '*PUNCH!*');
emotion('kick',      ['laat', 'kicking'],               'kick',      '🦵', '*KICK!*');
emotion('bite',      ['kaat', 'biting'],                'bite',      '🦷', '*BITE!*');
emotion('poke',      ['chubh', 'poking'],               'poke',      '👉', '*POKE*');

// ═══════════════════════════════════════════
//  🤪 FUN / SILLY — 8 commands
// ═══════════════════════════════════════════
emotion('nom',       ['khana', 'eating'],               'nom',       '🍽️', '*NOM NOM*');
emotion('sleep',     ['sona', 'sleepy'],                'sleep',     '😴', '*SLEEPY...*');
emotion('yawn',      ['yawning'],                       'yawn',      '🥱', '*YAWN*');
emotion('stare',     ['ghoor', 'staring'],              'stare',     '👀', '*STARE*');
emotion('smug',      ['smart', 'smirking'],             'smug',      '😏', '*SMUG*');
emotion('think',     ['sochna', 'thinking'],            'think',     '🤔', '*THINKING...*');
emotion('tickle',    ['tickling'],                      'tickle',    '🪶', '*TICKLE*');
emotion('shrug',     ['idk', 'pataNahi'],               'shrug',     '🤷', '*SHRUG*');

// ═══════════════════════════════════════════
//  🎉 PARTY / WIN — 5 commands
// ═══════════════════════════════════════════
emotion('thumbsup',  ['like', 'ok', 'thumbs'],          'thumbsup',  '👍', '*THUMBS UP!*');
emotion('highfive',  ['high5', 'hf'],                   'highfive',  '🙌', '*HIGH FIVE!*');
emotion('yeet',      ['yeeting'],                       'yeet',      '🚀', '*YEET!*');
emotion('nod',       ['yes', 'haan'],                   'nod',       '✅', '*NOD*');
emotion('lurk',      ['watching', 'dekh'],              'lurk',      '👁️', '*LURKING...*');

// ═══════════════════════════════════════════
//  EXTRA — 3 commands
// ═══════════════════════════════════════════
emotion('cringe',    ['cringing'],                      'cringe',    '😬', '*CRINGE*');
emotion('bonk',      ['bonking', 'hit'],                'slap',      '🔨', '*BONK!*');
emotion('shoot',     ['shooting'],                      'punch',     '🔫', '*SHOOT!*');

// ═══════════════════════════════════════════
//  .feelings — list all
// ═══════════════════════════════════════════
cmd({
    pattern: 'feelings',
    alias: ['emotions', 'feels', 'emojis', 'gifs'],
    desc: 'Show all emotion commands',
    category: 'fun',
    react: '💫',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    return ctx.reply(
`💫 *${require('../../config').botName} EMOTIONS — 40+ Commands*

😄 *HAPPY (6):*
.happy .smile .laugh .dance .wink .wave

😢 *SAD (6):*
.sad .cry .pout .facepalm .bored .nope

❤️ *LOVE (7):*
.hug .kiss .cuddle .pat .handhold .blush .love

😡 *ANGRY (6):*
.slap .punch .kick .bite .poke .angry

🤪 *FUN (8):*
.nom .sleep .yawn .stare .smug .think .tickle .shrug

🎉 *PARTY (5):*
.thumbsup .highfive .yeet .nod .lurk

🎬 *EXTRA (3):*
.cringe .bonk .shoot

💛 *SUPPORT:*
.mood <happy|sad|angry|tired|lonely|grateful> .comfort .affirmation

💡 Har command apna exact emotion GIF bhejta hai
🎬 Powered by Nekos.best + waifu.pics`
    );
});

// ═══════════════════════════════════════════
//  .emotion <name> — direct call
// ═══════════════════════════════════════════
cmd({
    pattern: 'emotion',
    alias: ['feeling', 'animegif'],
    desc: 'Get any emotion GIF: .emotion <name>',
    category: 'fun',
    react: '🎬',
    use: '.emotion hug',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const name = (ctx.q || '').toLowerCase().trim().split(/\s+/)[0];

    const map = {
        // happy
        happy: 'happy', smile: 'smile', laugh: 'laugh', dance: 'dance',
        wink: 'wink', wave: 'wave',
        // sad
        sad: 'cry', cry: 'cry', pout: 'pout', facepalm: 'facepalm',
        bored: 'bored', nope: 'nope',
        // love
        hug: 'hug', kiss: 'kiss', cuddle: 'cuddle', pat: 'pat',
        handhold: 'handhold', blush: 'blush', love: 'cuddle',
        // angry
        slap: 'slap', punch: 'punch', kick: 'kick', bite: 'bite',
        poke: 'poke', angry: 'pout',
        // fun
        nom: 'nom', sleep: 'sleep', yawn: 'yawn', stare: 'stare',
        smug: 'smug', think: 'think', tickle: 'tickle', shrug: 'shrug',
        // party
        thumbsup: 'thumbsup', highfive: 'highfive', yeet: 'yeet',
        nod: 'nod', lurk: 'lurk',
        // extra
        cringe: 'cringe', bonk: 'slap', shoot: 'punch'
    };

    if (!name || !map[name]) {
        return ctx.reply(
`🎬 *EMOTION GIF*

📌 *Usage:* .emotion <name>

📖 *Example:* .emotion hug

💡 *Available:* ${Object.keys(map).join(', ')}`
        );
    }

    try {
        const r = await fetchPlayableEmotion(map[name]);
        if (!r?.media) return ctx.reply('❌ GIF unavailable.');

        const { targetTag, mentions } = resolveEmotionMentions(mek, ctx);
        let cap = targetTag ? `💫 *${name.toUpperCase()}* → ${targetTag}` : `💫 *${name.toUpperCase()}*`;
        if (r.anime) cap += `\n📺 ${String(r.anime).slice(0, 80)}`;
        if (r.artist) cap += `\n🎨 ${String(r.artist).slice(0, 60)}`;

        return await conn.sendMessage(
            ctx.from,
            buildBaileysGifMessage(r.media, cap, mentions),
            { quoted: mek }
        );

    } catch (e) {
        if (/rate[-_\s]?overlimit|rate[-_\s]?limit|\b429\b/i.test(String(e?.message || ''))) {
            return ctx.reply('⏳ WhatsApp temporarily rate-limited this request. Please wait 3–5 seconds and try again.');
        }
        return ctx.reply('❌ GIF unavailable right now. Please try again.');
    }
});

const pick = items => items[Math.floor(Math.random() * items.length)];
const moodReplies = {
    happy: ['😄 Nice—enjoy the good moment, you earned it.', '✨ Hold onto this feeling; little wins count too.'],
    sad: ['🫂 You do not have to solve everything right now. Take one small step and give yourself some room.', '💙 It is okay to have a rough day. You deserve patience, including from yourself.'],
    angry: ['🌿 Pause for a breath before replying. You can choose what deserves your energy.', '🧊 Step away for a minute if you can; a little space can help.'],
    tired: ['😴 Rest is productive too. Take a break and come back when you have a little more energy.', '☕ One thing at a time. You do not need to finish everything this minute.'],
    lonely: ['🫂 You matter, even when it feels quiet. Consider messaging someone you trust.', '💛 A small hello to someone safe can make the day feel less heavy.'],
    grateful: ['🌼 Take a second to notice what is going right—you can appreciate it without pretending everything is perfect.', '✨ Keep that good feeling close, and share it with someone if you can.']
};
const comforts = [
    '🫂 You do not need to have all the answers today. Breathe, take the next small step, and be kind to yourself.',
    '💙 A difficult moment is not your whole story. You deserve care and a little time to reset.',
    '🌿 Pause, unclench your shoulders, and take one slow breath. You can handle the next step when you are ready.'
];
const affirmations = [
    '🌱 I can take things one step at a time.',
    '💛 My feelings are real, and I can treat myself with patience.',
    '✨ I am allowed to rest and still be making progress.',
    '🌿 I do not need to be perfect to be worthy of respect.'
];

cmd({
    pattern: 'mood',
    alias: ['moodcheck'],
    desc: 'Get a gentle response for your current mood',
    category: 'fun',
    react: '💛',
    use: '.mood happy|sad|angry|tired|lonely|grateful',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mood = (ctx.q || '').trim().toLowerCase();
    if (mood && !moodReplies[mood]) {
        return ctx.reply(`💛 Choose one: ${Object.keys(moodReplies).join(', ')}\nExample: .mood tired`);
    }
    const chosen = mood || pick(Object.keys(moodReplies));
    return ctx.reply(`💛 *${chosen.toUpperCase()}*\n${pick(moodReplies[chosen])}`);
});

cmd({
    pattern: 'comfort',
    alias: ['tasalli', 'comfortme'],
    desc: 'Send a supportive, calming message',
    category: 'fun',
    react: '🫂',
    filename: __filename
}, async (conn, mek, m, ctx) => ctx.reply(pick(comforts)));

cmd({
    pattern: 'affirmation',
    alias: ['positive', 'selftalk'],
    desc: 'Get a kind affirmation',
    category: 'fun',
    react: '🌱',
    filename: __filename
}, async (conn, mek, m, ctx) => ctx.reply(pick(affirmations)));

console.log('[' + require('../../config').botName + '] emotion commands loaded');
module.exports = require('../../utils/adapter').flush();
