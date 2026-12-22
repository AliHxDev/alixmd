import fs from 'fs';
import path from 'path';

const targetPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Utils',
  'validate-connection.js'
);

if (!fs.existsSync(targetPath)) {
  console.log('[patch-baileys-smb] Baileys validate-connection.js not found yet; skipping.');
} else {
  let src = fs.readFileSync(targetPath, 'utf-8');

  if (src.includes('SMB_ANDROID') && src.includes('SMBANDROID')) {
    console.log('[patch-baileys-smb] Baileys SMB_ANDROID Business companion patch already applied.');
  } else {
    let changed = false;

    const oldPlatformExpr = `platform: config.browser[1].toLocaleLowerCase().includes('android')
            ? proto.ClientPayload.UserAgent.Platform.ANDROID
            : proto.ClientPayload.UserAgent.Platform.WEB,`;

    const newPlatformExpr = `platform: config.browser[1].toLocaleLowerCase().includes('smbandroid')
            ? proto.ClientPayload.UserAgent.Platform.SMB_ANDROID
            : config.browser[1].toLocaleLowerCase().includes('android')
                ? proto.ClientPayload.UserAgent.Platform.ANDROID
                : proto.ClientPayload.UserAgent.Platform.WEB,`;

    if (src.includes(oldPlatformExpr)) {
      src = src.replace(oldPlatformExpr, newPlatformExpr);
      changed = true;
    }

    const oldPlatformTypeCheck = `if (platformType === 'ANDROID') {
        return proto.DeviceProps.PlatformType.ANDROID_PHONE;
    }`;

    const newPlatformTypeCheck = `if (platformType === 'ANDROID' || platformType === 'SMBANDROID') {
        return proto.DeviceProps.PlatformType.ANDROID_PHONE;
    }`;

    if (src.includes(oldPlatformTypeCheck)) {
      src = src.replace(oldPlatformTypeCheck, newPlatformTypeCheck);
      changed = true;
    }

    if (changed) {
      fs.writeFileSync(targetPath, src, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys SMB_ANDROID Business Android companion patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected Baileys validate-connection.js pattern not found; no changes made.');
    }
  }

  // 1b. Always include webInfo in ClientPayload for SMBAndroid & Android WebSocket companions
  // (Baileys #2782: WhatsApp Business / smba & web.whatsapp.com companion registration requires
  // webInfo alongside Platform.SMB_ANDROID / Platform.ANDROID to avoid "Couldn't link device" / 516).
  let webInfoSrc = fs.readFileSync(targetPath, 'utf-8');
  if (webInfoSrc.includes('__ALIX_WEBINFO_SMB_FIX__')) {
    console.log('[patch-baileys-smb] Baileys webInfo SMB/Android pairing patch already applied.');
  } else {
    const oldWebInfoGuard = `    if (!config.browser[1].toLocaleLowerCase().includes('android')) {
        payload.webInfo = getWebInfo(config);
    }`;
    const newWebInfoGuard = `    // __ALIX_WEBINFO_SMB_FIX__
    payload.webInfo = getWebInfo(config);`;
    if (webInfoSrc.includes(oldWebInfoGuard)) {
      webInfoSrc = webInfoSrc.replace(oldWebInfoGuard, newWebInfoGuard);
      fs.writeFileSync(targetPath, webInfoSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys webInfo SMB/Android pairing patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected Baileys validate-connection.js webInfo guard not found; skipping.');
    }
  }
}

// 2. Patch Baileys Socket/mex.js to safely parse binary/non-JSON w:mex newsletter responses
// Prevents: SyntaxError: Unexpected token ' ', " :12036340"... is not valid JSON
const mexPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Socket',
  'mex.js'
);

if (fs.existsSync(mexPath)) {
  let mexSrc = fs.readFileSync(mexPath, 'utf-8');
  if (mexSrc.includes('__ALIX_SAFE_MEX_PARSE__')) {
    console.log('[patch-baileys-smb] Baileys safe w:mex JSON parser patch already applied.');
  } else {
    const oldMexParse = `    if (child?.content) {
        const data = JSON.parse(child.content.toString());`;

    const newMexParse = `    if (child?.content) {
        // __ALIX_SAFE_MEX_PARSE__
        const __rawText = Buffer.isBuffer(child.content)
            ? child.content.toString('utf-8')
            : child.content instanceof Uint8Array
                ? Buffer.from(child.content.buffer, child.content.byteOffset, child.content.byteLength).toString('utf-8')
                : String(child.content);
        let data = null;
        try {
            data = JSON.parse(__rawText);
        } catch {
            const __firstBrace = __rawText.indexOf('{');
            const __lastBrace = __rawText.lastIndexOf('}');
            if (__firstBrace !== -1 && __lastBrace > __firstBrace) {
                try {
                    data = JSON.parse(__rawText.slice(__firstBrace, __lastBrace + 1));
                } catch {}
            }
            if (!data) {
                const __jidMatch = __rawText.match(/(120363\\d{8,20}@newsletter|\\d{14,22}@newsletter)/i);
                const __fallbackJid = __jidMatch ? __jidMatch[1].toLowerCase() : (variables?.newsletter_id || undefined);
                if (__fallbackJid) {
                    return { id: __fallbackJid, jid: __fallbackJid, __binaryResult: true, __rawText };
                }
                return { __binaryResult: true, __rawText };
            }
        }`;

    if (mexSrc.includes(oldMexParse)) {
      mexSrc = mexSrc.replace(oldMexParse, newMexParse);
      fs.writeFileSync(mexPath, mexSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys safe w:mex binary-fallback parser patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected Baileys mex.js pattern not found; skipping mex patch.');
    }
  }
}

// 3. Patch Baileys Socket/messages-send.js to fix refreshMediaConn poisoned-promise bug!
// Without this, a single transient 429 rate-overlimit on media_conn leaves `mediaConn`
// holding a permanently rejected Promise, causing EVERY subsequent media command
// (.song, .kiss, .video, .tiktok, .menu, .sticker) to fail forever with `rate-overlimit`.
const messagesSendPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Socket',
  'messages-send.js'
);

if (fs.existsSync(messagesSendPath)) {
  let msgSendSrc = fs.readFileSync(messagesSendPath, 'utf-8');
  if (msgSendSrc.includes('__ALIX_SAFE_MEDIA_CONN__') || !msgSendSrc.includes('const refreshMediaConn')) {
    console.log('[patch-baileys-smb] Baileys safe refreshMediaConn handled natively (v7.2+ base socket mutex).');
  } else {
    const oldRefreshMediaConn = `    const refreshMediaConn = async (forceGet = false) => {
        const media = await mediaConn;
        if (!media || forceGet || new Date().getTime() - media.fetchDate.getTime() > media.ttl * 1000) {
            mediaConn = (async () => {
                const result = await query({
                    tag: 'iq',
                    attrs: {
                        type: 'set',
                        xmlns: 'w:m',
                        to: S_WHATSAPP_NET
                    },
                    content: [{ tag: 'media_conn', attrs: {} }]
                });
                const mediaConnNode = getBinaryNodeChild(result, 'media_conn');
                // TODO: explore full length of data that whatsapp provides
                const node = {
                    hosts: getBinaryNodeChildren(mediaConnNode, 'host').map(({ attrs }) => ({
                        hostname: attrs.hostname,
                        maxContentLengthBytes: +attrs.maxContentLengthBytes
                    })),
                    auth: mediaConnNode.attrs.auth,
                    ttl: +mediaConnNode.attrs.ttl,
                    fetchDate: new Date()
                };
                logger.debug('fetched media conn');
                if (node.hosts[0]) {
                    mediaHost = node.hosts[0].hostname;
                }
                return node;
            })();
        }
        return mediaConn;
    };`;

    const newRefreshMediaConn = `    const refreshMediaConn = async (forceGet = false) => {
        // __ALIX_SAFE_MEDIA_CONN__
        let media = undefined;
        if (mediaConn) {
            try {
                media = await mediaConn;
            }
            catch {
                mediaConn = undefined;
                media = undefined;
            }
        }
        if (!media || forceGet || new Date().getTime() - media.fetchDate.getTime() > media.ttl * 1000) {
            const pendingFetch = (async () => {
                const result = await query({
                    tag: 'iq',
                    attrs: {
                        type: 'set',
                        xmlns: 'w:m',
                        to: S_WHATSAPP_NET
                    },
                    content: [{ tag: 'media_conn', attrs: {} }]
                });
                const mediaConnNode = getBinaryNodeChild(result, 'media_conn');
                // TODO: explore full length of data that whatsapp provides
                const node = {
                    hosts: getBinaryNodeChildren(mediaConnNode, 'host').map(({ attrs }) => ({
                        hostname: attrs.hostname,
                        maxContentLengthBytes: +attrs.maxContentLengthBytes
                    })),
                    auth: mediaConnNode.attrs.auth,
                    ttl: +mediaConnNode.attrs.ttl,
                    fetchDate: new Date()
                };
                logger.debug('fetched media conn');
                if (node.hosts[0]) {
                    mediaHost = node.hosts[0].hostname;
                }
                return node;
            })();
            mediaConn = pendingFetch;
            pendingFetch.catch(() => {
                if (mediaConn === pendingFetch) {
                    mediaConn = undefined;
                }
            });
        }
        return mediaConn;
    };`;

    if (msgSendSrc.includes(oldRefreshMediaConn)) {
      msgSendSrc = msgSendSrc.replace(oldRefreshMediaConn, newRefreshMediaConn);
      fs.writeFileSync(messagesSendPath, msgSendSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys safe refreshMediaConn (anti-poison) patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected Baileys messages-send.js refreshMediaConn pattern not found; skipping.');
    }
  }
}

// 4. Patch Baileys Socket/socket.js so internal IQ queries (media_conn, USync, encrypt,
// groupMetadata, profilePictureUrl, mex) share a per-socket 429 rate-overlimit backoff gate
// and retry cleanly with fresh message IDs instead of hammering WhatsApp or failing commands.
const socketPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Socket',
  'socket.js'
);

if (fs.existsSync(socketPath)) {
  let socketSrc = fs.readFileSync(socketPath, 'utf-8');
  if (socketSrc.includes('__ALIX_SAFE_QUERY_429__')) {
    console.log('[patch-baileys-smb] Baileys per-socket IQ 429 gate patch already applied.');
  } else {
    const oldQueryBlock = `    /** send a query, and wait for its response. auto-generates message ID if not provided */
    const query = async (node, timeoutMs) => {
        if (!node.attrs.id) {
            node.attrs.id = generateMessageTag();
        }
        const msgId = node.attrs.id;
        const result = await promiseTimeout(timeoutMs, async (resolve, reject) => {
            const result = waitForMessage(msgId, timeoutMs).catch(reject);
            sendNode(node)
                .then(async () => resolve(await result))
                .catch(reject);
        });
        if (result && 'tag' in result) {
            assertNodeErrorFree(result);
        }
        return result;
    };`;

    const newQueryBlock = `    // __ALIX_SAFE_QUERY_429__
    let __alixRateLimitUntil = 0;
    let __alixRateLimitStreak = 0;
    const __alixIsRateOverlimitErr = (err) => {
        if (!err)
            return false;
        const code = err?.output?.statusCode ?? err?.statusCode ?? err?.data;
        if (code === 429 || String(err?.data?.attrs?.code || '') === '429')
            return true;
        const msg = \`\${err?.message || ''} \${err?.output?.payload?.message || ''}\`;
        return /rate[-_\\s]?overlimit|too\\s+many\\s+requests|\\b429\\b/i.test(msg);
    };
    const __alixCanRetryQueryOn429 = (node) => {
        if (!node || node.tag !== 'iq')
            return false;
        const t = String(node.attrs?.type || '').toLowerCase();
        const xmlns = String(node.attrs?.xmlns || '').toLowerCase();
        if (t === 'get')
            return true;
        return xmlns === 'w:m' || xmlns === 'w:mex' || xmlns === 'usync' || xmlns === 'encrypt' || xmlns === 'w:g2' || xmlns === 'w:profile:picture' || xmlns === 'privacy';
    };
    const __alixSleep = (ms) => new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        if (typeof timer?.unref === 'function')
            timer.unref();
    });
    const __alixWaitRateLimitGate = async () => {
        const remaining = __alixRateLimitUntil - Date.now();
        if (remaining > 0 && ws.isOpen) {
            await __alixSleep(Math.min(8500, remaining));
        }
    };
    const __alixNoteRateLimit = () => {
        __alixRateLimitStreak = Math.min(4, __alixRateLimitStreak + 1);
        const baseDelay = Math.min(7500, Math.round(1400 * Math.pow(1.75, __alixRateLimitStreak - 1)));
        const jitter = Math.floor(Math.random() * 450) + 150;
        const delayMs = Math.min(8500, baseDelay + jitter);
        __alixRateLimitUntil = Math.max(__alixRateLimitUntil, Date.now() + delayMs);
        return delayMs;
    };
    /** send a query, and wait for its response. auto-generates message ID if not provided */
    const query = async (node, timeoutMs) => {
        const retryable = __alixCanRetryQueryOn429(node);
        const maxRetries = retryable ? 2 : 0;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            await __alixWaitRateLimitGate();
            const attemptNode = attempt === 0
                ? node
                : { ...node, attrs: { ...(node.attrs || {}), id: generateMessageTag() } };
            if (!attemptNode.attrs.id) {
                attemptNode.attrs.id = generateMessageTag();
            }
            const msgId = attemptNode.attrs.id;
            try {
                const result = await promiseTimeout(timeoutMs, async (resolve, reject) => {
                    const result = waitForMessage(msgId, timeoutMs).catch(reject);
                    sendNode(attemptNode)
                        .then(async () => resolve(await result))
                        .catch(reject);
                });
                if (result && 'tag' in result) {
                    assertNodeErrorFree(result);
                }
                __alixRateLimitStreak = 0;
                return result;
            }
            catch (err) {
                if (__alixIsRateOverlimitErr(err)) {
                    const delayMs = __alixNoteRateLimit();
                    if (attempt < maxRetries && ws.isOpen) {
                        logger?.warn?.({ msgId, attempt: attempt + 1, delayMs, xmlns: node?.attrs?.xmlns }, 'rate-overlimit on IQ query, backing off before retry');
                        await __alixSleep(delayMs);
                        continue;
                    }
                }
                throw err;
            }
        }
    };`;

    const oldReturnTail = `        fetchAccountReachoutTimelock,
        fetchNewChatMessageCap
    };`;

    const newReturnTail = `        fetchAccountReachoutTimelock,
        fetchNewChatMessageCap,
        __alixIsRateLimited: () => Date.now() < __alixRateLimitUntil,
        __alixGetRateLimitUntil: () => __alixRateLimitUntil,
        __alixNoteExternalRateLimit: __alixNoteRateLimit
    };`;

    if (socketSrc.includes(oldQueryBlock) && socketSrc.includes(oldReturnTail)) {
      socketSrc = socketSrc
        .replace(oldQueryBlock, newQueryBlock)
        .replace(oldReturnTail, newReturnTail);
      fs.writeFileSync(socketPath, socketSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys per-socket IQ 429 gate & retry patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected Baileys socket.js query pattern not found; skipping.');
    }
  }
}

// 5. Patch Baileys Utils/companion-reg-client-utils.js so Android / SMBAndroid browser tuples
//    (['Chrome', 'Android', ''] / ['Chrome', 'SMBAndroid', '']) resolve to canonical CHROME ('1')
//    instead of OTHER_WEB_CLIENT ('9') in QR & native pairing registration payloads.
const companionRegUtilsPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Utils',
  'companion-reg-client-utils.js'
);

if (fs.existsSync(companionRegUtilsPath)) {
  let regUtilSrc = fs.readFileSync(companionRegUtilsPath, 'utf-8');
  if (regUtilSrc.includes('__ALIX_COMPANION_PLATFORM_ID_FIX__')) {
    console.log('[patch-baileys-smb] Baileys companion_platform_id Chrome fallback patch already applied.');
  } else {
    const oldGetType = `    return BROWSER_TO_COMPANION_WEB_CLIENT[browserName] || CompanionWebClientType.OTHER_WEB_CLIENT;`;
    const newGetType = `    // __ALIX_COMPANION_PLATFORM_ID_FIX__
    return (
        BROWSER_TO_COMPANION_WEB_CLIENT[browserName] ||
        BROWSER_TO_COMPANION_WEB_CLIENT[os] ||
        CompanionWebClientType.CHROME
    );`;
    if (regUtilSrc.includes(oldGetType)) {
      regUtilSrc = regUtilSrc.replace(oldGetType, newGetType);
      fs.writeFileSync(companionRegUtilsPath, regUtilSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys companion_platform_id Chrome fallback patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected companion-reg-client-utils.js pattern not found; skipping.');
    }
  }
}

// 6. Patch Baileys Socket/messages-recv.js `link_code_companion_reg` handler so non-primary_hello
//    notifications (e.g. refresh_code / timeout / echo lacking primary_identity_pub) never throw
//    Boom('Invalid buffer', 400) and abort the notification loop.
const messagesRecvPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Socket',
  'messages-recv.js'
);

if (fs.existsSync(messagesRecvPath)) {
  let recvSrc = fs.readFileSync(messagesRecvPath, 'utf-8');
  if (
    recvSrc.includes('__ALIX_SAFE_LINK_CODE_REG__') ||
    recvSrc.includes("if (linkCodeCompanionReg?.attrs.stage !== 'primary_hello')")
  ) {
    console.log('[patch-baileys-smb] Baileys safe link_code_companion_reg guard already present (native in v7.2+).');
  } else {
    const oldLinkCodeBlock = `            case 'link_code_companion_reg':
                const linkCodeCompanionReg = getBinaryNodeChild(node, 'link_code_companion_reg');
                const ref = toRequiredBuffer(getBinaryNodeChildBuffer(linkCodeCompanionReg, 'link_code_pairing_ref'));
                const primaryIdentityPublicKey = toRequiredBuffer(getBinaryNodeChildBuffer(linkCodeCompanionReg, 'primary_identity_pub'));
                const primaryEphemeralPublicKeyWrapped = toRequiredBuffer(getBinaryNodeChildBuffer(linkCodeCompanionReg, 'link_code_pairing_wrapped_primary_ephemeral_pub'));`;

    const newLinkCodeBlock = `            case 'link_code_companion_reg':
                // __ALIX_SAFE_LINK_CODE_REG__
                const linkCodeCompanionReg = getBinaryNodeChild(node, 'link_code_companion_reg');
                const __alixLinkStage = linkCodeCompanionReg?.attrs?.stage;
                const __alixRefRaw = getBinaryNodeChildBuffer(linkCodeCompanionReg, 'link_code_pairing_ref');
                const __alixPrimaryIdRaw = getBinaryNodeChildBuffer(linkCodeCompanionReg, 'primary_identity_pub');
                const __alixPrimaryEphRaw = getBinaryNodeChildBuffer(linkCodeCompanionReg, 'link_code_pairing_wrapped_primary_ephemeral_pub');
                if (
                    !linkCodeCompanionReg ||
                    (__alixLinkStage && __alixLinkStage !== 'primary_hello') ||
                    !__alixRefRaw ||
                    !__alixPrimaryIdRaw ||
                    !__alixPrimaryEphRaw ||
                    !authState?.creds?.pairingCode ||
                    !authState?.creds?.pairingEphemeralKeyPair?.private
                ) {
                    logger.debug({ stage: __alixLinkStage }, 'ignoring non-primary_hello link_code_companion_reg notification');
                    break;
                }
                const ref = toRequiredBuffer(__alixRefRaw);
                const primaryIdentityPublicKey = toRequiredBuffer(__alixPrimaryIdRaw);
                const primaryEphemeralPublicKeyWrapped = toRequiredBuffer(__alixPrimaryEphRaw);`;

    if (recvSrc.includes(oldLinkCodeBlock)) {
      recvSrc = recvSrc.replace(oldLinkCodeBlock, newLinkCodeBlock);
      fs.writeFileSync(messagesRecvPath, recvSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys safe link_code_companion_reg guard patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected messages-recv.js link_code_companion_reg pattern not found; skipping.');
    }
  }
}

// 7. Patch Baileys Utils/decode-wa-message.js so Bad MAC / "No matching sessions found for message" /
//    "Invalid PreKey ID" are properly classified as sessionRecordErrors for decryption retry recovery.
const decodeWaMessagePath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Utils',
  'decode-wa-message.js'
);

if (fs.existsSync(decodeWaMessagePath)) {
  let decodeSrc = fs.readFileSync(decodeWaMessagePath, 'utf-8');
  if (decodeSrc.includes('__ALIX_SESSION_RETRY_ERRORS__')) {
    console.log('[patch-baileys-smb] Baileys decode-wa-message decryption retry patch already applied.');
  } else {
    const oldSessionErrCfg = `export const DECRYPTION_RETRY_CONFIG = {
    maxRetries: 3,
    baseDelayMs: 100,
    sessionRecordErrors: ['No session record', 'SessionError: No session record']
};`;
    const newSessionErrCfg = `// __ALIX_SESSION_RETRY_ERRORS__
export const DECRYPTION_RETRY_CONFIG = {
    maxRetries: 3,
    baseDelayMs: 100,
    sessionRecordErrors: [
        'No session record',
        'SessionError: No session record',
        'No matching sessions found for message',
        'Bad MAC',
        'Invalid PreKey ID',
        'Over 2000 messages into the future'
    ]
};`;
    if (decodeSrc.includes(oldSessionErrCfg)) {
      decodeSrc = decodeSrc.replace(oldSessionErrCfg, newSessionErrCfg);
      fs.writeFileSync(decodeWaMessagePath, decodeSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys decode-wa-message Bad MAC decryption retry patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected decode-wa-message.js DECRYPTION_RETRY_CONFIG pattern not found; skipping.');
    }
  }
}

// 8. Patch Baileys Socket/messages-recv.js so Bad MAC / "No matching sessions" retries delete
//    the actual sender's broken PN & LID Signal session (not the @g.us group JID!) and immediately
//    include fresh <keys> + MAC error code so WhatsApp renegotiates a clean ratchet in 1 retry.
if (fs.existsSync(messagesRecvPath)) {
  let recvSrc2 = fs.readFileSync(messagesRecvPath, 'utf-8');
  if (
    recvSrc2.includes('__ALIX_BAD_MAC_SESSION_RECREATION__') ||
    recvSrc2.includes('const sendRetryReceipt = async')
  ) {
    console.log('[patch-baileys-smb] Baileys retry session isolation handled natively (v7.2+ sendRetryReceipt).');
  } else {
    const oldSendRetryHeader = `    const sendRetryRequest = async (node, forceIncludeKeys = false) => {`;
    const newSendRetryHeader = `    const sendRetryRequest = async (node, forceIncludeKeys = false, errorCodeOverride = undefined) => {`;

    const oldRecreateBlock = `        // Check if we should recreate the session
        let shouldRecreateSession = false;
        let recreateReason = '';
        if (enableAutoSessionRecreation && messageRetryManager && retryCount > 1) {
            try {
                // Check if we have a session with this JID
                const sessionId = signalRepository.jidToSignalProtocolAddress(fromJid);
                const hasSession = await signalRepository.validateSession(fromJid);
                const result = messageRetryManager.shouldRecreateSession(fromJid, hasSession.exists);
                shouldRecreateSession = result.recreate;
                recreateReason = result.reason;
                if (shouldRecreateSession) {
                    logger.debug({ fromJid, retryCount, reason: recreateReason }, 'recreating session for retry');
                    // Delete existing session to force recreation
                    await authState.keys.set({ session: { [sessionId]: null } });
                    forceIncludeKeys = true;
                }
            }
            catch (error) {
                logger.warn({ error, fromJid }, 'failed to check session recreation');
            }
        }`;

    const newRecreateBlock = `        // __ALIX_BAD_MAC_SESSION_RECREATION__
        // Check if we should recreate the session (target actual sender peer JID, plus both PN & LID sessions!)
        const __alixPeerJid = node.attrs.participant || fromJid;
        const __alixIsGroupTarget = typeof fromJid === 'string' && fromJid.endsWith('@g.us') && !node.attrs.participant;
        let shouldRecreateSession = false;
        let recreateReason = '';
        if (enableAutoSessionRecreation && messageRetryManager && !__alixIsGroupTarget && (retryCount > 1 || errorCodeOverride !== undefined)) {
            try {
                const __alixTargetJids = new Set([__alixPeerJid]);
                const { senderAlt: __alixAltJid } = extractAddressingContext(node);
                if (__alixAltJid && !__alixAltJid.endsWith('@g.us')) {
                    __alixTargetJids.add(__alixAltJid);
                }
                if (isPnUser(__alixPeerJid)) {
                    const __alixMappedLid = await getLIDForPN(__alixPeerJid).catch(() => null);
                    if (__alixMappedLid) __alixTargetJids.add(__alixMappedLid);
                } else if (isLidUser(__alixPeerJid) && typeof signalRepository?.lidMapping?.getPNForLID === 'function') {
                    const __alixMappedPn = await signalRepository.lidMapping.getPNForLID(__alixPeerJid).catch(() => null);
                    if (__alixMappedPn) __alixTargetJids.add(__alixMappedPn);
                }
                const __alixSessionUpdates = {};
                let __alixHasAnySession = false;
                for (const __candJid of __alixTargetJids) {
                    try {
                        const __sid = signalRepository.jidToSignalProtocolAddress(__candJid);
                        if (__sid) __alixSessionUpdates[__sid] = null;
                        const __v = await signalRepository.validateSession(__candJid);
                        if (__v?.exists) __alixHasAnySession = true;
                    } catch {}
                }
                const result = messageRetryManager.shouldRecreateSession(__alixPeerJid, __alixHasAnySession, errorCodeOverride);
                shouldRecreateSession = result.recreate;
                recreateReason = result.reason;
                if (shouldRecreateSession && Object.keys(__alixSessionUpdates).length > 0) {
                    logger.debug({ peerJid: __alixPeerJid, retryCount, reason: recreateReason }, 'recreating session for retry');
                    await authState.keys.set({ session: __alixSessionUpdates });
                    forceIncludeKeys = true;
                }
            }
            catch (error) {
                logger.warn({ error, peerJid: __alixPeerJid }, 'failed to check session recreation');
            }
        }`;

    const oldRetryAttrError = `                            // ADD ERROR FIELD
                            error: '0'`;
    const newRetryAttrError = `                            // ADD ERROR FIELD
                            error: String(errorCodeOverride ?? 0)`;

    const oldSendRetryCall = `                                const encNode = getBinaryNodeChild(node, 'enc');
                                await sendRetryRequest(node, !encNode);`;
    const newSendRetryCall = `                                const encNode = getBinaryNodeChild(node, 'enc');
                                const __alixStubReason = String(msg?.messageStubParameters?.[0] || '');
                                const __alixRetryErrCode = /bad mac|invalidmessageexception/i.test(__alixStubReason)
                                    ? 7
                                    : /invalid prekey id|missing signedprekey/i.test(__alixStubReason)
                                        ? 3
                                        : /no matching sessions|no session record|no sessions available|over 2000 messages/i.test(__alixStubReason)
                                            ? 7
                                            : undefined;
                                await sendRetryRequest(node, !encNode || __alixRetryErrCode !== undefined, __alixRetryErrCode);`;

    if (
      recvSrc2.includes(oldSendRetryHeader) &&
      recvSrc2.includes(oldRecreateBlock) &&
      recvSrc2.includes(oldRetryAttrError) &&
      recvSrc2.includes(oldSendRetryCall)
    ) {
      recvSrc2 = recvSrc2
        .replace(oldSendRetryHeader, newSendRetryHeader)
        .replace(oldRecreateBlock, newRecreateBlock)
        .replace(oldRetryAttrError, newRetryAttrError)
        .replace(oldSendRetryCall, newSendRetryCall);
      fs.writeFileSync(messagesRecvPath, recvSrc2, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys Bad MAC peer-session & LID-aware retry recreation patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected messages-recv.js sendRetryRequest pattern not found; skipping.');
    }
  }
}

// 9. Patch libsignal/src/session_cipher.js so expected caught-and-rethrown Signal ratchet mismatches
//    (handled cleanly by Baileys retry + SignalDecryptionRecovery) emit throttled warnings instead of
//    flooding stderr with raw "Failed to decrypt..." + "Session error:Error: Bad MAC" stack traces.
const sessionCipherPath = path.resolve(
  process.cwd(),
  'node_modules',
  'libsignal',
  'src',
  'session_cipher.js'
);

if (fs.existsSync(sessionCipherPath)) {
  let cipherSrc = fs.readFileSync(sessionCipherPath, 'utf-8');
  if (cipherSrc.includes('__ALIX_SAFE_LIBSIGNAL_LOG__')) {
    console.log('[patch-baileys-smb] libsignal SessionCipher throttled-warning patch already applied.');
  } else {
    const oldCipherLogBlock = `        console.error("Failed to decrypt message with any known session...");
        for (const e of errs) {
            console.error("Session error:" + e, e.stack);
        }
        throw new errors.SessionError("No matching sessions found for message");`;
    const newCipherLogBlock = `        // __ALIX_SAFE_LIBSIGNAL_LOG__
        const __alixAddr = String(this.addr ? this.addr.toString() : 'unknown');
        const __alixSummary = errs.map((e) => (e && e.message) ? e.message : String(e)).filter(Boolean).join('; ') || 'Bad MAC';
        const __alixWarnMap = SessionCipher.__alixWarnCooldowns || (SessionCipher.__alixWarnCooldowns = new Map());
        const __alixNow = Date.now();
        const __alixLastWarn = __alixWarnMap.get(__alixAddr) || 0;
        if (__alixNow - __alixLastWarn >= 30000) {
            __alixWarnMap.set(__alixAddr, __alixNow);
            if (__alixWarnMap.size > 500) {
                const __oldest = __alixWarnMap.keys().next().value;
                if (__oldest !== undefined) __alixWarnMap.delete(__oldest);
            }
            console.warn(\`[libsignal] Decrypt session mismatch for \${__alixAddr} (\${__alixSummary}) — requesting Signal retry\`);
        }
        throw new errors.SessionError("No matching sessions found for message");`;
    if (cipherSrc.includes(oldCipherLogBlock)) {
      cipherSrc = cipherSrc.replace(oldCipherLogBlock, newCipherLogBlock);
      fs.writeFileSync(sessionCipherPath, cipherSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied libsignal SessionCipher throttled-warning patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected libsignal session_cipher.js log block not found; skipping.');
    }
  }
}

// 10. Patch Baileys Utils/event-buffer.js so live incoming commands/messages (messages.upsert type === 'notify')
//     emit IMMEDIATELY instead of getting trapped inside Baileys' 30s AwaitingInitialSync buffer after pairing!
const eventBufferPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Utils',
  'event-buffer.js'
);

if (fs.existsSync(eventBufferPath)) {
  let evBufSrc = fs.readFileSync(eventBufferPath, 'utf-8');
  if (evBufSrc.includes('__ALIX_LIVE_NOTIFY_UNBUFFER__')) {
    console.log('[patch-baileys-smb] Baileys event-buffer live notify bypass patch already applied.');
  } else {
    const oldEmitBlock = `        emit(event, evData) {
            // Check if this is a messages.upsert with a different type than what's buffered
            // If so, flush the buffered messages first to avoid type overshadowing
            if (event === 'messages.upsert') {
                const { type } = evData;
                const existingUpserts = Object.values(data.messageUpserts);
                if (existingUpserts.length > 0) {
                    const bufferedType = existingUpserts[0].type;
                    if (bufferedType !== type) {
                        logger.debug({ bufferedType, newType: type }, 'messages.upsert type mismatch, emitting buffered messages');
                        // Emit the buffered messages with their correct type
                        ev.emit('event', {
                            'messages.upsert': {
                                messages: existingUpserts.map(m => m.message),
                                type: bufferedType
                            }
                        });
                        // Clear the message upserts from the buffer
                        data.messageUpserts = {};
                    }
                }
            }
            if (isBuffering && BUFFERABLE_EVENT_SET.has(event)) {
                append(data, historyCache, event, evData, logger);
                return true;
            }
            return ev.emit('event', { [event]: evData });
        },`;

    const newEmitBlock = `        emit(event, evData) {
            // __ALIX_LIVE_NOTIFY_UNBUFFER__
            // Never queue live 'notify' messages inside Baileys' 30s initial-sync buffer
            // so freshly paired bots execute commands immediately without buffering stalls.
            if (event === 'messages.upsert') {
                const { type } = evData || {};
                const existingUpserts = Object.values(data.messageUpserts);
                if (existingUpserts.length > 0) {
                    const bufferedType = existingUpserts[0].type;
                    if (bufferedType !== type) {
                        logger.debug({ bufferedType, newType: type }, 'messages.upsert type mismatch, emitting buffered messages');
                        // Emit the buffered messages with their correct type
                        ev.emit('event', {
                            'messages.upsert': {
                                messages: existingUpserts.map(m => m.message),
                                type: bufferedType
                            }
                        });
                        // Clear the message upserts from the buffer
                        data.messageUpserts = {};
                    }
                }
                if (type === 'notify') {
                    return ev.emit('event', { [event]: evData });
                }
            }
            if (isBuffering && BUFFERABLE_EVENT_SET.has(event)) {
                append(data, historyCache, event, evData, logger);
                return true;
            }
            return ev.emit('event', { [event]: evData });
        },`;

    const oldEmitBlockV72 = `            if (isBuffering && (event === 'agent.update' || event === 'chat-assignment.update')) {
                assignmentEvents.push({ [event]: evData });
                return true;
            }
            if (isBuffering && BUFFERABLE_EVENT_SET.has(event)) {
                append(data, historyCache, pendingChatUpdates, absorbedMessageChanges, recoveredMessages, event, evData, logger);
                return true;
            }
            return ev.emit('event', { [event]: evData });
        },`;

    const newEmitBlockV72 = `            // __ALIX_LIVE_NOTIFY_UNBUFFER__
            // Never queue live 'notify' messages inside Baileys' 30s initial-sync buffer
            // so freshly paired bots execute commands immediately without buffering stalls.
            if (event === 'messages.upsert' && evData?.type === 'notify') {
                return ev.emit('event', { [event]: evData });
            }
            if (isBuffering && (event === 'agent.update' || event === 'chat-assignment.update')) {
                assignmentEvents.push({ [event]: evData });
                return true;
            }
            if (isBuffering && BUFFERABLE_EVENT_SET.has(event)) {
                append(data, historyCache, pendingChatUpdates, absorbedMessageChanges, recoveredMessages, event, evData, logger);
                return true;
            }
            return ev.emit('event', { [event]: evData });
        },`;

    if (evBufSrc.includes(oldEmitBlock)) {
      evBufSrc = evBufSrc.replace(oldEmitBlock, newEmitBlock);
      fs.writeFileSync(eventBufferPath, evBufSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys event-buffer live notify bypass patch.');
    } else if (evBufSrc.includes(oldEmitBlockV72)) {
      evBufSrc = evBufSrc.replace(oldEmitBlockV72, newEmitBlockV72);
      fs.writeFileSync(eventBufferPath, evBufSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys v7.2+ event-buffer live notify bypass patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected event-buffer.js emit() pattern not found; skipping.');
    }
  }
}

// 11. Patch Baileys Socket/socket.js so freshly paired sessions never stall 10–30s on "Logging in..."
//     generating & uploading 812 Curve25519 pre-keys before sendPassiveIq('active') and connection:'open'.
//     Uses a fast 100-key initial batch (WhatsApp auto-requests refills via PreKeyLow) and caps the
//     blocking wait at 5s while letting the upload complete cleanly in the background.
if (fs.existsSync(socketPath)) {
  let socketPreKeySrc = fs.readFileSync(socketPath, 'utf-8');
  if (socketPreKeySrc.includes('__ALIX_FAST_INITIAL_PREKEYS__')) {
    console.log('[patch-baileys-smb] Baileys fast initial pre-key login patch already applied.');
  } else {
    const oldPreKeyCountLine = `            if (preKeyCount === 0)
                count = INITIAL_PREKEY_COUNT;`;
    const newPreKeyCountLine = `            // __ALIX_FAST_INITIAL_PREKEYS__
            if (preKeyCount === 0)
                count = Math.min(INITIAL_PREKEY_COUNT, 100);`;

    const oldSuccessUploadCall = `            await uploadPreKeysToServerIfRequired();
            await sendPassiveIq('active');`;
    const newSuccessUploadCall = `            // __ALIX_FAST_INITIAL_PREKEYS__
            const __alixPreKeyTask = uploadPreKeysToServerIfRequired();
            await Promise.race([
                __alixPreKeyTask,
                new Promise((resolve) => {
                    const __t = setTimeout(resolve, 5000);
                    if (typeof __t?.unref === 'function') __t.unref();
                })
            ]);
            await sendPassiveIq('active');`;

    let patched = false;
    if (socketPreKeySrc.includes(oldPreKeyCountLine)) {
      socketPreKeySrc = socketPreKeySrc.replace(oldPreKeyCountLine, newPreKeyCountLine);
      patched = true;
    }
    if (socketPreKeySrc.includes(oldSuccessUploadCall)) {
      socketPreKeySrc = socketPreKeySrc.replace(oldSuccessUploadCall, newSuccessUploadCall);
      patched = true;
    }
    if (patched) {
      fs.writeFileSync(socketPath, socketPreKeySrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys fast initial pre-key login patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected socket.js pre-key login pattern not found; skipping.');
    }
  }
}

// 12. Patch Baileys Socket/messages-recv.js companion_finish IQ to emit structured error details
//     if WhatsApp rejects the phone's pairing confirmation (prevents silent "Logging in..." hangs).
if (fs.existsSync(messagesRecvPath)) {
  let recvFinishSrc = fs.readFileSync(messagesRecvPath, 'utf-8');
  if (recvFinishSrc.includes('__ALIX_LOG_LINK_CODE_ERROR__')) {
    console.log('[patch-baileys-smb] Baileys companion_finish telemetry patch already applied.');
  } else {
    const oldCompanionFinishQuery = `                await query({
                    tag: 'iq',
                    attrs: {
                        to: S_WHATSAPP_NET,
                        type: 'set',
                        id: sock.generateMessageTag(),
                        xmlns: 'md'
                    },
                    content: [
                        {
                            tag: 'link_code_companion_reg',
                            attrs: {
                                jid: authState.creds.me.id,
                                stage: 'companion_finish'
                            },
                            content: [
                                {
                                    tag: 'link_code_pairing_wrapped_key_bundle',
                                    attrs: {},
                                    content: encryptedPayload
                                },
                                {
                                    tag: 'companion_identity_public',
                                    attrs: {},
                                    content: authState.creds.signedIdentityKey.public
                                },
                                {
                                    tag: 'link_code_pairing_ref',
                                    attrs: {},
                                    content: ref
                                }
                            ]
                        }
                    ]
                });
                authState.creds.registered = true;
                ev.emit('creds.update', authState.creds);`;

    const newCompanionFinishQuery = `                // __ALIX_LOG_LINK_CODE_ERROR__
                try {
                    await query({
                        tag: 'iq',
                        attrs: {
                            to: S_WHATSAPP_NET,
                            type: 'set',
                            id: sock.generateMessageTag(),
                            xmlns: 'md'
                        },
                        content: [
                            {
                                tag: 'link_code_companion_reg',
                                attrs: {
                                    jid: authState.creds.me.id,
                                    stage: 'companion_finish'
                                },
                                content: [
                                    {
                                        tag: 'link_code_pairing_wrapped_key_bundle',
                                        attrs: {},
                                        content: encryptedPayload
                                    },
                                    {
                                        tag: 'companion_identity_public',
                                        attrs: {},
                                        content: authState.creds.signedIdentityKey.public
                                    },
                                    {
                                        tag: 'link_code_pairing_ref',
                                        attrs: {},
                                        content: ref
                                    }
                                ]
                            }
                        ]
                    }, 20000);
                }
                catch (__alixFinishErr) {
                    try {
                        sock?.ws?.emit?.('__alix_pair_error', {
                            stage: 'companion_finish',
                            code: __alixFinishErr?.output?.statusCode ?? __alixFinishErr?.data?.attrs?.code ?? null,
                            message: __alixFinishErr?.message || String(__alixFinishErr)
                        });
                    } catch {}
                    throw __alixFinishErr;
                }
                authState.creds.registered = true;
                ev.emit('creds.update', authState.creds);`;

    if (recvFinishSrc.includes(oldCompanionFinishQuery)) {
      recvFinishSrc = recvFinishSrc.replace(oldCompanionFinishQuery, newCompanionFinishQuery);
      fs.writeFileSync(messagesRecvPath, recvFinishSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys companion_finish telemetry & 20s timeout patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected messages-recv.js companion_finish pattern not found; skipping.');
    }
  }
}

// 13. Patch Baileys Socket/socket.js so sendPassiveIq('active') has a bounded 10s timeout and
//     digestKeyBundle() runs non-blocking AFTER connection:'open' instead of delaying login open.
if (fs.existsSync(socketPath)) {
  let socketSuccessSrc = fs.readFileSync(socketPath, 'utf-8');
  if (socketSuccessSrc.includes('__ALIX_NONBLOCKING_CB_SUCCESS__')) {
    console.log('[patch-baileys-smb] Baileys non-blocking CB:success patch already applied.');
  } else {
    const oldPassiveFn = `    const sendPassiveIq = (tag) => query({
        tag: 'iq',
        attrs: {
            to: S_WHATSAPP_NET,
            xmlns: 'passive',
            type: 'set'
        },
        content: [{ tag, attrs: {} }]
    });`;
    const newPassiveFn = `    const sendPassiveIq = (tag, timeoutMs = 10000) => query({
        tag: 'iq',
        attrs: {
            to: S_WHATSAPP_NET,
            xmlns: 'passive',
            type: 'set'
        },
        content: [{ tag, attrs: {} }]
    }, timeoutMs);`;

    const oldDigestBlock = `            await sendPassiveIq('active');
            // After successful login, validate our key-bundle against server
            try {
                await digestKeyBundle();
            }
            catch (e) {
                logger.warn({ e }, 'failed to run digest after login');
            }`;
    const newDigestBlock = `            // __ALIX_NONBLOCKING_CB_SUCCESS__
            await sendPassiveIq('active', 10000);
            // Run key-bundle digest non-blocking so slow servers never delay connection:'open'
            void digestKeyBundle().catch((e) => {
                logger.warn({ e }, 'failed to run digest after login');
            });`;

    if (socketSuccessSrc.includes(oldPassiveFn) && socketSuccessSrc.includes(oldDigestBlock)) {
      socketSuccessSrc = socketSuccessSrc
        .replace(oldPassiveFn, newPassiveFn)
        .replace(oldDigestBlock, newDigestBlock);
      fs.writeFileSync(socketPath, socketSuccessSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys non-blocking CB:success & bounded passive IQ patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected socket.js CB:success pattern not found; skipping.');
    }
  }
}

// 14. Patch Baileys Socket/chats.js resyncAppState so it uses an isolated mutex key (never
//     deadlocking incoming APP_STATE_SYNC_KEY_SHARE transactions keyed by creds.me.id) and
//     bounds each w:sync:app:state IQ to 12s instead of inheriting 45-60s defaultQueryTimeoutMs.
const chatsPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Socket',
  'chats.js'
);

if (fs.existsSync(chatsPath)) {
  let chatsSrc = fs.readFileSync(chatsPath, 'utf-8');
  if (chatsSrc.includes('__ALIX_BOUNDED_RESYNC_APP_STATE__')) {
    console.log('[patch-baileys-smb] Baileys bounded resyncAppState & isolated mutex patch already applied.');
  } else {
    const oldResyncQuery = `                const result = await query({
                    tag: 'iq',
                    attrs: {
                        to: S_WHATSAPP_NET,
                        xmlns: 'w:sync:app:state',
                        type: 'set'
                    },
                    content: [
                        {
                            tag: 'sync',
                            attrs: {},
                            content: nodes
                        }
                    ]
                });`;
    const newResyncQuery = `                // __ALIX_BOUNDED_RESYNC_APP_STATE__
                const result = await query({
                    tag: 'iq',
                    attrs: {
                        to: S_WHATSAPP_NET,
                        xmlns: 'w:sync:app:state',
                        type: 'set'
                    },
                    content: [
                        {
                            tag: 'sync',
                            attrs: {},
                            content: nodes
                        }
                    ]
                }, 12000);`;

    const oldResyncTxKey = `        }, authState?.creds?.me?.id || 'resync-app-state');`;
    const newResyncTxKey = `        }, 'resync-app-state');`;

    const oldAppStateQueryV72 = `    const appStateQuery = async (collection) => {
        const reply = await query({
            tag: 'iq',
            attrs: { to: S_WHATSAPP_NET, xmlns: 'w:sync:app:state', type: 'set' },
            content: [{ tag: 'sync', attrs: {}, content: [collection] }]
        });`;
    const newAppStateQueryV72 = `    const appStateQuery = async (collection) => {
        // __ALIX_BOUNDED_RESYNC_APP_STATE__
        const reply = await query({
            tag: 'iq',
            attrs: { to: S_WHATSAPP_NET, xmlns: 'w:sync:app:state', type: 'set' },
            content: [{ tag: 'sync', attrs: {}, content: [collection] }]
        }, 12000);`;

    if (chatsSrc.includes(oldResyncQuery) && chatsSrc.includes(oldResyncTxKey)) {
      chatsSrc = chatsSrc
        .replace(oldResyncQuery, newResyncQuery)
        .replace(oldResyncTxKey, newResyncTxKey);
      fs.writeFileSync(chatsPath, chatsSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys bounded resyncAppState (12s) & isolated mutex patch.');
    } else if (chatsSrc.includes(oldAppStateQueryV72)) {
      chatsSrc = chatsSrc.replace(oldAppStateQueryV72, newAppStateQueryV72);
      fs.writeFileSync(chatsPath, chatsSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys v7.2+ bounded appStateQuery (12s) patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected chats.js resyncAppState pattern not found; skipping.');
    }
  }
}

// 15. Patch Baileys Utils/history.js so slow/failing INITIAL_BOOTSTRAP downloads cannot hang
//     messageMutex indefinitely and starve APP_STATE_SYNC_KEY_SHARE (which freezes "Logging in...").
const historyPath = path.resolve(
  process.cwd(),
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Utils',
  'history.js'
);

if (fs.existsSync(historyPath)) {
  let historySrc = fs.readFileSync(historyPath, 'utf-8');
  if (historySrc.includes('__ALIX_SAFE_HISTORY_SYNC__')) {
    console.log('[patch-baileys-smb] Baileys safe bounded history sync patch already applied.');
  } else {
    const oldHistoryFn = `export const downloadAndProcessHistorySyncNotification = async (msg, options, logger) => {
    let historyMsg;
    if (msg.initialHistBootstrapInlinePayload) {
        historyMsg = proto.HistorySync.decode(await inflatePromise(msg.initialHistBootstrapInlinePayload));
    }
    else {
        historyMsg = await downloadHistory(msg, options);
    }
    return processHistoryMessage(historyMsg, logger);
};`;
    const newHistoryFn = `export const downloadAndProcessHistorySyncNotification = async (msg, options, logger) => {
    // __ALIX_SAFE_HISTORY_SYNC__
    try {
        let historyMsg;
        if (msg?.initialHistBootstrapInlinePayload) {
            historyMsg = proto.HistorySync.decode(await inflatePromise(msg.initialHistBootstrapInlinePayload));
        }
        else {
            historyMsg = await Promise.race([
                downloadHistory(msg, options),
                new Promise((_, reject) => {
                    const __t = setTimeout(() => reject(new Error('history_sync_download_timeout')), 10000);
                    if (typeof __t?.unref === 'function') __t.unref();
                })
            ]);
        }
        return processHistoryMessage(historyMsg, logger);
    }
    catch (err) {
        logger?.warn?.({ err: err?.message, syncType: msg?.syncType }, 'history sync skipped after timeout/error to keep login responsive');
        return {
            chats: [],
            contacts: [],
            messages: [],
            lidPnMappings: [],
            pastParticipants: [],
            syncType: msg?.syncType,
            progress: msg?.progress
        };
    }
};`;

    const oldHistoryFnV72 = `export const downloadAndProcessHistorySyncNotification = async (msg, options, logger, host) => {
    let historyMsg;
    if (msg.initialHistBootstrapInlinePayload) {
        historyMsg = proto.HistorySync.decode(await inflatePromise(msg.initialHistBootstrapInlinePayload));
    }
    else {
        historyMsg = await downloadHistory(msg, options, host);
    }
    return processHistoryMessage(historyMsg, logger);
};`;
    const newHistoryFnV72 = `export const downloadAndProcessHistorySyncNotification = async (msg, options, logger, host) => {
    // __ALIX_SAFE_HISTORY_SYNC__
    try {
        let historyMsg;
        if (msg?.initialHistBootstrapInlinePayload) {
            historyMsg = proto.HistorySync.decode(await inflatePromise(msg.initialHistBootstrapInlinePayload));
        }
        else {
            historyMsg = await Promise.race([
                downloadHistory(msg, options, host),
                new Promise((_, reject) => {
                    const __t = setTimeout(() => reject(new Error('history_sync_download_timeout')), 10000);
                    if (typeof __t?.unref === 'function') __t.unref();
                })
            ]);
        }
        return processHistoryMessage(historyMsg, logger);
    }
    catch (err) {
        logger?.warn?.({ err: err?.message, syncType: msg?.syncType }, 'history sync skipped after timeout/error to keep login responsive');
        return {
            chats: [],
            contacts: [],
            messages: [],
            lidPnMappings: [],
            pastParticipants: [],
            syncType: msg?.syncType,
            progress: msg?.progress
        };
    }
};`;

    if (historySrc.includes(oldHistoryFn)) {
      historySrc = historySrc.replace(oldHistoryFn, newHistoryFn);
      fs.writeFileSync(historyPath, historySrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys safe bounded history sync (10s) patch.');
    } else if (historySrc.includes(oldHistoryFnV72)) {
      historySrc = historySrc.replace(oldHistoryFnV72, newHistoryFnV72);
      fs.writeFileSync(historyPath, historySrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys v7.2+ safe bounded history sync (10s) patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected history.js downloadAndProcessHistorySyncNotification pattern not found; skipping.');
    }
  }
}

// 16. Patch Baileys Socket/messages-recv.js sendMessageAck so pre-login notifications
//     (before creds.me is populated) do not throw TypeError reading authState.creds.me.id.
if (fs.existsSync(messagesRecvPath)) {
  let recvAckSrc = fs.readFileSync(messagesRecvPath, 'utf-8');
  if (recvAckSrc.includes('__ALIX_SAFE_SEND_ACK__') || recvAckSrc.includes('authState.creds.me?.id')) {
    console.log('[patch-baileys-smb] Baileys safe sendMessageAck optional-chaining patch already applied.');
  } else {
    const oldAckLine = `    const sendMessageAck = async (node, errorCode) => {
        const stanza = buildAckStanza(node, errorCode, authState.creds.me.id);`;
    const newAckLine = `    const sendMessageAck = async (node, errorCode) => {
        // __ALIX_SAFE_SEND_ACK__
        const stanza = buildAckStanza(node, errorCode, authState.creds.me?.id);`;
    if (recvAckSrc.includes(oldAckLine)) {
      recvAckSrc = recvAckSrc.replace(oldAckLine, newAckLine);
      fs.writeFileSync(messagesRecvPath, recvAckSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys safe sendMessageAck (creds.me?.id) patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected messages-recv.js sendMessageAck pattern not found; skipping.');
    }
  }
}

// 17. Patch Baileys Socket/socket.js to acknowledge `CB:notification,type:companion_reg_refresh`
//     (sent by WhatsApp during modern linking handshakes; missing in Baileys 7.0.1).
if (fs.existsSync(socketPath)) {
  let socketRefreshSrc = fs.readFileSync(socketPath, 'utf-8');
  if (socketRefreshSrc.includes('CB:notification,type:companion_reg_refresh')) {
    console.log('[patch-baileys-smb] Baileys companion_reg_refresh handler already present.');
  } else {
    const oldPairSuccessTail = `            await sendNode(reply);
            void sendUnifiedSession();
        }
        catch (error) {
            logger.info({ trace: error.stack }, 'error in pairing');
            void end(error);
        }
    });`;
    const newPairSuccessTail = `            await sendNode(reply);
            void sendUnifiedSession();
        }
        catch (error) {
            logger.info({ trace: error.stack }, 'error in pairing');
            void end(error);
        }
    });
    // __ALIX_COMPANION_REG_REFRESH__
    ws.on('CB:notification,type:companion_reg_refresh', async (node) => {
        try {
            if (node?.attrs?.id) {
                await sendNode({
                    tag: 'ack',
                    attrs: {
                        id: node.attrs.id,
                        to: node.attrs.from || S_WHATSAPP_NET,
                        class: 'notification',
                        type: 'companion_reg_refresh'
                    }
                });
            }
            logger.debug({ id: node?.attrs?.id }, 'acknowledged companion_reg_refresh notification');
        }
        catch (err) {
            logger.warn({ err }, 'failed to acknowledge companion_reg_refresh notification');
        }
    });`;
    if (socketRefreshSrc.includes(oldPairSuccessTail)) {
      socketRefreshSrc = socketRefreshSrc.replace(oldPairSuccessTail, newPairSuccessTail);
      fs.writeFileSync(socketPath, socketRefreshSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys companion_reg_refresh notification ack patch.');
    } else {
      console.warn('[patch-baileys-smb] Expected socket.js pair-success anchor not found; skipping.');
    }
  }
}

// 18. Patch Baileys Socket/messages-recv.js so any failure during primary_hello crypto derivation
//     (decipherLinkPublicKey / Curve.sharedKey / aesEncryptGCM / missing creds.me.id) also emits
//     `__alix_pair_error` immediately instead of crashing silently and stalling for 28s.
if (fs.existsSync(messagesRecvPath)) {
  let recvHelloSrc = fs.readFileSync(messagesRecvPath, 'utf-8');
  if (recvHelloSrc.includes('__ALIX_PRIMARY_HELLO_TRY__')) {
    console.log('[patch-baileys-smb] Baileys primary_hello crypto error telemetry patch already applied.');
  } else {
    const oldHelloStart = `                    !authState?.creds?.pairingCode ||
                    !authState?.creds?.pairingEphemeralKeyPair?.private
                ) {
                    logger.debug({ stage: __alixLinkStage }, 'ignoring non-primary_hello link_code_companion_reg notification');
                    break;
                }
                const ref = toRequiredBuffer(__alixRefRaw);`;
    const newHelloStart = `                    !authState?.creds?.pairingCode ||
                    !authState?.creds?.pairingEphemeralKeyPair?.private ||
                    !authState?.creds?.me?.id
                ) {
                    logger.debug({ stage: __alixLinkStage }, 'ignoring non-primary_hello link_code_companion_reg notification');
                    break;
                }
                // __ALIX_PRIMARY_HELLO_TRY__
                try {
                const ref = toRequiredBuffer(__alixRefRaw);`;

    const oldHelloEnd = `                authState.creds.registered = true;
                ev.emit('creds.update', authState.creds);
                break;
            case 'privacy_token':`;
    const newHelloEnd = `                authState.creds.registered = true;
                ev.emit('creds.update', authState.creds);
                }
                catch (__alixHelloErr) {
                    try {
                        if (!__alixHelloErr?.__alixPairErrorEmitted) {
                            __alixHelloErr && (__alixHelloErr.__alixPairErrorEmitted = true);
                            sock?.ws?.emit?.('__alix_pair_error', {
                                stage: 'companion_finish',
                                code: __alixHelloErr?.output?.statusCode ?? __alixHelloErr?.data?.attrs?.code ?? null,
                                message: __alixHelloErr?.message || String(__alixHelloErr)
                            });
                        }
                    } catch {}
                    throw __alixHelloErr;
                }
                break;
            case 'privacy_token':`;

    if (recvHelloSrc.includes(oldHelloStart) && recvHelloSrc.includes(oldHelloEnd)) {
      recvHelloSrc = recvHelloSrc
        .replace(oldHelloStart, newHelloStart)
        .replace(oldHelloEnd, newHelloEnd);
      const oldInnerEmit = `                    try {
                        sock?.ws?.emit?.('__alix_pair_error', {`;
      const newInnerEmit = `                    try {
                        __alixFinishErr && (__alixFinishErr.__alixPairErrorEmitted = true);
                        sock?.ws?.emit?.('__alix_pair_error', {`;
      if (recvHelloSrc.includes(oldInnerEmit)) {
        recvHelloSrc = recvHelloSrc.replace(oldInnerEmit, newInnerEmit);
      }
      fs.writeFileSync(messagesRecvPath, recvHelloSrc, 'utf-8');
      console.log('[patch-baileys-smb] Applied Baileys primary_hello crypto error telemetry & creds.me.id guard.');
    } else {
      console.warn('[patch-baileys-smb] Expected messages-recv.js primary_hello block not found; skipping.');
    }
  }
}

