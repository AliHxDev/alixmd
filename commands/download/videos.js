const { define } = require('../../utils/adapter');

const config = require('../../utils/adapterSettings');

const axios = require('axios');

const https = require('https');

const yts = require('yt-search');

const ffmpeg = require('fluent-ffmpeg');

const ffmpegPath = require('ffmpeg-static');

const fs = require('fs');

const path = require('path');

const { fakevCard } = require('../../utils/fakeCard');
const { selectBestYouTubeVideo } = require('../../utils/songFastUtils');
const {
    INLINE_VIDEO_LIMIT_BYTES,
    MAX_VIDEO_DOCUMENT_BYTES,
    parseDurationToSeconds,
    getVideoResolveTimeoutMs,
    streamVideoToTempFile,
} = require('../../utils/ytVideoUtils');

const ipv4HttpsAgent = new https.Agent({ family: 4, keepAlive: true });
const ipv4FreshAgent = new https.Agent({ family: 4, keepAlive: false });

ffmpeg.setFfmpegPath(ffmpegPath);

const tempDir = path.join(require('os').tmpdir(), 'cmd_tmp');

if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

const TIOO_YTS_ENDPOINT = 'https://backend1.tioo.eu.org/yts';
const YT_OEMBED_ENDPOINT = 'https://www.youtube.com/oembed';
const STD_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36';

function girlBox(title, rows) {
    const botName = config.botName || 'MR ALI MD';
    const body = rows.map(([emoji, label, value]) =>
        `┃ ${emoji} *${label}:* ${value || ''}`
    ).join('\n');
    return `╭━━━〔 *${title}* 〕━━━┈⊷\n${body}\n┃ 🤖 *Bot:* ${botName}\n╰━━━━━━━━━━━━━━━━━━┈⊷\n\n> ⚡ *Powered by ${botName}*`;
}

function extractYouTubeId(input) {
    const s = String(input || '').trim();
    const match = s.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
    if (match && match[1]) return match[1];
    return null;
}

function formatErrorMessage(err) {
    if (!err) return 'Download failed';
    if (typeof err === 'string' && err.trim()) return err.trim();
    if (err.message && String(err.message).trim()) return String(err.message).trim();
    if (Array.isArray(err.errors) && err.errors.length > 0) {
        const inner = err.errors.map((e) => e?.message || e?.code).filter(Boolean).join('; ');
        if (inner) return inner;
    }
    if (err.cause?.message) return String(err.cause.message).trim();
    if (err.code) return String(err.code);
    return 'Download failed';
}

