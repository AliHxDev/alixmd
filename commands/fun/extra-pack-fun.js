const { define: cmd } = require('../../utils/adapter');

const config = require('../../utils/adapterSettings');

const crypto = require('crypto');

const axios = require('axios');

cmd({
    pattern: 'quiz',
    alias: ['gk', 'sawal'],
    desc: 'General knowledge quiz',
    category: 'fun',
    react: '❓',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const questions = [
        { q: 'Pakistan ka capital kya hai?', a: 'Islamabad' },
        { q: 'Sabse bara ocean kaunsa hai?', a: 'Pacific Ocean' },
        { q: 'Duniya ki sabse lambi nadi?', a: 'Nile' },
        { q: 'Pakistan ka national animal?', a: 'Markhor' },
        { q: 'Sabse zyada population wala mulk?', a: 'India' },
        { q: 'Sun se sabse door planet?', a: 'Neptune' },
        { q: 'Insaan ke kitni haddiyan?', a: '206' },
        { q: 'Sabse chhota mulk?', a: 'Vatican City' },
        { q: 'K2 kis mulk me?', a: 'Pakistan' },
        { q: 'Sabse purana university?', a: 'Al-Qarawiyyin' }
    ];
    const pick = questions[crypto.randomInt(questions.length)];
    return ctx.reply([
        `❓ *QUIZ*`,
        '',
        `📌 *Sawal:* ${pick.q}`,
        '',
        `💡 *Jawab:* ||${pick.a}||`
    ].join('\n'));
});

cmd({
    pattern: 'wordchain',
    alias: ['wc'],
    desc: 'Word chain game',
    category: 'fun',
    react: '🔗',
    use: '.wordchain apple',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const start = (ctx.q || '').trim().toLowerCase();
    if (!start) return ctx.reply('Use: *.wordchain apple*');

    const lastLetter = start.slice(-1);
    const words = {
        a: 'apple', b: 'ball', c: 'cat', d: 'dog', e: 'elephant',
        f: 'fish', g: 'goat', h: 'house', i: 'ice', j: 'jug',
        k: 'kite', l: 'lion', m: 'mango', n: 'nest', o: 'orange',
        p: 'pen', q: 'queen', r: 'rat', s: 'sun', t: 'tree',
        u: 'umbrella', v: 'van', w: 'water', x: 'xylophone', y: 'yacht', z: 'zebra'
    };
    const next = words[lastLetter] || 'apple';

    return ctx.reply([
        `🔗 *WORD CHAIN*`,
        '',
        `📝 Tum: *${start}*`,
        `🤖 Bot: *${next}*`,
        '',
        `✏️ Ab "*${next.slice(-1).toUpperCase()}*" se shuru karo!`
    ].join('\n'));
});

cmd({
    pattern: 'riddle',
    alias: ['paheli'],
    desc: 'Random riddle',
    category: 'fun',
    react: '🧩',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const riddles = [
        { q: 'I speak without a mouth and hear without ears. What am I?', a: 'Echo' },
        { q: 'The more you take, the more you leave behind. What am I?', a: 'Footsteps' },
        { q: 'What has keys but no locks?', a: 'Piano' },
        { q: 'What has a head but no brain?', a: 'Coin' },
        { q: 'What gets wetter the more it dries?', a: 'Towel' },
        { q: 'What has hands but cannot clap?', a: 'Clock' },
        { q: 'What comes once in a minute, twice in a moment?', a: 'Letter M' },
        { q: 'I have cities, but no houses. What am I?', a: 'Map' }
    ];
    const pick = riddles[crypto.randomInt(riddles.length)];
    return ctx.reply([
        `🧩 *RIDDLE*`,
        '',
        `❓ ${pick.q}`,
        '',
        `💡 *Answer:* ||${pick.a}||`
    ].join('\n'));
});

cmd({
    pattern: 'punjabi',
    alias: ['punjabijoke'],
    desc: 'Punjabi joke',
    category: 'fun',
    react: '😂',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const jokes = [
        'Sardar ji ne mirror bech diya kyunki unhe apna chehra pasand nahi aya 😂',
        'Sardar ji ne AC kharida, ghar me fan laga ke thanda kar diya ❄️',
        'Sardar ji doctor ke paas gaye: "Doctor sahab, jab main apna sir hilata hun to dard hota hai." Doctor: "Sir mat hilao!" 😂',
        'Sardar ji ne swimming seekhi — swimming pool me paani nahi tha 🏊',
        'Sardar ji ne mobile kharida, "Hello" bola, jawab nahi aya, wapas kar diya 📱'
    ];
    return ctx.reply(`😂 ${jokes[crypto.randomInt(jokes.length)]}`);
});

