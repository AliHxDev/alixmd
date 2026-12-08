/**
 * ATTP - Animated Text to Picture Sticker
 */

const { spawn } = require('child_process');
const fs = require('fs');
const { writeExifVid, writeExifImg } = require('../../utils/exif');

module.exports = {
  name: 'attp',
  aliases: ['ttp'],
  category: 'general',
  description: 'Create animated text sticker',
  usage: '<text>',
  
  async execute(sock, msg, args, extra) {
    try {
      if (args.length === 0) {
        return extra.reply(`❌ Please provide text!\n\nExample: ${extra.prefix || '.'}attp Hello World`);
      }
      
      const text = args.join(' ');
      if (text.length > 50) {
        return extra.reply('❌ Text is too long! Maximum 50 characters.');
      }
      
      const packname = require('../../config').packname || require('../../config').botName || 'MR ALI MD';
      try {
        const mp4Buffer = await renderBlinkingVideoWithFfmpeg(text);
        const webpBuffer = await writeExifVid(mp4Buffer, { packname });
        await sock.sendMessage(extra.from, { sticker: webpBuffer }, { quoted: msg });
      } catch (err) {
        // Fallback: render crisp SVG sticker directly via sharp if drawtext filter is missing
        try {
          const sharp = require('sharp');
          const safeXml = String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
          const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
            <rect width="512" height="512" rx="48" fill="#000000" fill-opacity="0"/>
            <text x="256" y="256" font-family="DejaVu Sans, sans-serif" font-size="64" font-weight="900" fill="#FF2E63" stroke="#000000" stroke-width="4" text-anchor="middle" dominant-baseline="central">${safeXml}</text>
          </svg>`;
          const pngBuf = await sharp(Buffer.from(svg)).png().toBuffer();
          const webpBuffer = await writeExifImg(pngBuf, { packname });
          await sock.sendMessage(extra.from, { sticker: webpBuffer }, { quoted: msg });
        } catch (fallbackErr) {
          console.error('Error generating attp sticker:', fallbackErr);
          await extra.reply('❌ Failed to generate the sticker.');
        }
      }
    } catch (error) {
      console.error('ATTP command error:', error);
      await extra.reply('❌ An error occurred while creating animated sticker!');
    }
  }
};

function resolveFfmpegBin() {
  // Prefer system /usr/bin/ffmpeg first because it is compiled with --enable-libfreetype (drawtext filter),
  // whereas npm ffmpeg-static binaries often omit drawtext.
  if (fs.existsSync('/usr/bin/ffmpeg')) return '/usr/bin/ffmpeg';
  try {
    const bin = require('ffmpeg-static');
    if (typeof bin === 'string' && bin && fs.existsSync(bin)) return bin;
  } catch {}
  return 'ffmpeg';
}

function renderBlinkingVideoWithFfmpeg(text) {
  return new Promise((resolve, reject) => {
    const fontPath = process.platform === 'win32'
      ? 'C:/Windows/Fonts/arialbd.ttf'
      : '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

    const escapeDrawtextText = (s) => s
      .replace(/\\/g, '\\\\')
      .replace(/:/g, '\\:')
      .replace(/,/g, '\\,')
      .replace(/'/g, "\\'")
      .replace(/\[/g, '\\[')
      .replace(/\]/g, '\\]')
      .replace(/%/g, '\\%');

    const safeText = escapeDrawtextText(text);
    const hasFontFile = fs.existsSync(fontPath);
    const safeFontPath = process.platform === 'win32'
      ? fontPath.replace(/\\/g, '/').replace(':', '\\:')
      : fontPath;
    const fontOpt = hasFontFile ? `fontfile='${safeFontPath}':` : '';

    // Blink cycle length (seconds) and fast delay ~0.1s per color
    const cycle = 0.3;
    const dur = 1.8; // 6 cycles

    const drawRed = `drawtext=${fontOpt}text='${safeText}':fontcolor=red:borderw=2:bordercolor=black@0.6:fontsize=56:x=(w-text_w)/2:y=(h-text_h)/2:enable='lt(mod(t\\,${cycle})\\,0.1)'`;
    const drawBlue = `drawtext=${fontOpt}text='${safeText}':fontcolor=blue:borderw=2:bordercolor=black@0.6:fontsize=56:x=(w-text_w)/2:y=(h-text_h)/2:enable='between(mod(t\\,${cycle})\\,0.1\\,0.2)'`;
    const drawGreen = `drawtext=${fontOpt}text='${safeText}':fontcolor=green:borderw=2:bordercolor=black@0.6:fontsize=56:x=(w-text_w)/2:y=(h-text_h)/2:enable='gte(mod(t\\,${cycle})\\,0.2)'`;

    const filter = `${drawRed},${drawBlue},${drawGreen}`;

    const args = [
      '-y',
      '-f', 'lavfi',
      '-i', `color=c=black:s=512x512:d=${dur}:r=20`,
      '-vf', filter,
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart+frag_keyframe+empty_moov',
      '-t', String(dur),
      '-f', 'mp4',
      'pipe:1'
    ];

    const ff = spawn(resolveFfmpegBin(), args);
    const chunks = [];
    const errors = [];
    ff.stdout.on('data', d => chunks.push(d));
    ff.stderr.on('data', e => errors.push(e));
    ff.on('error', reject);
    ff.on('close', code => {
      if (code === 0) return resolve(Buffer.concat(chunks));
      reject(new Error(Buffer.concat(errors).toString() || `ffmpeg exited with code ${code}`));
    });
  });
}

