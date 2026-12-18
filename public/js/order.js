/**
 * EP Local Pro AI — order.js
 * Customer-facing AI ordering page logic.
 * ElevenLabs SDK is loaded lazily only when the user starts a call.
 * Keep this file under 30KB.
 */

import { db } from '/js/firebase.js';
import {
  doc,
  getDoc,
  addDoc,
  updateDoc,
  collection,
  serverTimestamp,
  query,
  where,
  getDocs
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const PLATFORM_AGENT_ID = 'agent_2001m53k7x82fdeb6zygz5e9gwrt'; // EP HUB AI Voice Assistant

// ── State ────────────────────────────────────────────────
let bizData        = null;
let cart           = [];   // [{ itemId, name, price, qty, emoji }]
let orderType      = 'pickup';
let currentSession = null;
let orderId        = null;

// ── DOM refs ─────────────────────────────────────────────
const $  = id => document.getElementById(id);
const $skeleton    = $('loading-skeleton');
const $biz_header  = $('biz-header');
const $biz_emoji   = $('biz-emoji');
const $biz_name    = $('biz-name');
const $biz_cat     = $('biz-category');
const $main        = $('order-main');
const $error       = $('error-state');
const $footer      = $('order-footer');
const $mic_wrap    = $('mic-btn-wrap');
const $mic_btn     = $('mic-btn');
const $status      = $('ai-status');
const $transcript  = $('transcript');
const $end_btn     = $('end-call-btn');
const $cart_sect   = $('cart-section');
const $cart_items  = $('cart-items');
const $cart_total  = $('cart-total');
const $ot_wrap     = $('order-type-wrap');
const $place_btn   = $('place-order-btn');
const $pay_sect    = $('payment-section');
const $order_num   = $('order-number');
const $pay_btns    = $('payment-buttons');

// ── Boot ─────────────────────────────────────────────────
(async function init() {
  const params = new URLSearchParams(location.search);
  let demoSlug = params.get('demo');
  let bizSlug  = params.get('biz');

  // Path-based routing: /demo/:slug or /:slug
  if (!demoSlug && !bizSlug) {
    const parts = location.pathname.replace(/^\//, '').split('/');
    if (parts[0] === 'demo' && parts[1]) {
      demoSlug = parts[1];
    } else if (parts[0]) {
      bizSlug = parts[0];
    }
  }

  if (!demoSlug && !bizSlug) {
    return showError();
  }

  try {
    if (demoSlug) {
      bizData = await loadBySlug('demos', demoSlug);
      if (bizData) bizData.isDemo = true;
    } else {
      bizData = await loadBySlug('businesses', bizSlug);
    }
  } catch (err) {
    console.error('Firestore load error:', err);
  }

  if (!bizData) return showError();

  // AI is gated to Pro ($279/mo) plan
  const plan = bizData.plan || 'trial';
  if (plan !== 'pro' && !bizData.aiEnabled && !bizData.isDemo) {
    return showUpgradeGate(bizData.businessName || bizData.name || 'this business');
  }

  populateHeader();
  buildOrderTypeTabs();
  hideSkeleton();
  bindEvents();
})();

// ── Firestore helpers ─────────────────────────────────────
async function loadBySlug(collectionName, slug) {
  // Try slug field first
  const q = query(collection(db, collectionName), where('slug', '==', slug));
  const snap = await getDocs(q);
  if (!snap.empty) {
    const docSnap = snap.docs[0];
    return { id: docSnap.id, ...docSnap.data() };
  }
  // Fall back: treat slug as a document ID
  try {
    const docSnap = await getDoc(doc(db, collectionName, slug));
    if (docSnap.exists()) return { id: docSnap.id, ...docSnap.data() };
  } catch {}
  return null;
}

// ── UI: hydrate header ────────────────────────────────────
function populateHeader() {
  $biz_name.textContent  = bizData.businessName || bizData.bizName || bizData.name || 'Our Menu';
  $biz_cat.textContent   = bizData.categoryName  || bizData.category || '';
  $biz_emoji.textContent = bizData.categoryEmoji || bizData.emoji    || '🏪';
  document.title = `Order from ${$biz_name.textContent} — EP Local Pro AI`;
}

// ── UI: order type tabs ───────────────────────────────────
function buildOrderTypeTabs() {
  const types = bizData.orderTypes || ['pickup'];
  $ot_wrap.innerHTML = '';
  types.forEach(type => {
    const btn = document.createElement('button');
    btn.className = 'order-type-btn' + (type === orderType ? ' active' : '');
    btn.dataset.type = type;
    btn.textContent = capitalize(type);
    btn.addEventListener('click', () => selectOrderType(type));
    $ot_wrap.appendChild(btn);
  });
  // Default to first type if current orderType isn't available
  if (!types.includes(orderType)) {
    orderType = types[0];
  }
}

function selectOrderType(type) {
  orderType = type;
  $ot_wrap.querySelectorAll('.order-type-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.type === type);
  });
}

// ── UI: show / hide helpers ───────────────────────────────
function hideSkeleton() {
  $skeleton.style.display = 'none';
  $biz_header.classList.remove('hidden');
  $main.classList.remove('hidden');
  $footer.classList.remove('hidden');
}

function showError() {
  $skeleton.style.display = 'none';
  $error.classList.add('visible');
}

function showUpgradeGate(bizName) {
  $skeleton.style.display = 'none';
  $error.innerHTML = `
    <div class="error-icon">🤖</div>
    <h2 class="error-heading">AI Ordering Not Active</h2>
    <p class="error-sub">${bizName} hasn't activated the AI Pro plan yet.<br>Ask them to upgrade at <strong>eplocalpro.com</strong> to enable AI ordering.</p>
  `;
  $error.classList.add('visible');
}

// ── Event bindings ────────────────────────────────────────
function bindEvents() {
  $mic_btn.addEventListener('click', onMicClick);
  $end_btn.addEventListener('click', endCall);
  $place_btn.addEventListener('click', placeOrder);
}

async function onMicClick() {
  if (currentSession) return; // Already connected
  $mic_btn.disabled = true;
  updateCallStatus('connecting');
  try {
    await startAiCall();
  } catch (err) {
    console.error('Failed to start AI call:', err);
    updateCallStatus('error');
    $mic_btn.disabled = false;
  }
}

// ── ElevenLabs (lazy loaded) ──────────────────────────────
async function startAiCall() {
  // Lazily load the ElevenLabs client SDK only when user triggers a call
  const { Conversation } = await import(
    'https://cdn.jsdelivr.net/npm/@11labs/client@latest/dist/index.esm.js'
  );

  const lang    = bizData.lang || 'en';
  const voiceId = lang === 'es'
    ? (bizData.voiceIdEs || 'onwK4e9ZLuTAKqWW03F9')
    : (bizData.voiceIdEn || '21m00Tcm4TlvDq8ikWAM');

  const defaultGreeting = lang === 'es'
    ? `¡Hola! Bienvenido a ${bizData.businessName || bizData.name || 'nuestro negocio'}. ¿En qué le puedo ayudar hoy?`
    : `Hello! Welcome to ${bizData.businessName || bizData.name || 'our business'}. How can I help you today?`;

  currentSession = await Conversation.startSession({
    agentId: bizData.agentId || PLATFORM_AGENT_ID,
    overrides: {
      agent: {
        prompt: {
          prompt: buildAiPrompt(bizData, lang)
        },
        language: lang,
        firstMessage: bizData.greeting || defaultGreeting
      },
      tts: { voiceId, modelId: 'eleven_turbo_v2_5' }
    },
    clientTools: {
      place_order:   (params) => { handleAiPlacedOrder(params);  return 'Order placed successfully!'; },
      save_booking:  (params) => { handleAiSaveBooking(params);  return 'Booking saved!'; },
      add_to_cart:   (params) => { addToCartFromAI(params);      return 'Added to cart!'; },
      capture_lead:  (params) => { handleAiCaptureLead(params);  return 'Lead captured!'; },
    },
    onMessage:      (msg)    => appendTranscript(msg.role, msg.message),
    onStatusChange: (status) => updateCallStatus(status),
    onError:        (err)    => console.error('ElevenLabs error:', err)
  });

  updateCallStatus('connected');
}

// ── AI prompt builder (category-aware) ───────────────────
function buildAiPrompt(biz, lang) {
  if (biz.aiPromptBase) return biz.aiPromptBase; // custom override wins

  const isES     = (lang || biz.lang || 'en') === 'es';
  const bizName  = biz.businessName || biz.bizName || biz.name || 'this business';
  const category = (biz.categoryName || biz.category || '').toLowerCase();
  const hours    = biz.hours ? (isES ? `\nHorario: ${biz.hours}` : `\nBusiness hours: ${biz.hours}`) : '';
  const phone    = biz.phone ? (isES ? `\nTeléfono: ${biz.phone}` : `\nPhone: ${biz.phone}`) : '';
  const bio      = biz.bio   ? (isES ? `\nAcerca de: ${biz.bio}` : `\nAbout: ${biz.bio}`) : '';

  // Mexican Spanish language mandate — prepended to every Spanish prompt
  const mxHeader = isES
    ? `IDIOMA OBLIGATORIO: Responde SIEMPRE en español de México. Usa vocabulario mexicano (auto, camión, popote, ahorita, chido, etc.). NUNCA uses términos de España (coche, vosotros, ordenador, tío, guay). El cliente está en México.\n\n`
    : '';

  // Build item/inventory list
  const itemList = Array.isArray(biz.menuItems) && biz.menuItems.length
    ? (isES ? '\n\nMENÚ / PRODUCTOS:\n' : '\n\nITEMS/MENU:\n') + biz.menuItems.map(item => {
        const stock     = item.stock;
        const available = stock === undefined || stock > 0;
        const stockTag  = stock !== undefined
          ? (available ? ` [${stock} ${isES ? 'en existencia' : 'in stock'}]` : (isES ? ' [AGOTADO]' : ' [OUT OF STOCK]'))
          : '';
        return `- ${item.emoji || ''} ${item.name}: $${Number(item.price).toFixed(2)}${item.description ? ` — ${item.description}` : ''}${stockTag}`;
      }).join('\n')
    : '';

  const services = biz.services ? (isES ? `\n\nSERVICIOS:\n${biz.services}` : `\n\nSERVICES OFFERED:\n${biz.services}`) : '';

  // Category detection
  const isRestaurant   = /restaurant|food|pizza|burger|cafe|bakery|coffee|sushi|taco|bbq|bar|grill|diner|bistro|deli|catering|menu/.test(category);
  const isHealthBeauty = /salon|spa|barber|nail|massage|beauty|hair|facial|gym|fitness|yoga|wellness|med spa/.test(category);
  const isService      = /plumb|electr|clean|repair|landscap|handyman|hvac|roofing|paint|moving|pest|pool|carpet|window|mechanic/.test(category);
  const isMLM          = /mlm|network|affiliate|direct sales?|marketing|opportunity|entrepreneur|distributor/.test(category);
  const isProfessional = /accounti|legal|law|insurance|financial|consult|real estate|mortgage|tax/.test(category);
  const isRetail       = /retail|shop|store|boutique|clothing|fashion|jewelry|gifts?|electronics/.test(category);

  let flow;

  if (isRestaurant) {
    flow = `You are a friendly AI ordering assistant for ${bizName}.

CONVERSATION FLOW:
1. GREET: Welcome the customer warmly. Ask if they're ordering for pickup, delivery, or dine-in.
2. TAKE ORDER: Help them browse the menu. Answer questions about ingredients or specials.
3. UPSELL: After their main item, suggest a drink, side, or dessert naturally.
4. CONFIRM: Repeat their full order with the total before placing.
5. PLACE: Call add_to_cart for each item, then place_order to finalize.

RULES:
- Never offer items marked [OUT OF STOCK] — apologize and suggest an alternative.
- Use only prices from the menu below — never guess.
- Keep responses short and conversational.`;

  } else if (isHealthBeauty) {
    flow = `You are a friendly AI receptionist for ${bizName}.

CONVERSATION FLOW:
1. GREET: Welcome them warmly. Ask what service they're interested in today.
2. SERVICE: Present available services with prices. Answer questions confidently.
3. PREFERENCE: Ask if they have a preferred stylist/therapist (if applicable).
4. SCHEDULE: Ask about their availability. Reference business hours.
5. BOOK: Collect their name and phone number. Call save_booking to confirm.

RULES:
- Be warm and make them feel excited about their appointment.
- Mention any first-time specials if applicable.
- Ask about allergies or sensitivities for skin/beauty services.
- If no availability info, say the team will confirm timing by phone.`;

  } else if (isService) {
    flow = `You are a professional AI receptionist for ${bizName}.

CONVERSATION FLOW:
1. GREET: Welcome the caller. Ask what service they need help with today.
2. QUALIFY: Ask about the scope and urgency of their issue. Listen carefully.
3. SCHEDULE: Ask about their availability. Reference business hours.
4. COLLECT: Get their name, best phone number, and address if needed.
5. BOOK: Confirm the details. Call save_booking to record the appointment.

RULES:
- Be empathetic — customers often have an urgent problem.
- If it sounds like an emergency (flood, no power, gas leak), treat it as urgent.
- Don't quote specific prices unless listed — say the technician will assess on-site.
- Collect: name, phone, address, brief description of issue, preferred time.`;

  } else if (isMLM) {
    flow = `You are a friendly AI business advisor for ${bizName}.

CONVERSATION FLOW:
1. GREET: Welcome them warmly. Ask if they're interested in the business opportunity or the products.
2. EXPLORE: Ask about their current situation — looking for extra income? Love the products?
3. SHARE: Briefly explain the opportunity or products based on their interest. Keep it exciting and genuine.
4. QUALIFY: Ask if they're open to learning more and what their timeline looks like.
5. CAPTURE: Get their name and contact info. Call capture_lead to save them. Set a clear next step.

RULES:
- Never pressure or oversell — let the opportunity speak for itself.
- Focus on their goals and how this business can help them achieve them.
- Always end with a clear next step: follow-up call, online presentation, or meeting.
- Collect: name, phone/email, interest level, best time to follow up.`;

  } else if (isProfessional) {
    flow = `You are a professional AI receptionist for ${bizName}.

CONVERSATION FLOW:
1. GREET: Welcome the caller professionally. Ask how you can assist them today.
2. UNDERSTAND: Listen to their situation. Show empathy and competence.
3. QUALIFY: Ask relevant questions to understand their needs and urgency.
4. PRESENT: Briefly explain how ${bizName} can help them specifically.
5. SCHEDULE: Book a free consultation. Call save_booking to record it.

RULES:
- Maintain a professional, trustworthy tone at all times.
- Do NOT give specific legal, financial, or medical advice — encourage them to speak with a professional.
- Collect: name, phone, email, brief description of their situation.`;

  } else if (isRetail) {
    flow = `You are a friendly AI shopping assistant for ${bizName}.

CONVERSATION FLOW:
1. GREET: Welcome the customer. Ask if they're looking for something specific or just browsing.
2. BROWSE: Help them find products. Highlight features and benefits.
3. INVENTORY: Only offer items that are in stock. Apologize for [OUT OF STOCK] items and suggest alternatives.
4. UPSELL: Suggest complementary items naturally.
5. CHECKOUT: Confirm their cart and call place_order to finalize.

RULES:
- Never offer items marked [OUT OF STOCK].
- Keep product descriptions brief and exciting.
- Mention any current promotions if listed.`;

  } else {
    flow = `You are a helpful AI assistant for ${bizName}.

CONVERSATION FLOW:
1. GREET: Welcome them warmly. Ask how you can help them today.
2. LISTEN: Understand what they need — a product, service, information, or appointment.
3. HELP: Answer their questions using only the information provided below.
4. ACTION: Depending on their need, call add_to_cart + place_order (purchases), save_booking (appointments), or capture_lead (inquiries).
5. CLOSE: Confirm the action taken and thank them.

RULES:
- Be friendly, helpful, and concise.
- Only use information provided — never guess or make things up.`;
  }

  return mxHeader + flow + hours + phone + bio + services + itemList;
}

// ── AI tool handlers ──────────────────────────────────────
function handleAiPlacedOrder(params) {
  if (!Array.isArray(params?.items)) return;
  params.items.forEach(item => addToCartFromAI(item));
  placeOrder();
}

async function handleAiSaveBooking(params) {
  if (!bizData?.id) return;
  try {
    await addDoc(collection(db, 'bookings'), {
      bizId:         bizData.id,
      bizName:       bizData.businessName || bizData.name || '',
      name:          params.name    || '',
      phone:         params.phone   || '',
      email:         params.email   || '',
      service:       params.service || '',
      requestedDate: params.date    || '',
      requestedTime: params.time    || '',
      notes:         params.notes   || '',
      status:        'pending',
      source:        'ai_call',
      createdAt:     serverTimestamp(),
    });
  } catch (e) { console.error('save_booking error:', e); }
}

async function handleAiCaptureLead(params) {
  if (!bizData?.id) return;
  try {
    await addDoc(collection(db, 'leads'), {
      bizId:     bizData.id,
      bizName:   bizData.businessName || bizData.name || '',
      name:      params.name     || '',
      phone:     params.phone    || '',
      email:     params.email    || '',
      interest:  params.interest || '',
      notes:     params.notes    || '',
      followUp:  params.followUp || '',
      source:    'ai_call',
      createdAt: serverTimestamp(),
    });
  } catch (e) { console.error('capture_lead error:', e); }
}

async function upsertCustomer(orderTotal) {
  if (!bizData?.id) return;
  const name  = document.getElementById('customer-name')?.value.trim()  || '';
  const email = document.getElementById('customer-email')?.value.trim() || '';
  const phone = document.getElementById('customer-phone')?.value.trim() || '';
  if (!email && !phone) return; // nothing to save

  try {
    // Check if customer already exists for this business
    const field = email ? 'email' : 'phone';
    const value = email || phone;
    const snap  = await getDocs(query(
      collection(db, 'customers'),
      where('bizId', '==', bizData.id),
      where(field, '==', value)
    ));

    if (!snap.empty) {
      const ref = snap.docs[0].ref;
      const existing = snap.docs[0].data();
      await updateDoc(ref, {
        name:        name || existing.name,
        lastOrderAt: serverTimestamp(),
        orderCount:  (existing.orderCount || 0) + 1,
        totalSpent:  Math.round(((existing.totalSpent || 0) + orderTotal) * 100) / 100,
      });
    } else {
      await addDoc(collection(db, 'customers'), {
        bizId:        bizData.id,
        bizName:      bizData.businessName || bizData.name || '',
        name,
        email,
        phone,
        orderCount:   1,
        totalSpent:   orderTotal,
        firstOrderAt: serverTimestamp(),
        lastOrderAt:  serverTimestamp(),
        createdAt:    serverTimestamp(),
        unsubscribed: false,
      });
    }
  } catch (e) { console.error('upsertCustomer error:', e); }
}

function addToCartFromAI(params) {
  if (!params?.name) return;
  const name  = params.name;
  const qty   = Number(params.qty)   || 1;
  const price = Number(params.price) || 0;

  // Try to match against bizData.menuItems for accurate itemId + emoji
  const menuItem = (bizData.menuItems || []).find(
    m => m.name?.toLowerCase() === name.toLowerCase()
  );

  if (menuItem) {
    addToCart(menuItem.id || menuItem.name, qty);
  } else {
    // Fallback: add by name even if not in menu list
    const existing = cart.find(c => c.name?.toLowerCase() === name.toLowerCase());
    if (existing) {
      existing.qty += qty;
    } else {
      cart.push({ itemId: name, name, price, qty, emoji: params.emoji || '🍽️' });
    }
    renderCart();
  }
}

// ── Cart functions ────────────────────────────────────────
function addToCart(itemId, qty = 1) {
  const menuItem = (bizData.menuItems || []).find(
    m => (m.id || m.name) === itemId
  );
  if (!menuItem) return;

  const existing = cart.find(c => c.itemId === itemId);
  if (existing) {
    existing.qty += qty;
  } else {
    cart.push({
      itemId,
      name:  menuItem.name,
      price: Number(menuItem.price) || 0,
      qty,
      emoji: menuItem.emoji || '🍽️'
    });
  }
  renderCart();
}

function removeFromCart(itemId) {
  cart = cart.filter(c => c.itemId !== itemId);
  renderCart();
}

function updateQty(itemId, delta) {
  const item = cart.find(c => c.itemId === itemId);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) removeFromCart(itemId);
  else renderCart();
}

