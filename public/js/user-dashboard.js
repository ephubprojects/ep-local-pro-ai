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
          renderEl.style.marginBottom = `${-(340 * (1 - s))}px`;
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
  const qrUrl      = `https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${qrData}&bgcolor=080f32&color=ffffff&margin=4`;
  const initials   = name.split(' ').map(w => w[0] || '').join('').substring(0, 2).toUpperCase() || 'M';
  const photoInner = card.photoUrl
    ? `<img src="${card.photoUrl}" alt="Member" style="width:100%;height:100%;object-fit:cover;" />`
    : `<span style="font-size:1.5rem;font-weight:800;color:#fff;">${initials}</span>`;
  const typeDot = { Gold:'#f59e0b', Platinum:'#a78bfa', Silver:'#94a3b8', Bronze:'#d97706', Standard:'#3b82f6' }[memberType] || '#f59e0b';

  return `<div style="
    width:580px;height:340px;border-radius:18px;position:relative;overflow:hidden;
    background:linear-gradient(135deg,#0d1b4b 0%,#1a3a7a 38%,#dbeafe 62%,#fff7ed 80%,#fed7aa 100%);
    box-shadow:0 8px 32px rgba(0,0,0,.35);font-family:'Segoe UI',system-ui,sans-serif;">
    <div style="position:absolute;inset:0;overflow:hidden;z-index:1;pointer-events:none;opacity:.05;">
      <div style="position:absolute;white-space:nowrap;font-size:46px;font-weight:900;color:#fff;
        letter-spacing:.3em;transform:rotate(-35deg);top:-30px;left:-80px;line-height:2.2;">
        EP HUB &nbsp; EP HUB &nbsp; EP HUB &nbsp; EP HUB<br/>
        EP HUB &nbsp; EP HUB &nbsp; EP HUB &nbsp; EP HUB<br/>
        EP HUB &nbsp; EP HUB &nbsp; EP HUB &nbsp; EP HUB
      </div>
    </div>
    <div style="position:absolute;left:0;top:0;bottom:0;width:56%;
      display:flex;flex-direction:column;padding:22px 20px 76px;z-index:2;">
      <div style="font-size:1.05rem;font-weight:900;color:#ef4444;letter-spacing:.05em;text-transform:uppercase;">EP REWARDS CLUB</div>
      <div style="font-size:.55rem;font-weight:700;color:rgba(255,255,255,.65);letter-spacing:.2em;text-transform:uppercase;margin-top:3px;">MEMBER CARD</div>
      <div style="width:36px;height:2px;background:rgba(255,255,255,.3);margin:10px 0;"></div>
      <div style="display:flex;flex-direction:column;gap:9px;">
        <div><div style="font-size:.52rem;font-weight:800;color:rgba(255,255,255,.45);letter-spacing:.14em;text-transform:uppercase;">Member</div><div style="font-size:.88rem;font-weight:700;color:#fff;margin-top:1px;">${name}</div></div>
        <div><div style="font-size:.52rem;font-weight:800;color:rgba(255,255,255,.45);letter-spacing:.14em;text-transform:uppercase;">Member ID</div><div style="font-size:.88rem;font-weight:700;color:#fff;margin-top:1px;letter-spacing:.08em;">${memberId}</div></div>
        <div><div style="font-size:.52rem;font-weight:800;color:rgba(255,255,255,.45);letter-spacing:.14em;text-transform:uppercase;">Member Type</div>
          <div style="display:flex;align-items:center;gap:6px;margin-top:2px;">
            <span style="font-size:.88rem;font-weight:700;color:#fff;">${memberType}</span>
            <span style="width:8px;height:8px;border-radius:50%;background:${typeDot};display:inline-block;flex-shrink:0;"></span>
          </div>
        </div>
        <div><div style="font-size:.52rem;font-weight:800;color:rgba(255,255,255,.45);letter-spacing:.14em;text-transform:uppercase;">Valid Thru</div><div style="font-size:.88rem;font-weight:700;color:#fff;margin-top:1px;">${validLine}</div></div>
      </div>
    </div>
    <div style="position:absolute;right:0;top:0;bottom:0;width:44%;
      display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding-bottom:70px;z-index:2;">
      <div style="width:90px;height:90px;border-radius:50%;border:3.5px solid #f97316;overflow:hidden;
        display:flex;align-items:center;justify-content:center;background:#1a3a7a;flex-shrink:0;">
        ${photoInner}
      </div>
      <div style="text-align:center;">
        <div style="font-size:1.1rem;font-weight:900;color:#0f172a;letter-spacing:.08em;">EP HUB</div>
        <div style="font-size:.5rem;color:#94a3b8;letter-spacing:.12em;text-transform:uppercase;">EP LOCAL PRO AI</div>
      </div>
    </div>
    <div style="position:absolute;left:0;right:0;bottom:0;height:68px;
      background:rgba(8,15,50,.9);display:flex;align-items:center;padding:0 18px;gap:10px;z-index:3;">
      <div style="font-size:1.6rem;font-weight:900;color:#fbbf24;line-height:1;">${discount}%</div>
      <div style="flex:1;">
        <div style="font-size:.7rem;font-weight:800;color:#fff;text-transform:uppercase;letter-spacing:.05em;">DISCOUNT</div>
        <div style="font-size:.55rem;color:rgba(255,255,255,.5);text-transform:uppercase;letter-spacing:.08em;">Exclusive Member Benefit</div>
      </div>
      <div style="display:flex;flex-direction:column;align-items:center;gap:3px;">
        <img src="${qrUrl}" alt="QR" style="width:48px;height:48px;border-radius:3px;background:#fff;" />
        <span style="font-size:.45rem;color:rgba(255,255,255,.45);text-transform:uppercase;letter-spacing:.06em;">Verify user</span>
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
