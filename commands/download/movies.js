const { define } = require('../../utils/adapter');
const { sendInteractiveMessage } = require('../../utils/gifted-btns');
const {
    isSameChatJid,
    normalizeBareJid,
    parseIndexedSelection,
    findMp4MoviezSecondPage,
} = require('../../utils/interactiveSelector');
const axios = require("axios");
const cheerio = require("cheerio");
const { URL } = require("url");
const sharp = require("sharp");
const config = require('../../utils/adapterSettings');

const BASE_URL = "https://www.mp4moviez.ad";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const activeChatSessions = new Map();
const activeDownloads = new Set();

function clearChatSession(chatKey) {
    const prev = activeChatSessions.get(chatKey);
    if (!prev) return;
    if (prev.timer) clearTimeout(prev.timer);
    if (prev.ev && prev.handler && typeof prev.ev.off === 'function') {
        try {
            prev.ev.off("messages.upsert", prev.handler);
        } catch {}
    }
    activeChatSessions.delete(chatKey);
}

function setChatSession(sock, chatKey, handler, timeoutMs) {
    clearChatSession(chatKey);
    const ev = sock?.ev;
    if (!ev || typeof ev.on !== 'function') return;
    ev.on("messages.upsert", handler);
    const timer = setTimeout(() => {
        if (activeChatSessions.get(chatKey)?.handler === handler) {
            clearChatSession(chatKey);
        }
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    activeChatSessions.set(chatKey, { ev, handler, timer });
}

async function getThumbnailBuffer(url) {
    if (!url) return null;
    try {
        const { data } = await axios.get(url, {
            responseType: "arraybuffer",
            timeout: 8000,
            headers: { "User-Agent": USER_AGENT }
        });
        return await sharp(data).resize(300, 300).jpeg({ quality: 80 }).toBuffer();
    } catch {
        return null;
    }
}

async function resolveDirectDownloadUrl(dlUrl) {
    try {
        const res = await axios.get(dlUrl, {
            headers: { "User-Agent": USER_AGENT },
            maxRedirects: 6,
            responseType: "stream",
            timeout: 15000,
        });
        const finalUrl = res?.request?.res?.responseUrl || dlUrl;
        const contentType = String(res?.headers?.['content-type'] || '');
        if (res?.data && typeof res.data.destroy === 'function') {
            res.data.destroy();
        }
        return { url: finalUrl, contentType, ok: true };
    } catch (err) {
        return { url: dlUrl, contentType: '', ok: false, error: err?.message || 'Link unreachable' };
    }
}

define({
    pattern: "movie",
    alias: ["mp4moviez", "film", "moviez", "mp4m", "searchmovie", "movies"],
    desc: "🎬 Search and download movies from Mp4Moviez",
    category: "download",
    react: "🎬",
    filename: __filename
}, async (sock, mek, m, { from, reply, text }) => {
    const query = text.trim();
    if (!query) return reply("🔎 *Please provide a movie name!*\n\nExample: .movie Animal");

    const chatKey = normalizeBareJid(from) || from;

    try {
        // ── Reactions ──────────────────────────────────────────
        const reactions = ['⏳', '🔄', '🔍'];
        for (const emoji of reactions) {
            await sock.sendMessage(from, { react: { text: emoji, key: mek.key } }).catch(() => {});
            await new Promise(resolve => setTimeout(resolve, 150));
        }

        // ── 1. SEARCH PHASE ──
        const SEARCH_URL = `${BASE_URL}/search/${encodeURIComponent(query)}.html`;
        const { data } = await axios.get(SEARCH_URL, {
            headers: { "User-Agent": USER_AGENT },
            timeout: 15000,
        });

        const $ = cheerio.load(data);
        const results = [];

        $("body > div").each((i, el) => {
            const aTag = $(el).find("a").first();
            const href = aTag.attr("href");
            const title = aTag.find("div > div:nth-child(2)").text().trim();

            if (href && title) {
                results.push({
                    title: title,
                    link: new URL(href, BASE_URL).href
                });
            }
        });

        if (!results.length) {
            await sock.sendMessage(from, { react: { text: '❌', key: mek.key } }).catch(() => {});
            return reply("❌ No movies found. Please try different keywords.");
        }

        // ── 2. BUILD SEARCH SECTIONS & TEXT LIST (up to 25) ──
        const maxDisplay = Math.min(results.length, 25);
        const sections = [];
        const chunkSize = 10;
        let listText = `🎬 *MP4MOVIEZ SEARCH*\n\n🔎 *Results for:* ${query.toUpperCase()}\n📌 *Found:* ${results.length} movies\n\n`;

        for (let i = 0; i < maxDisplay; i += chunkSize) {
            const chunk = results.slice(i, Math.min(i + chunkSize, maxDisplay));
            sections.push({
                title: `📽️ Movies ${i + 1}-${Math.min(i + chunkSize, maxDisplay)}`,
                rows: chunk.map((movie, idx) => ({
                    title: movie.title.substring(0, 45) + (movie.title.length > 45 ? '...' : ''),
                    description: `🎬 Select movie #${i + idx + 1}`,
                    id: `movie_${i + idx}`
                }))
            });
        }

        for (let i = 0; i < maxDisplay; i++) {
            listText += `*${i + 1}.* ${results[i].title}\n`;
        }

        listText += `\n💡 *Simply reply with the number (1-${maxDisplay}) or tap button to select!*`;

        // ── 3. SEND SEARCH AS INTERACTIVE & TEXT LIST ──
        await sendInteractiveMessage(sock, from, {
            text: listText,
            footer: `🎬 ${results.length} movies found | ${config.botName || 'ALI-MD'}`,
            interactiveButtons: [
                {
                    name: 'single_select',
                    buttonParamsJson: JSON.stringify({
                        title: '📽️ ᴛᴀᴘ ᴛᴏ sᴇʟᴇᴄᴛ ᴍᴏᴠɪ🇪 🎬',
                        sections: sections
                    })
                },
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: '🔄 Search Again',
                        id: `${config.PREFIX || '.'}movie ${query}`
                    })
                },
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: '📜 Menu',
                        id: `${config.PREFIX || '.'}menu`
                    })
                }
            ]
        });

        // ── 4. ROBUST LISTENER FOR MOVIE SELECTION ──
        let isProcessingSelection = false;
        const movieHandler = async (update) => {
            try {
                if (update?.type && update.type !== 'notify') return;
                const messages = Array.isArray(update?.messages) ? update.messages : [];
                if (!messages.length) return;

                let matchedIncoming = null;
                let selectedIndex = null;

                for (const incoming of messages) {
                    if (!incoming?.message) continue;
                    if (!isSameChatJid(incoming.key, from, sock)) continue;

                    const idx = parseIndexedSelection(incoming.message, 'movie_', maxDisplay);
                    if (idx !== null && results[idx]) {
                        matchedIncoming = incoming;
                        selectedIndex = idx;
                        break;
                    }
                }

                if (selectedIndex === null || !matchedIncoming || isProcessingSelection) {
                    return;
                }

                isProcessingSelection = true;
                try {
                    await sock.sendMessage(from, { react: { text: "📑", key: matchedIncoming.key } }).catch(() => {});

                    const selected = results[selectedIndex];
                    await sock.sendMessage(from, {
                        text: `⏳ Fetching download links for *${selected.title}*...`
                    }, { quoted: matchedIncoming }).catch(() => {});

                    // ── 5. GET MOVIE DETAILS ──
                    const { data: html } = await axios.get(selected.link, {
                        headers: { "User-Agent": USER_AGENT },
                        timeout: 15000,
                    });

                    const $$ = cheerio.load(html);
                    const movie = { title: $$("h1").first().text().trim() || selected.title };

                    $$(".jatt, .jatt1").each((i, el) => {
                        const label = $$(el).find("b").text().replace(":", "").trim().toLowerCase();
                        const value = $$(el).find("div").last().text().trim().replace(/\s+/g, " ");

                        if (label.includes("movie name")) movie.movieName = value;
                        if (label.includes("genre")) movie.genre = value;
                        if (label.includes("rating")) movie.rating = value;
                        if (label.includes("release date")) movie.releaseDate = value;
                    });

                    const poster = $$(".posterss").attr("src");
                    movie.poster = poster ? new URL(poster, selected.link).href : null;

                    // ── 6. EXTRACT DOWNLOAD PAGE ──
                    const secondPage = findMp4MoviezSecondPage($$, selected.link);

                    const downloads = [];
                    if (secondPage) {
                        const { data: page2 } = await axios.get(secondPage, {
                            headers: { "User-Agent": USER_AGENT },
                            timeout: 15000,
                        });
                        const $$$ = cheerio.load(page2);

                        $$$(".mast").each((i, el) => {
                            const a = $$$(el).find("a");
                            const href = a.attr("href");
                            if (!href || !href.includes("dl.php")) return;

                            const sizeMatch = $$$(el).text().match(/\[(.*?)\]/);
                            downloads.push({
                                title: a.text().trim(),
                                link: new URL(href, BASE_URL).href,
                                size: sizeMatch ? sizeMatch[1] : "Unknown"
                            });
                        });
                    }

                    if (!downloads.length) {
                        await sock.sendMessage(from, { react: { text: '❌', key: matchedIncoming.key } }).catch(() => {});
                        await sock.sendMessage(from, {
                            text: `❌ No download links found for *${selected.title}* (unavailable on source).\n\n💡 Please pick another movie number (1-${maxDisplay}) or tap *TAP TO SELECT MOVIE* again.`
                        }, { quoted: matchedIncoming });
                        return;
                    }

                    // Move to download stage for this chat
                    clearChatSession(chatKey);

                    // ── 7. BUILD DOWNLOAD SECTIONS & TEXT LIST ──
                    const maxDl = Math.min(downloads.length, 10);
                    const dlSections = [{
                        title: '📥 Dᴏᴡɴʟᴏᴀᴅ Oᴘᴛɪᴏɴs',
                        rows: downloads.slice(0, maxDl).map((d, i) => ({
                            title: `${d.title.substring(0, 40)}${d.title.length > 40 ? '...' : ''}`,
                            description: `📦 Size: ${d.size} | #${i + 1}`,
                            id: `dl_${i}`
                        }))
                    }];

                    let dlListText = `🎬 *${movie.title.toUpperCase()}*\n━━━━━━━━━━━━━━━━━━\n⭐ *Rating:* ${movie.rating || "N/A"}\n🎭 *Genre:* ${movie.genre || "N/A"}\n📅 *Release:* ${movie.releaseDate || "N/A"}\n\n📥 *Select Quality to Download:*\n\n`;
                    for (let i = 0; i < maxDl; i++) {
                        dlListText += `*${i + 1}.* ${downloads[i].title} — [${downloads[i].size}]\n`;
                    }
                    dlListText += `\n💡 *Simply reply with the number (1-${maxDl}) or tap button to download!*`;

                    // ── 8. SEND MOVIE DETAILS & DOWNLOAD LIST ──
                    await sendInteractiveMessage(sock, from, {
                        text: dlListText,
                        footer: `💖 ${downloads.length} qualities available | ${config.botName || 'ALI-MD'}`,
                        interactiveButtons: [
                            {
                                name: 'single_select',
                                buttonParamsJson: JSON.stringify({
                                    title: '📥 Tᴀᴘ ᴛᴏ ᴅᴏᴡɴʟᴏᴀᴅ 🎬',
                                    sections: dlSections
                                })
                            },
                            {
                                name: 'quick_reply',
                                buttonParamsJson: JSON.stringify({
                                    display_text: '🔄 Search Again',
                                    id: `${config.PREFIX || '.'}movie ${query}`
                                })
                            }
                        ]
                    });

                    // ── 9. ROBUST DOWNLOAD HANDLER ──
                    const dlHandler = async (dlUpdate) => {
                        try {
                            if (dlUpdate?.type && dlUpdate.type !== 'notify') return;
                            const dlMessages = Array.isArray(dlUpdate?.messages) ? dlUpdate.messages : [];
                            if (!dlMessages.length) return;

                            let matchedDlIncoming = null;
                            let dlIndex = null;

                            for (const dlIncoming of dlMessages) {
                                if (!dlIncoming?.message) continue;
                                if (!isSameChatJid(dlIncoming.key, from, sock)) continue;

                                const idx = parseIndexedSelection(dlIncoming.message, 'dl_', maxDl);
                                if (idx !== null && downloads[idx]) {
                                    matchedDlIncoming = dlIncoming;
                                    dlIndex = idx;
                                    break;
                                }
                            }

                            if (dlIndex === null || !matchedDlIncoming) {
                                return;
                            }

                            if (activeDownloads.has(chatKey)) {
                                await sock.sendMessage(from, {
                                    text: "⏳ Please wait, another download is active in this chat..."
                                }, { quoted: matchedDlIncoming });
                                return;
                            }

                            clearChatSession(chatKey);
                            activeDownloads.add(chatKey);

                            await sock.sendMessage(from, { react: { text: "📥", key: matchedDlIncoming.key } }).catch(() => {});

                            try {
                                const target = downloads[dlIndex];
                                await sock.sendMessage(from, {
                                    text: `⏳ Downloading & preparing *${movie.title}* (${target.size || 'HD'})...`
                                }, { quoted: matchedDlIncoming }).catch(() => {});

                                const resolved = await resolveDirectDownloadUrl(target.link);
                                const fileUrl = resolved.url || target.link;

                                if (!resolved.ok) {
                                    await sock.sendMessage(from, {
                                        text: `❌ Download link could not be reached (${resolved.error}).\n\n🔗 Direct link: ${target.link}`
                                    }, { quoted: matchedDlIncoming });
                                    await sock.sendMessage(from, { react: { text: "❌", key: matchedDlIncoming.key } }).catch(() => {});
                                    return;
                                }

                                const thumbnail = await getThumbnailBuffer(movie.poster);
                                const safeName = (movie.title || 'movie').replace(/[\\/:*?"<>|]/g, '_');

                                try {
                                    await sock.sendMessage(from, {
                                        document: { url: fileUrl },
                                        mimetype: "video/mp4",
                                        fileName: `${safeName}.mp4`,
                                        ...(thumbnail ? { jpegThumbnail: thumbnail } : {}),
                                        caption: `✅ *${movie.title || 'Movie'}*\n📦 Size: ${target.size || 'Unknown'}\n\n💖 Powered by ${config.botName || 'ALI-MD'}`,
                                        contextInfo: {
                                            mentionedJid: [m.sender],
                                            forwardingScore: 999,
                                            isForwarded: true
                                        }
                                    }, { quoted: matchedDlIncoming });

                                    await sock.sendMessage(from, { react: { text: "✅", key: matchedDlIncoming.key } }).catch(() => {});
                                } catch (sendErr) {
                                    console.error('🌸 Document Upload Error:', sendErr);
                                    await sock.sendMessage(from, {
                                        text: `⚠️ Could not upload movie directly to WhatsApp (${sendErr.message}).\n\n🔗 *Direct Download Link (${target.size || 'MP4'}):*\n${fileUrl}`
                                    }, { quoted: matchedDlIncoming });
                                    await sock.sendMessage(from, { react: { text: "⚠️", key: matchedDlIncoming.key } }).catch(() => {});
                                }
                            } catch (e) {
                                console.error('🌸 Download Error:', e);
                                await sock.sendMessage(from, {
                                    text: `❌ Download failed. Please try again.\n\nError: ${e.message}`
                                }, { quoted: matchedDlIncoming });
                            } finally {
                                activeDownloads.delete(chatKey);
                            }
                        } catch (e) {
                            console.error('[Movies] DL Handler Error:', e);
                        }
                    };

                    setChatSession(sock, chatKey, dlHandler, 600000);
                } catch (selErr) {
                    console.error('[Movies] Movie Selection Fetch Error:', selErr);
                    await sock.sendMessage(from, {
                        text: `❌ Failed to load movie details: ${selErr.message}\n\n💡 You can pick another movie number (1-${maxDisplay}).`
                    }, { quoted: matchedIncoming }).catch(() => {});
                } finally {
                    isProcessingSelection = false;
                }
            } catch (e) {
                console.error('[Movies] Movie Handler Error:', e);
            }
        };

        setChatSession(sock, chatKey, movieHandler, 300000);

        // ── Final Reaction ──
        await sock.sendMessage(from, { react: { text: "💖", key: mek.key } }).catch(() => {});

    } catch (err) {
        console.error('🌸 MP4Moviez Error:', err);
        await sock.sendMessage(from, { react: { text: "❌", key: mek.key } }).catch(() => {});
        reply(`❌ Error processing movie search.\n\n${err.message}`);
    }
});

module.exports = require('../../utils/adapter').flush();