function isLikelyHtml(buf, contentType) {
    const ct = String(contentType || '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('application/json')) return true;
    if (!Buffer.isBuffer(buf) || buf.length < 16) return true;
    const head = buf.slice(0, 64).toString('utf8').trim().toLowerCase();
    return head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{');
}

function looksLikeVideoBuffer(buf, contentType) {
    if (!Buffer.isBuffer(buf) || buf.length < 4096) return false;
    if (isLikelyHtml(buf, contentType)) return false;
    if (buf.slice(4, 8).toString('ascii') === 'ftyp') return true; // MP4 / MOV
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true; // MKV / WebM
    if (String(contentType || '').toLowerCase().includes('video/')) return true;
    return false;
}

const APIS = {
    directTioo: async (url, type, queryHint = '', options = {}) => {
        try {
            const { resolveTiooYoutube } = require('../../utils/ytFallbackAxios');
            const yt = await resolveTiooYoutube(url, {
                videoOnly: type === 'video',
                queryHint,
                preferDirectFirst: true,
                bypassCache: Boolean(options.bypassCache),
                durationSeconds: options.durationSeconds || 0,
                excludeUrls: options.excludeUrls,
                excludeProviders: options.excludeProviders,
            });
            const dlUrl = type === 'video' ? (yt?.mp4 || yt?.mp3) : (yt?.mp3 || yt?.mp4);
            if (dlUrl) {
                return {
                    success: true,
                    downloadUrl: dlUrl,
                    fallbackUrls: Array.isArray(yt.fallbackUrls) ? yt.fallbackUrls : [],
                    provider: yt.provider || 'direct',
                    title: yt.title || '🌸 Media',
                    quality: yt.quality || (type === 'video' ? '360p' : '128kbps')
                };
            }
            return { success: false };
        } catch (e) {
            return { success: false };
        }
    },
    primary: async (url, type) => {
        try {
            const endpoint = type === 'video' ? 'ytmp4' : 'ytmp3';
            const response = await axios.get(`https://arslan-apis-v2.vercel.app/download/${endpoint}`, {
                params: { url: url },
                httpsAgent: ipv4HttpsAgent,
                timeout: 15000
            });
            const dlUrl = response.data?.result?.download?.url || response.data?.result?.download_url || response.data?.result?.url;
            if (response.data?.status === true && dlUrl) {
                return {
                    success: true,
                    downloadUrl: dlUrl,
                    title: response.data.result.metadata?.title || response.data.result.title || '🌸 Media',
                    quality: response.data.result.metadata?.quality || (type === 'video' ? '360p' : '128kbps')
                };
            }
            return { success: false };
        } catch (e) {
            return { success: false };
        }
    },
    eliteProTech: async (url, type) => {
        try {
            const format = type === 'video' ? 'mp4' : 'mp3';
            const response = await axios.get(`https://eliteprotech-apis.zone.id/ytdown`, {
                params: { url: url, format: format },
                httpsAgent: ipv4HttpsAgent,
                timeout: 15000
            });
            if (response.data?.success && response.data?.downloadURL) {
                return {
                    success: true,
                    downloadUrl: response.data.downloadURL,
                    title: response.data.title || '🌸 Media',
                    quality: type === 'video' ? '720p' : '320kbps'
                };
            }
            return { success: false };
        } catch (e) {
            return { success: false };
        }
    },
    gifted: async (url, type) => {
        try {
            const endpoint = type === 'video' ? 'ytmp4v2' : 'ytmp3v2';
            const response = await axios.get(`https://api.giftedtech.co.ke/api/download/${endpoint}`, {
                params: { apikey: 'gifted', url: url },
                httpsAgent: ipv4HttpsAgent,
                timeout: 15000
            });
            if (response.data?.success && response.data?.result?.download_url) {
                return {
                    success: true,
                    downloadUrl: response.data.result.download_url,
                    title: response.data.result.title || '🌸 Media',
                    quality: response.data.result.quality || (type === 'video' ? '720p' : '320kbps')
                };
            }
            return { success: false };
        } catch (e) {
            return { success: false };
        }
    }
};

async function searchVideo(query) {
    // Race yt-search and Tioo YTS in parallel so slow search never delays video resolution
    const ytsPromise = Promise.race([
        yts(query).then((search) => {
            if (search?.videos?.length) {
                return selectBestYouTubeVideo(query, search.videos, { mode: 'video' }) || search.videos[0];
            }
            throw new Error('empty yts');
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('yts timeout')), 5000)),
    ]);

    const tiooPromise = axios.get(TIOO_YTS_ENDPOINT, {
        params: { q: query },
        httpsAgent: ipv4HttpsAgent,
        timeout: 4500,
    }).then((tiooRes) => {
        if (tiooRes.data?.videos?.length) {
            return selectBestYouTubeVideo(query, tiooRes.data.videos, { mode: 'video' }) || tiooRes.data.videos[0];
        }
        throw new Error('empty tioo yts');
    });

    try {
        const winner = await Promise.any([ytsPromise, tiooPromise]);
        if (winner?.url) return winner;
    } catch {}

    throw new Error("🌸 No results found! 💕");
}

async function resolveVideoCandidates(videoUrl, queryHint = '', options = {}) {
    const durationSeconds = parseDurationToSeconds(options.durationSeconds || 0);
    const raceTimeoutMs = getVideoResolveTimeoutMs(durationSeconds, 12000);

    try {
        const direct = await APIS.directTioo(videoUrl, 'video', queryHint, {
            durationSeconds,
            bypassCache: Boolean(options.bypassCache),
            excludeUrls: options.excludeUrls,
            excludeProviders: options.excludeProviders,
        });
        if (direct?.success && direct?.downloadUrl) {
            return direct;
        }
    } catch {}

    try {
        const raceWin = await Promise.any(
            [APIS.primary, APIS.eliteProTech, APIS.gifted].map((fn) =>
                Promise.race([
                    fn(videoUrl, 'video', queryHint),
                    new Promise((resolve) => setTimeout(() => resolve({ success: false }), raceTimeoutMs)),
                ]).then((res) => {
                    if (res?.success && res?.downloadUrl) return res;
                    throw new Error('empty');
                })
            )
        );
        if (raceWin?.downloadUrl) return raceWin;
    } catch {}

    throw new Error("🌸 All video APIs failed! Please try again. 💕");
}

/**
 * Memory-safe verified video downloader:
 * - In live production (Readable stream), streams straight to a temp .mp4 file on disk (<2 MB RAM even for 1-hour 350MB+ videos!)
 *   and validates video magic bytes on the VERY FIRST chunk with a 35s stall-inactivity timeout.
 * - If a caller/test mock returns a Buffer directly, validates it cleanly in-memory for 100% compatibility.
 */
async function downloadVerifiedVideoMedia(downloadUrl) {
    let lastErr;
    const isYtDownloaderHost = /ytdownloader\.tech/i.test(String(downloadUrl || ''));
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const res = await axios.get(downloadUrl, {
                responseType: 'stream',
                httpsAgent: isYtDownloaderHost || attempt > 1 ? ipv4FreshAgent : ipv4HttpsAgent,
                timeout: attempt === 1 ? 45000 : 60000,
                maxContentLength: Infinity,
                maxBodyLength: Infinity,
                headers: {
                    'User-Agent': STD_UA,
                    Accept: 'video/mp4,video/*,*/*',
                },
                validateStatus: (s) => s >= 200 && s < 400,
            });
            const ct = res.headers?.['content-type'] || '';
            const contentLength = Number(res.headers?.['content-length'] || 0);
            if (contentLength > MAX_VIDEO_DOCUMENT_BYTES) {
                try { res.data?.destroy?.(); } catch {}
                throw new Error('Video file exceeds WhatsApp 1.9 GB upload limit. Please use trim or a shorter link.');
            }

            if (res.data && typeof res.data.pipe === 'function') {
                return await streamVideoToTempFile(res.data, ct, {
                    tempDir,
                    maxBytes: MAX_VIDEO_DOCUMENT_BYTES,
                });
            }

            // Fallback path when axios returns an in-memory Buffer / ArrayBuffer (e.g. unit test mocks)
            const buf = Buffer.isBuffer(res.data) ? res.data : Buffer.from(res.data);
            if (!looksLikeVideoBuffer(buf, ct)) {
                throw new Error('Upstream returned invalid or empty video stream');
            }
            if (buf.length > MAX_VIDEO_DOCUMENT_BYTES) {
                throw new Error('Video file exceeds WhatsApp 1.9 GB upload limit. Please use trim or a shorter link.');
            }
            return {
                buffer: buf,
                filePath: null,
                sizeBytes: buf.length,
                cleanup: () => {},
            };
        } catch (err) {
            lastErr = err;
            const status = err?.response?.status;
            if (
                status === 404 ||
                status === 403 ||
                status === 410 ||
                /invalid or empty video stream|WhatsApp 1\.9 GB/i.test(String(err?.message || ''))
            ) {
                break;
            }
        }
    }
    throw lastErr || new Error('Failed to download video stream');
}

