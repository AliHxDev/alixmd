/**
 * BratGPT - Generate animated brat-style text sticker
 * API: https://api.starlights.uk/api/maker/bratvid
 */

const axios = require('axios');
const fs = require('fs');
const { spawn } = require('child_process');
const config = require('../../config');
const { writeExifVid, writeExifImg } = require('../../utils/exif');

const API_URL = 'https://api.starlights.uk/api/maker/bratvid';
const MAX_TEXT = 100;

function renderLocalBratMp4(text) {
  return new Promise((resolve, reject) => {
    const ffmpegBin = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
    const fontPath = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
    const fontOpt = fs.existsSync(fontPath) ? `fontfile='${fontPath}':` : '';
    const safeText = String(text || 'brat')
      .toLowerCase()
      .replace(/\\/g, '\\\\')
      .replace(/:/g, '\\:')
      .replace(/,/g, '\\,')
      .replace(/'/g, "\\'")
      .replace(/\[/g, '\\[')
      .replace(/\]/g, '\\]')
      .replace(/%/g, '\\%');

    const dur = 1.6;
    const draw = `drawtext=${fontOpt}text='${safeText}':fontcolor=black:fontsize=54:x=(w-text_w)/2:y=(h-text_h)/2`;
    const args = [
      '-y',
      '-f', 'lavfi',
      '-i', `color=c=#8ACE00:s=512x512:d=${dur}:r=15`,
      '-vf', draw,
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart+frag_keyframe+empty_moov',
      '-t', String(dur),
      '-f', 'mp4',
      'pipe:1',
    ];
    const ff = spawn(ffmpegBin, args);
    const chunks = [];
    ff.stdout.on('data', (d) => chunks.push(d));
    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code === 0 && chunks.length) return resolve(Buffer.concat(chunks));
      reject(new Error(`ffmpeg exited ${code}`));
    });
  });
}

module.exports = {
  name: 'bratgpt',
  aliases: ['brat', 'bratvid'],
  category: 'general',
  description: 'Generate animated brat text sticker',
  usage: '.bratgpt <text>',

  async execute(sock, msg, args, extra) {
    try {
      let text = args.join(' ').trim();

      if (!text) {
        const quoted =
          msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        text = (
          quoted?.conversation ||
          quoted?.extendedTextMessage?.text ||
          quoted?.imageMessage?.caption ||
          ''
        ).trim();
      }

      if (!text) {
        return extra.reply(
          `❌ Please provide text!\n\nExample: ${extra.prefix || config.prefix}bratgpt hello world`
        );
      }

      if (text.length > MAX_TEXT) {
        return extra.reply(`❌ Text is too long! Maximum ${MAX_TEXT} characters.`);
      }

      const packname = config.packname || config.botName || 'MR ALI MD';
      let validVideoBuffer = null;

      try {
        const { data, headers, status } = await axios.get(API_URL, {
          params: { text },
          responseType: 'arraybuffer',
          timeout: 12000,
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Accept: 'video/*,application/json,*/*',
          },
          validateStatus: () => true,
        });

        const buffer = Buffer.from(data || []);
        const contentType = String(headers?.['content-type'] || '');
        if (
          status === 200 &&
          buffer.length > 512 &&
          !contentType.includes('json') &&
          !contentType.includes('html') &&
          buffer.slice(0, 1).toString() !== '{' &&
          buffer.slice(0, 1).toString() !== '<'
        ) {
          validVideoBuffer = buffer;
        }
      } catch {}

      let webpBuffer = null;
      if (validVideoBuffer) {
        webpBuffer = await writeExifVid(validVideoBuffer, { packname });
      } else {
        try {
          const localMp4 = await renderLocalBratMp4(text);
          webpBuffer = await writeExifVid(localMp4, { packname });
        } catch {
          const sharp = require('sharp');
          const safeXml = String(text)
            .toLowerCase()
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
          const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
            <rect width="512" height="512" fill="#8ACE00"/>
            <text x="256" y="256" font-family="DejaVu Sans, Arial, sans-serif" font-size="60" font-weight="700" fill="#000000" text-anchor="middle" dominant-baseline="central">${safeXml}</text>
          </svg>`;
          const pngBuf = await sharp(Buffer.from(svg)).png().toBuffer();
          webpBuffer = await writeExifImg(pngBuf, { packname });
        }
      }

      await sock.sendMessage(
        extra.from,
        { sticker: webpBuffer },
        { quoted: msg }
      );
    } catch (error) {
      console.error('[bratgpt] error:', error.message);
      return extra.reply('❌ Failed to generate brat sticker. Try again.');
    }
  },
};

