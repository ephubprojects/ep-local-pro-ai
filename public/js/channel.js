/* ============================================================
   EP Local Pro AI — channel.js  v1
   EP HUB Channel — Group voice communication. No login required.
   Member mode    : /channel?c=CHANNELID&m=MEMBERCODE
   Organizer mode : /channel?c=CHANNELID&o=ORGTOKEN
   ============================================================ */

import { db, storage } from '/js/firebase.js';
import {
  collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc, onSnapshot,
  query, where, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js';

// ── URL params ───────────────────────────────────────────────
const params      = new URLSearchParams(window.location.search);
const channelId   = params.get('c');
const memberCode  = params.get('m');   // member mode
const orgToken    = params.get('o');   // organizer mode
const inviteCode  = params.get('j');   // join/invite mode

// ── Identity (set after auth) ─────────────────────────────────
let identity = null;

// ── State ────────────────────────────────────────────────────
const playedSet    = new Set();
let heartbeat      = null;
const PAGE_LOAD_MS = Date.now();
let channelName    = 'EP HUB Channel';  // set after Firestore load

// MediaRecorder
let mediaStream = null;
let recorder    = null;
let audioChunks = [];
let isRecording = false;
let recTimer    = null;

// Audio playback queue
let audioQueue   = [];
let audioPlaying = false;
// Holds resolve() of the current drainAudioQueue Promise so recording
// can cleanly terminate active playback.
let _resolveRxAudio = null;

// PTT hold state — used so stream recovery can auto-start recording
// if the user is still pressing the button when getUserMedia resolves.
let pttHeld       = false;
let micRequesting = false;

// Screen wake lock — prevents iOS from dimming/locking the screen mid-recording,
// which throttles the MediaRecorder and causes cut-off audio.
let _wakeLock = null;
async function _acquireWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try { _wakeLock = await navigator.wakeLock.request('screen'); } catch (_) {}
}
function _releaseWakeLock() {
  _wakeLock?.release().catch(() => {});
  _wakeLock = null;
}

// Separate wake lock for playback — iOS suspends the AudioContext when the screen
// dims, firing onended early and cutting voices off mid-sentence.
let _rxWakeLock = null;
async function _acquireRxWakeLock() {
  if (_rxWakeLock || !('wakeLock' in navigator)) return;
  try { _rxWakeLock = await navigator.wakeLock.request('screen'); } catch (_) {}
}
function _releaseRxWakeLock() {
  _rxWakeLock?.release().catch(() => {});
  _rxWakeLock = null;
}

// AudioContext keepalive — plays a 1-sample silent buffer every 15 s while the
// queue is draining. iOS treats the context as idle and suspends it otherwise.
let _ctxKeepaliveTimer = null;
function _startCtxKeepalive() {
  if (_ctxKeepaliveTimer) return;
  _ctxKeepaliveTimer = setInterval(() => {
    if (!audioPlaying) return;
    const ctx = getRxAudioCtx();
    if (ctx.state === 'suspended') { ctx.resume().catch(() => {}); return; }
    try {
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      src.connect(ctx.destination);
      src.start(0);
    } catch (_) {}
  }, 15_000);
}
function _stopCtxKeepalive() {
  clearInterval(_ctxKeepaliveTimer);
  _ctxKeepaliveTimer = null;
}

// Convert a decoded AudioBuffer to a WAV Blob so it can be played via the
// <audio> element, which survives iOS screen lock (AudioBufferSourceNode does not).
function audioBufferToWav(abuf) {
  const numCh = abuf.numberOfChannels;
  const sr    = abuf.sampleRate;
  const len   = abuf.length * numCh * 2;          // 16-bit PCM
  const ab    = new ArrayBuffer(44 + len);
  const dv    = new DataView(ab);
  const ws    = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); dv.setUint32(4, 36 + len, true); ws(8, 'WAVE');
  ws(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, numCh, true); dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * numCh * 2, true); dv.setUint16(32, numCh * 2, true);
  dv.setUint16(34, 16, true); ws(36, 'data'); dv.setUint32(40, len, true);
  const ch = Array.from({ length: numCh }, (_, i) => abuf.getChannelData(i));
  let off = 44;
  for (let i = 0; i < abuf.length; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, ch[c][i]));
      dv.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true); off += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

// Update the iOS/Android lock-screen media card while a voice is playing.
function _updateMediaSession(fromName) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title:  channelName,
      artist: fromName || 'EP HUB Channel',
    });
    navigator.mediaSession.playbackState = 'playing';
  } catch (_) {}
}

// Persistent <audio> element for URL-based playback.
// MUST be pre-unlocked by a silent play() inside onActivate (a real user gesture)
// so iOS Safari allows async play() calls on it later.
const $chRxAudio = (() => {
  const el = document.createElement('audio');
  el.preload = 'none';
  document.body.appendChild(el);
  return el;
})();

// Silent-looping <audio> element — started on Activate, keeps an iOS media
// session alive between messages so background $chRxAudio.play() calls succeed
// without requiring a fresh user gesture.
const $silentAudio = (() => {
  const el = document.createElement('audio');
  el.loop   = true;
  el.volume = 0.001;   // near-zero but non-zero — iOS ignores true-silent sessions
  el.src    = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
  document.body.appendChild(el);
  return el;
})();

// AudioContext — still used for decodeAudioData (works in suspended state).
let rxAudioCtx    = null;
let rxAudioSource = null;   // kept for stopRxAudio compatibility; not used for playback
let _currentBlobUrl = null; // WAV blob URL in flight; revoked after playback

// Unlock audio on the very first page interaction (touchstart or click).
// This covers members who only want to listen and never press the PTT "Activate"
// button — without this their AudioContext stays locked and they hear nothing.
function _tryUnlockAudio() {
  try {
    $chRxAudio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
    $chRxAudio.play().catch(() => {});
  } catch (_) {}
  try { getRxAudioCtx().resume().catch(() => {}); } catch (_) {}
}
document.addEventListener('touchstart', _tryUnlockAudio, { once: true, passive: true, capture: true });
document.addEventListener('click',      _tryUnlockAudio, { once: true, passive: true, capture: true });

function getRxAudioCtx() {
  if (!rxAudioCtx || rxAudioCtx.state === 'closed') {
    rxAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
    // Auto-resume if iOS suspends the context while audio is queued or playing.
    rxAudioCtx.onstatechange = () => {
      if (rxAudioCtx.state === 'suspended' && (audioPlaying || isRecording)) {
        rxAudioCtx.resume().catch(() => {});
      }
    };
  }
  return rxAudioCtx;
}

function stopRxAudio() {
  if (rxAudioSource) { try { rxAudioSource.stop(); } catch (_) {} rxAudioSource = null; }
  $chRxAudio.pause();
  $chRxAudio.onended = null;
  $chRxAudio.onerror = null;
  $chRxAudio.src  = '';
  $chRxAudio.load();
  if (_currentBlobUrl) { URL.revokeObjectURL(_currentBlobUrl); _currentBlobUrl = null; }
}

