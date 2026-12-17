import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTikTokUrl,
  shouldAutoDownloadTikTok,
  formatCompactCount,
  formatDurationSeconds,
  formatAutoTikTokCaption,
  isValidVideoBuffer,
  MIN_TIKTOK_VIDEO_BYTES,
} from './autoTiktok.ts';

test('extractTikTokUrl detects all TikTok video, photo, and short link formats cleanly', () => {
  assert.equal(
    extractTikTokUrl('Check this out https://www.tiktok.com/@mr.ali/video/7345678901234567890?is_from_webapp=1!'),
    'https://www.tiktok.com/@mr.ali/video/7345678901234567890?is_from_webapp=1'
  );
  assert.equal(
    extractTikTokUrl('https://vt.tiktok.com/ZSY9xAbCd/'),
    'https://vt.tiktok.com/ZSY9xAbCd/'
  );
  assert.equal(
    extractTikTokUrl('Bhai ye dekh vm.tiktok.com/ZM6abc123/ mast video ha'),
    'https://vm.tiktok.com/ZM6abc123/'
  );
  assert.equal(
    extractTikTokUrl('https://www.tiktok.com/t/ZTR9xyz12/'),
    'https://www.tiktok.com/t/ZTR9xyz12/'
  );
  assert.equal(
    extractTikTokUrl('https://m.tiktok.com/v/7345678901234567890.html'),
    'https://m.tiktok.com/v/7345678901234567890.html'
  );
  assert.equal(
    extractTikTokUrl('https://www.tiktok.com/@creator/photo/7345678901234567890'),
    'https://www.tiktok.com/@creator/photo/7345678901234567890'
  );

  // Bare homepage / generic routes / non-TikTok links must NOT trigger downloads
  assert.equal(extractTikTokUrl('https://www.tiktok.com/'), null);
  assert.equal(extractTikTokUrl('https://www.tiktok.com/foryou'), null);
  assert.equal(extractTikTokUrl('https://www.tiktok.com/explore'), null);
  assert.equal(extractTikTokUrl('https://youtu.be/dQw4w9WgXcQ'), null);
  assert.equal(extractTikTokUrl('Hello everyone, how are you?'), null);
});

test('shouldAutoDownloadTikTok respects toggle and chat scope (DM / Group / All)', () => {
  const dmJid = '923001234567@s.whatsapp.net';
  const groupJid = '120363012345678901@g.us';

  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'all' }, dmJid), true);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'all' }, groupJid), true);

  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'dm' }, dmJid), true);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'dm' }, groupJid), false);

  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'group' }, dmJid), false);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'group' }, groupJid), true);

  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: false, autoTiktokScope: 'all' }, dmJid), false);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: false, autoTiktokScope: 'all' }, groupJid), false);
  assert.equal(shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'all' }, 'status@broadcast'), false);
  assert.equal(
    shouldAutoDownloadTikTok({ autoTiktok: true, autoTiktokScope: 'all' }, '120363419999888777@newsletter'),
    false
  );
});

test('isValidVideoBuffer accepts valid binary video payloads and rejects HTML/JSON/corrupt buffers', () => {
  const validMp4 = Buffer.alloc(MIN_TIKTOK_VIDEO_BYTES + 1024, 0x11);
  // Write MP4 ftyp header
  validMp4.write('ftypisom', 4, 'ascii');
  assert.equal(isValidVideoBuffer(validMp4, 'video/mp4'), true);

  // HTML error page disguised as response -> REJECTED
  const htmlErr = Buffer.from('<!DOCTYPE html><html><body>403 Forbidden</body></html>'.repeat(300));
  assert.equal(isValidVideoBuffer(htmlErr, 'text/html'), false);
  assert.equal(isValidVideoBuffer(htmlErr, 'application/octet-stream'), false);

  // JSON error payload -> REJECTED
  const jsonErr = Buffer.from('{"error":"rate_limited","msg":"try later"}'.repeat(300));
  assert.equal(isValidVideoBuffer(jsonErr, 'application/json'), false);
  assert.equal(isValidVideoBuffer(jsonErr, ''), false);

  // Tiny buffer -> REJECTED
  assert.equal(isValidVideoBuffer(Buffer.alloc(100), 'video/mp4'), false);
});