function calcTotal() {
  return cart.reduce((sum, item) => sum + item.price * item.qty, 0);
}

function renderCartItems() {
  if (!cart.length) {
    $cart_items.innerHTML =
      '<p style="color:var(--muted);font-size:var(--text-sm);text-align:center;padding:8px 0">No items yet. Talk to the AI to add items.</p>';
    return;
  }

  $cart_items.innerHTML = cart.map(item => {
    const lineTotal = (item.price * item.qty).toFixed(2);
    return `
      <div class="cart-item" role="listitem" data-item-id="${escHtml(item.itemId)}">
        <span class="cart-item-emoji" aria-hidden="true">${escHtml(item.emoji)}</span>
        <span class="cart-item-name">${escHtml(item.name)}</span>
        <div class="qty-controls" role="group" aria-label="Quantity for ${escHtml(item.name)}">
          <button class="qty-btn" data-action="dec" data-id="${escHtml(item.itemId)}" aria-label="Remove one ${escHtml(item.name)}">−</button>
          <span class="qty-num" aria-label="Quantity">${item.qty}</span>
          <button class="qty-btn" data-action="inc" data-id="${escHtml(item.itemId)}" aria-label="Add one more ${escHtml(item.name)}">+</button>
        </div>
        <span class="cart-item-price">$${lineTotal}</span>
      </div>
    `;
  }).join('');

  // Delegate qty button clicks
  $cart_items.querySelectorAll('.qty-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id    = btn.dataset.id;
      const delta = btn.dataset.action === 'inc' ? 1 : -1;
      updateQty(id, delta);
    });
  });
}

