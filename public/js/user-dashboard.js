/* ============================================================
   EP Local Pro AI — user-dashboard.js
   Personal / referrer account dashboard.
   ============================================================ */

import { auth, db } from '/js/firebase.js';
import {
  onAuthStateChanged,
  signOut,
  deleteUser
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import {
  collection, doc, getDoc, getDocs, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, limit, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

// ── State ────────────────────────────────────────────────────
let currentUser = null;
let ownerDoc    = null;

// ── Helpers ──────────────────────────────────────────────────
function qs(sel, parent = document) { return parent.querySelector(sel); }

function fmtDate(ts) {
  if (!ts) return '—';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function showToast(msg, type = 'success') {
  const t = qs('#toast');
  t.textContent = msg;
  t.className = `toast ${type} visible`;
  clearTimeout(t._timeout);
  t._timeout = setTimeout(() => { t.className = 'toast'; }, 3200);
}

function hideLoading() {
  qs('#pageLoading').classList.add('hidden');
}

// ── Auth Gate ────────────────────────────────────────────────
const _authUnsub = onAuthStateChanged(auth, async (user) => {
  _authUnsub();
  if (!user) {
    window.location.href = '/auth.html?from=udash_no_user';
    return;
  }
  currentUser = user;
  await initUserDash();
  onAuthStateChanged(auth, u => { if (!u) window.location.href = '/auth.html?from=udash_signout'; });
});

async function initUserDash() {
  qs('#logoutBtn')?.addEventListener('click', signOutUser);
  qs('#sidebarToggle')?.addEventListener('click', toggleSidebar);
  qs('#sidebarBackdrop')?.addEventListener('click', closeSidebar);

  try {
    const ownerSnap = await getDoc(doc(db, 'owners', currentUser.uid));

    if (!ownerSnap.exists()) {
      window.location.href = '/auth.html?from=udash_no_doc';
      return;
    }

    ownerDoc = ownerSnap.data();

    // Redirect admins and business accounts
    if (ownerDoc.role?.toLowerCase() === 'admin') {
      window.location.href = '/admin.html';
      return;
    }
    if (ownerDoc.acctType === 'business') {
      window.location.href = '/dashboard.html';
      return;
    }

    // Populate sidebar
    qs('#sidebarUserName').textContent = ownerDoc.name || currentUser.email;

    // Referral link
    const username = ownerDoc.username || '';
    const refUrl = username
      ? `https://ep-local-pro-ai.netlify.app/auth.html?ref=${username}`
      : '';

    if (refUrl) {
      qs('#refLinkDisplay').textContent = refUrl;
      qs('#topRefLink').textContent = refUrl;
      qs('#topCopyBtn').onclick = () => copyText(refUrl, '#topCopyBtn', 'Copied!', 'Copy');
      qs('#copyRefLinkBtn').onclick = () => copyText(refUrl, '#copyRefLinkBtn', '✅ Copied!', '📋 Copy');
    } else {
      qs('#refLinkDisplay').textContent = 'Set a username in Account to get your referral link';
      qs('#topRefLinkWrap').style.display = 'none';
    }

    hideLoading();
    showSection('overview');
    wireNav();

  } catch (err) {
    console.error('initUserDash error:', err);
    showToast('Failed to load dashboard.', 'error');
    hideLoading();
    showSection('overview');
    wireNav();
  }
}

function copyText(text, btnSel, doneLabel, resetLabel) {
  navigator.clipboard.writeText(text).then(() => {
    const btn = qs(btnSel);
    if (!btn) return;
    const orig = btn.textContent;
    btn.textContent = doneLabel;
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = resetLabel || orig; btn.classList.remove('copied'); }, 2000);
  }).catch(() => showToast('Could not copy to clipboard.', 'error'));
}

// ── Section Navigation ───────────────────────────────────────
function showSection(name) {
  document.querySelectorAll('.sidebar-nav a[data-nav]').forEach(a => {
    a.classList.toggle('active', a.dataset.nav === name);
  });
  document.querySelectorAll('[data-section]').forEach(el => {
    el.classList.toggle('hidden', el.dataset.section !== name);
  });

  const titles = { overview: 'Overview', referrals: 'My Referrals', calendar: 'Calendar', account: 'Account', 'reward-card': 'My Reward Card' };
  qs('#pageTitle').textContent = titles[name] || 'Overview';

  if (name === 'overview')     loadOverview();
  if (name === 'referrals')    loadAllReferrals();
  if (name === 'account')      loadAccount();
  if (name === 'calendar')     loadUserCalendar();
  if (name === 'reward-card')  loadUserRewardCard();
}

let _navWired = false;
function wireNav() {
  if (_navWired) return;
  _navWired = true;

  document.querySelectorAll('[data-nav]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      showSection(el.dataset.nav);
      closeSidebar();
    });
  });
}

