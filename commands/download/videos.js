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

const INLINE_VIDEO_LIMIT_BYTES = 90 * 1024 * 1024;
const MAX_VIDEO_DOCUMENT_BYTES = 1900 * 1024 * 1024;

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
            });
            const dlUrl = type === 'video' ? (yt?.mp4 || yt?.mp3) : (yt?.mp3 || yt?.mp4);
            if (dlUrl) {
                return {
                    success: true,
                    downloadUrl: dlUrl,
                    title: yt.title || '🌸 Media',
                    quality: type === 'video' ? '360p' : '128kbps'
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
    try {
        const search = await Promise.race([
            yts(query).catch(() => null),
            new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
        ]);
        if (search?.videos?.length) {
            return selectBestYouTubeVideo(query, search.videos, { mode: 'video' }) || search.videos[0];
        }
    } catch {}

    try {
        const tiooRes = await axios.get(TIOO_YTS_ENDPOINT, {
            params: { q: query },
            httpsAgent: ipv4HttpsAgent,
            timeout: 4500,
        });
        if (tiooRes.data?.videos?.length) {
            return selectBestYouTubeVideo(query, tiooRes.data.videos, { mode: 'video' }) || tiooRes.data.videos[0];
        }
    } catch {}

    throw new Error("🌸 No results found! 💕");
}

async function resolveVideoCandidates(videoUrl, queryHint = '') {
    try {
        const direct = await APIS.directTioo(videoUrl, 'video', queryHint);
        if (direct?.success && direct?.downloadUrl) {
            return direct;
        }
    } catch {}

    try {
        const raceWin = await Promise.any(
            [APIS.primary, APIS.eliteProTech, APIS.gifted].map((fn) =>
                Promise.race([
                    fn(videoUrl, 'video', queryHint),
                    new Promise((resolve) => setTimeout(() => resolve({ success: false }), 9000)),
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

async function downloadVerifiedVideoBuffer(downloadUrl) {
    let lastErr;
    const isYtDownloaderHost = /ytdownloader\.tech/i.test(String(downloadUrl || ''));
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const res = await axios.get(downloadUrl, {
                responseType: 'arraybuffer',
                httpsAgent: isYtDownloaderHost || attempt > 1 ? ipv4FreshAgent : ipv4HttpsAgent,
                timeout: attempt === 1 ? 180000 : 300000,
                maxContentLength: Infinity,
                maxBodyLength: Infinity,
                headers: {
                    'User-Agent': STD_UA,
                    Accept: 'video/mp4,video/*,*/*',
                },
                validateStatus: (s) => s >= 200 && s < 400,
            });
            const buf = Buffer.from(res.data);
            const ct = res.headers?.['content-type'] || '';
            if (!looksLikeVideoBuffer(buf, ct)) {
                throw new Error('Upstream returned invalid or empty video stream');
            }
            if (buf.length > MAX_VIDEO_DOCUMENT_BYTES) {
                throw new Error('Video file exceeds WhatsApp 1.9 GB upload limit. Please use trim or a shorter link.');
            }
            return buf;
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

async function fetchVideoBufferWithRetry(videoUrl, initialResult, queryHint = '') {
    const triedUrls = new Set();
    let lastErr = null;

    const tryDownload = async (candidate) => {
        if (!candidate?.downloadUrl || triedUrls.has(candidate.downloadUrl)) return null;
        triedUrls.add(candidate.downloadUrl);
        try {
            const buffer = await downloadVerifiedVideoBuffer(candidate.downloadUrl);
            return { buffer, result: candidate };
        } catch (err) {
            lastErr = err;
            if (/WhatsApp 1\.9 GB/i.test(String(err?.message || ''))) throw err;
            return null;
        }
    };

    const initialHit = await tryDownload(initialResult);
    if (initialHit) return initialHit;

    const fallbacks = [
        () => APIS.directTioo(videoUrl, 'video', queryHint, { bypassCache: true }),
        () => APIS.primary(videoUrl, 'video', queryHint),
        () => APIS.eliteProTech(videoUrl, 'video', queryHint),
        () => APIS.gifted(videoUrl, 'video', queryHint),
    ];

    for (const getCandidate of fallbacks) {
        try {
            const candidate = await getCandidate();
            const hit = await tryDownload(candidate);
            if (hit) return hit;
        } catch (err) {
            if (/WhatsApp 1\.9 GB/i.test(String(err?.message || ''))) throw err;
            lastErr = err;
        }
    }

    throw lastErr || new Error('Failed to download video stream');
}

async function sendQuotedWithFallback(sock, from, mek, payload) {
    try {
        return await sock.sendMessage(from, payload, { quoted: fakevCard });
    } catch {
        try {
            if (mek?.key) {
                return await sock.sendMessage(from, payload, { quoted: mek });
            }
        } catch {}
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
        let videoUrl, videoTitle, videoThumb, videoDuration, videoViews;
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
                        new Promise((r) => setTimeout(() => r(null), 1500)),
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
            videoViews = searchResult.views;
            resolvedPromise = resolveVideoCandidates(videoUrl, videoTitle || query);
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

        const [initialResult] = await Promise.all([resolvedPromise, metaPromise]);
        const { buffer: videoBuffer, result } = await fetchVideoBufferWithRetry(
            videoUrl,
            initialResult,
            (videoTitle && videoTitle !== '🌸 Video') ? videoTitle : query
        );

        let finalTitle = String(result.title || videoTitle || '🌸 Video');
        await Promise.race([previewPromise, new Promise((r) => setTimeout(r, 350))]);

        // If trim requested, process verified buffer with ffmpeg
        if (trimStart && trimDuration) {
            await sock.sendMessage(from, { react: { text: "✂️", key: mek.key } }).catch(() => {});

            const stamp = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
            const tempInput = path.join(tempDir, `input_${stamp}.mp4`);
            const tempOutput = path.join(tempDir, `output_${stamp}.mp4`);

            try {
                fs.writeFileSync(tempInput, videoBuffer);
                await trimVideo(tempInput, tempOutput, trimStart, trimDuration);
                const trimmedBuffer = fs.readFileSync(tempOutput);

                const safeFileName = finalTitle.replace(/[^\w\s-]/g, '').trim().substring(0, 50) || 'video';
                const sizeMb = (trimmedBuffer.length / (1024 * 1024)).toFixed(1);
                const caption = girlBox('✂️ TRIMMED VIDEO', [
                    ['🎬', 'Title', finalTitle.substring(0, 60) + (finalTitle.length > 60 ? '...' : '')],
                    ['✂️', 'Trim', `${trimStart} to ${trimDuration}`],
                    ['🎚️', 'Quality', result.quality || 'HD'],
                    ['⏱️', 'Duration', videoDuration || 'Unknown'],
                    ['📦', 'Size', `${sizeMb} MB`],
                    ['✅', 'Status', trimmedBuffer.length > INLINE_VIDEO_LIMIT_BYTES ? 'Sent as Document' : 'Done!']
                ]);

                const trimPayload = trimmedBuffer.length > INLINE_VIDEO_LIMIT_BYTES
                    ? { document: trimmedBuffer, mimetype: 'video/mp4', fileName: `${safeFileName}.mp4`, caption }
                    : { video: trimmedBuffer, mimetype: 'video/mp4', caption };

                await sendQuotedWithFallback(sock, from, mek, trimPayload);
            } finally {
                if (fs.existsSync(tempInput)) fs.unlinkSync(tempInput);
                if (fs.existsSync(tempOutput)) fs.unlinkSync(tempOutput);
            }
        } else {
            const safeFileName = finalTitle.replace(/[^\w\s-]/g, '').trim().substring(0, 50) || 'video';
            const sizeMb = (videoBuffer.length / (1024 * 1024)).toFixed(1);
            const sendAsDoc = videoBuffer.length > INLINE_VIDEO_LIMIT_BYTES;
            const caption = girlBox('🎬 VIDEO', [
                ['🎬', 'Title', finalTitle.substring(0, 60) + (finalTitle.length > 60 ? '...' : '')],
                ['🎚️', 'Quality', result.quality || 'HD'],
                ['⏱️', 'Duration', videoDuration || 'Unknown'],
                ['👁️', 'Views', videoViews || 'N/A'],
                ...(sendAsDoc ? [['📦', 'Size', `${sizeMb} MB`]] : []),
                ['✅', 'Status', sendAsDoc ? 'Sent as Document (Large File)' : 'Downloaded!']
            ]);

            const mediaPayload = sendAsDoc
                ? { document: videoBuffer, mimetype: 'video/mp4', fileName: `${safeFileName}.mp4`, caption }
                : { video: videoBuffer, mimetype: 'video/mp4', caption };

            await sendQuotedWithFallback(sock, from, mek, mediaPayload);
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
        await sock.sendMessage(from, { react: { text: "🌸", key: mek.key } }).catch(() => {});

        let videoUrl, videoTitle;
        if (/youtube\.com|youtu\.be/i.test(query)) {
            const urlMatch = query.match(/https?:\/\/[^\s]+/i);
            videoUrl = urlMatch ? urlMatch[0] : query;
        } else {
            const searchResult = await searchVideo(query);
            videoUrl = searchResult.url;
            videoTitle = searchResult.title;
        }

        const initialResult = await resolveVideoCandidates(videoUrl, videoTitle || query);
        const { buffer: videoBuffer, result } = await fetchVideoBufferWithRetry(
            videoUrl,
            initialResult,
            videoTitle || query
        );

        const finalTitle = String(result.title || videoTitle || '🌸 video');
        const safeFileName = finalTitle.replace(/[^\w\s-]/g, '').trim().substring(0, 50) || 'video';

        const caption = girlBox('📄 VIDEO DOCUMENT', [
            ['🎬', 'Title', finalTitle.substring(0, 60) + (finalTitle.length > 60 ? '...' : '')],
            ['🎚️', 'Quality', result.quality || 'HD'],
            ['✅', 'Status', 'Downloaded!']
        ]);

        await sendQuotedWithFallback(sock, from, mek, {
            document: videoBuffer,
            mimetype: 'video/mp4',
            fileName: `${safeFileName}.mp4`,
            caption: caption
        });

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
