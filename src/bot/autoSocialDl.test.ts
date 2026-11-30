import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSocialMediaUrl,
  shouldAutoDownloadSocial,
  formatAutoSocialCaption,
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
