import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSocialMediaUrl,
  shouldAutoDownloadSocial,
  formatAutoSocialCaption,
  inspectMediaTokenUrl,
} from './autoSocialDl.ts';

test('extractSocialMediaUrl detects Instagram Reels/Posts, Facebook Reels/Watch/Videos, and YouTube Shorts/Watch URLs', () => {
  // Instagram
  const igReel = extractSocialMediaUrl('Check out this reel https://www.instagram.com/reel/C8abc123XYZ/?igsh=abc');
  assert.ok(igReel);
  assert.equal(igReel.platform, 'instagram');
  assert.ok(igReel.url.startsWith('https://www.instagram.com/reel/C8abc123XYZ/'));

  const igShare = extractSocialMediaUrl('https://instagram.com/share/reel/BAA123xyz');
  assert.ok(igShare);
  assert.equal(igShare.platform, 'instagram');

  const igReelsShare = extractSocialMediaUrl('.autodl https://www.instagram.com/share/reels/C9xyz123/');
  assert.ok(igReelsShare);
  assert.equal(igReelsShare.platform, 'instagram');

  // Facebook
  const fbReel = extractSocialMediaUrl('Watch https://www.facebook.com/reel/123456789012345/');
  assert.ok(fbReel);
  assert.equal(fbReel.platform, 'facebook');

  const fbWatch = extractSocialMediaUrl('Funny video https://fb.watch/xYz123AbC/');
  assert.ok(fbWatch);
  assert.equal(fbWatch.platform, 'facebook');

  const fbShare = extractSocialMediaUrl('https://www.facebook.com/share/v/15abcXYZ/');
  assert.ok(fbShare);
  assert.equal(fbShare.platform, 'facebook');

  const fbGenericShare = extractSocialMediaUrl('.autodl https://www.facebook.com/share/18AbCdEf/');
  assert.ok(fbGenericShare);
  assert.equal(fbGenericShare.platform, 'facebook');

  // YouTube
  const ytShort = extractSocialMediaUrl('YT Short: https://youtube.com/shorts/dQw4w9WgXcQ?feature=share');
  assert.ok(ytShort);
  assert.equal(ytShort.platform, 'youtube');

  const ytShortLink = extractSocialMediaUrl('https://youtu.be/dQw4w9WgXcQ');
  assert.ok(ytShortLink);
  assert.equal(ytShortLink.platform, 'youtube');

  // Non-matching
  assert.equal(extractSocialMediaUrl('Hello friend how are you?'), null);
  assert.equal(extractSocialMediaUrl('https://vm.tiktok.com/ZSmX5K4R9/'), null);
});

test('inspectMediaTokenUrl decodes rapidcdn/snapcdn JWT tokens to classify videos vs images and extract direct CDN URL', () => {
  const videoPayload = Buffer.from(
    JSON.stringify({
      url: 'https://scontent-iad6-1.cdninstagram.com/o1/v/t2/f2/m86/AQPLuQkS3mg.mp4',
      filename: 'snapsave-app_4042688552632777673.mp4',
    })
  ).toString('base64url');
  const videoTokenUrl = `https://d.rapidcdn.app/v2?token=eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.${videoPayload}.sig123`;
  const vInfo = inspectMediaTokenUrl(videoTokenUrl);
  assert.equal(vInfo.isVideo, true);
  assert.equal(vInfo.isImage, false);
  assert.equal(vInfo.directCdnUrl, 'https://scontent-iad6-1.cdninstagram.com/o1/v/t2/f2/m86/AQPLuQkS3mg.mp4');

  const imgPayload = Buffer.from(
    JSON.stringify({
      url: 'https://scontent-iad3-1.cdninstagram.com/v/t51.82787-15/652735574_n.jpg?stp=dst-jpg',
      filename: 'snapsave-app_2428655490961911618.jpg',
    })
  ).toString('base64url');
  const imgTokenUrl = `https://d.rapidcdn.app/v2?token=eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.${imgPayload}.sig456`;
  const iInfo = inspectMediaTokenUrl(imgTokenUrl);
  assert.equal(iInfo.isImage, true);
  assert.equal(iInfo.isVideo, false);
  assert.ok(iInfo.directCdnUrl?.includes('cdninstagram.com'));
});

test('shouldAutoDownloadSocial respects autoDl on/off and scope (all, dm, group)', () => {
  const dmJid = '923001234567@s.whatsapp.net';
  const groupJid = '120363025000000000@g.us';

  assert.equal(shouldAutoDownloadSocial({ autoDl: true, autoDlScope: 'all' }, dmJid), true);
  assert.equal(shouldAutoDownloadSocial({ autoDl: true, autoDlScope: 'all' }, groupJid), true);

  assert.equal(shouldAutoDownloadSocial({ autoDl: true, autoDlScope: 'dm' }, dmJid), true);
  assert.equal(shouldAutoDownloadSocial({ autoDl: true, autoDlScope: 'dm' }, groupJid), false);

  assert.equal(shouldAutoDownloadSocial({ autoDl: true, autoDlScope: 'group' }, dmJid), false);
  assert.equal(shouldAutoDownloadSocial({ autoDl: true, autoDlScope: 'group' }, groupJid), true);

  assert.equal(shouldAutoDownloadSocial({ autoDl: false, autoDlScope: 'all' }, dmJid), false);
  assert.equal(shouldAutoDownloadSocial({ autoDl: false, autoDlScope: 'all' }, groupJid), false);
});

