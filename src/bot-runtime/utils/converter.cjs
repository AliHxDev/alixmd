const ffx = require('./ffx.cjs');

async function toAudio(buffer, ext = 'mp4') {
  return ffx.run(buffer, ext, ['-vn', '-acodec', 'libmp3lame', '-ar', '44100', '-ac', '2', '-b:a', '128k', '-f', 'mp3'], 'mp3');
}

async function toPTT(buffer, ext = 'mp3') {
  return ffx.run(buffer, ext, ['-vn', '-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on', '-compression_level', '10', '-f', 'ogg'], 'ogg');
}

async function toVideo(buffer, ext = 'mp4') {
  return ffx.run(buffer, ext, ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'], 'mp4');
}

module.exports = {
  toAudio,
  toPTT,
  toVideo,
};