async function fetchVideoMediaWithRetry(videoUrl, initialResult, queryHint = '', options = {}) {
    const triedUrls = new Set();
    const failedProviders = new Set();
    const durationSeconds = parseDurationToSeconds(options.durationSeconds || 0);
    let lastErr = null;

    const tryDownloadCandidate = async (candidate) => {
        if (!candidate?.downloadUrl) return null;
        const candidateUrls = [
            candidate.downloadUrl,
            ...(Array.isArray(candidate.fallbackUrls) ? candidate.fallbackUrls : []),
        ].filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u));

        for (const streamUrl of candidateUrls) {
            if (triedUrls.has(streamUrl)) continue;
            triedUrls.add(streamUrl);
            try {
                const media = await downloadVerifiedVideoMedia(streamUrl);
                return { media, result: { ...candidate, downloadUrl: streamUrl } };
            } catch (err) {
                lastErr = err;
                if (/WhatsApp 1\.9 GB/i.test(String(err?.message || ''))) throw err;
            }
        }
        if (candidate.provider) {
            failedProviders.add(candidate.provider);
        }
        return null;
    };

    const initialHit = await tryDownloadCandidate(initialResult);
    if (initialHit) return initialHit;

    // Fail over across up to 3 alternate independent providers (excluding failed URLs & providers)
    for (let retry = 0; retry < 3; retry++) {
        try {
            const alt = await APIS.directTioo(videoUrl, 'video', queryHint, {
                bypassCache: true,
                durationSeconds,
                excludeUrls: triedUrls,
                excludeProviders: failedProviders,
            });
            if (!alt?.success || !alt?.downloadUrl) break;
            const hit = await tryDownloadCandidate(alt);
            if (hit) return hit;
        } catch (err) {
            if (/WhatsApp 1\.9 GB/i.test(String(err?.message || ''))) throw err;
            lastErr = err;
        }
    }

    const fallbacks = [
        () => APIS.primary(videoUrl, 'video', queryHint),
        () => APIS.eliteProTech(videoUrl, 'video', queryHint),
        () => APIS.gifted(videoUrl, 'video', queryHint),
    ];

    for (const getCandidate of fallbacks) {
        try {
            const candidate = await getCandidate();
            const hit = await tryDownloadCandidate(candidate);
            if (hit) return hit;
        } catch (err) {
            if (/WhatsApp 1\.9 GB/i.test(String(err?.message || ''))) throw err;
            lastErr = err;
        }
    }

    throw lastErr || new Error('Failed to download video stream');
}