// Push notifications
let swRegistration = null;
const VAPID_PUBLIC_KEY = 'BImnaD28aQfG8YdR9_PjwdlPLIfiGk4vfBfbmzo2uDOF21EEgDruZVxBUlupf2ObNL3zP5ATrlEgZDFRlhsEFxY';

// Contacts / targeting
let chSelectedTarget = null;   // null = broadcast all; 'org' = organizer; memberCode = specific member
let chLastSpeakerId  = null;
let chMemberList     = [];
let chContactsOpen   = false;
let orgIsOnline      = false;
let chMyStatus       = 'available'; // 'available' | 'away' | 'dnd'
let chContactSearch  = '';
let orgStatus        = 'available';
let _meetingTimer    = null;

// Registration Manager
let _regCode      = '';
let _regBaseUrl   = '';
let _regFlyerUrl  = '';
let _regEnabled   = false;
let _regUnlocked  = false; // session-level: stays true once code is verified
let _replayEsUrl  = '';
let _replayEnUrl  = '';

// ── DOM ──────────────────────────────────────────────────────
const $loading    = document.getElementById('chLoading');
const $error      = document.getElementById('chError');
const $main       = document.getElementById('chMain');
const $pttBtn     = document.getElementById('chPttBtn');
const $pttHint    = document.getElementById('chPttHint');
const $audioInd   = document.getElementById('chAudioIndicator');
const $audioFrom  = document.getElementById('chAudioFrom');
const $onlineText = document.getElementById('chOnlineText');

// ── Helpers ──────────────────────────────────────────────────
function withTimeout(promise, ms) {
  const err = Object.assign(new Error('timeout'), { isTimeout: true });
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(err), ms))
  ]);
}

// ── Boot ─────────────────────────────────────────────────────
init();

async function init() {
  registerSW();

  // ── iOS home-screen (PWA standalone) URL restore ─────────────────────────
  // iOS 16+ uses the manifest's start_url (/channel) when launching a saved
  // home-screen icon, dropping the user's ?c=&m= query params. We detect this
  // and redirect back to the last known good URL stored in localStorage.
  const isStandalone = navigator.standalone === true
    || matchMedia('(display-mode: standalone)').matches;
  if (isStandalone && !channelId) {
    const saved = localStorage.getItem('chSavedUrl');
    if (saved) { location.replace(saved); return; }
  }
  // Always keep the saved URL fresh so the restore above works next time.
  if (channelId && (memberCode || orgToken)) {
    try { localStorage.setItem('chSavedUrl', location.href); } catch (_) {}
  }

  // Invite/join mode — show join form, skip regular channel init
  if (channelId && inviteCode && !memberCode && !orgToken) {
    return initJoinScreen();
  }

  if (!channelId || (!memberCode && !orgToken)) {
    return showError('Missing Parameters', 'The link you followed is incomplete. Ask your organizer for a new link.');
  }

  // The inline <script> in channel.html already set window._chLoadTimeout.
  // We just need to clear it on success/error so the message doesn't appear
  // after a fast load.
  const _loadTimeout = window._chLoadTimeout ?? null;

  try {
    const channelSnap = await withTimeout(getDoc(doc(db, 'hub_channels', channelId)), 8000);
    if (!channelSnap.exists()) {
      clearTimeout(_loadTimeout);
      return showError('Invalid Link', 'Channel not found. Ask your organizer for a new link.');
    }
    const channelData = channelSnap.data();
    channelName = channelData.name || 'EP HUB Channel';

    if (orgToken) {
      // ── ORGANIZER MODE ───────────────────────────────────────
      if (!channelData.orgToken || channelData.orgToken !== orgToken) {
        return showError('Invalid Link', 'This organizer link is invalid or has been reset.');
      }
      identity = { from: 'org', name: channelData.orgName || 'Organizer', role: 'Channel Organizer', memberId: null };
      markOrgOnline();
      heartbeat = setInterval(markOrgOnline, 30_000);

    } else {
      // ── MEMBER MODE ──────────────────────────────────────────
      const memQ = query(
        collection(db, 'hub_members'),
        where('channelId', '==', channelId),
        where('code', '==', memberCode)
      );
      const memSnap = await withTimeout(getDocs(memQ), 8000);

      if (memSnap.empty) {
        return showError('Invalid Link', 'This link is no longer valid. Ask your organizer for a new one.');
      }

      const memDocSnap = memSnap.docs[0];
      const memData    = memDocSnap.data();

      if (memData.active === false) {
        return showError('Access Removed', 'Your channel access has been removed. Contact your organizer.');
      }

      identity = {
        from:     memberCode,
        name:     memData.name || 'User',
        role:     memData.role || 'Member',
        memberId: memDocSnap.id
      };

      markMemberOnline();
      heartbeat = setInterval(markMemberOnline, 30_000);
    }

    clearTimeout(_loadTimeout);
    document.getElementById('chChannelName').textContent = channelName;
    document.getElementById('chRole').textContent        = identity.role;
    document.getElementById('chNameBadge').textContent   = identity.name;

    showScreen('main');
    initAttachments();
    initStatusBtn();
    initRegPanel();

    loadOnlineList();
    setInterval(loadOnlineList, 30_000);
    loadContacts();
    setInterval(loadContacts, 30_000);
    subscribeMessages();
    wirePtt();

    document.getElementById('chContactsToggle')
      ?.addEventListener('click', toggleContacts);

  } catch (err) {
    clearTimeout(_loadTimeout);
    console.error('channel init error:', err);
    showError(
      err.isTimeout ? 'Connection Timeout' : 'Connection Error',
      'Could not reach the server. Check your internet and tap Retry.',
      true
    );
  }
}

// ── Presence ─────────────────────────────────────────────────
async function markMemberOnline() {
  if (!identity?.memberId) return;
  try {
    await updateDoc(doc(db, 'hub_members', identity.memberId), {
      hubOnline:   true,
      hubLastSeen: serverTimestamp()
    });
  } catch {}
}

async function markOrgOnline() {
  try {
    await updateDoc(doc(db, 'hub_channels', channelId), {
      orgOnline:   true,
      orgLastSeen: serverTimestamp()
    });
  } catch {}
}

async function loadOnlineList() {
  try {
    const now    = Date.now();
    const twoMin = 120_000;
    const names  = [];

    const channelSnap = await getDoc(doc(db, 'hub_channels', channelId));
    if (channelSnap.exists()) {
      const cd = channelSnap.data();
      const ls = cd.orgLastSeen?.toMillis?.() ?? 0;
      if (cd.orgOnline && (now - ls) < twoMin) {
        names.push(identity?.from === 'org' ? 'You (Organizer)' : 'Organizer');
      }
    }

    const memSnap = await getDocs(
      query(collection(db, 'hub_members'), where('channelId', '==', channelId))
    );
    memSnap.docs.forEach(d => {
      const m  = d.data();
      const ls = m.hubLastSeen?.toMillis?.() ?? 0;
      if (m.hubOnline && (now - ls) < twoMin) {
        names.push(m.code === memberCode ? 'You' : (m.name || 'User'));
      }
    });

    $onlineText.textContent = names.length
      ? `${names.length} online: ${names.join(', ')}`
      : 'Only you online';
  } catch {}
}