test('formatAutoTikTokCaption, formatCompactCount, and formatDurationSeconds render VIP metadata', () => {
  assert.equal(formatCompactCount(1_520_000), '1.5M');
  assert.equal(formatCompactCount(25_000), '25K');
  assert.equal(formatCompactCount(842), '842');
  assert.equal(formatDurationSeconds(75), '1:15');
  assert.equal(formatDurationSeconds(9), '0:09');

  const caption = formatAutoTikTokCaption(
    {
      url: 'https://vt.tiktok.com/ZSY9xAbCd/',
      hdUrl: 'https://cdn.example.com/hd.mp4',
      title: 'Amazing mountain sunset view #viral',
      authorHandle: 'hamza_official',
      durationSec: 28,
      views: 1_250_000,
      likes: 94_500,
      provider: 'tikwm',
    },
    { botName: 'HAMZA MD', prefix: '!', isHd: true }
  );

  assert.ok(caption.includes('HAMZA MD • TIKTOK VIP'));
  assert.ok(caption.includes('HD 1080p • No Watermark'));
  assert.ok(caption.includes('@hamza_official'));
  assert.ok(caption.includes('1.3M'));
  assert.ok(caption.includes('!autotiktok off'));
});

test('parseSiputzxResponse and parseRuhendResponse extract real HD and SD no-watermark URLs accurately', async () => {
  const { parseSiputzxResponse, parseRuhendResponse } = await import('./autoTiktok.ts');

  const sipParsed = parseSiputzxResponse(
    {
      status: true,
      data: {
        type: 'video',
        username: 'creator1',
        author: 'Creator One',
        description: 'Cool clip',
        video: {
          hd: { url: 'https://fastdl.muscdn.app/hd.mp4', source: 'https://v16.tokcdn.com/hd.mp4' },
          sd: { url: 'https://fastdl.muscdn.app/sd.mp4', source: 'https://v16m.tiktokcdn-us.com/sd.mp4' },
        },
        images: [],
      },
    },
    'https://vt.tiktok.com/ZSY9xAbCd/'
  );
  assert.ok(sipParsed);
  assert.equal(sipParsed?.hdUrl, 'https://fastdl.muscdn.app/hd.mp4');
  assert.equal(sipParsed?.sdUrl, 'https://fastdl.muscdn.app/sd.mp4');
  assert.equal(sipParsed?.authorHandle, 'creator1');
  assert.equal(sipParsed?.provider, 'siputzx');

  const ruhendParsed = parseRuhendResponse(
    {
      title: 'Test TikTok',
      author: 'TikTok',
      username: 'tiktok',
      views: '598.732',
      like: '98.923',
      video: 'https://www.tikwm.com/video/media/play/123.mp4',
      video_hd: 'https://www.tikwm.com/video/media/hdplay/123.mp4',
    },
    'https://www.tiktok.com/@tiktok/video/123'
  );
  assert.ok(ruhendParsed);
  assert.equal(ruhendParsed?.hdUrl, 'https://www.tikwm.com/video/media/hdplay/123.mp4');
  assert.equal(ruhendParsed?.sdUrl, 'https://www.tikwm.com/video/media/play/123.mp4');
  assert.equal(ruhendParsed?.views, 598732);
  assert.equal(ruhendParsed?.likes, 98923);

  const { parseDavidCyrilTikTokResponse } = await import('./autoTiktok.ts');
  const dcParsed = parseDavidCyrilTikTokResponse(
    {
      status: 200,
      success: true,
      result: {
        title: 'Fast TikTok Video',
        author: 'Ali Creator',
        username: 'ali_dev',
        video: 'https://apis.davidcyril.name.ng/download/proxy?url=https%3A%2F%2Fv16.tiktok.com%2Fclip.mp4',
        music: 'https://apis.davidcyril.name.ng/audio.mp3',
      },
    },
    'https://vt.tiktok.com/ZSY9xAbCd/'
  );
  assert.ok(dcParsed);
  assert.equal(dcParsed?.provider, 'davidcyril');
  assert.ok(dcParsed?.hdUrl?.includes('davidcyril'));
  assert.equal(dcParsed?.authorHandle, 'ali_dev');

  // Custom maxBytes allows 26 MB social videos while default 24 MB cap still rejects them
  const largeBuf = Buffer.alloc(26 * 1024 * 1024, 0x22);
  largeBuf.write('ftypisom', 4, 'ascii');
  assert.equal(isValidVideoBuffer(largeBuf, 'video/mp4'), false);
  assert.equal(isValidVideoBuffer(largeBuf, 'video/mp4', 36 * 1024 * 1024), true);
});