function isWaRateLimitError(err) {
    if (!err) return false;
    const code = err?.output?.statusCode ?? err?.statusCode ?? err?.data;
    if (code === 429) return true;
    return /rate[-_\s]?overlimit|too\s+many\s+requests|\b429\b/i.test(String(err?.message || err || ''));
}

async function sendQuotedWithFallback(sock, from, mek, payload) {
    try {
        return await sock.sendMessage(from, payload, { quoted: fakevCard });
    } catch (firstErr) {
        if (isWaRateLimitError(firstErr)) throw firstErr;
        try {
            if (mek?.key) {
                return await sock.sendMessage(from, payload, { quoted: mek });
            }
        } catch (secondErr) {
            if (isWaRateLimitError(secondErr)) throw secondErr;
        }
        return await sock.sendMessage(from, payload);
    }
}

async function trimVideo(inputPath, outputPath, start, duration) {
    return new Promise((resolve, reject) => {
        ffmpeg(inputPath)
            .setStartTime(start)
            .setDuration(duration)
            .output(outputPath)
            .on('end', () => resolve(outputPath))
            .on('error', reject)
            .run();
    });
}

define({
    pattern: "video",
    alias: ["ytv", "video3", "video2", "video4"],
    desc: "🌸 Download YouTube video",
    category: "download",
    react: "🌸",
    filename: __filename
}, async (sock, mek, m, { from, args, reply, text }) => {
    const safeReply = async (payload) => {
        try {
            return await reply(payload);
        } catch (replyErr) {
            console.error('🎬 Video reply fallback error:', formatErrorMessage(replyErr));
            if (sock?.sendMessage && from) {
                const msgObj = typeof payload === 'string' ? { text: payload } : payload;
                return await sock.sendMessage(from, msgObj).catch(() => null);
            }
            return null;
        }
    };

    try {
        const safeArgs = Array.isArray(args) && args.length > 0
            ? args
            : String(text || m?.q || '').trim().split(/\s+/).filter(Boolean);

        if (!safeArgs.length) {
            const botName = config.botName || 'MR ALI MD';
            const helpMsg = [
                `╭━━━〔 🎬 *VIDEO DOWNLOADER* 〕━━━┈⊷`,
                `┃ 📝 *Usage:* .video <name or link>`,
                `┃ 🎬 *Example:* .video pasoori`,
                `┃ 🔗 *By Link:* .video https://youtu.be/xxxxx`,
                `┃ ✂️ *Trim:* .video <link> trim 00:00:10 00:00:30`,
                `╰━━━━━━━━━━━━━━━━━━┈⊷`,
                ``,
                `> ⚡ *Powered by ${botName}*`,
            ].join('\n');
            return await safeReply(helpMsg);
        }

        let query = safeArgs.join(" ");
        let trimStart = null;
        let trimDuration = null;

        // Check for trim command
        if (safeArgs.includes("trim")) {
            const trimIndex = safeArgs.indexOf("trim");
            if (safeArgs.length > trimIndex + 2) {
                trimStart = safeArgs[trimIndex + 1];
                trimDuration = safeArgs[trimIndex + 2];
                query = safeArgs.slice(0, trimIndex).join(" ");
            }
        }

        sock.sendMessage(from, { react: { text: "🌸", key: mek.key } }).catch(() => {});

        // Get video URL and info — run URL metadata lookup in parallel with resolution so nothing stalls!
        let videoUrl, videoTitle, videoThumb, videoDuration, videoViews, videoDurationSeconds = 0;
        let resolvedPromise = null;
        let metaPromise = Promise.resolve();

        if (/youtube\.com|youtu\.be/i.test(query)) {
            const urlMatch = query.match(/https?:\/\/[^\s]+/i);
            videoUrl = urlMatch ? urlMatch[0] : query;
            const videoId = extractYouTubeId(videoUrl);
            if (videoId) {
                videoThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
            }
            resolvedPromise = resolveVideoCandidates(videoUrl, query);
            metaPromise = (async () => {
                if (!videoId) return;
                const [ytsMeta, oeRes] = await Promise.all([
                    Promise.race([
                        yts({ videoId }).catch(() => null),
                        new Promise((r) => setTimeout(() => r(null), 1800)),
                    ]),
                    axios.get(YT_OEMBED_ENDPOINT, {
                        params: { url: `https://www.youtube.com/watch?v=${videoId}`, format: 'json' },
                        httpsAgent: ipv4HttpsAgent,
                        timeout: 2500,
                    }).catch(() => null),
                ]);
                if (ytsMeta) {
                    videoTitle = ytsMeta.title || videoTitle;
                    videoThumb = ytsMeta.thumbnail || videoThumb;
                    videoDuration = ytsMeta.timestamp || videoDuration;
                    videoDurationSeconds = parseDurationToSeconds(ytsMeta.seconds ?? ytsMeta.timestamp);
                    videoViews = ytsMeta.views || videoViews;
                }
                if (oeRes?.data) {
                    videoTitle = videoTitle || oeRes.data.title;
                    videoThumb = videoThumb || oeRes.data.thumbnail_url;
                }
            })();
            await Promise.race([metaPromise, new Promise((r) => setTimeout(r, 250))]);
        } else {
            const searchResult = await searchVideo(query);
            videoUrl = searchResult.url;
            videoTitle = searchResult.title;
            videoThumb = searchResult.thumbnail;
            videoDuration = searchResult.timestamp;
            videoDurationSeconds = parseDurationToSeconds(searchResult.seconds ?? searchResult.timestamp);
            videoViews = searchResult.views;
            resolvedPromise = resolveVideoCandidates(videoUrl, videoTitle || query, {
                durationSeconds: videoDurationSeconds,
            });
        }

        if (!videoTitle) videoTitle = "🌸 Video";

        // ============ FIRE THUMBNAIL NON-BLOCKING SO IT NEVER DELAYS DOWNLOAD ============
        const previewPromise = videoThumb
            ? sendQuotedWithFallback(sock, from, mek, {
                image: { url: videoThumb },
                caption: girlBox('🎬 VIDEO INFO', [
                    ['🎬', 'Title', String(videoTitle).substring(0, 60) + (String(videoTitle).length > 60 ? '...' : '')],
                    ['⏱️', 'Duration', videoDuration || 'Unknown'],
                    ['👁️', 'Views', videoViews || 'N/A'],
                    ['⏳', 'Status', 'Processing...']
                ])
            }).catch(() => {})
            : Promise.resolve();

        const [initialResult] = await Promise.all([
            resolvedPromise.catch(() => null),
            metaPromise,
        ]);
        const effectiveInitial = initialResult || await resolveVideoCandidates(
            videoUrl,
            (videoTitle && videoTitle !== '🌸 Video') ? videoTitle : query,
            { durationSeconds: videoDurationSeconds, bypassCache: true }
        );
        const { media: downloadedMedia, result } = await fetchVideoMediaWithRetry(
            videoUrl,
            effectiveInitial,
            (videoTitle && videoTitle !== '🌸 Video') ? videoTitle : query,
            { durationSeconds: videoDurationSeconds }
        );

        let finalTitle = String(result.title || videoTitle || '🌸 Video');
        await Promise.race([previewPromise, new Promise((r) => setTimeout(r, 350))]);

        try {
            // If trim requested, process directly from temp disk file when available (zero extra RAM!)
            if (trimStart && trimDuration) {
                await sock.sendMessage(from, { react: { text: "✂️", key: mek.key } }).catch(() => {});

                const stamp = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
                const tempInput = downloadedMedia.filePath || path.join(tempDir, `input_${stamp}.mp4`);
                const ownsTempInput = !downloadedMedia.filePath;
                const tempOutput = path.join(tempDir, `output_${stamp}.mp4`);

                try {
                    if (ownsTempInput && downloadedMedia.buffer) {
                        fs.writeFileSync(tempInput, downloadedMedia.buffer);
                    }
                    await trimVideo(tempInput, tempOutput, trimStart, trimDuration);
                    const trimmedStat = fs.statSync(tempOutput);
                    const trimmedSize = trimmedStat.size;

                    const safeFileName = finalTitle.replace(/[^\w\s-]/g, '').trim().substring(0, 50) || 'video';
                    const sizeMb = (trimmedSize / (1024 * 1024)).toFixed(1);
                    const caption = girlBox('✂️ TRIMMED VIDEO', [
                        ['🎬', 'Title', finalTitle.substring(0, 60) + (finalTitle.length > 60 ? '...' : '')],
                        ['✂️', 'Trim', `${trimStart} to ${trimDuration}`],
                        ['🎚️', 'Quality', result.quality || 'HD'],
                        ['⏱️', 'Duration', videoDuration || 'Unknown'],
                        ['📦', 'Size', `${sizeMb} MB`],
                        ['✅', 'Status', trimmedSize > INLINE_VIDEO_LIMIT_BYTES ? 'Sent as Document' : 'Done!']
                    ]);

                    const trimmedSource = ownsTempInput ? fs.readFileSync(tempOutput) : { url: tempOutput };
                    const trimPayload = trimmedSize > INLINE_VIDEO_LIMIT_BYTES
                        ? { document: trimmedSource, mimetype: 'video/mp4', fileName: `${safeFileName}.mp4`, caption }
                        : { video: trimmedSource, mimetype: 'video/mp4', caption };

                    await sendQuotedWithFallback(sock, from, mek, trimPayload);
                } finally {
                    if (ownsTempInput && fs.existsSync(tempInput)) fs.unlinkSync(tempInput);
                    if (fs.existsSync(tempOutput)) fs.unlinkSync(tempOutput);
                }
            } else {
                const safeFileName = finalTitle.replace(/[^\w\s-]/g, '').trim().substring(0, 50) || 'video';
                const totalBytes = downloadedMedia.sizeBytes;
                const sizeMb = (totalBytes / (1024 * 1024)).toFixed(1);
                const sendAsDoc = totalBytes > INLINE_VIDEO_LIMIT_BYTES;
                const caption = girlBox('🎬 VIDEO', [
                    ['🎬', 'Title', finalTitle.substring(0, 60) + (finalTitle.length > 60 ? '...' : '')],
                    ['🎚️', 'Quality', result.quality || '360p'],
                    ['⏱️', 'Duration', videoDuration || 'Unknown'],
                    ['👁️', 'Views', videoViews || 'N/A'],
                    ...(sendAsDoc ? [['📦', 'Size', `${sizeMb} MB`]] : []),
                    ['✅', 'Status', sendAsDoc ? 'Sent as Document (Large File)' : 'Downloaded!']
                ]);

                const mediaSource = downloadedMedia.filePath
                    ? { url: downloadedMedia.filePath }
                    : downloadedMedia.buffer;

                const mediaPayload = sendAsDoc
                    ? { document: mediaSource, mimetype: 'video/mp4', fileName: `${safeFileName}.mp4`, caption }
                    : { video: mediaSource, mimetype: 'video/mp4', caption };

                await sendQuotedWithFallback(sock, from, mek, mediaPayload);
            }
        } finally {
            downloadedMedia?.cleanup?.();
        }

        await sock.sendMessage(from, { react: { text: "💖", key: mek.key } }).catch(() => {});

    } catch (err) {
        console.error('🌸 Video Error:', err);
        const errMsg = formatErrorMessage(err);
        const errorMsg = girlBox('❌ VIDEO ERROR', [
            ['❌', 'Error', errMsg],
            ['🔄', 'Status', 'Please try again']
        ]);
        await safeReply(errorMsg);
        await sock.sendMessage(from, { react: { text: "❌", key: mek.key } }).catch(() => {});
    }
});

