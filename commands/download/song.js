const { define } = require('../../utils/adapter');
const axios = require('axios');
const yts = require('yt-search');
const { toAudio } = require('../../utils/converter');
const config = require('../../utils/adapterSettings');
const { fakevCard } = require('../../utils/fakeCard');

const BASE = 'https://apis.davidcyriltech.my.id';
const TIOO_YTS = 'https://backend1.tioo.eu.org/yts';
const SAAVN_SEARCH = 'https://saavn.sumit.co/api/search/songs';
const AUDIUS_SEARCH = 'https://discoveryprovider.audius.co/v1/tracks/search';
const YT_OEMBED = 'https://www.youtube.com/oembed';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36';

function cleanQuery(q) {
    return String(q || '')
        .replace(/\([^)]*(?:official|video|audio|lyrics?|mv|hd|4k|full song|feat\.?|ft\.?)[^)]*\)/gi, ' ')
        .replace(/\[[^\]]*(?:official|video|audio|lyrics?|mv|hd|4k)[^\]]*\]/gi, ' ')
        .replace(/\|.*$/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || String(q || '').trim();
}

function isMp4Container(buf) {
    return Buffer.isBuffer(buf) && buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp';
}

function isLikelyHtml(buf, contentType) {
    const ct = String(contentType || '').toLowerCase();
    if (ct.includes('text/html')) return true;
    if (!Buffer.isBuffer(buf) || buf.length < 16) return true;
    const head = buf.slice(0, 64).toString('utf8').trim().toLowerCase();
    return head.startsWith('<!doctype') || head.startsWith('<html');
}

async function searchFallbackDirectAudio(query) {
    const q = cleanQuery(query);
    if (!q) return null;

    // 1. Try JioSaavn
    try {
        const r = await axios.get(SAAVN_SEARCH, { params: { query: q, limit: 5 }, timeout: 12000 });
        const list = r.data?.data?.results;
        if (Array.isArray(list)) {
            for (const s of list) {
                const dls = Array.isArray(s?.downloadUrl) ? s.downloadUrl : [];
                const dlUrl = dls[dls.length - 1]?.url || dls[0]?.url;
                if (dlUrl) {
                    const imgs = Array.isArray(s?.image) ? s.image : [];
                    const thumb = imgs[imgs.length - 1]?.url || imgs[0]?.url || null;
                    const artists = Array.isArray(s?.artists?.primary)
                        ? s.artists.primary.map((a) => a.name).filter(Boolean).join(', ')
                        : '';
                    const durSec = Number(s?.duration || 0);
                    const durStr = durSec > 0 ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : '';
                    return {
                        title: s.name || q,
                        artist: artists || 'Unknown Artist',
                        duration: durStr,
                        thumbnail: thumb,
                        views: '',
                        downloadUrl: dlUrl,
                        source: 'saavn',
                    };
                }
            }
        }
    } catch {}

    // 2. Try Audius
    try {
        const r = await axios.get(AUDIUS_SEARCH, { params: { query: q, limit: 5 }, timeout: 12000 });
        const list = r.data?.data;
        const track = Array.isArray(list) ? list.find((t) => t?.id) : null;
        if (track) {
            const durSec = Number(track?.duration || 0);
            const durStr = durSec > 0 ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : '';
            return {
                title: track.title || q,
                artist: track.user?.name || 'Unknown Artist',
                duration: durStr,
                thumbnail: track.artwork?.['480x480'] || track.artwork?.['150x150'] || null,
                views: '',
                downloadUrl: `https://discoveryprovider.audius.co/v1/tracks/${track.id}/stream`,
                source: 'audius',
            };
        }
    } catch {}

    return null;
}

async function downloadVerifiedAudioBuffer(url) {
    const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 90000,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
        headers: { 'User-Agent': USER_AGENT },
    });
    const buf = Buffer.from(res.data);
    const ct = res.headers?.['content-type'] || '';
    if (buf.length < 4096 || isLikelyHtml(buf, ct)) {
        throw new Error('Upstream returned invalid or empty audio stream');
    }
    return { buf, ct };
}

