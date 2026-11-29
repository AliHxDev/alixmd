/**
 * Video effects (reply to a video, max 60 s / 20 MB). ffmpeg does the work, one at a time.
 */
const ffx = require('../../utils/ffx');

const vx = (name, aliases, desc, build, opt = {}) => ({
  name, aliases, category: 'videofx', description: desc, usage: `.${name}${opt.usage ? ' ' + opt.usage : ''} (reply to a video)`,
  async execute(sock, msg, args, extra) {
    try {
      const m = await ffx.getMedia(sock, msg, opt.audio ? ['video', 'audio'] : ['video']);
      await sock.sendMessage(extra.from, { react: { text: '🎬', key: msg.key } }).catch(() => {});
      const b = build(args, m);
      const inExt = m.kind === 'audio' ? 'ogg' : 'mp4';
      let out;
      try { out = await ffx.run(m.buf, inExt, b.args, b.out || 'mp4', { timeout: 180000 }); }
      catch (e) { if (!b.fallback) throw e; out = await ffx.run(m.buf, inExt, b.fallback, b.out || 'mp4', { timeout: 180000 }); } // e.g. the video has no sound
      if (b.out === 'mp3') await sock.sendMessage(extra.from, { audio: out, mimetype: 'audio/mpeg' }, { quoted: msg });
      else if (b.gif) await sock.sendMessage(extra.from, { video: out, gifPlayback: true, mimetype: 'video/mp4' }, { quoted: msg });
      else await sock.sendMessage(extra.from, { video: out, mimetype: 'video/mp4', caption: `✅ ${name}` }, { quoted: msg });
    } catch (e) {
      await extra.reply(`❌ ${String(e?.message || e).slice(0, 200)}`);
    }
  },
});
const num = (v, def, min, max) => Math.min(Math.max(Number(v) || def, min), max);
const V = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
const vf = (f) => ['-vf', f, ...V, '-c:a', 'copy'];
const atempo = (f) => (f >= 0.5 && f <= 2 ? `atempo=${f}` : f > 2 ? `atempo=2,atempo=${(f / 2).toFixed(3)}` : `atempo=0.5,atempo=${(f / 0.5).toFixed(3)}`);

module.exports = [
  vx('vidspeed', [], 'Change the speed: 0.25-4 (2 = double speed)', (a) => { const f = num(a[0], 2, 0.25, 4); return { args: ['-filter_complex', `[0:v]setpts=${(1 / f).toFixed(4)}*PTS[v];[0:a]${atempo(f)}[a]`, '-map', '[v]', '-map', '[a]', ...V], fallback: ['-vf', `setpts=${(1 / f).toFixed(4)}*PTS`, '-an', ...V], out: 'mp4' }; }, { usage: '[0.25-4]' }),
  vx('slowmo', ['slowvideo'], 'Slow motion (half speed)', () => ({ args: ['-filter_complex', '[0:v]setpts=2*PTS[v];[0:a]atempo=0.5[a]', '-map', '[v]', '-map', '[a]', ...V], fallback: ['-vf', 'setpts=2*PTS', '-an', ...V] })),
  vx('reversevid', ['reversevideo'], 'Play the video backwards (max 30 s)', (a, m) => { if (m.seconds > 30) throw new Error('Use a clip up to 30 seconds for this.'); return { args: ['-vf', 'reverse', '-af', 'areverse', ...V], fallback: ['-vf', 'reverse', '-an', ...V] }; }),
  vx('mutevid', ['removeaudio'], 'Remove the sound', () => ({ args: ['-an', '-c:v', 'copy'] })),
  vx('vidtomp3', ['extractaudio'], 'Take the audio out of a video', () => ({ args: ['-vn', '-acodec', 'libmp3lame', '-b:a', '128k'], out: 'mp3' })),
  vx('vidtrim', ['trimvideo'], 'Cut a part: start seconds, length seconds', (a) => { const s = num(a[0], 0, 0, 3600), d = num(a[1], 10, 1, 60); return { args: ['-ss', String(s), '-t', String(d), ...V, '-c:a', 'aac'], fallback: ['-ss', String(s), '-t', String(d), ...V, '-an'] }; }, { usage: '<start> <length>' }),
  vx('vidmirror', ['mirrorvideo'], 'Mirror the video', () => ({ args: vf('hflip') })),
  vx('vidflip', ['flipvideo'], 'Flip the video upside-down', () => ({ args: vf('vflip') })),
  vx('vidrotate', ['rotatevideo'], 'Rotate: 90, 180 or 270', (a) => { const d = Number(a[0]) || 90; const f = d === 180 ? 'hflip,vflip' : d === 270 ? 'transpose=2' : 'transpose=1'; return { args: vf(f) }; }, { usage: '[90|180|270]' }),
  vx('vidgray', ['bwvideo'], 'Black and white video', () => ({ args: vf('hue=s=0') })),
  vx('vidblur', ['blurvideo'], 'Blur the video', (a) => ({ args: vf(`gblur=sigma=${num(a[0], 6, 1, 20)}`) }), { usage: '[1-20]' }),
  vx('vidnegative', ['invertvideo'], 'Invert the colours of a video', () => ({ args: vf('negate') })),
  vx('vidcompress', ['compressvideo'], 'Make the video smaller (480p)', () => ({ args: ['-vf', 'scale=-2:480', '-c:v', 'libx264', '-crf', '30', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart'] })),
  vx('vidgif', ['video2gif'], 'Video → GIF (silent, looping)', () => ({ args: ['-an', '-vf', 'scale=-2:360,fps=15', ...V], out: 'mp4', gif: true })),
  vx('vidloop', ['loopvideo'], 'Repeat the video 2-5 times (clips up to 15 s)', (a, m) => { if (m.seconds > 15) throw new Error('Use a clip up to 15 seconds for this.'); return { args: ['-filter_complex', `[0:v]loop=${num(a[0], 2, 2, 5) - 1}:size=32767:start=0[v]`, '-map', '[v]', '-an', ...V] }; }, { usage: '[2-5]' }),
];