// ── Message feed ─────────────────────────────────────────────
function subscribeMessages() {
  const q = query(
    collection(db, 'hub_messages'),
    where('channelId', '==', channelId)
  );

  onSnapshot(q, snap => {
    snap.docChanges().forEach(change => {
      const msgId = change.doc.id;
      if (change.type === 'removed') {
        document.getElementById(`ch-msg-${msgId}`)?.remove();
        playedSet.delete(msgId);
        return;
      }
      if (change.type !== 'added') return;
      const data  = change.doc.data();

      if (playedSet.has(msgId)) return;
      playedSet.add(msgId);

      const msgMs = data.createdAt?.toMillis?.() ?? Date.now();
      if (msgMs < PAGE_LOAD_MS - 5000 && !data.scheduledFlyer) return;

      const isMine    = data.from === identity?.from;
      const fromLabel = isMine ? 'You' : (data.fromName || (data.from === 'org' ? 'Organizer' : 'User'));
      const msgType   = data.type || (data.audioUrl || data.audioB64 ? 'voice' : null);

      // For messages from others: apply "to" filter before showing
      if (!isMine && data.to) {
        const toList = Array.isArray(data.to) ? data.to : [data.to];
        if (!toList.includes(identity?.from)) return;
      }

      if (msgType) appendFeedMsg(fromLabel, msgType, data, isMine, msgId);

      if (isMine) return; // own messages: feed only, no audio/notify

      chLastSpeakerId = data.from;

      if (identity?.from !== 'org' && data.to) {
        chSelectedTarget = data.from;
        chContactsOpen   = true;
        document.getElementById('chContacts')?.classList.add('open');
      }

      renderContacts();
      if (!isRecording) updatePttHint();

      if (msgType === 'voice') {
        notifyIncoming(fromLabel);
        if (data.audioUrl) {
          enqueueAudio(fromLabel, data.audioUrl, null);
        } else if (data.audioB64) {
          enqueueAudio(fromLabel, null, { b64: data.audioB64, type: data.mimeType || 'audio/mp4' });
        }
      }
    });
  }, err => {
    console.error('hub_messages snapshot error:', err);
    $pttHint.textContent = '⚠️ Connection error — please refresh the page';
  });
}

function appendFeedMsg(fromLabel, type, data, isMine, msgId) {
  const $feed = document.getElementById('chFeed');
  if (!$feed) return;

  const div = document.createElement('div');
  div.className = 'ch-bubble ' + (isMine ? 'mine' : 'theirs');
  if (msgId) div.id = `ch-msg-${msgId}`;
  if (data.scheduledFlyer) div.classList.add('ch-flyer');

  if (!isMine) {
    const nameEl = document.createElement('div');
    nameEl.className = 'ch-bubble-from';
    nameEl.textContent = fromLabel;
    div.appendChild(nameEl);
  }

  if (type === 'voice') {
    return; // voice is heard, not shown in feed
  } else if (type === 'image') {
    const img = document.createElement('img');
    img.className = 'ch-img';
    img.src = data.imageUrl;
    img.alt = 'Image';
    img.loading = 'lazy';
    img.addEventListener('click', () => window.open(data.imageUrl, '_blank'));
    div.appendChild(img);
    if (data.caption) {
      const cap = document.createElement('div');
      cap.style.cssText = 'margin-top:5px;font-size:12px;opacity:0.85;';
      cap.textContent = data.caption;
      div.appendChild(cap);
    }
  } else if (type === 'link') {
    const a = document.createElement('a');
    a.className = 'ch-link';
    a.href = data.linkUrl || '#';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = data.linkText || data.linkUrl || 'Link';
    div.appendChild(a);
  } else {
    return; // unknown type — skip
  }

  if ((isMine || identity?.from === 'org') && msgId) {
    const delBtn = document.createElement('button');
    delBtn.className = 'ch-delete-btn';
    delBtn.title = 'Delete message';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', async e => {
      e.stopPropagation();
      try {
        await deleteDoc(doc(db, 'hub_messages', msgId));
        div.remove();
      } catch (err) {
        console.error('deleteMsg error:', err);
      }
    });
    div.appendChild(delBtn);
  }

  $feed.appendChild(div);
  $feed.scrollTop = $feed.scrollHeight;
}

async function sendImage(file) {
  if (!file || !identity) return;
  try {
    const ext  = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, 'jpg');
    const iRef = storageRef(storage, `hub_images/${channelId}/${Date.now()}_${identity.from}.${ext}`);
    const snap = await uploadBytes(iRef, file, { contentType: file.type || 'image/jpeg' });
    const imageUrl = await getDownloadURL(snap.ref);

    const payload = {
      channelId,
      type:        'image',
      from:        identity.from,
      fromName:    identity.name,
      imageUrl,
      storagePath: snap.ref.fullPath,
      createdAt:   serverTimestamp()
    };
    if (chSelectedTarget) payload.to = chSelectedTarget;

    await addDoc(collection(db, 'hub_messages'), payload);
    sendChPush(identity.name, payload.to ?? null);
  } catch (err) {
    console.error('sendImage error:', err);
  }
}

async function sendLink(url, text) {
  if (!url || !identity) return;
  if (!url.startsWith('http://') && !url.startsWith('https://')) url = 'https://' + url;
  try {
    const payload = {
      channelId,
      type:      'link',
      from:      identity.from,
      fromName:  identity.name,
      linkUrl:   url,
      linkText:  text || url,
      createdAt: serverTimestamp()
    };
    if (chSelectedTarget) payload.to = chSelectedTarget;

    await addDoc(collection(db, 'hub_messages'), payload);
    sendChPush(identity.name, payload.to ?? null);
  } catch (err) {
    console.error('sendLink error:', err);
  }
}

function initAttachments() {
  const imgInput   = document.getElementById('chImgInput');
  const linkToggle = document.getElementById('chLinkToggle');
  const linkRow    = document.getElementById('chLinkRow');
  const linkUrl    = document.getElementById('chLinkUrl');
  const linkText   = document.getElementById('chLinkText');
  const linkSend   = document.getElementById('chLinkSend');

  imgInput?.addEventListener('change', e => {
    const file = e.target.files?.[0];
    if (file) sendImage(file);
    e.target.value = '';
  });

  linkToggle?.addEventListener('click', () => {
    linkRow?.classList.toggle('hidden');
    if (!linkRow?.classList.contains('hidden')) linkUrl?.focus();
  });

  linkSend?.addEventListener('click', () => {
    const url = (linkUrl?.value || '').trim();
    if (!url) return;
    sendLink(url, (linkText?.value || '').trim());
    if (linkUrl)  linkUrl.value  = '';
    if (linkText) linkText.value = '';
    linkRow?.classList.add('hidden');
  });
}

// ── Audio playback queue ──────────────────────────────────────
function enqueueAudio(fromName, audioUrl, b64Data) {
  audioQueue.push({ fromName, audioUrl, b64Data });
  if (!audioPlaying) drainAudioQueue();
}