cmd({
    pattern: 'dare2',
    alias: ['harddare'],
    desc: 'Extreme AI dare challenge',
    category: 'fun',
    react: '🔥',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const tod = require('../../utils/truthOrDareEngine');
    const chatId = ctx?.from || mek?.key?.remoteJid;
    const { mode, customTopic } = tod.parseTruthOrDareArgs(ctx?.args || [], 'hard');
    const language = tod.resolveTruthOrDareLanguage(ctx?.args || [], conn, ctx, mode);
    const targetPlayer = tod.extractTargetPlayer(mek, ctx);
    const result = await tod.getTruthOrDare({ type: 'dare', mode, language, customTopic, chatId });
    const text = tod.formatTruthOrDareMessage({
        type: 'dare',
        mode: result.mode,
        question: result.question,
        source: result.source,
        prefix: ctx?.prefix || '.',
        targetPlayer,
        customTopic,
    });
    if (targetPlayer.mentions.length > 0 && conn?.sendMessage) {
        return conn.sendMessage(chatId, { text, mentions: targetPlayer.mentions }, { quoted: mek });
    }
    return ctx.reply(text);
});

cmd({
    pattern: 'truth2',
    alias: ['hardtruth'],
    desc: 'Deep extreme AI truth question',
    category: 'fun',
    react: '🤔',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const tod = require('../../utils/truthOrDareEngine');
    const chatId = ctx?.from || mek?.key?.remoteJid;
    const { mode, customTopic } = tod.parseTruthOrDareArgs(ctx?.args || [], 'hard');
    const language = tod.resolveTruthOrDareLanguage(ctx?.args || [], conn, ctx, mode);
    const targetPlayer = tod.extractTargetPlayer(mek, ctx);
    const result = await tod.getTruthOrDare({ type: 'truth', mode, language, customTopic, chatId });
    const text = tod.formatTruthOrDareMessage({
        type: 'truth',
        mode: result.mode,
        question: result.question,
        source: result.source,
        prefix: ctx?.prefix || '.',
        targetPlayer,
        customTopic,
    });
    if (targetPlayer.mentions.length > 0 && conn?.sendMessage) {
        return conn.sendMessage(chatId, { text, mentions: targetPlayer.mentions }, { quoted: mek });
    }
    return ctx.reply(text);
});

cmd({
    pattern: 'wouldyou',
    alias: ['wyq'],
    desc: 'Would you question',
    category: 'fun',
    react: '💭',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const questions = [
        'Kya tum 10 saal purani zindagi wapas chaho ge?',
        'Kya tum apna future dekhna chahte ho?',
        'Kya tum kisi ajnabi se pyar kar sakte ho?',
        'Kya tum apni sabse badi galti sudhar sakte ho?',
        'Kya tum apni yaadon ko delete karna chahoge?',
        'Kya tum apni zindagi kisi aur se badal lo ge?'
    ];
    return ctx.reply(`💭 *WOULD YOU?*\n\n${questions[crypto.randomInt(questions.length)]}`);
});

cmd({
    pattern: 'duel',
    alias: ['fight'],
    desc: 'Do users ka duel',
    category: 'fun',
    react: '⚔️',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const mentioned = mek.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    if (mentioned.length < 2) return ctx.reply('❌ 2 users ko mention karo.');

    const p1Power = crypto.randomInt(50, 101);
    const p2Power = crypto.randomInt(50, 101);
    const winner = p1Power > p2Power ? mentioned[0] : mentioned[1];
    const loser = p1Power > p2Power ? mentioned[1] : mentioned[0];

    return conn.sendMessage(ctx.from, {
        text: [
            '⚔️ *DUEL RESULT*',
            '',
            `🔴 @${mentioned[0].split('@')[0]} — Power: *${p1Power}*`,
            `🔵 @${mentioned[1].split('@')[0]} — Power: *${p2Power}*`,
            '',
            `🏆 *Winner:* @${winner.split('@')[0]}`,
            `💀 *Loser:* @${loser.split('@')[0]}`
        ].join('\n'),
        mentions: mentioned
    }, { quoted: mek });
});