test('All Auto TikTok controls (on, off, dm, dm off, group, groups, group off, all, att) persist in SQLite & gate chats accurately', async () => {
  const { applyAutoTikTokCommandAction, buildChannelForwardContext } = await import('./autoTiktok.ts');
  const { parseSessionFeatureCommand } = await import('./sessionFeatures.ts');
  const { botDb } = await import('../server/db.ts');

  const testPhone = '923999888777';
  const dmJid = '923112223344@s.whatsapp.net';
  const groupJid = '120363098765432100@g.us';

  const runCmd = (raw: string, prefix = '.') => {
    const parsed = parseSessionFeatureCommand(raw, prefix);
    assert.equal(parsed.matched, true, `Expected "${raw}" to match`);
    assert.equal(parsed.type, 'autotiktok');
    assert.equal(parsed.ownerOnly, true);
    const current = botDb.getSessionFeaturePrefs(testPhone);
    const tr = applyAutoTikTokCommandAction(current, parsed.subCommand, parsed.args?.[1]);
    assert.equal(tr.handled, true, `Expected "${raw}" transition to be handled`);
    return botDb.updateSessionFeaturePrefs(testPhone, tr.patch!);
  };

  // 1) Fresh session defaults to ON for ALL (DM + Groups)
  botDb.updateSessionFeaturePrefs(testPhone, { autoTiktok: true, autoTiktokScope: 'all' });
  let prefs = botDb.getSessionFeaturePrefs(testPhone);
  assert.equal(shouldAutoDownloadTikTok(prefs, dmJid), true);
  assert.equal(shouldAutoDownloadTikTok(prefs, groupJid), true);

  // 2) .autotiktok off -> blocks BOTH DM and Group
  prefs = runCmd('.autotiktok off');
  assert.equal(prefs.autoTiktok, false);
  assert.equal(shouldAutoDownloadTikTok(botDb.getSessionFeaturePrefs(testPhone), dmJid), false);
  assert.equal(shouldAutoDownloadTikTok(botDb.getSessionFeaturePrefs(testPhone), groupJid), false);

  // 3) .autotiktok on -> re-enables for previous scope (all)
  prefs = runCmd('.autotiktok on');
  assert.equal(prefs.autoTiktok, true);
  assert.equal(prefs.autoTiktokScope, 'all');
  assert.equal(shouldAutoDownloadTikTok(prefs, dmJid), true);
  assert.equal(shouldAutoDownloadTikTok(prefs, groupJid), true);

  // 4) .autotiktok dm -> allows DM ONLY, blocks Groups
  prefs = runCmd('.autotiktok dm');
  assert.equal(prefs.autoTiktok, true);
  assert.equal(prefs.autoTiktokScope, 'dm');
  assert.equal(shouldAutoDownloadTikTok(prefs, dmJid), true);
  assert.equal(shouldAutoDownloadTikTok(prefs, groupJid), false);

  // 5) .autotiktok group / .autotiktok groups -> allows Groups ONLY, blocks DM
  prefs = runCmd('.autotiktok group');
  assert.equal(prefs.autoTiktok, true);
  assert.equal(prefs.autoTiktokScope, 'group');
  assert.equal(shouldAutoDownloadTikTok(prefs, dmJid), false);
  assert.equal(shouldAutoDownloadTikTok(prefs, groupJid), true);

  prefs = runCmd('.autotiktok groups');
  assert.equal(prefs.autoTiktokScope, 'group');

  // 6) .autotiktok all -> allows BOTH DM and Groups
  prefs = runCmd('.autotiktok all');
  assert.equal(prefs.autoTiktok, true);
  assert.equal(prefs.autoTiktokScope, 'all');
  assert.equal(shouldAutoDownloadTikTok(prefs, dmJid), true);
  assert.equal(shouldAutoDownloadTikTok(prefs, groupJid), true);

  // 7) .autotiktok dm off (while all) -> disables DM, keeps Groups ON
  prefs = runCmd('.autotiktok dm off');
  assert.equal(prefs.autoTiktok, true);
  assert.equal(prefs.autoTiktokScope, 'group');
  assert.equal(shouldAutoDownloadTikTok(prefs, dmJid), false);
  assert.equal(shouldAutoDownloadTikTok(prefs, groupJid), true);

  // 8) .autotiktok group off (while group-only) -> turns completely OFF
  prefs = runCmd('.autotiktok group off');
  assert.equal(prefs.autoTiktok, false);
  assert.equal(shouldAutoDownloadTikTok(prefs, dmJid), false);
  assert.equal(shouldAutoDownloadTikTok(prefs, groupJid), false);

  // 9) Short alias .att with custom prefix '!' works identically
  prefs = runCmd('!att all', '!');
  assert.equal(prefs.autoTiktok, true);
  assert.equal(prefs.autoTiktokScope, 'all');
  prefs = runCmd('!att off', '!');
  assert.equal(prefs.autoTiktok, false);

  // 10) Channel forward contextInfo carries official newsletter badge
  const fwdCtx = buildChannelForwardContext({
    newsletterJid: '120363403978278535@newsletter',
    newsletterName: 'MR ALI MD Official',
  });
  assert.equal(fwdCtx.isForwarded, true);
  assert.equal(fwdCtx.forwardingScore, 999);
  assert.equal(fwdCtx.forwardedNewsletterMessageInfo.newsletterJid, '120363403978278535@newsletter');
  assert.equal(fwdCtx.forwardedNewsletterMessageInfo.newsletterName, 'MR ALI MD Official');
});