async function drainAudioQueue() {
  if (isRecording || !audioQueue.length) {
    audioPlaying = false;
    _releaseRxWakeLock();
    _stopCtxKeepalive();
    return;
  }
  if (!audioPlaying) {
    audioPlaying = true;
    _acquireRxWakeLock();
    _startCtxKeepalive();
  }
  const { fromName, audioUrl, b64Data } = audioQueue.shift();

  if ($audioFrom) $audioFrom.textContent = fromName;
  $audioInd?.classList.remove('hidden');

  // Resume AudioContext in its own try-catch — if this throws (iOS, no user gesture)
  // we must NOT let the outer catch discard the queue item. After the resume attempt,
  // ctxReady tells us which playback path to use.
  // Try to resume the AudioContext. ctxReady = true → AudioBufferSourceNode (desktop +
  // iOS foreground). ctxReady = false (screen locked, ctx suspended) → WAV blob via
  // <audio> element, which iOS keeps alive even when the screen is off.
  const ctx = getRxAudioCtx();
  if (ctx.state === 'suspended') try { await ctx.resume(); } catch (_) {}
  const ctxReady = ctx.state === 'running';

  // Helper: play via <audio> element (used for the iOS-background path and fallbacks).
  async function playViaAudioEl(src, maxMs) {
    $chRxAudio.onended = null;
    $chRxAudio.onerror = null;
    $chRxAudio.src = src;
    return new Promise(resolve => {
      const timeout = setTimeout(() => { _resolveRxAudio = null; resolve(); }, maxMs);
      _resolveRxAudio = resolve;
      $chRxAudio.onended = () => {
        if (!_resolveRxAudio) return;
        _resolveRxAudio = null; clearTimeout(timeout); resolve();
      };
      $chRxAudio.onerror = () => {
        const code = $chRxAudio.error?.code ?? 0;
        if (code === 1) return; // MEDIA_ERR_ABORTED — intentional src clear
        clearTimeout(timeout); _resolveRxAudio = null; resolve();
      };
      $chRxAudio.play().catch(() => { clearTimeout(timeout); _resolveRxAudio = null; resolve(); });
    });
  }

  try {
    if (b64Data?.b64) {
      if (!ctxReady) throw new Error('ctx suspended');
      const bytes = Uint8Array.from(atob(b64Data.b64), c => c.charCodeAt(0));
      const buf   = await ctx.decodeAudioData(bytes.buffer);

      await new Promise(resolve => {
        const timeout = setTimeout(() => { _resolveRxAudio = null; resolve(); }, 25_000);
        _resolveRxAudio = resolve;
        rxAudioSource = ctx.createBufferSource();
        rxAudioSource.buffer = buf;
        rxAudioSource.connect(ctx.destination);
        rxAudioSource.onended = () => {
          if (!_resolveRxAudio) return;
          _resolveRxAudio = null; clearTimeout(timeout); rxAudioSource = null; resolve();
        };
        if (ctx.state !== 'running') ctx.resume().catch(() => {});
        rxAudioSource.start();
      });

    } else if (audioUrl) {
      // Always fetch via proxy so decodeAudioData can fix WebM missing-duration.
      // If ctx is running: play via AudioBufferSourceNode (reliable on desktop + iOS foreground).
      // If ctx is suspended (iOS screen locked): convert PCM→WAV and play via <audio> element.
      let decoded = false;
      try {
        const proxyUrl = `/.netlify/functions/audio-proxy?url=${encodeURIComponent(audioUrl)}`;
        const resp = await fetch(proxyUrl);
        if (resp.ok) {
          const ab  = await resp.arrayBuffer();
          const buf = await ctx.decodeAudioData(ab);

          _updateMediaSession(fromName);
          if (ctxReady) {
            // Foreground path — AudioBufferSourceNode.
            await new Promise(resolve => {
              const timeout = setTimeout(() => { _resolveRxAudio = null; resolve(); }, 60_000);
              _resolveRxAudio = resolve;
              rxAudioSource = ctx.createBufferSource();
              rxAudioSource.buffer = buf;
              rxAudioSource.connect(ctx.destination);
              rxAudioSource.onended = () => {
                if (!_resolveRxAudio) return;
                _resolveRxAudio = null; clearTimeout(timeout); rxAudioSource = null; resolve();
              };
              if (ctx.state !== 'running') ctx.resume().catch(() => {});
              rxAudioSource.start();
            });
          } else {
            // Background / screen-locked path — WAV blob via <audio>.
            const wavBlob = audioBufferToWav(buf);
            _currentBlobUrl = URL.createObjectURL(wavBlob);
            await playViaAudioEl(_currentBlobUrl, 60_000);
          }
          decoded = true;
        }
      } catch (_) { /* fall through to direct <audio> */ }

      if (!decoded) {
        // Proxy unreachable — stream Firebase URL directly (works for MP4/AAC).
        _updateMediaSession(fromName);
        await playViaAudioEl(audioUrl, 60_000);
      }
    }
  } catch (err) {
    console.error('[CH] playback error:', err);
  } finally {
    _resolveRxAudio = null;
    if (_currentBlobUrl) { URL.revokeObjectURL(_currentBlobUrl); _currentBlobUrl = null; }
    stopRxAudio();
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'paused'; } catch (_) {}
    }
    $audioInd?.classList.add('hidden');
    drainAudioQueue();
  }
}

// ── PTT ───────────────────────────────────────────────────────
function wirePtt() {
  if (!navigator.mediaDevices?.getUserMedia) {
    $pttBtn.disabled = true;
    $pttHint.textContent = '⚠️ Microphone not supported on this browser.';
    return;
  }

  $pttBtn.classList.add('wt-ptt-activate');
  $pttBtn.querySelector('.wt-ptt-label').textContent = 'Activate';
  $pttHint.textContent = 'Tap once to activate your channel';

  function onActivate(e) {
    e.preventDefault();
    e.stopPropagation();
    $pttBtn.classList.remove('wt-ptt-activate');
    $pttBtn.querySelector('.wt-ptt-label').textContent = 'Hold to Talk';
    $pttHint.textContent = '🎤 Allow microphone in the popup…';

    // Unlock both audio systems inside this user gesture.
    try {
      $chRxAudio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
      $chRxAudio.play().catch(() => {});
    } catch (_) {}
    try { getRxAudioCtx().resume().catch(() => {}); } catch (_) {}
    // Start silent loop to establish a persistent iOS media session so that
    // $chRxAudio.play() is allowed even when the screen is locked.
    $silentAudio.play().catch(() => {});

    navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      .then(stream => {
        mediaStream = stream;
        $pttHint.textContent = 'Hold to talk · Release to send';
        requestNotifPermission();
        subscribePush();

        $pttBtn.addEventListener('mousedown',   startRec, { passive: false });
        $pttBtn.addEventListener('touchstart',  startRec, { passive: false });
        $pttBtn.addEventListener('mouseup',     stopRec,  { passive: false });
        $pttBtn.addEventListener('touchend',    stopRec,  { passive: false });
        $pttBtn.addEventListener('touchcancel', stopRec,  { passive: false });
        $pttBtn.addEventListener('mouseleave',  stopRec,  { passive: false });
      })
      .catch(() => {
        $pttBtn.classList.add('wt-ptt-activate');
        $pttBtn.querySelector('.wt-ptt-label').textContent = 'Activate';
        $pttHint.textContent = '⚠️ Mic blocked — tap 🔒 in your browser bar, allow mic, then tap again';
      });
  }

  $pttBtn.addEventListener('click',      onActivate, { once: true, passive: false });
  $pttBtn.addEventListener('touchstart', onActivate, { once: true, passive: false });
}