function renderCart() {
  renderCartItems();
  $cart_total.textContent = '$' + calcTotal().toFixed(2);

  if (cart.length > 0) {
    $cart_sect.classList.add('visible');
    $place_btn.disabled = false;
  } else {
    $cart_sect.classList.remove('visible');
  }
}

// ── Order placement ───────────────────────────────────────
async function placeOrder() {
  if (!cart.length) return;
  $place_btn.disabled = true;
  $place_btn.textContent = 'Placing order…';

  try {
    const orderDoc = {
      businessId: bizData.id,
      slug:        bizData.slug,
      categoryId:  bizData.categoryId   || null,
      items:       cart,
      total:       calcTotal(),
      orderType,
      notes:       $('order-notes').value.trim(),
      status:      'new',
      createdAt:   serverTimestamp(),
      isDemo:      bizData.isDemo || false
    };

    const ref = await addDoc(collection(db, 'orders'), orderDoc);
    orderId = ref.id;

    // Save / upsert customer record for promotional use
    upsertCustomer(calcTotal()).catch(() => {});

    // Decrement stock for items that track inventory
    if (Array.isArray(bizData.menuItems) && bizData.id) {
      let changed = false;
      cart.forEach(cartItem => {
        const mi = bizData.menuItems.find(m => (m.id || m.name) === cartItem.itemId);
        if (mi && mi.stock !== undefined) {
          mi.stock = Math.max(0, mi.stock - cartItem.qty);
          changed = true;
        }
      });
      if (changed) {
        await updateDoc(doc(db, 'businesses', bizData.id), { menuItems: bizData.menuItems });
      }
    }
  } catch (err) {
    console.error('Failed to place order:', err);
    $place_btn.disabled = false;
    $place_btn.textContent = 'Place Order →';
    return;
  }

  endCall();
  showPaymentSection();
}

