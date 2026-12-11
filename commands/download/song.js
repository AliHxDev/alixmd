const { define } = require('../../utils/adapter');
const axios = require('axios');
const https = require('https');
const yts = require('yt-search');
const { toAudio } = require('../../utils/converter');
const config = require('../../utils/adapterSettings');
const { fakevCard } = require('../../utils/fakeCard');
const {
    cleanSongQuery,
    selectBestSaavnSong,
    selectBestYouTubeVideo,
    selectBestAudiusTrack,
    isLikelyHtmlBuffer,
    detectNativeWhatsAppAudio,
} = require('../../utils/songFastUtils');
const {
    resolveTiooYoutube,
    invalidateCachedYtResolution,
    resolveSaavnAudio,
    resolveArslanYoutubeAudio,
    resolveDirectYtDownloaderVideo,
} = require('../../utils/ytFallbackAxios');

const ipv4HttpsAgent = new https.Agent({ family: 4, keepAlive: true });
const ipv4FreshAgent = new https.Agent({ family: 4, keepAlive: false });
const BASE = 'https://apis.davidcyriltech.my.id';
const TIOO_YTS = 'https://backend1.tioo.eu.org/yts';
const SAAVN_SEARCH = 'https://saavn.sumit.co/api/search/songs';
const AUDIUS_SEARCH = 'https://discoveryprovider.audius.co/v1/tracks/search';
const YT_OEMBED = 'https://www.youtube.com/oembed';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36';

// Lightweight 15-minute LRU cache for resolved song metadata + direct CDN URLs
const SONG_CACHE_TTL_MS = 15 * 60 * 1000;
const SONG_CACHE_MAX = 60;
const resolvedSongCache = new Map();

function getCachedSong(key) {
    const entry = resolvedSongCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.cachedAt > SONG_CACHE_TTL_MS) {
        resolvedSongCache.delete(key);
        return null;
    }
    // Refresh LRU order
    resolvedSongCache.delete(key);
    resolvedSongCache.set(key, entry);
    return entry.value;
}

function setCachedSong(key, value) {
    if (!key || !value?.directAudioUrl) return;
    if (resolvedSongCache.size >= SONG_CACHE_MAX) {
        const oldest = resolvedSongCache.keys().next().value;
        if (oldest) resolvedSongCache.delete(oldest);
    }
    resolvedSongCache.set(key, { cachedAt: Date.now(), value });
}

function raceWithTimeout(promise, ms) {
    return Promise.race([
        promise,
        new Promise((resolve) => setTimeout(() => resolve(null), ms)),
    ]);
}

async function searchSaavnDirect(query, options = {}) {
    const q = cleanSongQuery(query);
    if (!q) return null;
    try {
        const official = await resolveSaavnAudio(q, options);
        if (official?.mp3) {
            return {
                title: official.title || q,
                artist: official.author || 'Unknown Artist',
                duration: official.duration || '',
                thumbnail: official.thumbnail || null,
                views: 'HD Audio',
                downloadUrl: official.mp3,
                source: 'saavn',
                isStrongMatch: Boolean(official.isStrongMatch),
            };
        }
    } catch {}
    return null;
}