test('normalizeNewsletterJid, buildChannelForwardContextOrFallback, and buildViewChannelInteractiveButton guarantee official channel forwarding + View channel button on TikTok videos', async () => {
  const {
    normalizeNewsletterJid,
    buildChannelForwardContextOrFallback,
    buildViewChannelInteractiveButton,
    formatAutoTikTokCaption,
    DEFAULT_OFFICIAL_CHANNEL_URL,
  } = await import('./autoTiktok.ts');
  const { buildBrandConfig, sanitizeOutgoingPayload } = await import('./brandingSanitizer.ts');

  assert.equal(normalizeNewsletterJid('120363999888777666@newsletter'), '120363999888777666@newsletter');
  assert.equal(normalizeNewsletterJid('120363999888777666'), '120363999888777666@newsletter');
  assert.equal(normalizeNewsletterJid(''), '');
  assert.equal(normalizeNewsletterJid('not-a-jid'), '');

  // 1) Resolved newsletter JID produces real forwardedNewsletterMessageInfo with contentType=1 (UPDATE)
  const resolvedCtx = buildChannelForwardContextOrFallback({
    newsletterJid: '120363999888777666@newsletter',
    newsletterName: 'ALI-MD Official',
    channelUrl: DEFAULT_OFFICIAL_CHANNEL_URL,
    botName: 'ALI-MD BOT',
  });
  assert.equal(resolvedCtx.isForwarded, true);
  assert.equal(resolvedCtx.forwardingScore, 999);
  assert.equal(resolvedCtx.forwardedNewsletterMessageInfo?.newsletterJid, '120363999888777666@newsletter');
  assert.equal(resolvedCtx.forwardedNewsletterMessageInfo?.newsletterName, 'ALI-MD Official');
  assert.equal(resolvedCtx.forwardedNewsletterMessageInfo?.contentType, 1);
  assert.equal(resolvedCtx.externalAdReply, undefined);

  // 2) View channel interactive CTA URL button builds clean payload targeting official channel
  const viewBtn = buildViewChannelInteractiveButton(DEFAULT_OFFICIAL_CHANNEL_URL);
  assert.equal(viewBtn.name, 'cta_url');
  const parsedBtn = JSON.parse(viewBtn.buttonParamsJson);
  assert.equal(parsedBtn.display_text, 'View channel');
  assert.equal(parsedBtn.url, DEFAULT_OFFICIAL_CHANNEL_URL);
  assert.equal(parsedBtn.merchant_url, DEFAULT_OFFICIAL_CHANNEL_URL);

  // 2b) omitFooter strips duplicate footer line for interactive video messages
  const bodyNoFooter = formatAutoTikTokCaption(
    { url: 'https://vt.tiktok.com/abc/', title: 'Test', provider: 'tikwm' },
    { botName: 'ALI-MD BOT', prefix: '.', isHd: true, omitFooter: true }
  );
  assert.equal(bodyNoFooter.includes('autotiktok off'), false);

  // 3) Unresolved / legacy JID falls back to official channel card without leaking legacy JID
  const fallbackCtx = buildChannelForwardContextOrFallback({
    newsletterJid: '120363403978278535@newsletter',
    newsletterName: 'ALI-MD Official',
    channelUrl: DEFAULT_OFFICIAL_CHANNEL_URL,
    botName: 'ALI-MD BOT',
  });
  assert.equal(fallbackCtx.isForwarded, true);
  assert.equal(fallbackCtx.forwardingScore, 999);
  assert.equal(fallbackCtx.forwardedNewsletterMessageInfo, undefined);
  assert.equal(fallbackCtx.externalAdReply?.sourceUrl, DEFAULT_OFFICIAL_CHANNEL_URL);

  // 4) brandingSanitizer NEVER attaches channel forwarding header on video/image media payloads
  //    (prevents foreign channel headers & single-tick drops) and instead embeds the user's official channel link in the caption
  const brandResolved = buildBrandConfig({
    bot_name: 'ALI-MD BOT',
    menu_forward_channel_enabled: 'true',
    menu_forward_channel_jid: '120363999888777666@newsletter',
    menu_forward_channel_name: 'ALI-MD Official',
    menu_forward_channel_link: DEFAULT_OFFICIAL_CHANNEL_URL,
    menu_forward_channel_server_msg_id: '245',
  });
  const sanitizedVideo = sanitizeOutgoingPayload(
    { video: Buffer.from('mp4'), mimetype: 'video/mp4', caption: 'TikTok HD' },
    brandResolved,
    { allowChannelForward: true }
  );
  assert.equal(sanitizedVideo.contextInfo, undefined);
  assert.equal(sanitizedVideo.caption.includes(DEFAULT_OFFICIAL_CHANNEL_URL), true);
  assert.equal(sanitizedVideo.caption.includes('Follow Channel:'), true);

  // Follow & View Channel interactive buttons support custom labels pointing to the user's channel
  const followBtn = buildViewChannelInteractiveButton(DEFAULT_OFFICIAL_CHANNEL_URL, '🟢 Follow Channel');
  const parsedFollowBtn = JSON.parse(followBtn.buttonParamsJson);
  assert.equal(parsedFollowBtn.display_text, '🟢 Follow Channel');
  assert.equal(parsedFollowBtn.url, DEFAULT_OFFICIAL_CHANNEL_URL);

  // 5) brandingSanitizer keeps channel forward / externalAdReply on text/menu payloads
  const brandPending = buildBrandConfig({
    bot_name: 'ALI-MD BOT',
    menu_forward_channel_enabled: 'true',
    menu_forward_channel_jid: '',
    menu_forward_channel_name: 'ALI-MD Official',
    menu_forward_channel_link: DEFAULT_OFFICIAL_CHANNEL_URL,
  });
  const sanitizedPendingVideo = sanitizeOutgoingPayload(
    { video: Buffer.from('mp4'), mimetype: 'video/mp4', caption: 'TikTok HD' },
    brandPending,
    { allowChannelForward: true }
  );
  assert.equal(sanitizedPendingVideo.contextInfo, undefined);
  assert.equal(sanitizedPendingVideo.caption.includes(DEFAULT_OFFICIAL_CHANNEL_URL), true);

  const sanitizedPendingText = sanitizeOutgoingPayload(
    { text: 'ALI-MD Menu' },
    brandPending,
    { allowChannelForward: true }
  );
  assert.equal(sanitizedPendingText.contextInfo?.isForwarded, true);
  assert.equal(sanitizedPendingText.contextInfo?.forwardedNewsletterMessageInfo, undefined);
  assert.equal(sanitizedPendingText.contextInfo?.externalAdReply?.sourceUrl, DEFAULT_OFFICIAL_CHANNEL_URL);
});