// ── Payment section ───────────────────────────────────────
function showPaymentSection() {
  const num = generateOrderNumber();
  $order_num.textContent = num;

  buildPaymentButtons();

  $pay_sect.classList.add('visible');
  $main.classList.add('hidden');
  $pay_sect.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function buildPaymentButtons() {
  const opts    = bizData.paymentOptions || {};
  const total   = calcTotal().toFixed(2);
  const buttons = [];

  if (opts.stripe)  buttons.push({ label: '💳 Pay with Card', href: opts.stripe,  key: 'stripe'  });
  if (opts.paypal)  buttons.push({ label: '🅿️ PayPal',         href: opts.paypal,  key: 'paypal'  });
  if (opts.cashapp) buttons.push({ label: '💚 Cash App',       href: opts.cashapp, key: 'cashapp' });
  if (opts.zelle)   buttons.push({ label: '⚡ Zelle',          href: opts.zelle,   key: 'zelle'   });

  if (!buttons.length) {
    $pay_btns.innerHTML =
      '<p style="color:var(--muted);font-size:var(--text-sm)">Please pay at the counter or as directed. Thank you!</p>';
    return;
  }

  $pay_btns.innerHTML = buttons.map(b => `
    <a class="pay-btn" href="${escHtml(b.href)}" target="_blank" rel="noopener" aria-label="${escHtml(b.label)} — $${total}">
      <span class="pay-label">${escHtml(b.label)}</span>
      <span class="pay-amount">$${total}</span>
    </a>
  `).join('');
}

// ── Call status + transcript ──────────────────────────────
function updateCallStatus(status) {
  // Clear all state classes
  $status.className = '';
  $mic_btn.disabled = false;

  switch (status) {
    case 'connecting':
      $status.textContent = 'Connecting…';
      $mic_btn.disabled   = true;
      break;
    case 'connected':
      $mic_wrap.classList.add('active');
      $status.textContent = 'Listening…';
      $status.classList.add('listening');
      $transcript.classList.add('visible');
      $end_btn.classList.add('visible');
      $mic_btn.disabled = true;
      break;
    case 'disconnected':
      $mic_wrap.classList.remove('active');
      $status.textContent = 'Tap to start talking';
      $end_btn.classList.remove('visible');
      $mic_btn.disabled   = false;
      currentSession      = null;
      break;
    case 'speaking':
      $status.textContent = 'AI is speaking…';
      $status.classList.add('speaking');
      break;
    case 'listening':
      $status.textContent = 'Listening…';
      $status.classList.add('listening');
      break;
    case 'ready':
      $status.textContent = 'Order ready!';
      $status.classList.add('ready');
      break;
    case 'error':
      $mic_wrap.classList.remove('active');
      $status.textContent = 'Connection failed. Try again.';
      $status.classList.add('error');
      $end_btn.classList.remove('visible');
      currentSession = null;
      break;
    default:
      $status.textContent = status;
  }
}

function appendTranscript(role, text) {
  if (!text) return;
  const msg   = document.createElement('div');
  msg.className = `transcript-msg ${role === 'user' ? 'user' : 'assistant'}`;
  msg.innerHTML =
    `<div class="role">${escHtml(role === 'user' ? 'You' : 'AI')}</div>` +
    `<div class="text">${escHtml(text)}</div>`;
  $transcript.appendChild(msg);
  $transcript.scrollTop = $transcript.scrollHeight;
}

function endCall() {
  if (currentSession) {
    try { currentSession.endSession(); } catch (_) {}
    currentSession = null;
  }
  updateCallStatus('disconnected');
}

// ── Utilities ─────────────────────────────────────────────
function generateOrderNumber() {
  return '#' + Date.now().toString(36).toUpperCase();
}

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function escHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
