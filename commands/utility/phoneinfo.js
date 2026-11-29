// commands/phoneinfo.js
const axios = require('axios');

function styleBox(lines) {
    const top = `*╭┉┉┉┉┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*`;
    const bottom = `*╰┉┉┉┉┈┈┈┈┈┈┈┈┈┉┉┉┉᛫᛭*`;
    const body = lines.map(l => `*┇•* ${l}`).join('\n');
    return [top, body, bottom].join('\n');
}

function formatValue(val) {
    if (typeof val === 'string') return val;
    if (Array.isArray(val)) return val.join(' • ');
    if (typeof val === 'object') {
        const entries = Object.entries(val).filter(([k, v]) => v !== null && v !== undefined);
        return entries.map(([k, v]) => `${k}: ${formatValue(v)}`).join(' • ');
    }
    return String(val);
}

async function phoneinfoCommand(sock, from, msg, args) {
    try {
        if (!args || args.length === 0) {
            return await sock.sendMessage(from, {
                text: styleBox([
                    `❌ Please provide a phone model name.`,
                    ``,
                    `💡 Usage: .phoneinfo <phone model>`,
                    `💡 Example: .phoneinfo Infinix Hot 10 Play`,
                    `💡 Example: .phoneinfo iPhone 13 Pro`
                ])
            }, { quoted: msg });
        }

        const query = args.join(' ').trim();
        await sock.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

        const apiUrl = `https://api.yabes-desu.workers.dev/tools/phone-info?query=${encodeURIComponent(query)}`;
        const response = await axios.get(apiUrl, { timeout: 30000 });

        if (!response.data || response.data.success !== true) {
            throw new Error(response.data?.message || 'Phone not found.');
        }

        const data = response.data;
        const phoneName = data.phoneName || 'Unknown';
        const imageUrl = data.imageUrl || null;
        const specs = data.specs || {};
        const prices = data.prices || [];

        // ── Build output lines ──
        const lines = [`📱 ${phoneName}`];

        if (prices.length > 0) {
            const priceStr = prices.map(p => `${p.currency || 'USD'} ${p.price || 'N/A'}`).join(', ');
            lines.push(`💰 Price: ${priceStr}`);
        }

        // ── Key sections to display ──
        const sections = ['Network', 'Display', 'Platform', 'Memory', 'Main Camera', 'Selfie Camera', 'Battery', 'Body', 'Sound', 'Comms', 'Features', 'Misc'];

        for (const section of sections) {
            if (specs[section]) {
                const sec = specs[section];
                // Pick a summary: if it's an object, take top 2-3 key-value pairs
                if (typeof sec === 'object' && !Array.isArray(sec)) {
                    const entries = Object.entries(sec).filter(([k, v]) => v !== null && v !== undefined && v !== '');
                    if (entries.length) {
                        const summary = entries.slice(0, 3).map(([k, v]) => {
                            const val = formatValue(v);
                            return val ? `${k}: ${val}` : null;
                        }).filter(Boolean).join(' • ');
                        if (summary) {
                            lines.push(`📌 ${section}: ${summary}`);
                        }
                    }
                } else {
                    const val = formatValue(sec);
                    if (val) {
                        lines.push(`📌 ${section}: ${val}`);
                    }
                }
            }
        }

        // ── Additional details from Launch ──
        if (specs.Launch) {
            const launch = specs.Launch;
            if (launch.Announced) lines.push(`📅 Announced: ${launch.Announced}`);
            if (launch.Status) lines.push(`📌 Status: ${launch.Status}`);
        }

        const resultText = styleBox(lines);

        if (imageUrl) {
            try {
                const imgRes = await axios.get(imageUrl, { responseType: 'arraybuffer', timeout: 10000 });
                await sock.sendMessage(from, {
                    image: Buffer.from(imgRes.data),
                    caption: resultText
                }, { quoted: msg }).catch(async () => {
                    // Caption may be too long for some clients (many spec
                    // sections combined) — fall back to plain text so the
                    // info still reaches the user instead of silently failing.
                    await sock.sendMessage(from, { text: resultText }, { quoted: msg });
                });
            } catch (e) {
                await sock.sendMessage(from, { text: resultText }, { quoted: msg });
            }
        } else {
            await sock.sendMessage(from, { text: resultText }, { quoted: msg });
        }

        await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});

    } catch (err) {
        console.error('[phoneinfo] Error:', err.message);
        let errorMsg = err.message;
        if (err.code === 'ECONNABORTED') errorMsg = 'Request timed out.';
        else if (err.response?.status === 404) errorMsg = 'Phone not found.';

        await sock.sendMessage(from, {
            text: styleBox([
                `❌ Error: ${errorMsg}`,
                `💡 Please try again with a valid phone model.`
            ])
        }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(phoneinfoCommand, {"name":"phoneinfo","aliases":[],"category":"utility","access":"public","sig":"args"});