cmd({
    pattern: 'compliment2',
    alias: ['sweet'],
    desc: 'Sweet compliment',
    category: 'fun',
    react: '💐',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const lines = [
        'Tumhari muskurahat duniya ki sabse pyari cheez hai 😊',
        'Tum jaise log duniya me kam hote hain 💫',
        'Tumhari baaton me ek alag si jaan hai ✨',
        'Tum sabki favourite ho, ye tumhe pata bhi nahi 🌟',
        'Tumhari presence se din acha ban jata hai 💖'
    ];
    return ctx.reply(`💐 ${lines[crypto.randomInt(lines.length)]}`);
});

cmd({
    pattern: 'goodmorning',
    alias: ['gm', 'subah'],
    desc: 'Good morning message',
    category: 'fun',
    react: '🌅',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const moments = [
        '🌅 *Good Morning!* Subah ki pehli roshni tumhare liye khushiyan laye!',
        '🌅 *Good Morning!* Aaj ka din tumhara best din ho!',
        '🌅 *Good Morning!* Utho, muskurao, duniya jeeto!',
        '🌅 *Good Morning!* Chai piyo, kaam karo, khush raho!',
        '🌅 *Good Morning!* Tumhari subah roshan ho!'
    ];
    return ctx.reply(moments[crypto.randomInt(moments.length)]);
});

cmd({
    pattern: 'shayari2',
    alias: ['romantic'],
    desc: 'Romantic shayari',
    category: 'fun',
    react: '💕',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const shayari = [
        'Tumhari yaadon me kho jata hun,\nTumhare bina kuch nahi hota 💕',
        'Dil ki dhadkan tum ho,\nZindagi ki khushi tum ho 💗',
        'Tumse milkar laga,\nSadiyon ka safar tay ho gaya ✨',
        'Aankhon me tum, khwabon me tum,\nHar pal me sirf tum ho 💫'
    ];
    return ctx.reply(`💕 *SHAYARI*\n\n${shayari[crypto.randomInt(shayari.length)]}`);
});

cmd({
    pattern: 'joke2',
    alias: ['mazak2'],
    desc: 'Funny joke',
    category: 'fun',
    react: '😄',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const jokes = [
        'Doctor: Tumhe aaram chahiye.\nPatient: Doctor sahab, main mobile chalata hun to aaram milta hai.\nDoctor: Wahi to problem hai! 😂',
        'Teacher: Beta, padhai kaisi chal rahi hai?\nStudent: Sir, WiFi ka password nahi pata! 😅',
        'Friend: Kahan tha kal?\nMe: So raha tha.\nFriend: Din me?\nMe: Sardi hai bhai! ❄️',
        'Boss: Tumhe kaam aata hai?\nMe: Sir, seekh raha hun.\nBoss: Salary bhi seekh ke lena! 💰'
    ];
    return ctx.reply(`😄 ${jokes[crypto.randomInt(jokes.length)]}`);
});

cmd({
    pattern: 'quote2',
    alias: [],
    desc: 'Motivational quote',
    category: 'fun',
    react: '💫',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const quotes = [
        '💫 "Mehnat itni khamoshi se karo ke kamyabi shor kar de."',
        '💫 "Haar ke baad hi jeet ki qadar hoti hai."',
        '💫 "Khwab wo nahi jo neend me dekho, khwab wo hai jo tumhe sone na de."',
        '💫 "Aaj ka kaam kal pe mat chhodo."',
        '💫 "Har mushkil ke baad aasani hai."',
        '💫 "Apne aap pe bharosa rakho, sab kuch mumkin hai."'
    ];
    return ctx.reply(quotes[crypto.randomInt(quotes.length)]);
});

cmd({
    pattern: 'fortune',
    alias: ['kismat'],
    desc: 'Fortune cookie',
    category: 'fun',
    react: '🔮',
    filename: __filename
}, async (conn, mek, m, ctx) => {
    const fortunes = [
        '🔮 Aaj tumhara lucky day hai! Kuch acha hone wala hai ✨',
        '🔮 Koi purana dost wapas aayega 💫',
        '🔮 Aaj kaam me kamyabi milegi 🌟',
        '🔮 Paisa aane wala hai 💰',
        '🔮 Kisi se pyar ki baat hogi 💕',
        '🔮 Aaj koi achi khabar sunne ko milegi 📰',
        '🔮 Tumhara intezar khatam hone wala hai ⏳'
    ];
    return ctx.reply(fortunes[crypto.randomInt(fortunes.length)]);
});
module.exports = require('../../utils/adapter').flush();
