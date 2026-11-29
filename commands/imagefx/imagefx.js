/**
 * Image effects (reply to an image or sticker). ffmpeg does the work, one at a time.
 */
const ffx = require('../../utils/ffx');
const config = require('../../config');

const fx = (name, aliases, desc, vf, opt = {}) => ({
  name, aliases, category: 'imagefx', description: desc, usage: `.${name}${opt.usage ? ' ' + opt.usage : ''} (reply to an image)`,
  async execute(sock, msg, args, extra) {
    try {
      const m = await ffx.getMedia(sock, msg, ['image']);
      const filter = typeof vf === 'function' ? vf(args) : vf;
      await sock.sendMessage(extra.from, { react: { text: '🎨', key: msg.key } }).catch(() => {});
      const out = await ffx.run(m.buf, ffx.extOf(m.mime, 'image'), ['-vf', filter, '-frames:v', '1', '-q:v', '3'], 'jpg');
      await sock.sendMessage(extra.from, { image: out, caption: `✅ ${name}` }, { quoted: msg });
    } catch (e) {
      await extra.reply(`❌ ${String(e?.message || e).slice(0, 200)}`);
    }
  },
});
const num = (args, def, min, max) => Math.min(Math.max(Number(args[0]) || def, min), max);

module.exports = [
  fx('blur', ['blurimg'], 'Blur an image: strength 1-30', (a) => `gblur=sigma=${num(a, 8, 1, 30)}`, { usage: '[1-30]' }),
  fx('sharpen', [], 'Sharpen an image', 'unsharp=5:5:1.5:5:5:0.0'),
  fx('grayscale', ['greyimg', 'bwimg'], 'Black and white', 'hue=s=0'),
  fx('negative', ['invertimg'], 'Invert the colours', 'negate'),
  fx('sepia', [], 'Old photo sepia tone', 'colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131'),
  fx('brighten', ['lighten'], 'Make it brighter: 1-10', (a) => `eq=brightness=${(num(a, 3, 1, 10) / 20).toFixed(2)}`, { usage: '[1-10]' }),
  fx('darken', [], 'Make it darker: 1-10', (a) => `eq=brightness=-${(num(a, 3, 1, 10) / 20).toFixed(2)}`, { usage: '[1-10]' }),
  fx('contrast', [], 'More contrast: 1-10', (a) => `eq=contrast=${(1 + num(a, 3, 1, 10) / 5).toFixed(2)}`, { usage: '[1-10]' }),
  fx('saturate', ['vivid'], 'More colour: 1-10', (a) => `eq=saturation=${(1 + num(a, 3, 1, 10) / 3).toFixed(2)}`, { usage: '[1-10]' }),
  fx('desaturate', [], 'Faded colours', 'eq=saturation=0.4'),
  fx('warmtone', ['warm'], 'Warm (orange) tone', 'colorbalance=rs=.25:gs=.05:bs=-.25'),
  fx('cooltone', ['cool'], 'Cool (blue) tone', 'colorbalance=rs=-.25:gs=-.05:bs=.3'),
  fx('vintagefx', ['retro'], 'Vintage look', 'curves=vintage,vignette=PI/5'),
  fx('vignettefx', ['vignette'], 'Dark corners', 'vignette=PI/4'),
  fx('mirrorimg', ['mirror', 'flipx'], 'Mirror left-right', 'hflip'),
  fx('flipimg', ['flipy'], 'Flip upside-down', 'vflip'),
  fx('rotateright', ['rotate90'], 'Rotate 90° clockwise', 'transpose=1'),
  fx('rotateleft', ['rotate270'], 'Rotate 90° counter-clockwise', 'transpose=2'),
  fx('rotate180', [], 'Rotate 180°', 'hflip,vflip'),
  fx('pixelate', ['mosaic'], 'Pixelate: block size 4-60', (a) => { const n = num(a, 16, 4, 60); return `scale=iw/${n}:ih/${n},scale=iw*${n}:ih*${n}:flags=neighbor`; }, { usage: '[4-60]' }),
  fx('sketchfx', ['pencilsketch'], 'Pencil sketch', 'edgedetect=low=0.08:high=0.3,negate'),
  fx('embossfx', ['emboss'], 'Emboss', 'convolution=-2 -1 0 -1 1 1 0 1 2:-2 -1 0 -1 1 1 0 1 2:-2 -1 0 -1 1 1 0 1 2:-2 -1 0 -1 1 1 0 1 2'),
  fx('noisefx', ['grain'], 'Film grain', 'noise=alls=25:allf=t'),
  fx('thresholdfx', ['blackwhite'], 'Pure black and white', 'hue=s=0,eq=contrast=4:brightness=-0.1'),
  fx('squarecrop', ['cropsquare'], 'Crop to a square', "crop='min(iw,ih)':'min(iw,ih)'"),
  fx('imgsmall', ['shrinkimg'], 'Shrink the image to a width: 100-1500', (a) => `scale=${num(a, 480, 100, 1500)}:-2`, { usage: '[width]' }),
  fx('imgwide', ['stretch'], 'Stretch to double width', 'scale=iw*2:ih'),
  fx('imgtall', ['squeeze'], 'Stretch to double height', 'scale=iw:ih*2'),
  {
    name: 'imginfo', aliases: ['mediainfo2'], category: 'imagefx', description: 'Size and type of a replied image', usage: '.imginfo (reply to an image)',
    async execute(sock, msg, args, extra) {
      try {
        const q = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const n = q?.imageMessage || q?.stickerMessage || msg.message?.imageMessage;
        if (!n) return extra.reply('Reply to an image with .imginfo');
        return extra.reply(`🖼️ ${n.width || '?'} × ${n.height || '?'} px\n📦 ${n.fileLength ? (Number(n.fileLength) / 1024).toFixed(1) + ' KB' : '?'}\n🧾 ${n.mimetype || '?'}`);
      } catch (e) { return extra.reply(`❌ ${e.message}`); }
    },
  },
];
void config;
