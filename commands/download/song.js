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
    resolveDavidYoutubeAudio,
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

// Short 4-minute LRU cache so signed CDN links never go stale and return 404
const SONG_CACHE_TTL_MS = 4 * 60 * 1000;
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
        let currentProvider = cached?.provider || '';

        const isUrl = /^https?:\/\/(www\.|music\.)?(youtube\.com|youtu\.be)/i.test(queryText);

        if (!directAudioUrl) {
            if (isUrl) {
                videoUrl = queryText;
                const [resolvedYt, oeRes, ytsRes] = await Promise.all([
                    resolveTiooYoutube(videoUrl, { videoOnly: false }).catch(() => null),
                    axios.get(YT_OEMBED, { params: { url: videoUrl, format: 'json' }, httpsAgent: ipv4HttpsAgent, timeout: 3000 }).catch(() => null),
                    raceWithTimeout(yts(videoUrl).catch(() => null), 1800),
                ]);
                if (resolvedYt?.mp3) {
                    directAudioUrl = resolvedYt.mp3;
                    currentProvider = resolvedYt.provider || '';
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
                // YOUTUBE-FIRST ACCURATE SONG SEARCH:
                // Always pick the exact requested song from YouTube first (prevents wrong JioSaavn karaoke/sequel hijacks!)
                let vid = null;
                try {
                    const search = await raceWithTimeout(yts(queryText).catch(() => null), 5000);
                    if (search?.videos?.length) {
                        vid = selectBestYouTubeVideo(queryText, search.videos, { mode: 'song' }) || search.videos[0];
                    }
                } catch {}

                if (!vid) {
                    try {
                        const tiooSearch = await axios.get(TIOO_YTS, { params: { q: queryText }, httpsAgent: ipv4HttpsAgent, timeout: 4500 });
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
                    currentProvider = direct.source || 'saavn';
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

        // STEP 2: Resolve Audio Stream URL across multiple independent YouTube MP3 servers
        if (!directAudioUrl && videoUrl) {
            try {
                const resolvedYt = await resolveTiooYoutube(videoUrl, {
                    videoOnly: false,
                    queryHint: safeTitle !== '🎵 Audio' ? safeTitle : queryText,
                }).catch(() => null);
                if (resolvedYt?.mp3 || resolvedYt?.mp4) {
                    directAudioUrl = resolvedYt.mp3 || resolvedYt.mp4;
                    currentProvider = resolvedYt.provider || '';
                    if (title === '🎵 Audio' && resolvedYt.title) title = String(resolvedYt.title);
                }
            } catch {}
        }

        if (!directAudioUrl) {
            const fallback = await searchFallbackDirectAudio(title && title !== '🎵 Audio' ? title : queryText);
            if (fallback) {
                directAudioUrl = fallback.downloadUrl;
                currentProvider = fallback.source || 'saavn';
                if (title === '🎵 Audio') title = String(fallback.title || queryText);
            }
        }

        if (!directAudioUrl) {
            throw new Error('Could not retrieve download link. Please try again!');
        }

        // STEP 3: Download verified audio buffer with multi-CDN 404 failover (tracks both failed URLs & failed providers!)
        let audioInfo = null;
        const failedUrls = new Set();
        const failedProviders = new Set();
        let lastDlErr = null;
        const hintForFallback = title && title !== '🎵 Audio' ? title : queryText;

        const tryFetchUrl = async (candidateUrl, providerName = '') => {
            if (!candidateUrl || failedUrls.has(candidateUrl)) return null;
            try {
                const downloaded = await downloadVerifiedAudioBuffer(candidateUrl);
                directAudioUrl = candidateUrl;
                if (providerName) currentProvider = providerName;
                return downloaded;
            } catch (err) {
                failedUrls.add(candidateUrl);
                if (providerName) failedProviders.add(providerName);
                lastDlErr = err;
                return null;
            }
        };

        audioInfo = await tryFetchUrl(directAudioUrl, currentProvider);
        if (!audioInfo) {
            resolvedSongCache.delete(cacheKey);
            if (videoUrl) invalidateCachedYtResolution(videoUrl, false);

            // Failover across up to 4 independent YouTube audio providers (savetube / 123tokyo / ytsdownloader / ytdownloader / backups)
            for (let retryPass = 0; retryPass < 4 && !audioInfo && videoUrl; retryPass++) {
                const altYt = await resolveTiooYoutube(videoUrl, {
                    videoOnly: false,
                    bypassCache: true,
                    excludeUrls: failedUrls,
                    excludeProviders: failedProviders,
                    queryHint: hintForFallback,
                }).catch(() => null);
                const altStream = altYt?.mp3 || altYt?.mp4 || '';
                if (altStream) {
                    audioInfo = await tryFetchUrl(altStream, altYt?.provider || '');
                    if (audioInfo) break;
                } else {
                    break;
                }
            }

            // Direct targeted tries for any remaining un-tried live YouTube servers
            if (!audioInfo && videoUrl) {
                const remainingDirect = [];
                if (!failedProviders.has('david-ytmp3')) {
                    remainingDirect.push(resolveDavidYoutubeAudio(videoUrl, null, hintForFallback));
                }
                if (!failedProviders.has('arslan-ytmp3')) {
                    remainingDirect.push(resolveArslanYoutubeAudio(videoUrl, null, hintForFallback));
                }
                if (!failedProviders.has('ytdownloader-direct')) {
                    remainingDirect.push(resolveDirectYtDownloaderVideo(videoUrl, null, hintForFallback));
                }
                if (remainingDirect.length > 0) {
                    const extraDirect = await Promise.allSettled(remainingDirect);
                    for (const r of extraDirect) {
                        if (r.status === 'fulfilled' && r.value?.mp3) {
                            audioInfo = await tryFetchUrl(r.value.mp3, r.value.provider || '');
                            if (audioInfo) break;
                        }
                    }
                }
            }

            if (!audioInfo) {
                const fallback = await searchFallbackDirectAudio(hintForFallback);
                if (fallback?.downloadUrl) {
                    audioInfo = await tryFetchUrl(fallback.downloadUrl, fallback.source || 'saavn');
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

        // Cache successful resolution for repeat lookups
        setCachedSong(cacheKey, {
            videoUrl,
            title,
            artist,
            duration,
            thumbnail,
            views,
            directAudioUrl,
            provider: currentProvider,
        });

        // STEP 3.5: Zero-FFmpeg native delivery for real MP3 and OGG/Opus;
        // transcode all MP4/M4A (including fragmented iso5/dash), AAC, WebM, and WAV to standard MP3 (audio/mpeg).
        let finalBuffer = audioInfo.buf;
        const detected = detectNativeWhatsAppAudio(finalBuffer, audioInfo.ct, audioInfo.url);
        let finalMime = detected.mimetype || 'audio/mpeg';
        let ext = detected.ext || 'mp3';

        if (detected.needsTranscode) {
            finalBuffer = await toAudio(finalBuffer, detected.inputExt || 'mp4');
            if (!finalBuffer || finalBuffer.length === 0) {
                throw new Error('Audio transcoding produced an empty MP3 buffer');
            }
            finalMime = 'audio/mpeg';
            ext = 'mp3';
        }

        const safeFileName = String(title || 'song').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);

        // Wait up to 350ms max for thumbnail card so card never delays audio delivery
        await raceWithTimeout(cardPromise, 350);

        // STEP 4: Send Audio quoted cleanly to the command message so recipient clients decode & play reliably
        const audioPayload = {
            audio: finalBuffer,
            mimetype: finalMime,
            ptt: false,
            fileName: `${safeFileName}.${ext}`,
        };
        const isWaRateLimit = (e) => {
            const code = e?.output?.statusCode ?? e?.statusCode ?? e?.data;
            if (code === 429) return true;
            return /rate[-_\s]?overlimit|too\s+many\s+requests|\b429\b/i.test(String(e?.message || e || ''));
        };
        try {
            await sock.sendMessage(from, audioPayload, mek?.key ? { quoted: mek } : undefined);
        } catch (sendErr) {
            if (isWaRateLimit(sendErr) || !mek?.key) {
                throw sendErr;
            }
            await sock.sendMessage(from, audioPayload);
        }

    } catch (err) {
        console.error('🎵 Audio Error:', err);
        const errMsg = String(err?.message || err || 'Unknown error');

        if (
            err?.output?.statusCode === 429 ||
            err?.statusCode === 429 ||
            /rate[-_\s]?overlimit|too\s+many\s+requests|\b429\b/i.test(errMsg)
        ) {
            return await safeReply("⏳ WhatsApp temporarily throttled media delivery. Please try again in a few seconds.");
        }

        if (err?.code === 'ECONNABORTED' || errMsg.toLowerCase().includes('timeout')) {
            return await safeReply("⏳ Audio server timeout. Please try again in a moment.");
        }

        await safeReply(`❌ Audio download failed: ${errMsg}`);
    }
});

module.exports = require('../../utils/adapter').flush();
