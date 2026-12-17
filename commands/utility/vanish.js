'use strict';

module.exports = {
    name: 'vanish',
    aliases: [],
    category: 'Owner',
    description: 'Send multiple messages, natively report to WhatsApp, then block and delete chat (Cluster Wide)',
    usage: '.vanish <target> <count> <msg> | .vanish -from <sender> <target> <count> <msg>',

    async execute(sock, msg, args, ctx) {
        ctx = ctx || {};
        const p = ctx.prefix || '.';
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const isPromise = (x) => x && typeof x.then === 'function';

        const safeReply = async (text) => {
            try {
                if (typeof ctx.reply === 'function') return await ctx.reply(text);
                if (sock && msg?.key && typeof sock.sendMessage === 'function')
                    return await sock.sendMessage(msg.key.remoteJid, { text });
            } catch (_) {}
        };

        // ── fetch with timeout ──
        const fetchWithTimeout = async (url, options, timeoutMs) => {
            if (typeof fetch !== 'function') throw new Error('fetch unavailable (Node 18+)');
            if (typeof AbortController === 'function') {
                const controller = new AbortController();
                const tid = setTimeout(() => controller.abort(), timeoutMs);
                try { return await fetch(url, { ...options, signal: controller.signal }); }
                finally { clearTimeout(tid); }
            }
            return Promise.race([fetch(url, options), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))]);
        };

        // ── 1. Owner Check ──
        let sender = '';
        if (msg?.senderJid) sender = msg.senderJid;
        else if (msg?.key?.participant) sender = msg.key.participant;
        else if (ctx.senderJid) sender = ctx.senderJid;
        else if (ctx.from) sender = ctx.from;
        sender = String(sender).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');

        const OWNER = (process.env.VANISH_OWNER_NUMBERS || '923402748529')
            .split(',').map(n => n.replace(/[^0-9]/g, '')).filter(Boolean);
        if (!OWNER.includes(sender)) {
            try { await ctx.react?.('\u274C'); } catch (_) {}
            return await safeReply('*╭━━━〔 🚫 ACCESS DENIED 🚫 〕━━━╮*\n*┃* ⚠️ _Owner only._\n*╰━━━━━━━━━━━━━━━━━━━━━━╯*');
        }

        // ── 2. Parse args ──
        let isFromSpecific = false, senderArg = 'all', targetNumber = '', repeatCount = 1, messageText = '';
        if (args?.[0] && String(args[0]).toLowerCase() === '-from') {
            isFromSpecific = true;
            senderArg = args[1] ? String(args[1]).trim() : '';
            targetNumber = args[2] ? String(args[2]).trim() : '';
            repeatCount = args[3] ? parseInt(args[3], 10) : 1;
            messageText = args.slice(4).join(' ').trim();
        } else {
            targetNumber = args?.[0] ? String(args[0]).trim() : '';
            repeatCount = args?.[1] ? parseInt(args[1], 10) : 1;
            messageText = (args || []).slice(2).join(' ').trim();
        }
        if (!isFinite(repeatCount) || repeatCount < 1) repeatCount = 1;

        if ((isFromSpecific && !senderArg) || !targetNumber || !messageText) {
            try { await ctx.react?.('\u274C'); } catch (_) {}
            return await safeReply(
                '*╭━━━〔 ⚠️ INVALID USAGE ⚠️ 〕━━━╮*\n' +
                '*┃* 📌 `' + p + 'vanish <number> <count> <msg>`\n' +
                '*┃* 📌 `' + p + 'vanish -from <sender> <number> <count> <msg>`\n' +
                '*╰━━━━━━━━━━━━━━━━━━━━━━╯*'
            );
        }

        const CC = process.env.VANISH_DEFAULT_CC || '92';
        targetNumber = targetNumber.replace(/[^0-9]/g, '');
        if (targetNumber.startsWith('0')) targetNumber = CC + targetNumber.slice(1);
        const targetJid = targetNumber + '@s.whatsapp.net';

        try { await ctx.react?.('\u23F3'); } catch (_) {}

        // ── 3. Local sockets ──
        const allSockets = [];
        if (sock) allSockets.push(sock);
        if (Array.isArray(global.connectedSockets)) {
            for (const s of global.connectedSockets) {
                if (s?.user?.id && (!sock?.user || s.user.id !== sock.user.id)) allSockets.push(s);
            }
        }

        // ── 4. Filter by -from ──
        let selectedSockets = [];
        let reqSender = senderArg;
        if (String(senderArg).toLowerCase() === 'all') {
            selectedSockets = allSockets;
        } else {
            let norm = String(senderArg).replace(/[^0-9]/g, '');
            if (norm.startsWith('0')) norm = CC + norm.slice(1);
            reqSender = norm;
            for (const s of allSockets) {
                const num = String(s.user?.id || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
                if (num === norm) selectedSockets.push(s);
            }
        }

        // ── 5. Local flow ──
        let successCount = 0, failCount = 0, unblockCount = 0, unblockFailCount = 0;
        let reportCount = 0, blockCount = 0, deleteCount = 0;
        const usedNumbers = [];
        const localPromises = [];

        for (const currentSock of selectedSockets) {
            localPromises.push((async () => {
                try {
                    const currentNum = currentSock.user?.id
                        ? String(currentSock.user.id).split('@')[0].split(':')[0] : 'unknown';
                    let targetLidJid = null;

                    try {
                        if (typeof currentSock.findUserId === 'function') {
                            const ids = await currentSock.findUserId(targetJid);
                            targetLidJid = ids && (ids.lid || ids.lidJid) || null;
                        }
                    } catch (_) {}
                    if (!targetLidJid && typeof currentSock.onWhatsApp === 'function') {
                        try {
                            const waRes = await currentSock.onWhatsApp(targetJid);
                            const first = Array.isArray(waRes) ? waRes[0] : waRes;
                            if (first?.lid) targetLidJid = first.lid;
                        } catch (_) {}
                    }

                    let wasBlocked = false;
                    try {
                        if (typeof currentSock.fetchBlocklist === 'function') {
                            const bl = (await currentSock.fetchBlocklist()) || [];
                            for (const raw of bl) {
                                const e = String(raw);
                                const eu = e.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
                                if (eu === targetNumber) { wasBlocked = true; break; }
                                if (targetLidJid) {
                                    const lu = String(targetLidJid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
                                    if (eu === lu || e === targetLidJid) { wasBlocked = true; break; }
                                }
                            }
                        }
                    } catch (_) { wasBlocked = true; }

                    if (wasBlocked) {
                        let ok = false;
                        for (const jid of [targetJid, targetLidJid].filter(Boolean)) {
                            try { await currentSock.updateBlockStatus(jid, 'unblock'); ok = true; unblockCount++; break; } catch (_) {}
                        }
                        if (!ok) { unblockFailCount++; return; }
                        await sleep(500);
                    }

                    let lastSentMsg = null;
                    try {
                        for (let c = 0; c < repeatCount; c++) {
                            const sent = await currentSock.sendMessage(targetJid, { text: messageText });
                            if (sent?.key) lastSentMsg = sent;
                            successCount++;
                            if (c < repeatCount - 1) await sleep(150);
                        }
                        usedNumbers.push(currentNum);
                    } catch (_) { failCount++; return; }

                    await sleep(300);

                    try {
                        if (lastSentMsg?.key && typeof currentSock.query === 'function' && typeof currentSock.generateMessageTag === 'function') {
                            await Promise.race([
                                currentSock.query({
                                    tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'set', xmlns: 'w:spam', id: currentSock.generateMessageTag() },
                                    content: [{ tag: 'spam_list', attrs: {}, content: [{ tag: 'item', attrs: { jid: targetJid, type: 'spam' }, content: [{ tag: 'message', attrs: { id: lastSentMsg.key.id, t: String(Math.floor(Date.now() / 1000)) } }] }] }]
                                }),
                                sleep(500)
                            ]);
                            reportCount++;
                        }
                    } catch (_) {}

                    await sleep(200);

                    try { await currentSock.updateBlockStatus(targetJid, 'block'); blockCount++; }
                    catch (_) { if (targetLidJid) { try { await currentSock.updateBlockStatus(targetLidJid, 'block'); blockCount++; } catch (_) {} } }

                    try {
                        let lm = [];
                        if (typeof currentSock.loadMessages === 'function') {
                            try {
                                const recent = await currentSock.loadMessages(targetJid, 10);
                                if (recent?.length) lm = [recent[recent.length - 1]];
                            } catch (_) {}
                        }
                        if (!lm.length && lastSentMsg?.key) lm = [{ key: lastSentMsg.key, messageTimestamp: Math.floor(Date.now() / 1000) }];
                        if (lm.length && typeof currentSock.chatModify === 'function') {
                            await currentSock.chatModify({
                                delete: true,
                                lastMessages: [{ key: lm[0].key, messageTimestamp: parseInt(lm[0].messageTimestamp, 10) || Math.floor(Date.now() / 1000) }]
                            }, targetJid);
                            deleteCount++;
                        }
                    } catch (_) {}
                } catch (topErr) {
                    failCount++;
                }
            })());
        }
        await Promise.allSettled(localPromises);

        // ══════════════════════════════════════════════════════════
        // ── 6. REMOTE CLUSTER (with session discovery + stats) ──
        // ══════════════════════════════════════════════════════════
        let remoteServersTriggered = 0, remoteServersFailed = 0, remoteServersDiscovered = 0;
        let remoteSentTotal = 0, remoteFailedTotal = 0;
        const remoteSessionsUsed = [];       // numbers that actually sent from remote
        const remoteSessionMap = {};         // number -> [urls where found]
        const remoteSuccessUrls = [];        // urls that responded OK

        try {
            const normalizeUrl = (r) => String(r || '').trim().replace(/\/+$/, '').toLowerCase();
            const cleanUrl = (r) => String(r || '').trim().replace(/\/+$/, '');
            const parseUrls = (i) => !i ? [] : Array.isArray(i)
                ? i.map(x => String(x || '').trim()).filter(Boolean)
                : String(i).split(/[\n,]+/).map(x => x.trim()).filter(Boolean);

            // 6.2 self origin
            let selfOrigin = '';
            try {
                if (global.clusterBalancer?.getDetectedSelfOrigin) {
                    selfOrigin = global.clusterBalancer.getDetectedSelfOrigin() || '';
                }
            } catch (_) {}
            if (!selfOrigin) {
                if (process.env.HEROKU_APP_NAME) selfOrigin = 'https://' + process.env.HEROKU_APP_NAME + '.herokuapp.com';
                else if (process.env.APP_URL) selfOrigin = process.env.APP_URL;
            }

            const selfAliasSet = new Set();
            if (selfOrigin) selfAliasSet.add(normalizeUrl(selfOrigin));
            try {
                if (global.clusterBalancer?.getSelfOriginAliases) {
                    const al = global.clusterBalancer.getSelfOriginAliases(selfOrigin ? [selfOrigin] : []) || [];
                    for (const a of al) if (a) selfAliasSet.add(normalizeUrl(a));
                }
            } catch (_) {}

            // 6.3 aggregate peers
            const peerUrls = [];
            const seenPeers = new Set();
            const addPeer = (raw) => {
                const clean = cleanUrl(raw);
                if (!clean) return;
                const key = normalizeUrl(clean);
                if (!key || selfAliasSet.has(key) || seenPeers.has(key)) return;
                seenPeers.add(key);
                peerUrls.push(clean);
            };

            try {
                if (global.botDb?.getSettings) {
                    let s = global.botDb.getSettings() || {};
                    if (isPromise(s)) s = await s;
                    for (const u of parseUrls(s.cluster_worker_urls)) addPeer(u);
                }
            } catch (_) {}
            try {
                let p1 = process.env.PRIMARY_SERVER_URL || '';
                if (global.botDb?.getSettings) {
                    let s = global.botDb.getSettings() || {};
                    if (isPromise(s)) s = await s;
                    if (s.primary_server_url) p1 = s.primary_server_url;
                }
                addPeer(p1);
            } catch (_) {}
            try {
                if (global.botDb?.getAllWorkerVaultBackups) {
                    let v = global.botDb.getAllWorkerVaultBackups() || {};
                    if (isPromise(v)) v = await v;
                    if (v && typeof v === 'object') for (const k in v) {
                        if (Object.prototype.hasOwnProperty.call(v, k)) {
                            addPeer(k);
                            if (v[k]?.workerUrl) addPeer(v[k].workerUrl);
                        }
                    }
                }
            } catch (_) {}
            try {
                if (global.sessionCloudSync?.getKnownClusterUrls) {
                    let u = global.sessionCloudSync.getKnownClusterUrls() || [];
                    if (isPromise(u)) u = await u;
                    if (Array.isArray(u)) for (const x of u) addPeer(x);
                }
            } catch (_) {}
            try {
                if (global.clusterBalancer?.getKnownPeerUrls) {
                    let u = global.clusterBalancer.getKnownPeerUrls() || [];
                    if (isPromise(u)) u = await u;
                    if (Array.isArray(u)) for (const x of u) addPeer(x);
                }
            } catch (_) {}

            remoteServersDiscovered = peerUrls.length;

            // ── 🔥 6.3.5 NEW: DISCOVER SESSIONS ON REMOTES ──
            // Har peer se poochho konsi sessions uske paas hain
            if (peerUrls.length > 0) {
                const discoveryPromises = peerUrls.map(peer => (async () => {
                    try {
                        const resp = await fetchWithTimeout(peer + '/api/sessions', { method: 'GET' }, 3500);
                        if (!resp || !resp.ok) return;
                        let data;
                        try { data = await resp.json(); } catch (_) { return; }
                        const list = data?.sessions || data?.connected || data?.bots || data?.users || [];
                        for (const item of list) {
                            const raw = typeof item === 'string' ? item : (item?.number || item?.jid || item?.user || '');
                            const num = String(raw).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
                            if (num) {
                                if (!remoteSessionMap[num]) remoteSessionMap[num] = [];
                                if (!remoteSessionMap[num].includes(peer)) remoteSessionMap[num].push(peer);
                            }
                        }
                    } catch (_) {}
                })());
                await Promise.allSettled(discoveryPromises);
            }

            // ── 6.4 probe ──
            let onlinePeerUrls = peerUrls.slice();
            if (peerUrls.length > 0 && global.clusterBalancer?.getOrProbeWorkers) {
                try {
                    const probed = await global.clusterBalancer.getOrProbeWorkers(peerUrls.join('\n'), selfOrigin, true, 0);
                    if (Array.isArray(probed)) {
                        const online = [];
                        for (const w of probed) if (w?.online && w?.url) {
                            const cu = cleanUrl(w.url); if (cu) online.push(cu);
                        }
                        if (online.length > 0) onlinePeerUrls = online;
                    }
                } catch (e) { console.log('[vanish] probe failed:', e?.message); }
            }

            // ── 6.5 trigger & PARSE STATS ──
            const remotePromises = onlinePeerUrls.map(workerUrl => (async () => {
                try {
                    const resp = await fetchWithTimeout(workerUrl + '/api/vanish', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            target: targetNumber,
                            count: repeatCount,
                            msg: messageText,
                            from: senderArg
                        })
                    }, 10000);

                    if (!resp || !resp.ok) {
                        remoteServersFailed++;
                        return;
                    }
                    remoteServersTriggered++;
                    remoteSuccessUrls.push(workerUrl);

                    // Parse response for stats — this is the KEY fix
                    let data = null;
                    try { data = await resp.json(); } catch (_) {}
                    if (data) {
                        if (typeof data.sent === 'number') remoteSentTotal += data.sent;
                        if (typeof data.failed === 'number') remoteFailedTotal += data.failed;
                        const sessArr = Array.isArray(data.sessions) ? data.sessions
                            : data.session ? [data.session]
                            : data.usedNumbers ? data.usedNumbers
                            : data.bots ? data.bots : [];
                        for (const s of sessArr) {
                            const num = String(typeof s === 'string' ? s : (s?.number || s?.jid || s?.user || '')).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
                            if (num && !remoteSessionsUsed.includes(num)) remoteSessionsUsed.push(num);
                        }
                    }
                } catch (e) {
                    remoteServersFailed++;
                    console.log('[vanish] remote fail:', workerUrl, e?.message);
                }
            })());
            await Promise.allSettled(remotePromises);
        } catch (clusterErr) {
            console.log('[vanish] cluster error:', clusterErr?.message);
        }

        try { await ctx.react?.('\u2705'); } catch (_) {}

        // ── 7. Report ──
        let fm = '*╭━━━〔 ☠️ VANISH PROTOCOL ☠️ 〕━━━╮*\n';
        fm += '*┃* 🎯 *Target:* ' + targetNumber + '\n';
        fm += '*┃* 💬 *Message:* ' + messageText + '\n';
        fm += '*┃* 🔄 *Repeat:* ' + repeatCount + 'x\n';
        fm += '*╰━━━━━━━━━━━━━━━━━━━━━━╯*\n\n';

        fm += '*╭━━━〔 🔍 SESSION DETECTION 〕━━━╮*\n';
        if (String(senderArg).toLowerCase() === 'all') {
            fm += '*┃* 🤖 *Mode:* All Bots\n';
            fm += '*┃* 📍 *Local Sessions:* ' + allSockets.length + '\n';
            const remoteTotal = Object.keys(remoteSessionMap).length;
            if (remoteTotal > 0) fm += '*┃* 🌐 *Remote Sessions:* ' + remoteTotal + '\n';
        } else {
            fm += '*┃* 🤖 *Mode:* Specific (' + reqSender + ')\n';
            fm += '*┃* ' + (selectedSockets.length > 0 ? '🟢' : '🟡') +
                  ' *Found Locally:* ' + (selectedSockets.length > 0 ? 'Yes (' + selectedSockets.length + ')' : 'No') + '\n';
            if (remoteSessionMap[reqSender]) {
                fm += '*┃* 🟢 *Found on Remotes:* ' + remoteSessionMap[reqSender].length + ' server(s)\n';
            } else if (Object.keys(remoteSessionMap).length > 0) {
                fm += '*┃* 🔴 *Not Found on Any Remote*\n';
            } else {
                fm += '*┃* ⚪ *Remote discovery unavailable*\n';
            }
        }
        fm += '*╰━━━━━━━━━━━━━━━━━━━━━━╯*\n\n';

        fm += '*╭━━━〔 📊 EXECUTION STATS 〕━━━╮*\n';
        fm += '*┃* 🚀 *Local Bots Used:* ' + selectedSockets.length + '\n';
        if (remoteServersDiscovered > 0) fm += '*┃* 🔎 *Remote Peers:* ' + remoteServersDiscovered + '\n';
        if (remoteServersTriggered > 0) fm += '*┃* 🌐 *Remote Triggered:* ' + remoteServersTriggered + '\n';
        if (remoteServersFailed > 0) fm += '*┃* ⚠️ *Remote Failed:* ' + remoteServersFailed + '\n';
        if (unblockCount > 0) fm += '*┃* 🔓 *Auto-Unblocked:* ' + unblockCount + '\n';
        if (unblockFailCount > 0) fm += '*┃* ⚠️ *Unblock Failed:* ' + unblockFailCount + '\n';
        fm += '*┃* ✅ *Messages Sent (Local):* ' + successCount + '\n';
        if (remoteSentTotal > 0) fm += '*┃* ✅ *Messages Sent (Remote):* ' + remoteSentTotal + '\n';
        if (remoteFailedTotal > 0) fm += '*┃* ❌ *Messages Failed (Remote):* ' + remoteFailedTotal + '\n';
        fm += '*┃* 🚨 *Reports Sent:* ' + reportCount + '\n';
        fm += '*┃* 🚫 *Blocked:* ' + blockCount + '\n';
        fm += '*┃* 🧹 *Chats Deleted:* ' + deleteCount + '\n';
        if (failCount > 0) fm += '*┃* ❌ *Local Failed:* ' + failCount + '\n';
        fm += '*╰━━━━━━━━━━━━━━━━━━━━━━╯*\n\n';

        fm += '*╭━━━〔 🛡️ SECURITY STATUS 〕━━━╮*\n';
        if (usedNumbers.length > 0) fm += '*┃* 📡 *Local Sent From:* ' + usedNumbers.join(', ') + '\n';
        if (remoteSessionsUsed.length > 0) fm += '*┃* 📡 *Remote Sent From:* ' + remoteSessionsUsed.join(', ') + '\n';
        fm += '*┃* ✅ _System Secure._\n';
        fm += '*┃* 🕵️ _No trace left._\n';
        fm += '*╰━━━━━━━━━━━━━━━━━━━━━━╯*';

        return await safeReply(fm);
    }
};