async function searchAudiusDirect(query) {
    const q = cleanSongQuery(query);
    if (!q) return null;
    try {
        const r = await axios.get(AUDIUS_SEARCH, {
            params: { query: q, limit: 8 },
            httpsAgent: ipv4HttpsAgent,
            timeout: 5500,
            headers: { 'User-Agent': USER_AGENT },
        });
        const list = r.data?.data;
        const picked = selectBestAudiusTrack(q, list, { requireStrongMatch: true });
        const track = picked?.track || null;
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

async function searchFallbackDirectAudio(query) {
    const q = cleanSongQuery(query);
    if (!q) return null;

    // Fire JioSaavn and Audius in parallel with strict matching so wrong songs are never returned
    const [saavn, audius] = await Promise.all([
        searchSaavnDirect(q, { requireStrongMatch: true }),
        searchAudiusDirect(q),
    ]);
    return saavn || audius || null;
}

async function downloadVerifiedAudioBuffer(url) {
    let lastErr;
    const isYtDownloaderHost = /ytdownloader\.tech/i.test(String(url || ''));
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const res = await axios.get(url, {
                responseType: 'arraybuffer',
                httpsAgent: isYtDownloaderHost || attempt > 1 ? ipv4FreshAgent : ipv4HttpsAgent,
                timeout: attempt === 1 ? 15000 : 20000,
                maxContentLength: Infinity,
                maxBodyLength: Infinity,
                headers: { 'User-Agent': USER_AGENT },
                validateStatus: (s) => s >= 200 && s < 400,
            });
            const buf = Buffer.from(res.data);
            const ct = res.headers?.['content-type'] || '';
            if (buf.length < 4096 || isLikelyHtmlBuffer(buf, ct)) {
                throw new Error('Upstream returned invalid or empty audio stream');
            }
            return { buf, ct, url };
        } catch (err) {
            lastErr = err;
            const status = err?.response?.status;
            if (
                status === 404 ||
                status === 410 ||
                status === 403 ||
                /invalid or empty audio stream/i.test(String(err?.message || ''))
            ) {
                break;
            }
        }
    }
    throw lastErr || new Error('Failed to download audio stream');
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
    const queryText = String(text || m?.q || '').trim();
    const safeReply = async (payload) => {
        try {
            return await reply(payload);
        } catch (replyErr) {
            console.error('🎵 Audio reply fallback error:', replyErr?.message || replyErr);
            if (sock?.sendMessage && from) {
                const msgObj = typeof payload === 'string' ? { text: payload } : payload;
                return await sock.sendMessage(from, msgObj).catch(() => null);
            }
            return null;
        }
    };

    try {
        if (!queryText) {
            return await safeReply("🎵 Example:\n.song pasoori\n.song https://youtu.be/xxx");
        }

        const botName = config.botName || 'ALI-MD BOT';
        const cacheKey = queryText.toLowerCase();
        const cached = getCachedSong(cacheKey);

        let videoUrl = cached?.videoUrl || '';
        let title = cached?.title || '';
        let artist = cached?.artist || 'Unknown Artist';
        let duration = cached?.duration || '';
        let thumbnail = cached?.thumbnail || '';
        let views = cached?.views || '';
        let directAudioUrl = cached?.directAudioUrl || '';

        const isUrl = /^https?:\/\/(www\.|music\.)?(youtube\.com|youtu\.be)/i.test(queryText);

        if (!directAudioUrl) {
            if (isUrl) {
                videoUrl = queryText;
                // Race unified fast YT audio resolver (direct M4A + strong JioSaavn + tioo) alongside oEmbed + yts metadata
                const { resolveTiooYoutube } = require('../../utils/ytFallbackAxios');
                const [resolvedYt, oeRes, ytsRes] = await Promise.all([
                    resolveTiooYoutube(videoUrl, { videoOnly: false }).catch(() => null),
                    axios.get(YT_OEMBED, { params: { url: videoUrl, format: 'json' }, httpsAgent: ipv4HttpsAgent, timeout: 3000 }).catch(() => null),
                    raceWithTimeout(yts(videoUrl).catch(() => null), 1500),
                ]);
                if (resolvedYt?.mp3) {
                    directAudioUrl = resolvedYt.mp3;
                    if (resolvedYt.title) title = String(resolvedYt.title).trim();
                    if (resolvedYt.author && resolvedYt.author !== 'Unknown') artist = resolvedYt.author;
                    if (resolvedYt.thumbnail) thumbnail = resolvedYt.thumbnail;
                    if (resolvedYt.duration) duration = resolvedYt.duration;
                    if (resolvedYt.views) views = resolvedYt.views;
                }
                const vid = ytsRes?.videos?.[0];
                if (vid) {
                    if (!title) title = String(vid.title || '').trim();
                    if (artist === 'Unknown Artist' && vid.author?.name) artist = vid.author.name;
                    duration = vid.timestamp || duration;
                    thumbnail = vid.thumbnail || thumbnail;
                    views = vid.views || views;
                }
                if (oeRes?.data) {
                    if (!title) title = String(oeRes.data.title || '').trim();
                    if (artist === 'Unknown Artist' && oeRes.data.author_name) artist = oeRes.data.author_name;
                    if (!thumbnail && oeRes.data.thumbnail_url) thumbnail = oeRes.data.thumbnail_url;
                }
                if (!title) title = '🎵 Audio';
            } else {
                // ULTRA-FAST SPECULATIVE RACE:
                // Start official JioSaavn match AND YouTube search -> direct M4A resolver IN PARALLEL!
                // Whichever finishes first with a verified stream URL wins immediately without waiting sequentially!
                const saavnStrongPromise = searchSaavnDirect(queryText, { requireStrongMatch: true })
                    .then((res) => (res?.downloadUrl ? { kind: 'saavn', res } : null))
                    .catch(() => null);

                const ytSpeculativePromise = raceWithTimeout(yts(queryText).catch(() => null), 4000)
                    .then(async (search) => {
                        const vid = selectBestYouTubeVideo(queryText, search?.videos, { mode: 'song' }) || search?.videos?.[0] || null;
                        if (!vid?.url) return null;
                        const resolved = await Promise.any([
                            resolveDirectYtDownloaderVideo(vid.url, vid, vid.title).then((r) => {
                                if (!r?.mp3) throw new Error('no direct mp3');
                                return r;
                            }),
                            resolveArslanYoutubeAudio(vid.url, vid, vid.title).then((r) => {
                                if (!r?.mp3) throw new Error('no arslan mp3');
                                return r;
                            }),
                        ]).catch(() => null);
                        if (resolved?.mp3) {
                            return { kind: 'yt', vid, resolved };
                        }
                        return { kind: 'yt_meta_only', vid, resolved: null };
                    })
                    .catch(() => null);

                const winner = await Promise.any([
                    saavnStrongPromise.then((w) => {
                        if (!w?.res?.downloadUrl) throw new Error('saavn miss');
                        return w;
                    }),
                    ytSpeculativePromise.then((w) => {
                        if (!w?.resolved?.mp3) throw new Error('yt direct miss');
                        return w;
                    }),
                ]).catch(() => null);

                if (winner?.kind === 'saavn') {
                    const fastSaavn = winner.res;
                    title = String(fastSaavn.title || queryText || '🎵 Audio');
                    artist = fastSaavn.artist || artist;
                    duration = fastSaavn.duration || '';
                    thumbnail = fastSaavn.thumbnail || '';
                    views = 'HD Audio';
                    directAudioUrl = fastSaavn.downloadUrl;
                } else if (winner?.kind === 'yt') {
                    const { vid, resolved } = winner;
                    videoUrl = String(vid.url);
                    title = String(resolved.title || vid.title || queryText || '🎵 Audio');
                    artist = resolved.author !== 'Unknown' ? resolved.author : (vid.author?.name || artist);
                    duration = vid.timestamp || '';
                    thumbnail = vid.thumbnail || resolved.thumbnail || '';
                    views = vid.views || '';
                    directAudioUrl = resolved.mp3;
                } else {
                    const ytMeta = await ytSpeculativePromise;
                    let vid = ytMeta?.vid || null;

                    if (!vid) {
                        try {
                            const tiooSearch = await axios.get(TIOO_YTS, { params: { q: queryText }, httpsAgent: ipv4HttpsAgent, timeout: 4000 });
                            if (tiooSearch.data?.videos?.length) {
                                vid = selectBestYouTubeVideo(queryText, tiooSearch.data.videos, { mode: 'song' }) || tiooSearch.data.videos[0];
                            }
                        } catch {}
                    }

                    if (vid && vid.url) {
                        videoUrl = String(vid.url);
                        title = String(vid.title || queryText || '🎵 Audio');
                        artist = vid.author?.name || artist;
                        duration = vid.timestamp || '';
                        thumbnail = vid.thumbnail || '';
                        views = vid.views || '';
                    } else {
                        const direct = await searchFallbackDirectAudio(queryText);
                        if (!direct) {
                            return await safeReply("❌ No audio found. Please try another song name!");
                        }
                        title = String(direct.title || queryText || '🎵 Audio');
                        artist = direct.artist || artist;
                        duration = direct.duration || '';
                        thumbnail = direct.thumbnail || '';
                        directAudioUrl = direct.downloadUrl;
                    }
                }
            }
        }

        const safeTitle = String(title || queryText || '🎵 Audio');

        // STEP 1: Fire Thumbnail Card CONCURRENTLY so WhatsApp image upload NEVER blocks audio download!
        const caption = `╭────────────────────◇
│ 🎵 *${botName}*
│ ✿━━━━━━━━━━━━━━━✿
│ ♡⪼ 🎵 ${safeTitle.slice(0, 42)}${safeTitle.length > 42 ? '...' : ''}
│ ♡⪼ 🎤 ${artist}
│ ♡⪼ ⏱️ ${duration || 'Unknown'}
│ ♡⪼ 👁️ ${views || 'HD Audio'}
│ ♡⪼ 📥 Downloading Audio...
╰────────────────────○`;

        const cardPromise = sock.sendMessage(from, {
            image: { url: thumbnail || 'https://files.catbox.moe/6a48t4.png' },
            caption
        }, { quoted: fakevCard }).catch(() => {});

        // STEP 2: Resolve Audio Stream URL (if not already resolved on speculative fast path)
        if (!directAudioUrl && videoUrl) {
            try {
                const { resolveTiooYoutube } = require('../../utils/ytFallbackAxios');
                const resolvedYt = await resolveTiooYoutube(videoUrl, {
                    videoOnly: false,
                    queryHint: safeTitle !== '🎵 Audio' ? safeTitle : queryText,
                }).catch(() => null);
                if (resolvedYt?.mp3) {
                    directAudioUrl = resolvedYt.mp3;
                    if (title === '🎵 Audio' && resolvedYt.title) title = String(resolvedYt.title);
                }
            } catch {}
        }

        if (!directAudioUrl) {
            const fallback = await searchFallbackDirectAudio(title && title !== '🎵 Audio' ? title : queryText);
            if (fallback) {
                directAudioUrl = fallback.downloadUrl;
                if (title === '🎵 Audio') title = String(fallback.title || queryText);
            }
        }

        if (!directAudioUrl) {
            throw new Error('Could not retrieve download link. Please try again!');
        }

        // STEP 3: Download verified audio buffer (with multi-source 404/stream fallback & cache invalidation)
        let audioInfo = null;
        const failedUrls = new Set();
        let lastDlErr = null;
        const hintForFallback = title && title !== '🎵 Audio' ? title : queryText;

        const tryFetchUrl = async (candidateUrl) => {
            if (!candidateUrl || failedUrls.has(candidateUrl)) return null;
            try {
                const downloaded = await downloadVerifiedAudioBuffer(candidateUrl);
                directAudioUrl = candidateUrl;
                return downloaded;
            } catch (err) {
                failedUrls.add(candidateUrl);
                lastDlErr = err;
                return null;
            }
        };

        audioInfo = await tryFetchUrl(directAudioUrl);
        if (!audioInfo) {
            resolvedSongCache.delete(cacheKey);
            if (videoUrl) invalidateCachedYtResolution(videoUrl, false);

            // Try up to 2 fresh bypass-cache re-resolutions (avoiding previously 404'd URLs)
            for (let retryPass = 0; retryPass < 2 && !audioInfo && videoUrl; retryPass++) {
                const altYt = await resolveTiooYoutube(videoUrl, {
                    videoOnly: false,
                    bypassCache: true,
                    excludeUrls: failedUrls,
                    queryHint: hintForFallback,
                }).catch(() => null);
                const altStream = altYt?.mp3 || altYt?.mp4 || '';
                if (altStream) {
                    audioInfo = await tryFetchUrl(altStream);
                    if (audioInfo) break;
                }
            }

            if (!audioInfo && videoUrl) {
                const extraDirect = await Promise.allSettled([
                    resolveDirectYtDownloaderVideo(videoUrl, null, hintForFallback),
                    resolveArslanYoutubeAudio(videoUrl, null, hintForFallback),
                ]);
                for (const r of extraDirect) {
                    if (r.status === 'fulfilled' && r.value?.mp3) {
                        audioInfo = await tryFetchUrl(r.value.mp3);
                        if (audioInfo) break;
                    }
                }
            }

            if (!audioInfo) {
                const fallback = await searchFallbackDirectAudio(hintForFallback);
                if (fallback?.downloadUrl) {
                    audioInfo = await tryFetchUrl(fallback.downloadUrl);
                }
            }

            if (!audioInfo) {
                const status = lastDlErr?.response?.status;
                if (status === 404 || status === 410) {
                    throw new Error('Audio stream expired or unavailable (404) across download servers. Please try again!');
                }
                throw lastDlErr || new Error('Could not download audio from any server');
            }
        }

        // Cache successful resolution for instant repeat lookups
        setCachedSong(cacheKey, {
            videoUrl,
            title,
            artist,
            duration,
            thumbnail,
            views,
            directAudioUrl,
        });

        // STEP 3.5: Zero-FFmpeg native WhatsApp delivery for MP3, AAC-LC MP4/M4A, and OGG!
        // Only invoke FFmpeg when container/codec is unsupported (e.g. WebM or video-only MP4).
        let finalBuffer = audioInfo.buf;
        const detected = detectNativeWhatsAppAudio(finalBuffer, audioInfo.ct, audioInfo.url);
        let finalMime = detected.mimetype || 'audio/mpeg';
        let ext = detected.ext || 'mp3';

        if (detected.needsTranscode) {
            try {
                finalBuffer = await toAudio(finalBuffer, detected.inputExt || 'mp4');
                finalMime = 'audio/mpeg';
                ext = 'mp3';
            } catch {
                finalMime = 'audio/mp4';
                ext = 'm4a';
            }
        }

        const safeFileName = String(title || 'song').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);

        // Wait up to 350ms max for thumbnail card so card never delays audio delivery
        await raceWithTimeout(cardPromise, 350);

        // STEP 4: Send Audio (retry without fakevCard quote if quoted payload fails)
        const audioPayload = {
            audio: finalBuffer,
            mimetype: finalMime,
            ptt: false,
            fileName: `${safeFileName}.${ext}`,
        };
        try {
            await sock.sendMessage(from, audioPayload, { quoted: fakevCard });
        } catch {
            await sock.sendMessage(from, audioPayload, mek?.key ? { quoted: mek } : undefined);
        }

    } catch (err) {
        console.error('🎵 Audio Error:', err);
        const errMsg = String(err?.message || err || 'Unknown error');

        if (err?.code === 'ECONNABORTED' || errMsg.toLowerCase().includes('timeout')) {
            return await safeReply("⏳ Audio server timeout. Please try again in a moment.");
        }

        await safeReply(`❌ Audio download failed: ${errMsg}`);
    }
});

module.exports = require('../../utils/adapter').flush();
