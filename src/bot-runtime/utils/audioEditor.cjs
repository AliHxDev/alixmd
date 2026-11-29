const ffx = require('./ffx.cjs');

async function applyFilter(buffer, ext = 'mp3', filterArgs = []) {
  return ffx.run(buffer, ext || 'mp3', ['-vn', ...filterArgs, '-f', 'mp3'], 'mp3');
}

const EFFECTS = {
  deep: ['-af', 'asetrate=44100*0.65,aresample=44100,atempo=1.15'],
  bass: ['-af', 'equalizer=f=94:width_type=o:width=2:g=16'],
  blown: ['-af', 'acrusher=.1:1:64:0:log'],
  earrape: ['-af', 'volume=12dB'],
  fast: ['-filter:a', 'atempo=1.45,asetrate=44100'],
  fat: ['-filter:a', 'atempo=1.6,asetrate=22100'],
  nightcore: ['-filter:a', 'atempo=1.06,asetrate=44100*1.25'],
  reverse: ['-filter_complex', 'areverse'],
  robot: ['-filter_complex', "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75"],
  slow: ['-filter:a', 'atempo=0.75,asetrate=44100'],
  smooth: ['-filter:v', 'minterpolate=mi_mode=mci:mc_mode=aobmc:vsbmc=1:fps=120'],
  squirrel: ['-filter:a', 'atempo=0.5,asetrate=65100'],
  chipmunk: ['-af', 'asetrate=44100*1.5,aresample=44100,atempo=0.8'],
  baby: ['-af', 'asetrate=44100*1.35,aresample=44100'],
  demon: ['-af', 'asetrate=44100*0.55,aresample=44100'],
  radio: ['-af', 'highpass=f=300,lowpass=f=3000'],
  tupai: ['-filter:a', 'atempo=0.5,asetrate=65100'],
};

const audioEditor = {};
for (const [name, args] of Object.entries(EFFECTS)) {
  audioEditor[name] = (buffer, ext = 'mp3') => applyFilter(buffer, ext, args);
}
audioEditor.smooth = (buffer, ext = 'mp3') => applyFilter(buffer, ext, ['-af', 'afftdn,loudnorm']);

module.exports = audioEditor;