test('formatAutoSocialCaption builds VIP branded caption with platform badge and custom prefix hint', () => {
  const caption = formatAutoSocialCaption({
    platform: 'instagram',
    media: {
      platform: 'instagram',
      sourceUrl: 'https://www.instagram.com/reel/C8abc123XYZ/',
      title: 'Amazing sunset reel',
      author: 'nature_photography',
      provider: 'InstaV2',
    },
    botName: 'MR ALI MD',
    prefix: ',',
    isHd: true,
    sizeBytes: 2 * 1024 * 1024,
  });

  assert.ok(caption.includes('INSTAGRAM REEL'));
  assert.ok(caption.includes('MR ALI MD'));
  assert.ok(caption.includes('nature_photography'));
  assert.ok(caption.includes('Amazing sunset reel'));
  assert.ok(caption.includes(',autodl off'));
});

test('shouldAutoDownloadTikTokLink honors both .autotiktok and .autodl toggles/scopes', async () => {
  const { shouldAutoDownloadTikTokLink } = await import('./autoSocialDl.ts');
  const dmJid = '923001234567@s.whatsapp.net';
  const groupJid = '120363025000000000@g.us';

  // .autodl on covers TikTok even if autoTiktok is false
  assert.equal(
    shouldAutoDownloadTikTokLink({ autoTiktok: false, autoDl: true, autoDlScope: 'all' }, dmJid),
    true
  );
  assert.equal(
    shouldAutoDownloadTikTokLink({ autoTiktok: false, autoDl: true, autoDlScope: 'dm' }, groupJid),
    false
  );
  // Both off -> disabled
  assert.equal(
    shouldAutoDownloadTikTokLink({ autoTiktok: false, autoDl: false }, dmJid),
    false
  );
  // autoTiktok on in group while autoDl off -> group works, dm off
  assert.equal(
    shouldAutoDownloadTikTokLink({ autoTiktok: true, autoTiktokScope: 'group', autoDl: false }, groupJid),
    true
  );
  assert.equal(
    shouldAutoDownloadTikTokLink({ autoTiktok: true, autoTiktokScope: 'group', autoDl: false }, dmJid),
    false
  );
});

test('parseSiputzxFacebookResponse, parseDavidCyrilYouTubeResponse, and parseSiputzxFastdlResponse parse live API schemas accurately', async () => {
  const {
    parseSiputzxFacebookResponse,
    parseDavidCyrilYouTubeResponse,
    parseSiputzxFastdlResponse,
  } = await import('./autoSocialDl.ts');

  const fb = parseSiputzxFacebookResponse(
    {
      status: true,
      data: {
        title: 'Funny FB Clip',
        downloads: [
          { quality: '360p (SD)', type: 'video', url: 'https://dl.snapcdn.app/sd.mp4' },
          { quality: '720p (HD)', type: 'video', url: 'https://dl.snapcdn.app/hd.mp4' },
        ],
      },
    },
    'https://www.facebook.com/watch/?v=12345'
  );
  assert.ok(fb);
  assert.equal(fb?.hdUrl, 'https://dl.snapcdn.app/hd.mp4');
  assert.equal(fb?.sdUrl, 'https://dl.snapcdn.app/sd.mp4');
  assert.equal(fb?.provider, 'siputzx-fbdl');

  const yt = parseDavidCyrilYouTubeResponse(
    {
      success: true,
      result: {
        title: 'Short Demo',
        download_url: 'https://cdn.example.com/short.mp4',
      },
    },
    'https://youtube.com/shorts/aqz-KE-bpKQ'
  );
  assert.ok(yt);
  assert.equal(yt?.hdUrl, 'https://cdn.example.com/short.mp4');
  assert.equal(yt?.provider, 'davidcyril-yt');

  const ig = parseSiputzxFastdlResponse(
    {
      status: true,
      data: {
        title: 'Sunset Reel',
        username: 'traveler',
        media: [{ type: 'video', url: 'https://cdninstagram.com/reel.mp4' }],
      },
    },
    'https://www.instagram.com/reel/ABC123/'
  );
  assert.ok(ig);
  assert.equal(ig?.hdUrl, 'https://cdninstagram.com/reel.mp4');
  assert.equal(ig?.author, 'traveler');
  assert.equal(ig?.provider, 'siputzx-fastdl');
});