define({
    pattern: "audio",
    alias: ["mp3", "song", "gana", "play", "ytmp3", "ytaudio", "playaudio", "music", "melody"],
    desc: "🎵 Download Song / YouTube Audio as MP3",
    category: "download",
    react: "🎵",
    filename: __filename
},
async (sock, mek, m, { from, reply, text }) => {
    try {
        if (!text) {
            return reply("🎵 Example:\n.song pasoori\n.song https://youtu.be/xxx");
        }

        const botName = config.botName || 'ALI-MD BOT';
        let videoUrl = '';
        let title = '';
        let artist = 'Unknown Artist';
        let duration = '';
        let thumbnail = '';
        let views = '';
        let directAudioUrl = '';

        const isUrl = /^https?:\/\/(www\.|music\.)?(youtube\.com|youtu\.be)/i.test(text.trim());

        if (isUrl) {
            videoUrl = text.trim();
            try {
                const search = await yts(videoUrl);
                const vid = search?.videos?.[0];
                if (vid) {
                    title = vid.title || '';
                    artist = vid.author?.name || artist;
                    duration = vid.timestamp || '';
                    thumbnail = vid.thumbnail || '';
                    views = vid.views || '';
                }
            } catch {}

            if (!title) {
                try {
                    const oe = await axios.get(YT_OEMBED, { params: { url: videoUrl, format: 'json' }, timeout: 7000 });
                    title = oe.data?.title || '';
                    artist = oe.data?.author_name || artist;
                    thumbnail = oe.data?.thumbnail_url || thumbnail;
                } catch {}
            }
            if (!title) title = '🎵 Audio';
        } else {
            let vid = null;
            try {
                const search = await yts(text);
                if (search?.videos?.length) vid = search.videos[0];
            } catch {}

            if (!vid) {
                try {
                    const tiooSearch = await axios.get(TIOO_YTS, { params: { q: text }, timeout: 12000 });
                    if (tiooSearch.data?.videos?.length) vid = tiooSearch.data.videos[0];
                } catch {}
            }

            if (vid) {
                videoUrl = vid.url;
                title = vid.title;
                artist = vid.author?.name || artist;
                duration = vid.timestamp || '';
                thumbnail = vid.thumbnail || '';
                views = vid.views || '';
            } else {
                const direct = await searchFallbackDirectAudio(text);
                if (!direct) {
                    return reply("❌ No audio found. Please try another song name!");
                }
                title = direct.title;
                artist = direct.artist;
                duration = direct.duration;
                thumbnail = direct.thumbnail || '';
                directAudioUrl = direct.downloadUrl;
            }
        }

        // STEP 1: Send Thumbnail Card
        const caption = `╭────────────────────◇
│ 🎵 *${botName}*
│ ✿━━━━━━━━━━━━━━━✿
│ ♡⪼ 🎵 ${title.slice(0, 42)}${title.length > 42 ? '...' : ''}
│ ♡⪼ 🎤 ${artist}
│ ♡⪼ ⏱️ ${duration || 'Unknown'}
│ ♡⪼ 👁️ ${views || 'HD Audio'}
│ ♡⪼ 📥 Downloading MP3...
╰────────────────────○`;

        await sock.sendMessage(from, {
            image: { url: thumbnail || 'https://files.catbox.moe/6a48t4.png' },
            caption
        }, { quoted: fakevCard }).catch(() => {});

        // STEP 2: Resolve Audio Stream URL (YouTube -> Tioo Retry -> JioSaavn -> Audius)
        if (!directAudioUrl && videoUrl) {
            const apiUrl = `${BASE}/download/ytmp3?url=${encodeURIComponent(videoUrl)}&q=${encodeURIComponent(title || text)}`;
            const { data } = await axios.get(apiUrl, { timeout: 60000 });
            directAudioUrl =
                data?.result?.download_url ||
                data?.result?.downloadUrl ||
                data?.result?.url ||
                data?.url ||
                data?.link ||
                data?.result?.download?.url ||
                '';
            if (data?.result?.metadata?.title && title === '🎵 Audio') {
                title = data.result.metadata.title;
            }
        }

        if (!directAudioUrl) {
            const fallback = await searchFallbackDirectAudio(title && title !== '🎵 Audio' ? title : text);
            if (fallback) {
                directAudioUrl = fallback.downloadUrl;
                if (title === '🎵 Audio') title = fallback.title;
            }
        }

        if (!directAudioUrl) {
            throw new Error('Could not retrieve download link. Please try again!');
        }

        // STEP 3: Download verified audio buffer (with fallback if primary CDN fails)
        let audioInfo;
        try {
            audioInfo = await downloadVerifiedAudioBuffer(directAudioUrl);
        } catch (primaryDlErr) {
            const fallback = await searchFallbackDirectAudio(title && title !== '🎵 Audio' ? title : text);
            if (!fallback || fallback.downloadUrl === directAudioUrl) {
                throw primaryDlErr;
            }
            audioInfo = await downloadVerifiedAudioBuffer(fallback.downloadUrl);
        }

        let finalBuffer = audioInfo.buf;
        let finalMime = 'audio/mpeg';
        let ext = 'mp3';

        if (isMp4Container(finalBuffer) || String(audioInfo.ct).includes('mp4')) {
            try {
                finalBuffer = await toAudio(finalBuffer, 'mp4');
                finalMime = 'audio/mpeg';
                ext = 'mp3';
            } catch {
                finalMime = 'audio/mp4';
                ext = 'm4a';
            }
        }

        const safeFileName = (title || 'song').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);

        // STEP 4: Send Audio
        await sock.sendMessage(from, {
            audio: finalBuffer,
            mimetype: finalMime,
            ptt: false,
            fileName: `${safeFileName}.${ext}`,
        }, { quoted: fakevCard });

    } catch (err) {
        console.error('🎵 Audio Error:', err);

        if (err.code === 'ECONNABORTED' || String(err.message || '').includes('timeout')) {
            return reply("⏳ Audio server timeout. Please try again in a moment.");
        }

        reply(`❌ Audio download failed: ${err.message || 'Unknown error'}`);
    }
});

module.exports = require('../../utils/adapter').flush();
