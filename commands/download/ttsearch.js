// commands/ttsearch.js
// .ttsearch <query>  -> carousel of 5 TikTok results, each card has a Video (MP4) and an Audio (MP3) button.
// The buttons run  .ttsearch dl_video <id>  /  .ttsearch dl_audio <id>  (hidden downloader below).
const axios = require('axios');
const { proto, generateWAMessageFromContent, prepareWAMessageMedia } = require('@whiskeysockets/baileys');

const TIKWM = 'https://www.tikwm.com';
const FALLBACK_THUMB = 'https://i.ibb.co/mVvK7CFB/ad09bf786822.jpg';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MAX_BYTES = 100 * 1024 * 1024;
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// results of the latest searches, so the buttons need no second API call (id -> info)
const resultCache = new Map();
const CACHE_MAX = 300;
function remember(id, info) {
    resultCache.set(String(id), info);
    while (resultCache.size > CACHE_MAX) resultCache.delete(resultCache.keys().next().value);
}

const absUrl = (u) => {
    if (!u) return null;
    u = String(u);
    if (u.startsWith('//')) return 'https:' + u;
    if (u.startsWith('/')) return TIKWM + u;
    return u;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADER = '‎*╭┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*';
const FOOTER = '‎*╰┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━┈᛭*';

// tikwm single-video lookup (used only when the search result is no longer cached)
async function lookup(url) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const { data } = await axios.get(`${TIKWM}/api/`, { params: { url, hd: 1 }, timeout: 30000, headers: { 'User-Agent': UA } });
        if (data && data.code === 0 && data.data) return data.data;
        // tikwm allows ~1 request per second
        if (/limit/i.test(String(data && data.msg))) { await sleep(1500); continue; }
        break;
    }
    try {
        const { data } = await axios.get(`https://jerrycoder.oggyapi.workers.dev/down/tiktok?url=${encodeURIComponent(url)}`, { timeout: 30000 });
        if (data && data.status === 'success' && data.result && data.result.data) return data.result.data;
    } catch (e) { /* fall through */ }
    throw new Error('ғᴀɪʟᴇᴅ ᴛᴏ ғᴇᴛᴄʜ ᴍᴇᴅɪᴀ');
}

async function download(url) {
    const res = await axios.get(url, {
        responseType: 'arraybuffer', timeout: 90000, maxContentLength: MAX_BYTES, maxBodyLength: MAX_BYTES,
        headers: { 'User-Agent': UA, Referer: 'https://www.tiktok.com/' }
    });
    const buf = Buffer.from(res.data);
    if (buf.length < 5 * 1024) throw new Error('ᴅᴏᴡɴʟᴏᴀᴅ ғᴀɪʟᴇᴅ (ᴇᴍᴘᴛʏ ғɪʟᴇ)');
    return buf;
}

