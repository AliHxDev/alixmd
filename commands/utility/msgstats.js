'use strict';

module.exports = {
    name: 'msgstats',
    aliases: ['activity', 'topmembers', 'tagstats'],
    category: 'Group',
    description: 'Counts messages of each member in the group and tags them',
    usage: '.msgstats',

    async execute(sock, msg, args, ctx) {
        var p = '.';
        if (ctx && ctx.prefix) p = ctx.prefix;

        // 1. Group Check
        var groupJid = ctx.from || msg.key.remoteJid;
        if (!groupJid.endsWith('@g.us')) {
            await ctx.react('\u274C');
            return await ctx.reply('❌ This command can only be used in Groups.');
        }

        await ctx.react('\u23F3');

        try {
            // 2. Fetch Group Metadata
            var metadata = await sock.groupMetadata(groupJid);
            var participants = metadata.participants || [];

            // 3. Fetch Messages from Store (Baileys loadMessages)
            // Note: Fetching 1000 messages. Aap isko 2000 ya 3000 bhi kar sakte hain.
            var messages = [];
            if (typeof sock.loadMessages === 'function') {
                try {
                    messages = await sock.loadMessages(groupJid, 1000);
                } catch (e) {
                    console.log('Error loading messages:', e.message);
                }
            }

            if (!messages || messages.length === 0) {
                await ctx.react('\u274C');
                return await ctx.reply('❌ No message history found in the bot\'s database.');
            }

            // 4. Count Messages per User
            var counts = {};
            messages.forEach(function(m) {
                // Get sender ID
                var senderId = m.key.participant || m.participant;
                if (senderId) {
                    // Filter out bot's own messages if needed
                    if (m.key.fromMe) return; 
                    
                    counts[senderId] = (counts[senderId] || 0) + 1;
                }
            });

            // 5. Sort Users by Message Count (Descending)
            var sortedUsers = Object.keys(counts).map(function(user) {
                return { id: user, count: counts[user] };
            }).sort(function(a, b) {
                return b.count - a.count;
            });

            // 6. Format the Output
            var mentions = [];
            var listText = '';
            var totalMessages = 0;
            var totalMembers = sortedUsers.length;

            // Top 15 members show karenge taake message bohot lamba na ho
            var limit = Math.min(sortedUsers.length, 15);

            for (var i = 0; i < limit; i++) {
                var user = sortedUsers[i];
                var userJid = user.id;
                var userNumber = userJid.split('@')[0];
                
                mentions.push(userJid);
                totalMessages += user.count;

                // Text format alignment ke liye
                var countStr = user.count + ' Messages';
                // Padding to align text (approx 15 characters for name)
                var numStr = '@' + userNumber;
                var padding = ' '.repeat(Math.max(1, 18 - numStr.length));
                
                listText += '┃ ' + numStr + padding + countStr + '\n';
            }

            // Baqi members ka total nikal lete hain agar 15 se zyada hain
            if (sortedUsers.length > limit) {
                for (var j = limit; j < sortedUsers.length; j++) {
                    totalMessages += sortedUsers[j].count;
                    // Add unmentioned users to mentions so they get tagged silently
                    mentions.push(sortedUsers[j].id); 
                }
            }

            // 7. Build Final Message
            var finalMsg = '╭━━━ 📊 GROUP MESSAGE STATS 📊 ━━━╮\n\n';
            finalMsg += listText;
            if (sortedUsers.length > limit) {
                finalMsg += '┃ ...and ' + (sortedUsers.length - limit) + ' more members\n';
            }
            finalMsg += '\n╰━━━━━━━━━━━━━━━━━━━━━━━━╯\n';
            finalMsg += '👥 *Total Members:* ' + totalMembers + '\n';
            finalMsg += '💬 *Total Messages:* ' + totalMessages;

            await ctx.react('\u2705');

            // 8. Send with Mentions (Tags)
            return await sock.sendMessage(groupJid, { 
                text: finalMsg, 
                mentions: mentions 
            }, { quoted: msg });

        } catch (err) {
            console.log('Stats Command Error:', err);
            await ctx.react('\u274C');
            return await ctx.reply('❌ Failed to fetch group stats. Make sure the bot has been in the group for a while.');
        }
    }
};