function startRec(e) {
  e.preventDefault();
  if (isRecording || micRequesting || !mediaStream) return;
  pttHeld = true;

  // PTT press is a user gesture — resume AudioContext so incoming audio
  // is not silently dropped if iOS auto-suspended it during inactivity.
  try { getRxAudioCtx().resume().catch(() => {}); } catch (_) {}

  // Stop active playback. Fully abandoning $chRxAudio (src='', load()) signals
  // iOS to exit Playback audio session so the mic can capture cleanly.
  if (_resolveRxAudio) {
    const res = _resolveRxAudio;
    _resolveRxAudio = null;
    stopRxAudio();
    audioPlaying = false;
    res();
  }

  // On iOS Safari, calling getUserMedia on every PTT press reinitialises the
  // audio session (1-3 s latency) and silently drops the first chunk of audio,
  // making recordings appear cut off. Reuse the existing stream as long as its
  // tracks are still live; only request a new stream when they have actually ended.
  const tracks = mediaStream.getAudioTracks();
  if (tracks.length && tracks.every(t => t.readyState === 'live')) {
    beginRecording();
    return;
  }

  micRequesting = true;
  navigator.mediaDevices.getUserMedia({ audio: true, video: false })
    .then(stream => {
      micRequesting = false;
      mediaStream.getTracks().forEach(t => t.stop());
      mediaStream = stream;
      if (pttHeld && !isRecording) beginRecording();
      else updatePttHint();
    })
    .catch(() => {
      micRequesting = false;
      pttHeld = false;
      $pttHint.textContent = '⚠️ Mic unavailable — allow mic access and try again';
    });
}

function beginRecording() {
  // Belt-and-suspenders: stop any audio that arrived between startRec and now
  if (_resolveRxAudio) {
    const res = _resolveRxAudio;
    _resolveRxAudio = null;
    stopRxAudio();
    audioPlaying = false;
    res();
  }

  isRecording = true;
  audioChunks = [];
  $pttBtn.classList.add('recording');
  $pttHint.textContent = '🔴 Recording… release to send';
  _acquireWakeLock();

  const mimeType = getSupportedMimeType();
  try {
    recorder = new MediaRecorder(mediaStream, mimeType ? { mimeType } : {});
  } catch {
    recorder = new MediaRecorder(mediaStream);
  }
  recorder.ondataavailable = ev => { if (ev.data.size > 0) audioChunks.push(ev.data); };
  recorder.onstop = onRecordingStop;
  recorder.start(100);
  recTimer = setTimeout(() => { if (isRecording) stopRec(); }, 20_000);
}

function stopRec(e) {
  if (e) e.preventDefault();
  pttHeld = false;
  if (!isRecording) return;
  clearTimeout(recTimer);
  isRecording = false;
  $pttBtn.classList.remove('recording');
  $pttHint.textContent = 'Sending…';
  if (recorder?.state === 'recording') recorder.stop();
}

async function onRecordingStop() {
  _releaseWakeLock();
  recorder = null;
  if (!audioChunks.length) {
    $pttHint.textContent = '⚠️ No audio — hold button and speak, then release';
    setTimeout(updatePttHint, 3000);
    return;
  }

  let mimeType = audioChunks[0]?.type || 'audio/mp4';
  if (mimeType.startsWith('video/')) mimeType = mimeType.replace('video/', 'audio/');

  const blob  = new Blob(audioChunks, { type: mimeType });
  audioChunks = [];

  if (blob.size < 500) {
    $pttHint.textContent = '⚠️ No audio captured — try holding again';
    setTimeout(updatePttHint, 3000);
    return;
  }

  $pttHint.textContent = 'Sending…';
  const durationSec = Math.max(1, Math.round(blob.size / 3000));

  try {
    const payload = {
      channelId,
      type:      'voice',
      from:      identity.from,
      fromName:  identity.name,
      mimeType,
      duration:  durationSec,
      createdAt: serverTimestamp()
    };
    if (chSelectedTarget) payload.to = chSelectedTarget;

    const ext  = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('wav') ? 'wav' : 'webm';
    const aRef = storageRef(storage, `hub_audio/${channelId}/${Date.now()}_${identity.from}.${ext}`);
    const snap  = await uploadBytes(aRef, blob, { contentType: mimeType });
    payload.audioUrl    = await getDownloadURL(snap.ref);
    payload.storagePath = snap.ref.fullPath;

    await addDoc(collection(db, 'hub_messages'), payload);
    sendChPush(identity.name, payload.to ?? null);
    updatePttHint();
    if (!audioPlaying) drainAudioQueue();

  } catch (err) {
    console.error('sendAudio error:', err);
    $pttHint.textContent = '⚠️ Send failed — check connection and try again';
  }
}

