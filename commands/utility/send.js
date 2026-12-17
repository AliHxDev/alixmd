'use strict';

module.exports = {
    name: 'send',
    aliases: ['sendto', 'msg', 'sms', 'inbox'],
    category: 'Owner',
    description: 'Send message, natively report to WhatsApp, then block and delete chat',
    usage: '.send <target> <msg> | .send -from <sender> <target> <msg>',

    async execute(sock, msg, args, ctx) {
        var p = '.';
        if (ctx && ctx.prefix) p = ctx.prefix;

        // ── 1. Owner Check ──
        var sender = '';
        if (msg && msg.senderJid) sender = msg.senderJid;
        else if (msg && msg.key && msg.key.participant) sender = msg.key.participant;
        else if (ctx && ctx.senderJid) sender = ctx.senderJid;
        else if (ctx && ctx.from) sender = ctx.from;

        sender = String(sender).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');

        var isOwner = false;
        if (sender === '923402748529' || sender === '03402748529') isOwner = true;

        if (!isOwner) {
            await ctx.react('\u274C');
            return await ctx.reply('[ERROR] Access Denied. Owner only command.');
        }

        // ── 2. Parse Arguments ──
        var isFromSpecific = false;
        var senderArg = 'all';
        var targetNumber = '';
        var messageText = '';

        if (args[0] && String(args[0]).toLowerCase() === '-from') {
            isFromSpecific = true;
            senderArg = args[1] ? String(args[1]).trim() : '';
            targetNumber = args[2] ? String(args[2]).trim() : '';
            messageText = args.slice(3).join(' ').trim();
        } else {
            targetNumber = args[0] ? String(args[0]).trim() : '';
            messageText = args.slice(1).join(' ').trim();
        }

        if ((isFromSpecific && !senderArg) || !targetNumber || !messageText) {
            await ctx.react('\u274C');
            return await ctx.reply(
                '[ERROR] Invalid Usage:\n\n' +
                '1. From All Bots:\n' + p + 'send <target> <msg>\n\n' +
                '2. From Specific Bot:\n' + p + 'send -from <sender> <target> <msg>'
            );
        }

        targetNumber = targetNumber.replace(/[^0-9]/g, '');
        if (targetNumber.startsWith('0')) targetNumber = '92' + targetNumber.slice(1);
        var targetJid = targetNumber + '@s.whatsapp.net';

        await ctx.react('\u23F3');

        // ── 3. Gather All Connected Sockets ──
        var allSockets = [];
        if (sock) allSockets.push(sock);

        if (global.connectedSockets && Array.isArray(global.connectedSockets)) {
            for (var i = 0; i < global.connectedSockets.length; i++) {
                var s = global.connectedSockets[i];
                if (s && s.user && s.user.id && (!sock || !sock.user || s.user.id !== sock.user.id)) {
                    allSockets.push(s);
                }
            }
        }

        // ── 4. Filter Sockets Based on -from ──
        var selectedSockets = [];
        var reqSender = senderArg;

        if (senderArg.toLowerCase() === 'all') {
            selectedSockets = allSockets;
        } else {
            if (reqSender.startsWith('0')) reqSender = '92' + reqSender.slice(1);
            reqSender = reqSender.replace(/[^0-9]/g, '');

            for (var k = 0; k < allSockets.length; k++) {
                var activeSock = allSockets[k];
                if (activeSock.user && activeSock.user.id) {
                    var activeNum = String(activeSock.user.id).split('@')[0].split(':')[0];
                    if (activeNum === reqSender) selectedSockets.push(activeSock);
                }
            }
        }

        if (selectedSockets.length === 0) {
            await ctx.react('\u274C');
            return await ctx.reply('[ERROR] Sender number is not connected to any active bot instance.');
        }

        // ── 5. Full Flow Per Bot ──
        var successCount = 0, failCount = 0, unblockCount = 0, unblockFailCount = 0;
        var reportCount = 0, blockCount = 0, deleteCount = 0, usedNumbers = [];
        var promises = [];

        for (var j = 0; j < selectedSockets.length; j++) {
            var processSocket = (function(currentSock) {
                return (async function() {
                    var currentNum = currentSock.user && currentSock.user.id
                        ? String(currentSock.user.id).split('@')[0].split(':')[0]
                        : 'unknown';

                    // STEP 1: Resolve LID
                    var targetPnJid = targetNumber + '@s.whatsapp.net';
                    var targetLidJid = null;

                    try {
                        if (typeof currentSock.findUserId === 'function') {
                            var ids = await currentSock.findUserId(targetPnJid);
                            targetLidJid = ids && (ids.lid || ids.lidJid) || null;
                        }
                    } catch (e) {}
                    if (!targetLidJid && typeof currentSock.onWhatsApp === 'function') {
                        try {
                            var waRes = await currentSock.onWhatsApp(targetPnJid);
                            var first = Array.isArray(waRes) ? waRes[0] : waRes;
                            if (first && first.lid) targetLidJid = first.lid;
                        } catch (e) {}
                    }

                    // STEP 2: Detect blocked
                    var wasBlocked = false;
                    try {
                        if (typeof currentSock.fetchBlocklist === 'function') {
                            var blocklist = await currentSock.fetchBlocklist() || [];
                            for (var bi = 0; bi < blocklist.length; bi++) {
                                var entryRaw = String(blocklist[bi]);
                                var entryUser = entryRaw.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
                                if (entryUser === targetNumber) { wasBlocked = true; break; }
                                if (targetLidJid) {
                                    var lidUser = String(targetLidJid).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
                                    if (entryUser === lidUser || entryRaw === targetLidJid) { wasBlocked = true; break; }
                                }
                            }
                        }
                    } catch (fetchErr) { wasBlocked = true; }

                    // STEP 3: Attempt unblock
                    var unblockCandidates = [targetPnJid];
                    if (targetLidJid) unblockCandidates.push(targetLidJid);
                    var unblockSucceeded = false;

                    for (var ui = 0; ui < unblockCandidates.length; ui++) {
                        try {
                            await currentSock.updateBlockStatus(unblockCandidates[ui], 'unblock');
                            unblockSucceeded = true;
                            if (wasBlocked) unblockCount++;
                            break;
                        } catch (unblockErr) {}
                    }

                    if (wasBlocked && !unblockSucceeded) { unblockFailCount++; return; }
                    if (wasBlocked && unblockSucceeded) await new Promise(function(r) { setTimeout(r, 1500); });

                    // STEP 4: Send main message
                    var lastSentMsg = null;
                    try {
                        lastSentMsg = await currentSock.sendMessage(targetJid, { text: messageText });
                        successCount++;
                        usedNumbers.push(currentNum);
                    } catch (err) { failCount++; return; }

                    await new Promise(function(r) { setTimeout(r, 1000); });

                    // STEP 5: NATIVE WHATSAPP REPORT (IQ STANZA with Timeout)
                    try {
                        if (lastSentMsg && lastSentMsg.key) {
                            // Yeh Promise.race lagaya hai taake 3 second baad timeout ho jaye aur code aage barhe
                            await Promise.race([
                                currentSock.query({
                                    tag: 'iq',
                                    attrs: {
                                        to: 's.whatsapp.net',
                                        type: 'set',
                                        xmlns: 'w:spam',
                                        id: currentSock.generateMessageTag()
                                    },
                                    content: [{
                                        tag: 'spam_list',
                                        attrs: {},
                                        content: [{
                                            tag: 'item',
                                            attrs: { jid: targetJid, type: 'spam' },
                                            content: [{
                                                tag: 'message',
                                                attrs: { id: lastSentMsg.key.id, t: String(Math.floor(Date.now() / 1000)) }
                                            }]
                                        }]
                                    }]
                                }),
                                new Promise(function(resolve) { setTimeout(resolve, 3000); }) // 3 sec timeout
                            ]);
                            
                            reportCount++;
                            console.log('✅ Native Report sent from ' + currentNum);
                        }
                    } catch (reportErr) {
                        console.log('❌ Native report failed from ' + currentNum + ':', reportErr.message);
                    }

                    await new Promise(function(r) { setTimeout(r, 800); });

                    // STEP 6: Block user
                    try {
                        await currentSock.updateBlockStatus(targetJid, 'block');
                        blockCount++;
                    } catch (blockErr) {
                        if (targetLidJid) {
                            try { await currentSock.updateBlockStatus(targetLidJid, 'block'); blockCount++; }
                            catch (blockErr2) {}
                        }
                    }

                    // STEP 7: Delete entire chat
                    try {
                        var lastMessages = [];
                        if (typeof currentSock.loadMessages === 'function') {
                            try {
                                var recent = await currentSock.loadMessages(targetJid, 10);
                                if (recent && recent.length > 0) lastMessages = [recent[recent.length - 1]];
                            } catch (loadErr) {}
                        }

                        if (lastMessages.length === 0 && lastSentMsg && lastSentMsg.key) {
                            lastMessages = [{ key: lastSentMsg.key, messageTimestamp: Math.floor(Date.now() / 1000) }];
                        }

                        if (lastMessages.length > 0) {
                            await currentSock.chatModify(
                                {
                                    delete: true,
                                    lastMessages: [{
                                        key: lastMessages[0].key,
                                        messageTimestamp: parseInt(lastMessages[0].messageTimestamp) || Math.floor(Date.now() / 1000)
                                    }]
                                },
                                targetJid
                            );
                            deleteCount++;
                        }
                    } catch (delErr) { console.log('Delete chat failed:', delErr.message); }
                })();
            })(selectedSockets[j]);

            promises.push(processSocket);
        }

        await Promise.all(promises);

        await ctx.react('\u2705');

        // ── 6. Final Report to owner ──
        var finalMsg = '[ SEND + REPORT + BLOCK + CLEAN ]\n';
        finalMsg += '----------------------------------\n';
        finalMsg += 'TARGET: ' + targetNumber + '\n';
        finalMsg += 'MESSAGE: ' + messageText + '\n';
        finalMsg += '----------------------------------\n';
        finalMsg += 'EXECUTION STATS:\n';

        if (senderArg === 'all') finalMsg += '> Mode: All Connected Bots\n';
        else finalMsg += '> Mode: Specific Bot (' + reqSender + ')\n';

        finalMsg += '> Bots Used: ' + selectedSockets.length + '\n';
        if (unblockCount > 0) finalMsg += '> Auto-Unblocked: ' + unblockCount + '\n';
        if (unblockFailCount > 0) finalMsg += '> Unblock Failed: ' + unblockFailCount + '\n';
        finalMsg += '> Messages Sent: ' + successCount + '\n';
        finalMsg += '> Native Reports Sent: ' + reportCount + '\n';
        finalMsg += '> Users Blocked: ' + blockCount + '\n';
        finalMsg += '> Chats Deleted: ' + deleteCount + '\n';
        if (usedNumbers.length > 0) finalMsg += '> Sent From: ' + usedNumbers.join(', ') + '\n';
        if (failCount > 0) finalMsg += '> Failed: ' + failCount + '\n';
        finalMsg += '----------------------------------\n';
        finalMsg += 'System Secure. No trace left.';

        return await ctx.reply(finalMsg);
    }
};