async function ttsearchCommand(session, from, msg, args, prefix = '.', ctx = {}) {
    const sock = session.sock || session;
    args = args || [];

    // ────────────────────────────────────────────────────────
    // HIDDEN DOWNLOADER LOGIC (triggered by the carousel buttons)
    // ────────────────────────────────────────────────────────
    if (args[0] === 'dl_video' || args[0] === 'dl_audio') {
        const action = args[0];
        const ref = String(args[1] || '').trim();
        if (!ref) return;

        try {
            await sock.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

            let info = resultCache.get(ref);
            if (!info || !(action === 'dl_video' ? info.play : info.music)) {
                // not cached any more (bot restarted) -> look the video up again
                const url = /^https?:/i.test(ref) ? ref : `https://www.tiktok.com/@${(info && info.authorId) || 'tiktok'}/video/${ref}`;
                const d = await lookup(url);
                info = {
                    author: d.author?.nickname || (info && info.author) || 'ᴜɴᴋɴᴏᴡɴ',
                    title: d.title || (info && info.title) || '',
                    cover: d.cover || (info && info.cover),
                    play: absUrl(d.play || d.hdplay || d.wmplay),
                    music: absUrl(d.music || d.music_info?.play),
                    url
                };
                remember(ref, info);
            }

            const author = info.author || 'ᴜɴᴋɴᴏᴡɴ';
            const rawTitle = String(info.title || 'ɴᴏ ᴛɪᴛʟᴇ');
            const title = rawTitle.length > 50 ? rawTitle.substring(0, 50) + '...' : rawTitle;

            if (action === 'dl_video') {
                if (!info.play) throw new Error('ɴᴏ ᴠɪᴅᴇᴏ ʟɪɴᴋ ғᴏᴜɴᴅ');
                const buf = await download(info.play);
                const caption = `${HEADER}\n‎*┇•* 🎬 *ᴛɪᴋᴛᴏᴋ ᴠɪᴅᴇᴏ*\n‎*┇•* 👤 *ᴄʀᴇᴀᴛᴏʀ:* ${author}\n‎*┇•* 📝 *ᴛɪᴛʟᴇ:* ${title}\n‎*┇•* 📦 *ᴛʏᴘᴇ:* ᴍᴘ4\n${FOOTER}`;
                await sock.sendMessage(from, { video: buf, caption, mimetype: 'video/mp4' }, { quoted: msg });
            } else {
                if (!info.music) throw new Error('ɴᴏ ᴀᴜᴅɪᴏ ʟɪɴᴋ ғᴏᴜɴᴅ');
                const buf = await download(info.music);
                await sock.sendMessage(from, {
                    audio: buf,
                    mimetype: 'audio/mpeg',
                    fileName: 'tiktok_audio.mp3',
                    ptt: false,
                    contextInfo: {
                        externalAdReply: {
                            title: author,
                            body: title,
                            mediaType: 1,
                            renderLargerThumbnail: true,
                            thumbnailUrl: info.cover || FALLBACK_THUMB,
                            sourceUrl: info.url || 'https://www.tiktok.com'
                        }
                    }
                }, { quoted: msg });
            }
            await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
        } catch (e) {
            console.error('[ttsearch download] Error:', e.message);
            await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
            await sock.sendMessage(from, { text: `❌ ᴇʀʀᴏʀ: ${e.message}` }, { quoted: msg }).catch(() => {});
        }
        return;
    }

    // ────────────────────────────────────────────────────────
    // SEARCH LOGIC
    // ────────────────────────────────────────────────────────
    const query = args.join(' ').trim();

    if (!query) {
        return await sock.sendMessage(from, {
            text: `🩸 *ᴜsᴀɢᴇ:* ${prefix}${ctx.commandName || 'ttsearch'} <sᴇᴀʀᴄʜ ǫᴜᴇʀʏ>`
        }, { quoted: msg });
    }

    try {
        await sock.sendMessage(from, { react: { text: '🔎', key: msg.key } }).catch(() => {});
        await sock.sendMessage(from, { text: `🔎 *sᴇᴀʀᴄʜɪɴɢ ᴛɪᴋᴛᴏᴋ ғᴏʀ:* ${query}...` }, { quoted: msg });

        const { data: ttSearchData } = await axios.get(`${TIKWM}/api/feed/search/`, {
            params: { keywords: query, count: 5, cursor: 0 },
            timeout: 30000,
            maxContentLength: 5 * 1024 * 1024,
            headers: { 'User-Agent': UA }
        });

        if (!ttSearchData || ttSearchData.code !== 0 || !ttSearchData.data || !ttSearchData.data.videos || ttSearchData.data.videos.length === 0) {
            throw new Error('ɴᴏ ᴛɪᴋᴛᴏᴋs ғᴏᴜɴᴅ ғᴏʀ ᴛʜɪs ǫᴜᴇʀʏ.');
        }

        const ttResults = ttSearchData.data.videos.slice(0, 5);

        let ttFallbackBuf;
        try {
            const fRes = await axios.get(FALLBACK_THUMB, { responseType: 'arraybuffer', timeout: 8000 });
            ttFallbackBuf = Buffer.from(fRes.data);
        } catch (e) {
            ttFallbackBuf = Buffer.from(TINY_PNG, 'base64');
        }

        // build the cards in parallel
        const ttCards = await Promise.all(ttResults.map(async (video, i) => {
            const vid = String(video.video_id || video.id);
            const rawTitle = String(video.title || 'ᴛɪᴋᴛᴏᴋ ᴠɪᴅᴇᴏ');
            const ttTitle = rawTitle.length > 50 ? rawTitle.slice(0, 50) + '...' : rawTitle;
            const ttAuthor = video.author?.nickname || 'ᴄʀᴇᴀᴛᴏʀ';
            const ttAuthorId = video.author?.unique_id || 'tiktok';
            const ttThumbUrl = absUrl(video.cover || video.origin_cover) || FALLBACK_THUMB;

            remember(vid, {
                author: ttAuthor, authorId: ttAuthorId, title: rawTitle, cover: ttThumbUrl,
                play: absUrl(video.play || video.hdplay || video.wmplay),
                music: absUrl(video.music || video.music_info?.play),
                url: `https://www.tiktok.com/@${ttAuthorId}/video/${vid}`
            });

            let ttCardMedia;
            try {
                const ttThumbRes = await axios.get(ttThumbUrl, { responseType: 'arraybuffer', timeout: 8000 });
                ttCardMedia = await prepareWAMessageMedia({ image: Buffer.from(ttThumbRes.data) }, { upload: sock.waUploadToServer });
            } catch (err) {
                ttCardMedia = await prepareWAMessageMedia({ image: ttFallbackBuf }, { upload: sock.waUploadToServer });
            }

            return {
                body: proto.Message.InteractiveMessage.Body.create({
                    text: `👤 *ᴄʀᴇᴀᴛᴏʀ:* ${ttAuthor}\n📝 *ᴅᴇsᴄ:* ${ttTitle}`
                }),
                header: proto.Message.InteractiveMessage.Header.create({
                    title: `ᴛɪᴋᴛᴏᴋ ʀᴇsᴜʟᴛ ${i + 1}`,
                    hasMediaAttachment: true,
                    imageMessage: ttCardMedia.imageMessage
                }),
                nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                    buttons: [
                        // only the video id is sent (no link in the tap message -> antilink / autodownload leave it alone)
                        { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: '🎬 ᴠɪᴅᴇᴏ (ᴍᴘ4)', id: `${prefix}ttsearch dl_video ${vid}` }) },
                        { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: '🎵 ᴀᴜᴅɪᴏ (ᴍᴘ3)', id: `${prefix}ttsearch dl_audio ${vid}` }) }
                    ]
                })
            };
        }));

        const senderJid = ctx.sender || msg.key.participant || from;

        const ttInteractiveMsg = proto.Message.InteractiveMessage.create({
            body: proto.Message.InteractiveMessage.Body.create({
                text: `🎵 *ᴛɪᴋᴛᴏᴋ sᴇᴀʀᴄʜ ʀᴇsᴜʟᴛs*\n\nʜᴇʏ @${String(senderJid).split('@')[0].split(':')[0]}\nsᴡɪᴘᴇ ᴀɴᴅ ᴄʜᴏᴏsᴇ ʏᴏᴜʀ ᴅᴏᴡɴʟᴏᴀᴅ! ➡️`
            }),
            contextInfo: { mentionedJid: [senderJid] },
            carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.create({
                cards: ttCards,
                messageVersion: 1
            })
        });

        const ttFinalMsg = generateWAMessageFromContent(from, {
            messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
            interactiveMessage: ttInteractiveMsg
        }, { quoted: msg, userJid: sock.user && sock.user.id });

        const ttBizNodes = [
            {
                tag: 'biz',
                attrs: {},
                content: [{
                    tag: 'interactive',
                    attrs: { type: 'native_flow', v: '1' },
                    content: [{ tag: 'native_flow', attrs: { v: '2', name: 'mixed' } }]
                }]
            }
        ];
        if (!from.endsWith('@g.us')) {
            ttBizNodes.push({ tag: 'bot', attrs: { biz_bot: '1' } });
        }

        await sock.relayMessage(from, ttFinalMsg.message, {
            messageId: ttFinalMsg.key.id,
            additionalNodes: ttBizNodes
        });

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
    } catch (e) {
        console.error('[TT CAROUSEL ERROR]', e.message);
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
        await sock.sendMessage(from, { text: `🩸 ᴇʀʀᴏʀ: ${e.message}` }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(ttsearchCommand, {"name":"ttsearch","aliases":["tiktoks","searchtt"],"category":"download","access":"public","sig":"auto"});