function getSupportedMimeType() {
  const types = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  return types.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

// ── Contacts ─────────────────────────────────────────────────
async function loadContacts() {
  if (!channelId || !identity) return;
  try {
    const now    = Date.now();
    const twoMin = 120_000;

    const channelSnap = await getDoc(doc(db, 'hub_channels', channelId));
    if (channelSnap.exists()) {
      const cd = channelSnap.data();
      const ls = cd.orgLastSeen?.toMillis?.() ?? 0;
      orgIsOnline = !!(cd.orgOnline && (now - ls) < twoMin);
    }

    const snap = await getDocs(query(collection(db, 'hub_members'), where('channelId', '==', channelId)));
    chMemberList = snap.docs
      .filter(d => d.data().active !== false && d.data().code !== identity?.from)
      .map(d => {
        const m  = d.data();
        const ls = m.hubLastSeen?.toMillis?.() ?? 0;
        return {
          memberId: d.id,
          code:     m.code,
          name:     m.name || 'User',
          phone:    m.phone || '',
          role:     m.role || 'Member',
          online:   !!(m.hubOnline && (now - ls) < twoMin),
          status:   m.status || 'available'
        };
      });

    // Load organizer status + meeting countdown + registration
    const cd = (await getDoc(doc(db, 'hub_channels', channelId))).data() || {};
    orgStatus    = cd.orgStatus || 'available';
    _regCode     = cd.regCode         || '';
    _regBaseUrl  = cd.regBaseUrl      || '';
    _regFlyerUrl = cd.regPromoFlyerUrl || '';
    _regEnabled  = !!(cd.regEnabled && _regCode);
    _replayEsUrl = cd.replayEsUrl    || '';
    _replayEnUrl = cd.replayEnUrl    || '';
    document.getElementById('chRegToggle')?.classList.toggle('hidden', !_regEnabled);
    _startMeetingCountdown(cd.nextMeetingAt?.toDate?.() ?? null, cd.nextMeetingTitle || '', cd.nextMeetingUrl || '');
    // Load my own status if I'm a member
    if (identity?.memberId) {
      const myDoc = (await getDoc(doc(db, 'hub_members', identity.memberId))).data() || {};
      chMyStatus = myDoc.status || 'available';
      _updateStatusBtn();
    }
    renderContacts();
  } catch {}
}

function renderContacts() {
  const list = document.getElementById('chContactList');
  if (!list) return;
  list.innerHTML = '';

  if (identity?.from === 'org' && chSelectedTarget === 'org') {
    chSelectedTarget = null;
  }

  // ── Search input ──
  const searchEl = document.createElement('input');
  searchEl.type        = 'search';
  searchEl.className   = 'wt-contact-search';
  searchEl.placeholder = '🔍 Search by name or phone…';
  searchEl.value       = chContactSearch;
  searchEl.addEventListener('input', e => {
    chContactSearch = e.target.value.toLowerCase();
    renderContacts();
  });
  list.appendChild(searchEl);

  const statusDotClass = (online, status) => {
    if (!online) return '';
    return status === 'away' ? 'online away' : status === 'dnd' ? 'online dnd' : 'online';
  };

  const mk = (isActive, isSelected, icon, name, role, online, code, phone, status) => {
    const q = chContactSearch;
    if (q && code !== null) {
      const haystack = (name + ' ' + (phone || '')).toLowerCase();
      if (!haystack.includes(q)) return null;
    }
    const btn = document.createElement('button');
    btn.className = 'wt-contact-item'
      + (isSelected ? ' selected' : '')
      + (isActive   ? ' activity' : '');
    const sub = phone
      ? `<span class="wt-contact-role">${role} · ${phone}</span>`
      : `<span class="wt-contact-role">${role}</span>`;
    btn.innerHTML = icon
      ? `<span class="wt-contact-icon">${icon}</span>
         <span class="wt-contact-info"><span class="wt-contact-name">${name}</span></span>
         ${isActive ? '<span class="wt-contact-badge">🔊</span>' : ''}`
      : `<span class="wt-contact-dot ${statusDotClass(online, status)}"></span>
         <span class="wt-contact-info">
           <span class="wt-contact-name">${name}</span>
           ${sub}
         </span>
         ${isActive ? '<span class="wt-contact-badge">🔊</span>' : ''}`;
    btn.addEventListener('click', () => selectTarget(code));
    return btn;
  };

  list.appendChild(mk(false, chSelectedTarget === null, '📡', 'All Users', '', false, null, '', 'available'));
  if (identity?.from !== 'org') {
    const orgBtn = mk(
      chLastSpeakerId === 'org', chSelectedTarget === 'org',
      null, 'Organizer', 'Channel Organizer', orgIsOnline, 'org', '', orgStatus
    );
    if (orgBtn) list.appendChild(orgBtn);
  }
  chMemberList.forEach(m => {
    const btn = mk(chLastSpeakerId === m.code, chSelectedTarget === m.code, null, m.name, m.role, m.online, m.code, m.phone || '', m.status || 'available');
    if (!btn) return;
    if (identity?.from === 'org') {
      const wrap = document.createElement('div');
      wrap.className = 'ch-remove-member-wrap';
      btn.style.flex = '1';
      const removeBtn = document.createElement('button');
      removeBtn.className = 'ch-remove-member-btn';
      removeBtn.title = `Remove ${m.name}`;
      removeBtn.textContent = '✕';
      removeBtn.addEventListener('click', async e => {
        e.stopPropagation();
        if (!confirm(`Remove "${m.name}" from this channel?`)) return;
        await removeMember(m.memberId, m.name);
      });
      wrap.appendChild(btn);
      wrap.appendChild(removeBtn);
      list.appendChild(wrap);
    } else {
      list.appendChild(btn);
    }
  });

  updateContactsToggle();
  // Keep focus on search after re-render
  if (chContactSearch) {
    const s = list.querySelector('.wt-contact-search');
    if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  }
}

async function removeMember(memberId, name) {
  try {
    await updateDoc(doc(db, 'hub_members', memberId), { active: false });
    // Pull removed member out of local list immediately
    chMemberList = chMemberList.filter(m => m.memberId !== memberId);
    if (chSelectedTarget === chMemberList.find(m => m.memberId === memberId)?.code) {
      chSelectedTarget = null;
    }
    renderContacts();
  } catch (err) {
    console.error('removeMember error:', err);
    alert(`Could not remove ${name}. Check connection and try again.`);
  }
}

function selectTarget(code) {
  chSelectedTarget = code;
  chContactsOpen   = false;
  chContactSearch  = '';
  document.getElementById('chContacts')?.classList.remove('open');
  renderContacts();
  if (!isRecording) updatePttHint();
}

function _updateStatusBtn() {
  const btn = document.getElementById('chStatusBtn');
  if (!btn) return;
  btn.textContent = chMyStatus === 'away' ? '🟡' : chMyStatus === 'dnd' ? '🔴' : '🟢';
  btn.title = chMyStatus === 'away' ? 'Away' : chMyStatus === 'dnd' ? 'Do Not Disturb' : 'Available';
}

async function setMyStatus(status) {
  chMyStatus = status;
  _updateStatusBtn();
  document.getElementById('chStatusPop').style.display = 'none';
  try {
    if (identity?.memberId) {
      await updateDoc(doc(db, 'hub_members', identity.memberId), { status });
    } else if (identity?.from === 'org') {
      await updateDoc(doc(db, 'hub_channels', channelId), { orgStatus: status });
    }
  } catch (e) { console.warn('setMyStatus error:', e); }
}

function _startMeetingCountdown(meetingAt, title, meetingUrl) {
  clearInterval(_meetingTimer);
  const banner    = document.getElementById('chMeetingBanner');
  const wrapEl    = document.getElementById('chCountdownWrap');
  const titleEl   = document.getElementById('chMeetingTitle');
  const joinState = document.getElementById('chJoinState');
  const joinBtn   = document.getElementById('chMeetingJoinBtn');
  const joinName  = document.getElementById('chJoinMeetingName');
  const daysEl    = document.getElementById('chCdDaysNum');
  const hoursEl   = document.getElementById('chCdHoursNum');
  const minsEl    = document.getElementById('chCdMinsNum');
  const secsEl    = document.getElementById('chCdSecsNum');
  if (!banner) return;

  // Reset to countdown state
  joinState?.classList.add('hidden');
  if (wrapEl) wrapEl.style.display = '';
  banner.classList.remove('ch-meeting-join', 'urgent');

  if (!meetingAt) { banner.classList.add('hidden'); return; }
  const elapsed = Date.now() - meetingAt.getTime();
  if (elapsed > 0 && elapsed < 7_200_000 && meetingUrl) {
    _showJoinState(banner, wrapEl, joinState, joinBtn, joinName, title, meetingUrl);
    return;
  }
  if (elapsed >= 7_200_000 || (elapsed > 0 && !meetingUrl)) {
    banner.classList.add('hidden'); return;
  }

  if (titleEl) titleEl.textContent = title;

  function animPop(el, val) {
    const str = String(val).padStart(2, '0');
    if (!el || el.textContent === str) return;
    el.textContent = str;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  }

  function tick() {
    const diff = meetingAt - new Date();
    if (diff <= 0) {
      clearInterval(_meetingTimer);
      if (meetingUrl) {
        _showJoinState(banner, wrapEl, joinState, joinBtn, joinName, title, meetingUrl);
        setTimeout(() => banner.classList.add('hidden'), 7_200_000);
      } else {
        banner.classList.add('hidden');
      }
      return;
    }
    banner.classList.remove('hidden');
    const totalSec = Math.floor(diff / 1000);
    animPop(daysEl,  Math.floor(totalSec / 86400));
    animPop(hoursEl, Math.floor((totalSec % 86400) / 3600));
    animPop(minsEl,  Math.floor((totalSec % 3600) / 60));
    animPop(secsEl,  totalSec % 60);
    banner.classList.toggle('urgent', diff < 3_600_000);
  }

  tick();
  _meetingTimer = setInterval(tick, 1000);
}

function _showJoinState(banner, wrapEl, joinState, joinBtn, joinName, title, url) {
  if (wrapEl)   wrapEl.style.display   = 'none';
  if (joinName) joinName.textContent   = title;
  if (joinBtn)  joinBtn.href = url.startsWith('http') ? url : 'https://' + url;
  banner.classList.remove('hidden', 'urgent');
  banner.classList.add('ch-meeting-join');
  joinState?.classList.remove('hidden');
}

function initStatusBtn() {
  const btn = document.getElementById('chStatusBtn');
  const pop = document.getElementById('chStatusPop');
  if (!btn || !pop) return;
  btn.addEventListener('click', e => {
    e.stopPropagation();
    pop.style.display = pop.style.display === 'none' ? 'block' : 'none';
  });
  pop.querySelectorAll('.wt-status-opt').forEach(opt => {
    opt.addEventListener('click', () => setMyStatus(opt.dataset.s));
  });
  document.addEventListener('click', () => { pop.style.display = 'none'; }, { capture: true, passive: true });
}

function toggleContacts() {
  chContactsOpen = !chContactsOpen;
  document.getElementById('chContacts')?.classList.toggle('open', chContactsOpen);
}

function updateContactsToggle() {
  const el = document.getElementById('chContactsCurrent');
  if (!el) return;
  if (chSelectedTarget === null) {
    el.textContent = identity?.from === 'org' ? '📡 Broadcast to All' : '📡 All Users';
  } else if (chSelectedTarget === 'org') {
    el.textContent = '👤 Organizer';
  } else {
    const mem = chMemberList.find(m => m.code === chSelectedTarget);
    el.textContent = `🎯 ${mem?.name || chSelectedTarget} only`;
  }
  el.classList.toggle('has-activity', chLastSpeakerId === chSelectedTarget && chSelectedTarget !== null);
  document.getElementById('chContacts')?.classList.toggle('open', chContactsOpen);
}

function updatePttHint() {
  if (chSelectedTarget === null) {
    $pttHint.textContent = identity?.from === 'org'
      ? 'Hold to broadcast to all users'
      : 'Hold to talk · Release to send';
  } else if (chSelectedTarget === 'org') {
    $pttHint.textContent = 'Hold to reply to Organizer only';
  } else {
    const mem = chMemberList.find(m => m.code === chSelectedTarget);
    $pttHint.textContent = `Hold to send to ${mem?.name || 'User'} only`;
  }
}

// ── Notifications ────────────────────────────────────────────
let notifGranted = false;

function requestNotifPermission() {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'granted') { notifGranted = true; return; }
  if (Notification.permission !== 'denied') {
    Notification.requestPermission().then(p => { notifGranted = (p === 'granted'); }).catch(() => {});
  }
}

