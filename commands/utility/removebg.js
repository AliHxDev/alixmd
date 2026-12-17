'use strict';

var axios = require('axios');
var baileys = require('@whiskeysockets/baileys');

var API_URL = 'https://bgninja.com/api/remove';

module.exports = {
  name: 'removebg',
  aliases: ['rmbg', 'nobg', 'bgremove'],
  category: 'Utility',
  description: 'Remove background from an image (Free, No API Key)',
  usage: '.removebg (Reply to an image)',

  async execute(sock, msg, args, ctx) {
    var p = '.';
    if (ctx && ctx.prefix) p = ctx.prefix;

    // 1. Reply Check
    var msgData = msg.message;
    var quotedMsg = null;

    if (msgData) {
      if (msgData.extendedTextMessage && msgData.extendedTextMessage.contextInfo) {
        quotedMsg = msgData.extendedTextMessage.contextInfo.quotedMessage;
      } else if (msgData.contextInfo) {
        quotedMsg = msgData.contextInfo.quotedMessage;
      }
    }

    if (!quotedMsg) {
      await ctx.react('❌');
      return await ctx.reply('❌ *Usage:* Kisi photo ko reply karke `' + p + 'removebg` likhein.');
    }

    // 2. Image Check
    var imageMsg = null;
    if (quotedMsg.imageMessage) {
      imageMsg = quotedMsg.imageMessage;
    } else if (quotedMsg.viewOnceMessageV2 && quotedMsg.viewOnceMessageV2.message && quotedMsg.viewOnceMessageV2.message.imageMessage) {
      imageMsg = quotedMsg.viewOnceMessageV2.message.imageMessage;
    }

    if (!imageMsg) {
      await ctx.react('❌');
      return await ctx.reply('❌ Yeh koi image nahi hai. Kripya kisi photo ko reply karein.');
    }

    await ctx.react('⏳');
    var loadingMsg = await ctx.reply('⏳ *Processing...*\nBackground remove ho raha hai, kripya 10-20 seconds intezar karein.');

    try {
      // 3. Image Download
      var fakeMessage = {
        key: {
          remoteJid: ctx.from,
          id: msgData.extendedTextMessage.contextInfo.stanzaId,
          participant: msgData.extendedTextMessage.contextInfo.participant || ctx.from
        },
        message: quotedMsg
      };

      var imageBuffer = await baileys.downloadMediaMessage(
        fakeMessage,
        'buffer',
        {},
        { logger: console, reuploadRequest: sock.updateMediaMessage }
      );

      if (!imageBuffer || imageBuffer.length === 0) {
        throw new Error('Image download failed');
      }

      // 4. BGNinja API Request (Manual Multipart Form-Data)
      var boundary = '----WebKitFormBoundary' + Date.now().toString(16);
      
      var header = '--' + boundary + '\r\n';
      header += 'Content-Disposition: form-data; name="file"; filename="image.jpg"\r\n';
      header += 'Content-Type: image/jpeg\r\n\r\n';
      var footer = '\r\n--' + boundary + '--\r\n';

      var payloadBuffer = Buffer.concat([
        Buffer.from(header, 'utf8'),
        imageBuffer,
        Buffer.from(footer, 'utf8')
      ]);

      console.log('[RemoveBG] Sending request to BGNinja...');

      var response = await axios.post(API_URL, payloadBuffer, {
        headers: {
          'Content-Type': 'multipart/form-data; boundary=' + boundary,
          'Content-Length': payloadBuffer.length
        },
        responseType: 'arraybuffer',
        timeout: 60000 // 60 sec timeout
      });

      if (!response.data || response.data.length === 0) {
        throw new Error('API returned empty response');
      }

      // 5. Send Result
      var processedBuffer = Buffer.from(response.data);

      await ctx.react('✅');
      
      if (loadingMsg && loadingMsg.key) {
        await sock.sendMessage(ctx.from, { delete: loadingMsg.key }).catch(function(){});
      }

      var botName = 'Bot';
      if (ctx && ctx.botName) botName = ctx.botName;

      await sock.sendMessage(ctx.from, {
        image: processedBuffer,
        caption: '✅ *Background Removed!*\n\n⚡ Powered by ' + botName
      }, { quoted: msg });

    } catch (err) {
      await ctx.react('❌');
      
      if (loadingMsg && loadingMsg.key) {
        await sock.sendMessage(ctx.from, { delete: loadingMsg.key }).catch(function(){});
      }

      // Detailed Error Logging
      console.log('=== REMOVEBG ERROR ===');
      console.log('Message:', err.message);
      if (err.response) {
        console.log('Status:', err.response.status);
        // BGNinja errors are JSON, but we requested arraybuffer, so convert back to string to read
        try {
          var errorBody = Buffer.from(err.response.data).toString('utf8');
          console.log('Body:', errorBody);
        } catch (e) {
          console.log('Body: (could not parse)');
        }
      }
      console.log('======================');

      var errorMsg = 'Background remove nahi ho saka.';
      
      if (err.response && err.response.status === 402) {
        errorMsg = 'Aaj ki free limit (10 images) khatam ho gayi hai. Kal dobara koshish karein.';
      } else if (err.response && err.response.status === 413) {
        errorMsg = 'Image bohot bari hai (99MB se zyada). Choti image try karein.';
      } else if (err.code === 'ECONNABORTED') {
        errorMsg = 'Server slow hai (Timeout). Kripya dobara koshish karein.';
      } else if (err.message && err.message.indexOf('Image download') !== -1) {
        errorMsg = 'Image download nahi ho saki. Kripya nayi photo bhej kar try karein.';
      }

      return await ctx.reply('❌ *Error:* ' + errorMsg);
    }
  }
};