// ── Sidebar ──────────────────────────────────────────────────
function toggleSidebar() {
  qs('#dashSidebar').classList.toggle('open');
  qs('#sidebarBackdrop').classList.toggle('visible');
}
function closeSidebar() {
  qs('#dashSidebar').classList.remove('open');
  qs('#sidebarBackdrop').classList.remove('visible');
}

// ── Overview ─────────────────────────────────────────────────
async function loadOverview() {
  const username = ownerDoc?.username;
  if (!username) {
    setStats(0, 0, 0);
    renderRefTable('#recentRefTableBody', [], 3);
    return;
  }

  try {
    const q = query(
      collection(db, 'ep_referrals'),
      where('sponsorUsername', '==', username)
    );
    const snap = await getDocs(q);
    const refs = snap.docs.map(d => ({ id: d.id, ...d.data() }));

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const thisMonth = refs.filter(r => {
      const d = r.convertedAt?.toDate ? r.convertedAt.toDate() : new Date(r.convertedAt || 0);
      return d >= monthStart;
    });

    setStats(refs.length, refs.length, thisMonth.length);

    // Sort by date desc for recent
    refs.sort((a, b) => {
      const ta = a.convertedAt?.toMillis ? a.convertedAt.toMillis() : 0;
      const tb = b.convertedAt?.toMillis ? b.convertedAt.toMillis() : 0;
      return tb - ta;
    });

    renderRefTable('#recentRefTableBody', refs.slice(0, 5), 3);

  } catch (err) {
    console.error('loadOverview error:', err);
    setStats(0, 0, 0);
    renderRefTable('#recentRefTableBody', [], 3);
  }
}

function setStats(total, converted, month) {
  qs('#statTotal').textContent    = total;
  qs('#statConverted').textContent = converted;
  qs('#statMonth').textContent    = month;
}

// ── All Referrals ────────────────────────────────────────────
async function loadAllReferrals() {
  const username = ownerDoc?.username;
  const tbody = qs('#allRefTableBody');
  tbody.innerHTML = `<tr><td colspan="3"><div class="empty-state"><p>Loading…</p></div></td></tr>`;

  if (!username) {
    tbody.innerHTML = `<tr><td colspan="3">${noUsernameMsg()}</td></tr>`;
    return;
  }

  try {
    const q = query(
      collection(db, 'ep_referrals'),
      where('sponsorUsername', '==', username)
    );
    const snap = await getDocs(q);
    const refs = snap.docs.map(d => ({ id: d.id, ...d.data() }));

    refs.sort((a, b) => {
      const ta = a.convertedAt?.toMillis ? a.convertedAt.toMillis() : 0;
      const tb = b.convertedAt?.toMillis ? b.convertedAt.toMillis() : 0;
      return tb - ta;
    });

    qs('#allRefCount').textContent = `${refs.length} total`;
    renderRefTable('#allRefTableBody', refs, 3);

  } catch (err) {
    console.error('loadAllReferrals error:', err);
    tbody.innerHTML = `<tr><td colspan="3"><div class="empty-state"><p>Failed to load referrals.</p></div></td></tr>`;
  }
}

function noUsernameMsg() {
  return `<div class="ref-empty-state">
    <div class="ref-empty-icon">👤</div>
    <h3>Set your username first</h3>
    <p>Go to Account settings to set your username, then share your referral link.</p>
  </div>`;
}