function notifyIncoming(senderName) {
  navigator.vibrate?.([150, 50, 150]);
  if (!notifGranted) return;
  try {
    new Notification(`📡 ${senderName} is talking`, {
      body:     'EP HUB Channel — tap to listen',
      tag:      'ch-incoming',
      renotify: true
    });
  } catch {}
}

// ── Push notifications (locked screen) ───────────────────────
function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - b64.length % 4) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try {
    swRegistration = await navigator.serviceWorker.register('/sw.js');
  } catch {}
}

async function subscribePush() {
  if (!swRegistration || !identity?.from || !channelId) return;
  try {
    let sub = await swRegistration.pushManager.getSubscription();
    if (!sub) {
      sub = await swRegistration.pushManager.subscribe({
        userVisibleOnly:    true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
      });
    }
    await setDoc(doc(db, 'hub_push_subs', `${channelId}_${identity.from}`), {
      channelId,
      identity: identity.from,
      subscription: sub.toJSON(),
      url:       window.location.href,
      updatedAt: serverTimestamp()
    });
  } catch {}
}

async function sendChPush(fromName, to) {
  try {
    let q;
    if (!to) {
      q = query(collection(db, 'hub_push_subs'), where('channelId', '==', channelId));
    } else {
      const toList = Array.isArray(to) ? to : [to];
      q = query(collection(db, 'hub_push_subs'), where('channelId', '==', channelId), where('identity', 'in', toList));
    }
    const snap = await getDocs(q);
    const items = [];
    snap.forEach(d => {
      const data = d.data();
      if (data.identity === identity?.from || !data.subscription) return;
      // Skip recipients who set themselves as Do Not Disturb
      if (data.identity === 'org') {
        if (orgStatus === 'dnd') return;
      } else {
        const mem = chMemberList.find(m => m.code === data.identity);
        if (mem?.status === 'dnd') return;
      }
      items.push({ subscription: data.subscription, url: data.url || '/' });
    });
    if (!items.length) return;

    const isDirect = !!to;
    fetch('/.netlify/functions/send-wt-push', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        items,
        direct: isDirect,
        title:  isDirect ? `🎯 Mensaje Directo — ${fromName}` : '📡 EP HUB Channel',
        body:   isDirect
          ? `${fromName} te envió un mensaje de voz directo — toca para escuchar`
          : `${fromName} sent a voice message — tap to listen`,
        tag:    isDirect ? 'ch-direct' : 'ch-call'
      })
    }).catch(() => {});
  } catch {}
}

const $join = document.getElementById('chJoin');

// ── UI helpers ───────────────────────────────────────────────
function showScreen(name) {
  [$loading, $error, $main, $join].forEach(el => el?.classList.add('hidden'));
  if (name === 'loading') $loading?.classList.remove('hidden');
  if (name === 'error')   $error?.classList.remove('hidden');
  if (name === 'main')    $main?.classList.remove('hidden');
  if (name === 'join')    $join?.classList.remove('hidden');
}

