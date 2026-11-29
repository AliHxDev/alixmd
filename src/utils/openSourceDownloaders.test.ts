import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractYouTubeId,
  formatDurationSeconds,
  parseGitHubRepoInput,
  resolveGoogleDriveDirectUrl,
  searchYouTubeVideos,
  resolveOpenSourceAudioDownload,
  resolveTikTokDownload,
  resolveFDroidApkDownload,
} from './openSourceDownloaders.ts';
import {
  parseDlaCommandInput,
  parseDlaQuality,
  parseDlaTimeRanges,
  getDlaFileDetails,
  executeDlaCommand,
} from './dlaPlugin.ts';
import { findFeiCommand } from '../bot/commandCatalog.ts';

test('extractYouTubeId extracts valid 11-char IDs from watch, shorts, youtu.be, and raw IDs', () => {
  assert.equal(extractYouTubeId('https://www.youtube.com/watch?v=60ItHLz5WEA'), '60ItHLz5WEA');
  assert.equal(extractYouTubeId('https://youtu.be/60ItHLz5WEA?si=12345'), '60ItHLz5WEA');
  assert.equal(extractYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeId('60ItHLz5WEA'), '60ItHLz5WEA');
  assert.equal(extractYouTubeId('not a youtube id'), null);
});

test('resolveGoogleDriveDirectUrl converts file share links and IDs into direct uc download URLs', () => {
  const fromShare = resolveGoogleDriveDirectUrl(
    'https://drive.google.com/file/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/view?usp=sharing'
  );
  assert.ok(fromShare);
  assert.equal(fromShare.fileId, '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms');
  assert.equal(
    fromShare.directUrl,
    'https://drive.google.com/uc?export=download&id=1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
  );
});

test('parseGitHubRepoInput normalizes owner/repo and full GitHub URLs into API zipball links', () => {
  const r1 = parseGitHubRepoInput('WhiskeySockets/Baileys');
  assert.ok(r1);
  assert.equal(r1.fullName, 'WhiskeySockets/Baileys');
  assert.equal(r1.zipUrl, 'https://api.github.com/repos/WhiskeySockets/Baileys/zipball');

  const r2 = parseGitHubRepoInput('https://github.com/facebook/react.git');
  assert.ok(r2);
  assert.equal(r2.fullName, 'facebook/react');
  assert.equal(r2.repoUrl, 'https://github.com/facebook/react');
});

test('formatDurationSeconds formats seconds into MM:SS and HH:MM:SS cleanly', () => {
  assert.equal(formatDurationSeconds(213), '3:33');
  assert.equal(formatDurationSeconds(3665), '1:01:05');
  assert.equal(formatDurationSeconds(0), 'N/A');
});

test('DLA plugin parses song search, video search with quality, URL with quality/time segments, mp3, and cookies', () => {
  assert.equal(parseDlaQuality('1080')?.height, 1080);
  assert.equal(parseDlaQuality('4k')?.height, 2160);
  assert.equal(parseDlaQuality('best')?.label, 'Best available');
  assert.equal(parseDlaTimeRanges('1:05-2:30'), '*00:01:05-00:02:30');

  const helpCmd = parseDlaCommandInput('');
  assert.equal(helpCmd.mode, 'help');

  const songCmd = parseDlaCommandInput('Alan Walker Faded');
  assert.equal(songCmd.mode, 'search_audio');
  assert.equal(songCmd.query, 'Alan Walker Faded');

  const vdCmd = parseDlaCommandInput('vd 1080 Alan Walker Faded');
  assert.equal(vdCmd.mode, 'search_video');
  assert.equal(vdCmd.quality?.height, 1080);
  assert.equal(vdCmd.query, 'Alan Walker Faded');

  const urlCmd = parseDlaCommandInput('1080 https://www.youtube.com/watch?v=60ItHLz5WEA --t 0:10-0:45');
  assert.equal(urlCmd.mode, 'url_video');
  assert.equal(urlCmd.quality?.height, 1080);
  assert.equal(urlCmd.timeRanges, '*00:00:10-00:00:45');
  assert.deepEqual(urlCmd.urls, ['https://www.youtube.com/watch?v=60ItHLz5WEA']);

  const mp3UrlCmd = parseDlaCommandInput('mp3 https://www.youtube.com/watch?v=60ItHLz5WEA');
  assert.equal(mp3UrlCmd.mode, 'url_audio');

  const cookieCmd = parseDlaCommandInput('cookies # Netscape HTTP Cookie File');
  assert.equal(cookieCmd.mode, 'cookies');
  assert.equal(cookieCmd.cookieText, '# Netscape HTTP Cookie File');

  assert.equal(getDlaFileDetails('https://example.com/app.apk').mimetype, 'application/vnd.android.package-archive');
  assert.equal(getDlaFileDetails('https://example.com/clip.mp4').category, 'video');
});

test('all 17 open-source Download commands (including .dla) and aliases are registered in FEI_COMMANDS_CATALOG', () => {
  const downloadCommands = [
    '.dla',
    '.dlall',
    '.alldl',
    '.play',
    '.song',
    '.mp3',
    '.ytmp4',
    '.video',
    '.ytmp3',
    '.audio',
    '.tiktok',
    '.tt',
    '.tikmusic',
    '.ttmp3',
    '.insta',
    '.igdl',
    '.fb',
    '.facebook',
    '.twitter',
    '.xdl',
    '.spotify',
    '.soundcloud',
    '.apk',
    '.fdroid',
    '.wallpaper',
    '.img',
    '.gitclone',
    '.ghrelease',
    '.gdrive',
    '.npmdl',
  ];
  for (const cmd of downloadCommands) {
    const spec = findFeiCommand(cmd);
    assert.ok(spec, `Expected download command ${cmd} to be registered in catalog`);
    assert.equal(spec.sectionKey, 'Download');
  }
});

test('live open-source downloaders and .dla plugin resolve real streams for YouTube, Audio, TikTok, and F-Droid APK', async () => {
  const [yt, audio, tk, apk, dlaHelp] = await Promise.all([
    searchYouTubeVideos('Alan Walker Faded', 2),
    resolveOpenSourceAudioDownload('Alan Walker Faded'),
    resolveTikTokDownload('https://www.tiktok.com/@tiktok/video/7106594312292453675'),
    resolveFDroidApkDownload('telegram'),
    executeDlaCommand({ argString: '', prefix: '.', footer: '⚡ Powered by MR ALI MD' }),
  ]);

  assert.ok(yt.length > 0, 'Expected YouTube search to return live results');
  assert.ok(yt[0].url.includes('youtube.com/watch?v='));

  assert.ok(audio, 'Expected open-source audio resolver to return a stream');
  assert.ok(audio.audioUrl.startsWith('http'), `Expected valid audio stream URL, got ${audio?.audioUrl}`);

  assert.ok(tk, 'Expected TikWM open API to resolve TikTok video');
  assert.ok(tk.videoUrl.startsWith('http'));

  assert.ok(apk, 'Expected F-Droid open API to resolve Android APK');
  assert.ok(apk.apkUrl.startsWith('http'));

  assert.ok(dlaHelp.includes('DLA UNIVERSAL DOWNLOADER'));
});