define({
    pattern: "videodoc",
    alias: ["vdoc", "docvideo"],
    desc: "🌸 Download video as document file",
    category: "download",
    react: "🌸",
    filename: __filename
}, async (sock, mek, m, { from, args, reply, text }) => {
    const safeReply = async (payload) => {
        try {
            return await reply(payload);
        } catch (replyErr) {
            console.error('📄 Video Doc reply fallback error:', formatErrorMessage(replyErr));
            if (sock?.sendMessage && from) {
                const msgObj = typeof payload === 'string' ? { text: payload } : payload;
                return await sock.sendMessage(from, msgObj).catch(() => null);
            }
            return null;
        }
    };

    try {
        const safeArgs = Array.isArray(args) && args.length > 0
            ? args
            : String(text || m?.q || '').trim().split(/\s+/).filter(Boolean);

        if (!safeArgs.length) {
            return await safeReply(`🌸 Provide song name or link!\nExample: .vdoc Imagine Dragons Believer 💕`);
        }

        let query = safeArgs.join(" ");
        sock.sendMessage(from, { react: { text: "🌸", key: mek.key } }).catch(() => {});

        let videoUrl, videoTitle, videoDurationSeconds = 0;
        if (/youtube\.com|youtu\.be/i.test(query)) {
            const urlMatch = query.match(/https?:\/\/[^\s]+/i);
            videoUrl = urlMatch ? urlMatch[0] : query;
        } else {
            const searchResult = await searchVideo(query);
            videoUrl = searchResult.url;
            videoTitle = searchResult.title;
            videoDurationSeconds = parseDurationToSeconds(searchResult.seconds ?? searchResult.timestamp);
        }

        const initialResult = await resolveVideoCandidates(videoUrl, videoTitle || query, {
            durationSeconds: videoDurationSeconds,
        });
        const { media: downloadedMedia, result } = await fetchVideoMediaWithRetry(
            videoUrl,
            initialResult,
            videoTitle || query,
            { durationSeconds: videoDurationSeconds }
        );

        try {
            const finalTitle = String(result.title || videoTitle || '🌸 video');
            const safeFileName = finalTitle.replace(/[^\w\s-]/g, '').trim().substring(0, 50) || 'video';
            const sizeMb = (downloadedMedia.sizeBytes / (1024 * 1024)).toFixed(1);

            const caption = girlBox('📄 VIDEO DOCUMENT', [
                ['🎬', 'Title', finalTitle.substring(0, 60) + (finalTitle.length > 60 ? '...' : '')],
                ['🎚️', 'Quality', result.quality || '360p'],
                ['📦', 'Size', `${sizeMb} MB`],
                ['✅', 'Status', 'Downloaded!']
            ]);

            const docSource = downloadedMedia.filePath
                ? { url: downloadedMedia.filePath }
                : downloadedMedia.buffer;

            await sendQuotedWithFallback(sock, from, mek, {
                document: docSource,
                mimetype: 'video/mp4',
                fileName: `${safeFileName}.mp4`,
                caption: caption
            });
        } finally {
            downloadedMedia?.cleanup?.();
        }

        await sock.sendMessage(from, { react: { text: "💖", key: mek.key } }).catch(() => {});

    } catch (err) {
        console.error('🌸 Video Doc Error:', err);
        const errMsg = formatErrorMessage(err);
        const errorMsg = girlBox('❌ DOC ERROR', [
            ['❌', 'Error', errMsg],
            ['🔄', 'Status', 'Please try again']
        ]);
        await safeReply(errorMsg);
        await sock.sendMessage(from, { react: { text: "❌", key: mek.key } }).catch(() => {});
    }
});

module.exports = require('../../utils/adapter').flush();