async function initJoinScreen() {
  if (!channelId || !inviteCode) {
    return showError('Invalid Link', 'This invite link is incomplete.');
  }
  try {
    const channelSnap = await getDoc(doc(db, 'hub_channels', channelId));
    if (!channelSnap.exists()) {
      return showError('Invalid Link', 'This channel no longer exists. Ask your organizer for a new link.');
    }
    document.getElementById('chJoinChannelName').textContent =
      `Join "${channelSnap.data().name || 'EP HUB Channel'}"`;
    showScreen('join');

    document.getElementById('chJoinBtn').addEventListener('click', async () => {
      const name = (document.getElementById('chJoinName').value || '').trim();
      const role = (document.getElementById('chJoinRole').value || '').trim() || 'Member';
      const status = document.getElementById('chJoinStatus');
      const btn    = document.getElementById('chJoinBtn');

      if (!name) { status.textContent = 'Please enter your name.'; return; }

      btn.disabled = true;
      btn.textContent = 'Joining…';
      status.textContent = '';

      try {
        const resp = await fetch('/.netlify/functions/hub-join', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ channelId, inviteCode, name, role })
        });
        const data = await resp.json();
        if (!resp.ok || !data.channelUrl) throw new Error(data.error || 'Failed to join');
        window.location.href = data.channelUrl;
      } catch (err) {
        status.textContent = `❌ ${err.message}`;
        btn.disabled = false;
        btn.textContent = 'Join Channel';
      }
    });
  } catch (err) {
    console.error('initJoinScreen error:', err);
    showError('Connection Error', 'Failed to connect. Check your internet and try again.');
  }
}

function showError(title, msg, retryable = false) {
  document.getElementById('chErrorTitle').textContent = title;
  document.getElementById('chErrorMsg').textContent   = msg;
  const errEl = document.getElementById('chError');
  let btn = document.getElementById('chErrorRetryBtn');
  if (retryable) {
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'chErrorRetryBtn';
      btn.textContent = '🔄 Retry';
      btn.onclick = () => location.reload();
      btn.style.cssText = 'margin-top:20px;padding:13px 36px;background:#2563eb;color:#fff;'
        + 'border:none;border-radius:12px;font-size:1rem;cursor:pointer;font-weight:700;';
      errEl.appendChild(btn);
    }
    btn.style.display = 'inline-block';
  } else if (btn) {
    btn.style.display = 'none';
  }
  showScreen('error');
}

// ── Registration Manager ──────────────────────────────────────
function initRegPanel() {
  const overlay    = document.getElementById('chRegOverlay');
  const toggle     = document.getElementById('chRegToggle');
  const closeBtn   = document.getElementById('chRegClose');
  const lockState  = document.getElementById('chRegLockState');
  const infoState  = document.getElementById('chRegInfoState');
  const codeIn     = document.getElementById('chRegCodeIn');
  const verifyBtn  = document.getElementById('chRegVerifyBtn');
  const errEl      = document.getElementById('chRegErr');
  const flyerImg   = document.getElementById('chRegFlyerImg');
  const usernameIn = document.getElementById('chRegUsernameIn');
  const urlText    = document.getElementById('chRegUrlText');
  const copyBtn    = document.getElementById('chRegCopyBtn');
  const waBtn      = document.getElementById('chRegWaBtn');
  const smsBtn     = document.getElementById('chRegSmsBtn');
  if (!overlay || !toggle) return;

  function openPanel() {
    overlay.classList.remove('hidden');
    if (_regUnlocked) {
      showInfoState();
    } else {
      lockState?.classList.remove('hidden');
      infoState?.classList.add('hidden');
      if (codeIn) { codeIn.value = ''; }
      errEl?.classList.add('hidden');
      setTimeout(() => codeIn?.focus(), 150);
    }
  }

  function closePanel() {
    overlay.classList.add('hidden');
  }

  const replaySection = document.getElementById('chRegReplaySection');
  const replayEsBtn   = document.getElementById('chReplayEsBtn');
  const replayEnBtn   = document.getElementById('chReplayEnBtn');

  function showInfoState() {
    lockState?.classList.add('hidden');
    infoState?.classList.remove('hidden');
    if (_regFlyerUrl) {
      flyerImg.src = _regFlyerUrl;
      flyerImg.classList.remove('hidden');
    } else {
      flyerImg?.classList.add('hidden');
    }
    _updateUrl();
    _updateReplay();
    setTimeout(() => usernameIn?.focus(), 150);
  }

  function _updateReplay() {
    const hasEs = !!_replayEsUrl;
    const hasEn = !!_replayEnUrl;
    if (replaySection) replaySection.classList.toggle('hidden', !hasEs && !hasEn);
    if (replayEsBtn) {
      replayEsBtn.href = hasEs ? _replayEsUrl : '#';
      replayEsBtn.style.display = hasEs ? '' : 'none';
    }
    if (replayEnBtn) {
      replayEnBtn.href = hasEn ? _replayEnUrl : '#';
      replayEnBtn.style.display = hasEn ? '' : 'none';
    }
  }

  function _buildUrl() {
    const username = (usernameIn?.value || '').trim();
    if (!_regBaseUrl || !username) return '';
    return _regBaseUrl.replace(/\/$/, '') + username;
  }

  function _updateUrl() {
    const url = _buildUrl();
    if (urlText) urlText.textContent = url || '—';
    if (waBtn) {
      waBtn.href = url
        ? `https://wa.me/?text=${encodeURIComponent(url)}`
        : '#';
    }
    if (smsBtn) {
      smsBtn.href = url
        ? `sms:?&body=${encodeURIComponent(url)}`
        : '#';
    }
  }

  usernameIn?.addEventListener('input', _updateUrl);

  verifyBtn?.addEventListener('click', () => {
    const entered = (codeIn?.value || '').replace(/\D/g, '');
    if (!_regEnabled || !_regCode) {
      if (errEl) errEl.textContent = 'Registro no configurado por el organizador.';
      errEl?.classList.remove('hidden');
      return;
    }
    if (entered === _regCode) {
      _regUnlocked = true;
      errEl?.classList.add('hidden');
      showInfoState();
    } else {
      if (errEl) errEl.textContent = 'Código incorrecto. Intenta de nuevo.';
      errEl?.classList.remove('hidden');
      if (codeIn) { codeIn.value = ''; codeIn.focus(); }
    }
  });

  codeIn?.addEventListener('keydown', e => { if (e.key === 'Enter') verifyBtn?.click(); });

  copyBtn?.addEventListener('click', async () => {
    const url = _buildUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url; ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    copyBtn.textContent = '✅ Copiado';
    setTimeout(() => { copyBtn.textContent = '📋 Copiar'; }, 2200);
  });

  toggle.addEventListener('click', openPanel);
  closeBtn?.addEventListener('click', closePanel);
  overlay.addEventListener('click', e => { if (e.target === overlay) closePanel(); });
}

// ── Presence cleanup on page hide ────────────────────────────
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearInterval(heartbeat);
    if (identity?.memberId) {
      updateDoc(doc(db, 'hub_members', identity.memberId), { hubOnline: false }).catch(() => {});
    }
    if (identity?.from === 'org') {
      updateDoc(doc(db, 'hub_channels', channelId), { orgOnline: false }).catch(() => {});
    }
  } else {
    if (identity?.memberId) markMemberOnline();
    if (identity?.from === 'org') markOrgOnline();
    heartbeat = setInterval(
      identity?.from === 'org' ? markOrgOnline : markMemberOnline,
      30_000
    );
    // Re-activate all audio systems after returning from background.
    // $silentAudio keeps the iOS media session alive so queued messages can play.
    $silentAudio.play().catch(() => {});
    $chRxAudio.play().catch(() => {});
    if (rxAudioCtx && rxAudioCtx.state === 'suspended') rxAudioCtx.resume().catch(() => {});
    // Refresh push subscription so it stays valid after a long background period
    subscribePush();
  }
});
