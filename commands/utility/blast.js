'use strict';

module.exports = {
    name: 'blast',
    aliases: ['broadcast', 'spam', 'msgsend'],
    category: 'Owner',
    description: 'Send repeated messages simultaneously, block user, and clear chat',
    usage: '.blast <target> <count> <msg> | .blast -from <sender> <target> <count> <msg>',

    async execute(sock, msg, args, ctx) {
        var p = '.';
        if (ctx && ctx.prefix) p = ctx.prefix;

        // 1. Owner Check
        var sender = '';
        if (msg && msg.senderJid) sender = msg.senderJid;
        else if (msg && msg.key && msg.key.participant) sender = msg.key.participant;
        else if (ctx && ctx.senderJid) sender = ctx.senderJid;
        else if (ctx && ctx.from) sender = ctx.from;
        
        sender = String(sender).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');

        var isOwner = false;
        if (sender === '923402748529' || sender === '03402748529') {
            isOwner = true;
        }

        if (!isOwner) {
            await ctx.react('\u274C');
            return await ctx.reply('[ERROR] Access Denied. This command is restricted to the Bot Owner only.');
        }

        // 2. Parse Arguments
        var isFromSpecific = false;
        var senderArg = 'all';
        var targetNumber = '';
        var repeatCount = 1;
        var messageText = '';

        if (args[0] && String(args[0]).toLowerCase() === '-from') {
            isFromSpecific = true;
            senderArg = args[1] ? String(args[1]).trim() : '';
            targetNumber = args[2] ? String(args[2]).trim() : '';
            repeatCount = args[3] ? parseInt(args[3]) : 1;
            messageText = args.slice(4).join(' ').trim();
        } else {
            targetNumber = args[0] ? String(args[0]).trim() : '';
            repeatCount = args[1] ? parseInt(args[1]) : 1;
            messageText = args.slice(2).join(' ').trim();
        }

        // Agar count galat ho to 1 set karein
        if (isNaN(repeatCount) || repeatCount < 1) {
            repeatCount = 1;
        }

        if ((isFromSpecific && !senderArg) || !targetNumber || !messageText) {
            await ctx.react('\u274C');
            return await ctx.reply('[ERROR] Invalid Usage:\n\n1. From All Bots:\n' + p + 'blast <target> <count> <msg>\n\n2. From Specific Bot:\n' + p + 'blast -from <sender> <target> <count> <msg>');
        }

        // Format target number
        targetNumber = targetNumber.replace(/[^0-9]/g, '');
        if (targetNumber.startsWith('0')) {
            targetNumber = '92' + targetNumber.slice(1);
        }
        var targetJid = targetNumber + '@s.whatsapp.net';

        await ctx.react('\u23F3');

        // 3. Gather Sockets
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

        var selectedSockets = [];
        var reqSender = senderArg;

        if (senderArg.toLowerCase() === 'all') {
            selectedSockets = allSockets;
        } else {
            if (reqSender.startsWith('0')) {
                reqSender = '92' + reqSender.slice(1);
            }
            
            for (var k = 0; k < allSockets.length; k++) {
                var activeSock = allSockets[k];
                if (activeSock.user && activeSock.user.id) {
                    var activeNum = String(activeSock.user.id).split('@')[0].split(':')[0];
                    if (activeNum === reqSender) {
                        selectedSockets.push(activeSock);
                    }
                }
            }
        }

        if (selectedSockets.length === 0) {
            await ctx.react('\u274C');
            return await ctx.reply('[ERROR] Sender number (' + (senderArg === 'all' ? 'All' : reqSender) + ') is not connected to any active bot instance.');
        }

        // 4. Simultaneous Execution using Promises
        var successCount = 0;
        var failCount = 0;
        var blockCount = 0;
        var clearCount = 0;

        var promises = [];

        for (var j = 0; j < selectedSockets.length; j++) {
            // Closure to capture currentSock
            var processSocket = (function(currentSock) {
                return (async function() {
                    var sockSuccess = 0;
                    var sockFail = 0;
                    var sentKeys = [];

                    // Step A: Send Repeated Messages
                    for (var r = 0; r < repeatCount; r++) {
                        try {
                            var sentMsg = await currentSock.sendMessage(targetJid, { text: messageText });
                            if (sentMsg && sentMsg.key) {
                                sentKeys.push(sentMsg.key);
                            }
                            sockSuccess++;
                            // 600ms delay between repeat messages so they don't drop
                            await new Promise(function(resolve) { setTimeout(resolve, 600); });
                        } catch (err) {
                            console.log('Send failed:', err.message);
                            sockFail++;
                        }
                    }

                    successCount += sockSuccess;
                    failCount += sockFail;

                    // Step B: Block User
                    try {
                        await currentSock.updateBlockStatus(targetJid, 'block');
                        blockCount++;
                    } catch (blockErr) {
                        console.log('Block failed:', blockErr.message);
                    }

                    // Step C: Delete Messages & Clear Chat
                    try {
                        // First try clearing the whole chat
                        await currentSock.chatModify({ clear: targetJid }, targetJid);
                        clearCount++;
                    } catch (clearErr) {
                        // Fallback: Delete individual messages
                        for (var d = 0; d < sentKeys.length; d++) {
                            try {
                                await currentSock.sendMessage(targetJid, { delete: sentKeys[d] });
                            } catch(e) {}
                        }
                    }
                })();
            })(selectedSockets[j]);

            promises.push(processSocket);
        }

        // Fire all bots simultaneously
        await Promise.all(promises);

        await ctx.react('\u2705');
        
        // 5. Professional Report
        var finalMsg = '[ BLAST PROTOCOL COMPLETED ]\n';
        finalMsg += '----------------------------------\n';
        finalMsg += 'TARGET: ' + targetNumber + '\n';
        finalMsg += 'REPEAT LIMIT: ' + repeatCount + 'x\n';
        finalMsg += 'MESSAGE: ' + messageText + '\n';
        finalMsg += '----------------------------------\n';
        finalMsg += 'EXECUTION STATS:\n';
        
        if (senderArg === 'all') {
            finalMsg += '> Mode: All Connected Bots (Simultaneous)\n';
        } else {
            finalMsg += '> Mode: Specific Number (' + reqSender + ')\n';
        }
        
        finalMsg += '> Bots Used: ' + selectedSockets.length + '\n';
        finalMsg += '> Total Messages Sent: ' + successCount + '\n';
        finalMsg += '> Users Blocked: ' + blockCount + '\n';
        finalMsg += '> Chats Cleared: ' + clearCount + '\n';
        
        if (failCount > 0) {
            finalMsg += '> Failed Operations: ' + failCount + '\n';
        }
        
        finalMsg += '----------------------------------\n';
        finalMsg += 'System Secure. No trace left.';

        return await ctx.reply(finalMsg);
    }
};