function renderRefTable(tbodySel, refs, cols) {
  const tbody = qs(tbodySel);
  if (!refs.length) {
    tbody.innerHTML = `<tr><td colspan="${cols}">
      <div class="ref-empty-state">
        <div class="ref-empty-icon">🤝</div>
        <h3>No referrals yet</h3>
        <p>Share your referral link with local businesses to get started.</p>
      </div>
    </td></tr>`;
    return;
  }

  tbody.innerHTML = '';
  refs.forEach(ref => {
    const planCap = ref.plan ? ref.plan.charAt(0).toUpperCase() + ref.plan.slice(1) : '—';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${ref.ownerEmail || '—'}</td>
      <td><span class="badge badge-${ref.plan || ''}">${planCap}</span></td>
      <td>${fmtDate(ref.convertedAt)}</td>`;
    tbody.appendChild(tr);
  });
}

// ── Account ──────────────────────────────────────────────────
async function loadAccount() {
  if (!ownerDoc) return;
  qs('#accFirstName').value = ownerDoc.firstName || '';
  qs('#accLastName').value  = ownerDoc.lastName  || '';
  qs('#accUsername').value  = ownerDoc.username  || '';
  qs('#accEmail').value     = currentUser.email  || '';
  qs('#accPhone').value     = ownerDoc.phone     || '';

  qs('#saveAccountBtn').onclick = saveAccount;

  // Populate My Links
  const username = ownerDoc.username || '';
  const refDisp  = qs('#accRefLinkDisplay');
  const refBtn   = qs('#accCopyRefBtn');
  const demoDisp = qs('#accDemoLinkDisplay');
  const demoBtn  = qs('#accCopyDemoBtn');

  if (username) {
    const refUrl = `https://ep-local-pro-ai.netlify.app/auth.html?ref=${username}`;
    if (refDisp) refDisp.textContent = refUrl;
    if (refBtn)  refBtn.onclick = () => copyText(refUrl, '#accCopyRefBtn', 'Copied!', 'Copy');

    try {
      const demoQ    = query(collection(db, 'demos'), where('referrerUsername', '==', username), limit(1));
      const demoSnap = await getDocs(demoQ);
      if (!demoSnap.empty) {
        const slug    = demoSnap.docs[0].data().slug || '';
        const demoUrl = `https://ep-local-pro-ai.netlify.app/demo/${slug}?ref=${username}`;
        if (demoDisp) demoDisp.textContent = demoUrl;
        if (demoBtn)  demoBtn.onclick = () => copyText(demoUrl, '#accCopyDemoBtn', 'Copied!', 'Copy');
      } else {
        if (demoDisp) demoDisp.textContent = 'No demo assigned yet';
      }
    } catch (_) {}
  } else {
    if (refDisp)  refDisp.textContent  = 'Set a username to get your links';
    if (demoDisp) demoDisp.textContent = 'Set a username to get your links';
  }

  // Load sponsor details
  await loadSponsorCard();

  // Wire cancel account
  qs('#cancelAccountBtn').onclick = cancelAccount;
}

async function saveAccount() {
  const btn = qs('#saveAccountBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Saving…';

  try {
    const firstName = qs('#accFirstName').value.trim();
    const lastName  = qs('#accLastName').value.trim();
    const phone     = qs('#accPhone').value.trim();

    await updateDoc(doc(db, 'owners', currentUser.uid), {
      firstName,
      lastName,
      name: `${firstName} ${lastName}`,
      phone
    });

    ownerDoc.firstName = firstName;
    ownerDoc.lastName  = lastName;
    ownerDoc.name      = `${firstName} ${lastName}`;
    ownerDoc.phone     = phone;

    qs('#sidebarUserName').textContent = ownerDoc.name;
    showToast('Profile saved!');
  } catch (err) {
    console.error('saveAccount error:', err);
    showToast('Failed to save.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save Changes';
  }
}

// ── Sponsor Card ─────────────────────────────────────────────
async function loadSponsorCard() {
  const card = qs('#sponsorCard');
  if (!card) return;

  const sponsorUsername = ownerDoc?.sponsorUsername;
  if (!sponsorUsername) {
    card.innerHTML = `<p class="form-hint" style="padding:4px 0;">No sponsor on record.</p>`;
    return;
  }

  // EZ Perfil is the platform sponsor — show hardcoded details if username matches
  const EZ_PERFIL = { name: 'EZ Perfil', username: 'ezperfil', email: 'eddieezperfil@gmail.com', phone: '1 (805) 707-3721' };
  if (sponsorUsername === 'ezperfil') {
    renderSponsorCard(card, EZ_PERFIL);
    return;
  }

  // Try to look up the sponsor in Firestore
  try {
    const q = query(collection(db, 'owners'), where('username', '==', sponsorUsername), limit(1));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const s = snap.docs[0].data();
      renderSponsorCard(card, {
        name:     ((s.firstName || '') + ' ' + (s.lastName || '')).trim() || s.name || sponsorUsername,
        username: s.username || sponsorUsername,
        email:    s.email    || '—',
        phone:    s.phone    || '—'
      });
    } else {
      renderSponsorCard(card, { name: sponsorUsername, username: sponsorUsername, email: '—', phone: '—' });
    }
  } catch {
    renderSponsorCard(card, { name: sponsorUsername, username: sponsorUsername, email: '—', phone: '—' });
  }
}

function renderSponsorCard(card, s) {
  card.innerHTML = `
    <div class="sponsor-info-grid">
      <div class="sponsor-info-item">
        <span class="sponsor-info-label">Name</span>
        <span class="sponsor-info-value">${s.name}</span>
      </div>
      <div class="sponsor-info-item">
        <span class="sponsor-info-label">Username</span>
        <span class="sponsor-info-value">@${s.username}</span>
      </div>
      <div class="sponsor-info-item">
        <span class="sponsor-info-label">Email</span>
        <span class="sponsor-info-value">${s.email}</span>
      </div>
      <div class="sponsor-info-item">
        <span class="sponsor-info-label">Phone</span>
        <span class="sponsor-info-value">${s.phone}</span>
      </div>
    </div>`;
}

// ── Cancel Account ────────────────────────────────────────────
async function cancelAccount() {
  const confirmed = confirm(
    'Are you sure you want to cancel your account?\n\nThis will deactivate your account immediately. You will be signed out.'
  );
  if (!confirmed) return;

  const btn = qs('#cancelAccountBtn');
  btn.disabled = true;
  btn.textContent = 'Cancelling…';

  try {
    // Mark account as cancelled in Firestore
    await updateDoc(doc(db, 'owners', currentUser.uid), {
      status: 'cancelled',
      cancelledAt: serverTimestamp()
    });
    showToast('Account cancelled. Signing you out…', 'success');
    setTimeout(async () => {
      await signOut(auth);
      window.location.href = '/auth.html?from=cancelled';
    }, 2000);
  } catch (err) {
    console.error('cancelAccount error:', err);
    showToast('Failed to cancel account. Please contact support.', 'error');
    btn.disabled = false;
    btn.textContent = 'Cancel My Account';
  }
}

// ── Calendar ─────────────────────────────────────────────────
async function loadUserCalendar() {
  const base   = window.location.origin;
  const url    = `${base}/calendar.html?biz=0`;
  const urlEl  = document.getElementById('userCalBookingLink');
  const openEl = document.getElementById('userCalBookingLinkOpen');
  const copyBtn = document.getElementById('userCalCopyLinkBtn');
  const refreshBtn = document.getElementById('userCalRefreshBtn');

  if (urlEl)  urlEl.textContent = url;
  if (openEl) openEl.href = url;

  copyBtn?.addEventListener('click', () => {
    navigator.clipboard.writeText(url).then(() => {
      const t = copyBtn.textContent;
      copyBtn.textContent = 'Copied!';
      setTimeout(() => copyBtn.textContent = t, 1500);
    }).catch(() => {});
  }, { once: true });

  refreshBtn?.addEventListener('click', _loadUserBookings, { once: false });

  await _loadUserBookings();
}

async function _loadUserBookings() {
  const tbody = document.getElementById('userBookingsTableBody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#94a3b8;padding:20px">Loading…</td></tr>';
  try {
    const q = query(
      collection(db, 'bookings'),
      where('bizIndex', '==', 0),
      orderBy('date', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#94a3b8;padding:20px">No appointments yet</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    snap.forEach(d => {
      const b = d.data();
      const status = b.status || 'pending';
      const badgeCls = status === 'confirmed' ? 'badge-booking-confirmed'
                     : status === 'cancelled' ? 'badge-booking-cancelled'
                     : 'badge-booking-pending';
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${b.clientName  || '—'}</td>
        <td>${b.clientPhone || '—'}</td>
        <td>${b.date || '—'} ${b.time || ''}</td>
        <td>${b.notes || '—'}</td>
        <td><span class="badge ${badgeCls}">${status}</span></td>`;
      tbody.appendChild(tr);
    });
  } catch (e) {
    console.error('_loadUserBookings', e);
    tbody.innerHTML = `<tr><td colspan="5" style="color:#ef4444;padding:20px">${e.message}</td></tr>`;
  }
}

// ── Sign Out ─────────────────────────────────────────────────
async function signOutUser() {
  try {
    await signOut(auth);
    window.location.href = '/auth.html';
  } catch (err) {
    console.error('signOut error:', err);
    showToast('Sign out failed.', 'error');
  }
}

// ── Reward Card ───────────────────────────────────────────────
let _udRcCard = null;
let _udRcWired = false;

async function loadUserRewardCard() {
  if (!ownerDoc) return;
  const username = ownerDoc.username;
  if (!username) return;

  const cardSection = qs('#udRcCardSection');
  const reqSection  = qs('#udRcRequestSection');
  const statusEl    = qs('#udRcRequestStatus');

  try {
    // Check for assigned card
    const cardSnap = await getDocs(query(
      collection(db, 'reward_cards'),
      where('assignedUsername', '==', username),
      limit(1)
    ));

    if (!cardSnap.empty) {
      _udRcCard = { id: cardSnap.docs[0].id, ...cardSnap.docs[0].data() };
      const renderEl = qs('#udRcCardRender');
      if (renderEl) {
        renderEl.innerHTML = _udRenderCardHTML(_udRcCard);
        // Scale card to fit container
        const wrap = qs('#udRcCardWrap');
        if (wrap) {
          const avail = wrap.clientWidth - 32;
          const s = Math.min(1, avail / 580);
          renderEl.style.transform    = `scale(${s})`;
          renderEl.style.marginBottom = `${-(390 * (1 - s))}px`;
          renderEl.style.transformOrigin = 'top center';
        }
      }
      if (cardSection)  cardSection.style.display  = 'block';
      if (reqSection)   reqSection.style.display   = 'none';

      // Wire print + share once
      if (!_udRcWired) {
        _udRcWired = true;
        qs('#udRcPrintBtn')?.addEventListener('click', () => _udPrintCard(_udRcCard));
        qs('#udRcShareBtn')?.addEventListener('click', () => _udShareCard(_udRcCard));
      }
      return;
    }

    // No card — show request section
    if (cardSection) cardSection.style.display = 'none';
    if (reqSection)  reqSection.style.display  = 'block';

    // Check for pending/rejected request
    const reqSnap = await getDocs(query(
      collection(db, 'reward_requests'),
      where('requesterUsername', '==', username),
      orderBy('requestedAt', 'desc'),
      limit(1)
    ));
    if (!reqSnap.empty) {
      const req = reqSnap.docs[0].data();
      const labels = {
        pending:  '⏳ Your request is pending — we\'ll create your card soon.',
        approved: '✅ Your card has been approved!',
        rejected: '✕ Request was not approved. You may submit a new one.'
      };
      const colors = { pending: '#f59e0b', approved: '#10b981', rejected: '#ef4444' };
      if (statusEl) statusEl.innerHTML = `<p style="font-size:.85rem;font-weight:600;color:${colors[req.status]||'#64748b'};margin-bottom:12px;">${labels[req.status]||req.status}</p>`;
      const btn = qs('#udRcRequestBtn');
      if (btn && req.status === 'pending') { btn.textContent = '⏳ Request Pending'; btn.disabled = true; }
    }
  } catch (err) {
    console.error('loadUserRewardCard', err);
  }
}

function _udRenderCardHTML(card) {
  const name       = card.memberName    || 'Member Name';
  const memberId   = card.memberId      || '——————';
  const memberType = card.memberType    || 'Gold';
  const validLine  = (card.validFrom && card.validThru)
    ? `${card.validFrom} – ${card.validThru}`
    : (card.validThru || card.validFrom || '——');
  const discount   = card.discountPercent || 10;
  const qrData     = encodeURIComponent(card.assignedUsername || memberId);
  const qrUrl      = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${qrData}&bgcolor=06093d&color=ffffff&margin=8`;
  const initials   = name.split(' ').map(w => w[0] || '').join('').substring(0, 2).toUpperCase() || 'M';
  const photoInner = card.photoUrl
    ? `<img src="${card.photoUrl}" alt="Member" style="width:100%;height:100%;object-fit:cover;" />`
    : `<span style="font-size:1.6rem;font-weight:800;color:#ffffff;text-shadow:0 2px 8px rgba(0,0,0,.35);">${initials}</span>`;

  return `<style>@keyframes ep-rc-sheen{0%{left:-120%}60%{left:160%}100%{left:160%}}</style>
  <div style="
    width:580px;height:390px;border-radius:22px;position:relative;overflow:hidden;
    background:linear-gradient(130deg,#1255b8 0%,#3a9fd6 16%,#8ecff5 30%,#ddf0ff 44%,#ffffff 52%,#fde8b0 66%,#f8a020 82%,#e06800 100%);
    box-shadow:0 16px 48px rgba(0,0,0,.5),0 2px 0 rgba(255,255,255,.35) inset;
    font-family:'Segoe UI',system-ui,sans-serif;">
    <div style="position:absolute;top:0;left:0;right:0;height:52%;z-index:1;pointer-events:none;
      background:linear-gradient(180deg,rgba(255,255,255,.22) 0%,transparent 100%);border-radius:22px 22px 0 0;"></div>
    <div style="position:absolute;top:0;bottom:0;width:90px;z-index:2;pointer-events:none;
      background:linear-gradient(90deg,transparent 0%,rgba(255,255,255,.4) 50%,transparent 100%);
      transform:skewX(-18deg);animation:ep-rc-sheen 4.5s ease-in-out 0.5s infinite;"></div>
    <div style="position:absolute;top:46%;left:38%;transform:translate(-50%,-50%) rotate(-17deg);
      pointer-events:none;z-index:1;white-space:nowrap;">
      <span style="font-size:92px;font-weight:900;color:rgba(255,255,255,.28);letter-spacing:.12em;">EP HUB</span>
    </div>
    <!-- HEADER -->
    <div style="position:absolute;top:0;left:0;right:0;height:94px;z-index:3;
      border-bottom:1.5px solid rgba(255,255,255,.35);
      background:linear-gradient(90deg,rgba(18,85,184,.14) 0%,rgba(255,255,255,.04) 100%);
      display:flex;align-items:center;padding:0 16px;">
      <div style="flex:1;min-width:0;">
        <div style="font-size:1.6rem;font-weight:900;color:#cc0000;letter-spacing:.03em;
          text-transform:uppercase;line-height:1;text-shadow:1px 2px 5px rgba(0,0,0,.18);">EP REWARDS CLUB</div>
        <div style="display:flex;align-items:center;gap:6px;margin-top:6px;">
          <div style="flex:1;height:1.5px;background:linear-gradient(90deg,transparent,#1a237e 70%);"></div>
          <span style="font-size:.6rem;font-weight:900;color:#1a237e;letter-spacing:.2em;text-transform:uppercase;white-space:nowrap;">MEMBER CARD</span>
          <div style="flex:1;height:1.5px;background:linear-gradient(90deg,#1a237e 30%,transparent);"></div>
        </div>
      </div>
      <div style="margin-left:14px;flex-shrink:0;">
        <div style="width:86px;height:86px;border-radius:50%;padding:3px;
          background:conic-gradient(#f5a020 0%,#ffd700 25%,#f5a020 50%,#c87800 75%,#f5a020 100%);
          box-shadow:0 0 18px rgba(245,160,32,.7),0 4px 12px rgba(0,0,0,.3);">
          <div style="width:100%;height:100%;border-radius:50%;overflow:hidden;border:2px solid #fff;
            display:flex;align-items:center;justify-content:center;
            background:linear-gradient(135deg,#1255b8 0%,#1976d2 100%);">
            ${photoInner}
          </div>
        </div>
      </div>
    </div>
    <!-- CHIP -->
    <div style="position:absolute;top:104px;left:18px;width:46px;height:34px;border-radius:6px;z-index:3;
      background:linear-gradient(135deg,#c8a84b 0%,#f5d485 28%,#d4aa50 55%,#8b6914 100%);
      box-shadow:0 3px 8px rgba(0,0,0,.38),inset 0 1px 0 rgba(255,255,255,.45);">
      <div style="width:100%;height:100%;display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);gap:2px;padding:5px;border-radius:6px;">
        <div style="background:rgba(0,0,0,.22);border-radius:1px;"></div><div style="background:rgba(0,0,0,.22);border-radius:1px;"></div><div style="background:rgba(0,0,0,.22);border-radius:1px;"></div>
        <div style="background:rgba(0,0,0,.22);border-radius:1px;grid-column:span 3;"></div>
        <div style="background:rgba(0,0,0,.22);border-radius:1px;"></div><div style="background:rgba(0,0,0,.22);border-radius:1px;"></div><div style="background:rgba(0,0,0,.22);border-radius:1px;"></div>
      </div>
    </div>
    <!-- INFO ROWS -->
    <div style="position:absolute;left:18px;top:100px;bottom:102px;width:52%;
      display:flex;flex-direction:column;justify-content:center;gap:9px;z-index:3;padding-top:10px;">
      <div style="display:flex;align-items:center;gap:10px;">
        <div style="background:linear-gradient(135deg,#1255b8,#1976d2);border-radius:7px;padding:3px 10px;min-width:96px;text-align:center;box-shadow:0 3px 8px rgba(18,85,184,.45),inset 0 1px 0 rgba(255,255,255,.2);">
          <span style="font-size:.55rem;font-weight:900;color:#fff;text-transform:uppercase;letter-spacing:.1em;">MEMBER</span></div>
        <span style="font-size:.88rem;font-weight:700;color:#0d1b4b;text-shadow:0 1px 2px rgba(255,255,255,.6);">${name}</span>
      </div>
      <div style="display:flex;align-items:center;gap:10px;">
        <div style="background:linear-gradient(135deg,#1255b8,#1976d2);border-radius:7px;padding:3px 10px;min-width:96px;text-align:center;box-shadow:0 3px 8px rgba(18,85,184,.45),inset 0 1px 0 rgba(255,255,255,.2);">
          <span style="font-size:.55rem;font-weight:900;color:#fff;text-transform:uppercase;letter-spacing:.1em;">MEMBER ID</span></div>
        <span style="font-size:.88rem;font-weight:700;color:#0d1b4b;text-shadow:0 1px 2px rgba(255,255,255,.6);">${memberId}</span>
      </div>
      <div style="display:flex;align-items:center;gap:10px;">
        <div style="background:linear-gradient(135deg,#1255b8,#1976d2);border-radius:7px;padding:3px 10px;min-width:96px;text-align:center;box-shadow:0 3px 8px rgba(18,85,184,.45),inset 0 1px 0 rgba(255,255,255,.2);">
          <span style="font-size:.55rem;font-weight:900;color:#fff;text-transform:uppercase;letter-spacing:.1em;">MEMBER TYPE</span></div>
        <span style="font-size:.88rem;font-weight:700;color:#0d1b4b;text-shadow:0 1px 2px rgba(255,255,255,.6);">${memberType}</span>
      </div>
      <div style="display:flex;align-items:center;gap:10px;">
        <div style="background:linear-gradient(135deg,#1255b8,#1976d2);border-radius:7px;padding:3px 10px;min-width:96px;text-align:center;box-shadow:0 3px 8px rgba(18,85,184,.45),inset 0 1px 0 rgba(255,255,255,.2);">
          <span style="font-size:.55rem;font-weight:900;color:#fff;text-transform:uppercase;letter-spacing:.1em;">VALID THRU</span></div>
        <span style="font-size:.88rem;font-weight:700;color:#0d1b4b;text-shadow:0 1px 2px rgba(255,255,255,.6);">${validLine}</span>
      </div>
    </div>
    <!-- RIGHT: logo + binary -->
    <div style="position:absolute;right:0;top:94px;bottom:102px;width:47%;z-index:3;
      display:flex;align-items:center;justify-content:center;padding:0 8px;">
      <div style="position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;">
        <span style="position:absolute;top:6px;left:6px;font-size:.44rem;font-weight:700;color:rgba(18,85,184,.45);line-height:1.5;text-align:center;">10110<br/>01001</span>
        <span style="position:absolute;top:6px;right:6px;font-size:.44rem;font-weight:700;color:rgba(18,85,184,.45);line-height:1.5;text-align:center;">11001<br/>10110</span>
        <span style="position:absolute;bottom:6px;left:6px;font-size:.44rem;font-weight:700;color:rgba(18,85,184,.45);line-height:1.5;text-align:center;">01011<br/>10101</span>
        <span style="position:absolute;bottom:6px;right:6px;font-size:.44rem;font-weight:700;color:rgba(18,85,184,.45);line-height:1.5;text-align:center;">10101<br/>01011</span>
        <img src="/assets/ep-hub-logo.png" alt="EP HUB"
          style="max-width:198px;max-height:135px;object-fit:contain;
            filter:drop-shadow(0 3px 10px rgba(0,0,0,.28)) drop-shadow(0 0 22px rgba(18,85,184,.25));"
          onerror="this.outerHTML='<div style=&quot;text-align:center;&quot;><div style=&quot;font-size:1.4rem;font-weight:900;color:#1a237e;&quot;>EP HUB</div></div>'" />
      </div>
    </div>
    <!-- BOTTOM -->
    <div style="position:absolute;left:0;right:0;bottom:0;height:102px;z-index:4;
      display:flex;align-items:center;padding:0 14px;gap:12px;">
      <div style="flex:1;min-height:80px;border-radius:44px;
        background:linear-gradient(135deg,#06093d 0%,#0d1b8e 45%,#1a35b5 100%);
        display:flex;flex-direction:column;align-items:flex-start;justify-content:center;padding:10px 22px;
        box-shadow:0 6px 24px rgba(6,9,61,.6),inset 0 1px 0 rgba(255,255,255,.14);">
        <div style="font-size:.84rem;font-weight:700;color:#fff;line-height:1.3;">
          Enjoy up to
          <span style="font-size:1.42rem;font-weight:900;color:#ffd700;text-shadow:0 0 14px rgba(255,215,0,.6),0 2px 4px rgba(0,0,0,.3);">${discount}% Discount</span>
        </div>
        <div style="font-size:.62rem;color:rgba(255,255,255,.72);margin-top:1px;">on all our network services</div>
        <div style="margin-top:5px;display:inline-block;border-radius:20px;padding:2px 14px;
          background:linear-gradient(135deg,#ffd700,#f5a020);box-shadow:0 2px 10px rgba(255,160,32,.45);">
          <span style="font-size:.56rem;font-weight:900;color:#06093d;letter-spacing:.1em;">— EP REWARDS CLUB —</span>
        </div>
      </div>
      <div style="flex-shrink:0;">
        <div style="border-radius:16px;padding:7px 8px 6px;
          background:linear-gradient(135deg,#06093d 0%,#1255b8 100%);
          border:2px solid rgba(100,180,255,.4);
          box-shadow:0 0 24px rgba(18,85,184,.55),0 6px 18px rgba(0,0,0,.35);">
          <div style="font-size:.52rem;font-weight:900;color:#ffd700;text-align:center;margin-bottom:4px;
            letter-spacing:.1em;text-transform:uppercase;text-shadow:0 0 8px rgba(255,215,0,.5);">VERIFY USER</div>
          <div style="background:#fff;border-radius:8px;padding:3px;box-shadow:0 0 10px rgba(255,255,255,.3);">
            <img src="${qrUrl}" alt="QR" style="width:74px;height:74px;display:block;border-radius:5px;" />
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function _udPrintCard(card) {
  const html = _udRenderCardHTML(card);
  const win  = window.open('', '_blank', 'width:720,height:520');
  win.document.write(`<!DOCTYPE html><html><head><title>Reward Card</title>
    <style>*{margin:0;padding:0;box-sizing:border-box}body{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;background:#f1f5f9;padding:30px;gap:16px;}@media print{body{background:#fff;padding:0;}.no-print{display:none!important;}}</style>
  </head><body>${html}
    <div class="no-print"><button onclick="window.print()" style="padding:10px 28px;background:#1a237e;color:#fff;border:none;border-radius:8px;font-size:.9rem;cursor:pointer;">🖨️ Print</button></div>
  </body></html>`);
  win.document.close();
}

async function _udShareCard(card) {
  const text = `🎫 EP Rewards Club Member Card\n\nMember: ${card.memberName}\nMember ID: ${card.memberId}\nType: ${card.memberType}\nDiscount: ${card.discountPercent}%\nValid Thru: ${card.validThru || '—'}\n\nEP Local Pro AI — Your exclusive member benefit`;
  if (navigator.share) {
    try { await navigator.share({ title: 'EP Rewards Club Card', text }); return; } catch (e) {}
  }
  navigator.clipboard.writeText(text)
    .then(() => showToast('Card info copied!'))
    .catch(() => showToast('Could not copy.', 'error'));
}

window._udRequestRewardCard = async function() {
  if (!currentUser || !ownerDoc) return;
  const btn = qs('#udRcRequestBtn');
  if (!btn) return;
  btn.disabled = true; btn.textContent = 'Sending…';
  try {
    // Guard: check for existing pending request
    const existing = await getDocs(query(
      collection(db, 'reward_requests'),
      where('requesterUsername', '==', ownerDoc.username),
      where('status', '==', 'pending'),
      limit(1)
    ));
    if (!existing.empty) {
      showToast('You already have a pending request.', 'error');
      btn.disabled = false; btn.textContent = '🎫 Request Reward Card';
      return;
    }

    await addDoc(collection(db, 'reward_requests'), {
      requesterUid:      currentUser.uid,
      requesterUsername: ownerDoc.username || null,
      requesterName:     `${ownerDoc.firstName || ''} ${ownerDoc.lastName || ''}`.trim() || ownerDoc.username || null,
      requestedAt:       serverTimestamp(),
      status:            'pending'
    });

    showToast('Request submitted! Admin will create your card soon.');
    btn.textContent = '⏳ Request Pending';
    const statusEl = qs('#udRcRequestStatus');
    if (statusEl) statusEl.innerHTML = `<p style="font-size:.85rem;font-weight:600;color:#f59e0b;margin-bottom:12px;">⏳ Your request is pending — we'll create your card soon.</p>`;
  } catch (err) {
    console.error('_udRequestRewardCard', err);
    showToast('Failed: ' + err.message, 'error');
    btn.disabled = false; btn.textContent = '🎫 Request Reward Card';
  }
};