test('buildMediaChannelForwardContext, extractNewsletterFromMexPayload, and extractLatestNewsletterServerMsgId handle live WA channel payloads safely', async () => {
  const {
    buildMediaChannelForwardContext,
    extractNewsletterFromMexPayload,
    extractLatestNewsletterServerMsgId,
    DEFAULT_OFFICIAL_CHANNEL_URL,
  } = await import('./autoTiktok.ts');

  // 1) buildMediaChannelForwardContext returns genuine forwardedNewsletterMessageInfo ONLY when JID is resolved
  const mediaCtx = buildMediaChannelForwardContext({
    newsletterJid: '120363419999888777@newsletter',
    newsletterName: 'Ali Gillani',
    channelUrl: DEFAULT_OFFICIAL_CHANNEL_URL,
    serverMessageId: 312,
  });
  assert.deepEqual(mediaCtx, {
    forwardingScore: 999,
    isForwarded: true,
    forwardedNewsletterMessageInfo: {
      newsletterJid: '120363419999888777@newsletter',
      newsletterName: 'Ali Gillani',
      serverMessageId: 312,
      contentType: 1,
    },
  });

  // Never emits externalAdReply when JID is empty or legacy hardcoded JID
  assert.equal(
    buildMediaChannelForwardContext({
      newsletterJid: '',
      newsletterName: 'Ali Gillani',
      channelUrl: DEFAULT_OFFICIAL_CHANNEL_URL,
    }),
    undefined
  );
  assert.equal(
    buildMediaChannelForwardContext({
      newsletterJid: '120363403978278535@newsletter',
      newsletterName: 'Ali Gillani',
      channelUrl: DEFAULT_OFFICIAL_CHANNEL_URL,
    }),
    undefined
  );

  // 2) extractNewsletterFromMexPayload parses direct xwa2_newsletter_metadata responses
  const directMex = extractNewsletterFromMexPayload(
    {
      data: {
        xwa2_newsletter: {
          id: '120363419999888777@newsletter',
          thread_metadata: {
            invite: '0029Vb78kB48kyyJDcRGII1m',
            name: { text: 'Ali Gillani' },
          },
        },
      },
    },
    '0029Vb78kB48kyyJDcRGII1m',
    'Ali Gillani'
  );
  assert.deepEqual(directMex, {
    jid: '120363419999888777@newsletter',
    name: 'Ali Gillani',
  });

  // 3) extractNewsletterFromMexPayload matches the exact channel inside xwa2_newsletter_subscribed list by invite or name
  const subscribedMex = {
    data: {
      xwa2_newsletter_subscribed: [
        {
          id: '120363111111111111@newsletter',
          thread_metadata: {
            invite: '0029VaOTHERCHANNEL123',
            name: { text: 'Other News' },
          },
        },
        {
          id: '120363419999888777@newsletter',
          thread_metadata: {
            invite: '0029Vb78kB48kyyJDcRGII1m',
            name: { text: 'Ali Gillani' },
          },
        },
      ],
    },
  };
  assert.deepEqual(
    extractNewsletterFromMexPayload(subscribedMex, '0029Vb78kB48kyyJDcRGII1m', 'Some Other Label'),
    { jid: '120363419999888777@newsletter', name: 'Ali Gillani' }
  );
  assert.deepEqual(
    extractNewsletterFromMexPayload(subscribedMex, 'UNKNOWN_CODE', 'ali gillani'),
    { jid: '120363419999888777@newsletter', name: 'Ali Gillani' }
  );

  // 4) extractLatestNewsletterServerMsgId extracts highest valid numeric server_id from Baileys newsletterFetchMessages XML
  const fetchedNode = {
    tag: 'iq',
    attrs: { type: 'result' },
    content: [
      {
        tag: 'messages',
        content: [
          { tag: 'message', attrs: { server_id: '105' } },
          { tag: 'message', attrs: { server_id: '248' } },
          { tag: 'message', attrs: { server_id: '199' } },
        ],
      },
    ],
  };
  assert.equal(extractLatestNewsletterServerMsgId(fetchedNode), 248);
  assert.equal(extractLatestNewsletterServerMsgId({ messages: [{ serverMessageId: 412 }] }), 412);
  assert.equal(extractLatestNewsletterServerMsgId(null), undefined);

  // 5) extractNewsletterFromMexPayload merges raw JID string + nested rich node and ignores generic labels in candidate names
  const nestedWithWrapperText = {
    __rawText: 'envelope: 120363419999888777@newsletter',
    nodes: [
      {
        newsletter_id: '120363419999888777@newsletter',
        thread_metadata: {
          name: { text: 'Ali Gillani' },
        },
      },
      {
        channel_id: '120363111111111111@newsletter',
        thread_metadata: {
          name: { text: 'Official WhatsApp Channel' },
        },
      },
    ],
  };
  assert.deepEqual(
    extractNewsletterFromMexPayload(nestedWithWrapperText, '0029Vb78kB48kyyJDcRGII1m', [
      'Official WhatsApp Channel',
      'Ali Gillani',
    ]),
    { jid: '120363419999888777@newsletter', name: 'Ali Gillani' }
  );

  // 6) Short unrelated channel names like "A" must NEVER false-match "Ali Gillani" via substring,
  // and requireMatch:true must never return an unmatched single entry from subscribed channel lists.
  assert.equal(
    extractNewsletterFromMexPayload(
      {
        data: {
          xwa2_newsletter_subscribed: [
            { id: '120363409033956049@newsletter', thread_metadata: { name: { text: 'A' } } },
          ],
        },
      },
      '0029Vb78kB48kyyJDcRGII1m',
      ['Ali Gillani'],
      { requireMatch: true }
    ),
    null
  );
});



