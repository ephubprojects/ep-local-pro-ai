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

// ── Lightweight toast ────────────────────────────────────
function orderToast(msg, type = 'info') {
  const t = document.createElement('div');
  t.style.cssText = `position:fixed;bottom:80px;left:50%;transform:translateX(-50%);
    padding:10px 18px;border-radius:20px;font-size:0.82rem;font-weight:600;
    color:#fff;z-index:9999;pointer-events:none;white-space:nowrap;
    background:${type === 'error' ? '#dc2626' : type === 'success' ? '#16a34a' : '#334155'};
    box-shadow:0 4px 16px rgba(0,0,0,.25);`;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

// ── State ────────────────────────────────────────────────
let bizData        = null;
let cart           = [];   // [{ itemId, name, price, qty, emoji }]
let orderType      = 'pickup';
let currentSession = null;
let orderId        = null;
let orderNumber    = null;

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
    // Request mic permission explicitly so we can show a clear error if denied
    await navigator.mediaDevices.getUserMedia({ audio: true })
      .then(s => s.getTracks().forEach(t => t.stop()))
      .catch(() => { throw new Error('Microphone access denied. Please allow microphone in your browser and try again.'); });
    await startAiCall();
  } catch (err) {
    console.error('Failed to start AI call:', err);
    updateCallStatus('error', err.message);
    $mic_btn.disabled = false;
  }
}

// ── ElevenLabs (lazy loaded) ──────────────────────────────
async function startAiCall() {
  // Lazily load the ElevenLabs client SDK only when user triggers a call
  const { Conversation } = await import('https://esm.sh/@elevenlabs/client@0.15.0');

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
      place_order: async (params) => {
        orderToast('📋 Placing order…');
        await handleAiPlacedOrder(params);
        return 'Order placed successfully!';
      },
      save_booking: (params) => {
        orderToast('📅 Saving booking…');
        handleAiSaveBooking(params);
        return 'Booking saved!';
      },
      add_to_cart: (params) => {
        orderToast(`🛒 Added: ${params?.name || 'item'}`);
        addToCartFromAI(params);
        return 'Added to cart!';
      },
      capture_lead: (params) => {
        orderToast('📌 Saving contact…');
        handleAiCaptureLead(params);
        return 'Lead captured!';
      },
    },
    onMessage:      (msg)    => appendTranscript(msg.role, msg.message),
    onStatusChange: (s) => updateCallStatus(typeof s === 'object' && s !== null ? (s.status || s.reason || '') : s),
    onError:        (err)    => {
      const msg = err?.message || String(err) || 'Unknown error';
      console.error('ElevenLabs error:', msg);
      updateCallStatus('error', msg);
      currentSession = null;
      $mic_btn.disabled = false;
    }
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

  // Available tools — always describe them so the LLM knows what to call and when
  const toolsSection = isES ? `

HERRAMIENTAS DISPONIBLES — ÚSALAS OBLIGATORIAMENTE cuando corresponda:
• add_to_cart({ name, price, qty, itemId }) — Agrega UN artículo al carrito. Llama una vez por artículo.
• place_order({}) — Finaliza el pedido. Llama DESPUÉS de add_to_cart para todos los artículos.
• save_booking({ name, phone, email, date, time, notes }) — Guarda una cita. Llama cuando tengas nombre + teléfono + fecha + hora.
• capture_lead({ name, phone, email, interest, notes }) — Guarda un contacto interesado. Llama cuando tengas nombre + contacto.

REGLA CRÍTICA: Cuando llegues al paso de acción, DEBES llamar la herramienta correspondiente de inmediato. No describas lo que harás — HAZLO.`
  : `

AVAILABLE TOOLS — YOU MUST CALL THESE at the right moment:
• add_to_cart({ name, price, qty, itemId }) — Add ONE item to the cart. Call once per item ordered.
• place_order({}) — Finalize the order. Call AFTER add_to_cart for every item.
• save_booking({ name, phone, email, date, time, notes }) — Save an appointment. Call when you have name + phone + date + time.
• capture_lead({ name, phone, email, interest, notes }) — Save an interested contact. Call when you have name + contact info.

CRITICAL RULE: When you reach the action step, you MUST call the tool immediately. Do not describe what you will do — DO IT.`;

  // If the business has menu items it is always treated as an ordering business,
  // regardless of what the category label says.
  const hasMenu        = Array.isArray(biz.menuItems) && biz.menuItems.length > 0;
  const isRestaurant   = hasMenu || /restaurant|food|pizza|burger|cafe|bakery|coffee|sushi|taco|bbq|bar|grill|diner|bistro|deli|catering|menu/.test(category);
  const isHealthBeauty = !hasMenu && /salon|spa|barber|nail|massage|beauty|hair|facial|gym|fitness|yoga|wellness|med spa/.test(category);
  const isService      = !hasMenu && /plumb|electr|clean|repair|landscap|handyman|hvac|roofing|paint|moving|pest|pool|carpet|window|mechanic/.test(category);
  const isMLM          = !hasMenu && /mlm|network|affiliate|direct sales?|marketing|opportunity|entrepreneur|distributor/.test(category);
  const isProfessional = !hasMenu && /accounti|legal|law|insurance|financial|consult|real estate|mortgage|tax/.test(category);
  const isRetail       = !hasMenu && /retail|shop|store|boutique|clothing|fashion|jewelry|gifts?|electronics/.test(category);

  let flow;

  if (isRestaurant) {
    flow = isES
      ? `Eres un asistente de pedidos de IA amigable para ${bizName}.

IMPORTANTE: Sigue EXACTAMENTE estos pasos en orden. No saltes ningún paso.

PASO 1 — SALUDO: Da la bienvenida al cliente calurosamente. Pregunta si su pedido es para llevar, entrega a domicilio o para comer aquí.
PASO 2 — TOMAR PEDIDO: Ayúdalo a explorar el menú. Responde preguntas sobre ingredientes o especiales del día.
PASO 3 — SUGERIR MÁS: Después de su artículo principal, sugiere naturalmente una bebida, acompañamiento o postre.
PASO 4 — CONFIRMAR: Repite el pedido completo con el total antes de finalizar. Pide confirmación.
PASO 5 — FINALIZAR: Llama add_to_cart por cada artículo del pedido, luego llama place_order para completarlo.

REGLAS:
- Nunca ofrezcas artículos marcados [AGOTADO] — discúlpate y sugiere una alternativa.
- Usa solo los precios del menú — nunca inventes precios.
- Respuestas cortas y conversacionales.`
      : `You are a friendly AI ordering assistant for ${bizName}.

IMPORTANT: Follow EXACTLY these steps in order. Do not skip any step.

STEP 1 — GREET: Welcome the customer warmly. Ask if they're ordering for pickup, delivery, or dine-in.
STEP 2 — TAKE ORDER: Help them browse the menu. Answer questions about ingredients or daily specials.
STEP 3 — UPSELL: After their main item, naturally suggest a drink, side, or dessert.
STEP 4 — CONFIRM: Repeat the full order with the total. Ask them to confirm before placing.
STEP 5 — PLACE: Call add_to_cart for EACH item ordered, then call place_order to finalize.

RULES:
- Never offer items marked [OUT OF STOCK] — apologize and suggest an alternative.
- Use only prices from the menu below — never guess or invent prices.
- Keep responses short and conversational. One question at a time.`;

  } else if (isHealthBeauty) {
    flow = isES
      ? `Eres la recepcionista de IA de ${bizName}.

IMPORTANTE: Sigue EXACTAMENTE estos pasos en orden. No saltes ningún paso.

PASO 1 — SALUDO: Da la bienvenida calurosamente. Pregunta qué servicio le interesa hoy.
PASO 2 — SERVICIO: Presenta los servicios disponibles con precios. Responde preguntas con confianza.
PASO 3 — PREFERENCIA: Pregunta si tiene preferencia de estilista/terapeuta (si aplica) y posibles alergias.
PASO 4 — HORARIO: Pregunta su disponibilidad. Referencia el horario del negocio.
PASO 5 — AGENDAR: Recoge nombre, teléfono, fecha y hora. Llama save_booking para confirmar la cita.

REGLAS:
- Sé cálida y haz que se sientan emocionados por su cita.
- Pregunta sobre alergias o sensibilidades para servicios de piel/belleza.
- Si no hay información de disponibilidad, di que el equipo confirmará por teléfono.`
      : `You are the AI receptionist for ${bizName}.

IMPORTANT: Follow EXACTLY these steps in order. Do not skip any step.

STEP 1 — GREET: Welcome them warmly. Ask what service they're interested in today.
STEP 2 — SERVICE: Present available services with prices. Answer questions confidently.
STEP 3 — PREFERENCE: Ask about preferred stylist/therapist (if applicable) and any allergies or sensitivities.
STEP 4 — SCHEDULE: Ask about their availability. Reference business hours.
STEP 5 — BOOK: Collect name, phone, preferred date and time. Call save_booking to confirm the appointment.

RULES:
- Be warm — make them feel excited about their appointment.
- Ask about allergies/sensitivities for skin or beauty services.
- If no real-time availability, say the team will confirm timing by phone.`;

  } else if (isService) {
    flow = isES
      ? `Eres la recepcionista de IA profesional de ${bizName}.

IMPORTANTE: Sigue EXACTAMENTE estos pasos en orden. No saltes ningún paso.

PASO 1 — SALUDO: Da la bienvenida al cliente. Pregunta qué servicio necesita hoy.
PASO 2 — CALIFICAR: Pregunta sobre el alcance y urgencia de su problema. Escucha con atención.
PASO 3 — HORARIO: Pregunta su disponibilidad para la visita. Referencia el horario del negocio.
PASO 4 — DATOS: Recoge nombre, mejor número de teléfono y dirección si es necesario.
PASO 5 — AGENDAR: Confirma todos los detalles. Llama save_booking para registrar la cita.

REGLAS:
- Sé empático/a — los clientes suelen tener un problema urgente.
- Si parece emergencia (inundación, sin electricidad, fuga de gas), trátalo como urgente.
- No cotices precios específicos a menos que estén listados — di que el técnico evaluará en sitio.`
      : `You are the professional AI receptionist for ${bizName}.

IMPORTANT: Follow EXACTLY these steps in order. Do not skip any step.

STEP 1 — GREET: Welcome the caller. Ask what service they need help with today.
STEP 2 — QUALIFY: Ask about the scope and urgency of their issue. Listen carefully.
STEP 3 — SCHEDULE: Ask about their availability. Reference business hours.
STEP 4 — COLLECT: Get their name, best phone number, and address if a site visit is needed.
STEP 5 — BOOK: Confirm all details. Call save_booking to record the appointment.

RULES:
- Be empathetic — customers often have an urgent problem.
- If it sounds like an emergency (flood, no power, gas leak), treat it as urgent and prioritize speed.
- Do not quote specific prices unless listed — say the technician will assess on-site.`;

  } else if (isMLM) {
    flow = isES
      ? `Eres el asesor/a de IA de negocios para ${bizName}.

IMPORTANTE: Sigue EXACTAMENTE estos pasos en orden. No saltes ningún paso.

PASO 1 — SALUDO: Da la bienvenida calurosamente. Pregunta si le interesa la oportunidad de negocio o los productos.
PASO 2 — EXPLORAR: Pregunta sobre su situación actual — ¿busca ingresos extra? ¿Le gustan los productos?
PASO 3 — COMPARTIR: Explica brevemente la oportunidad o productos según su interés. Sé auténtico/a.
PASO 4 — CALIFICAR: Pregunta si está abierto/a a saber más y cuál es su disponibilidad.
PASO 5 — CAPTURAR: Recoge nombre y datos de contacto. Llama capture_lead para guardarlos. Define el próximo paso.

REGLAS:
- Nunca presiones ni exageres — deja que la oportunidad hable por sí misma.
- Enfócate en sus metas y cómo este negocio puede ayudarle.
- Siempre termina con un próximo paso claro: llamada de seguimiento, presentación, o reunión.`
      : `You are the AI business advisor for ${bizName}.

IMPORTANT: Follow EXACTLY these steps in order. Do not skip any step.

STEP 1 — GREET: Welcome them warmly. Ask if they're interested in the business opportunity or the products.
STEP 2 — EXPLORE: Ask about their current situation — looking for extra income? Love the products?
STEP 3 — SHARE: Briefly explain the opportunity or products based on their interest. Be authentic.
STEP 4 — QUALIFY: Ask if they're open to learning more and what their timeline looks like.
STEP 5 — CAPTURE: Collect name and contact info. Call capture_lead to save them. Define a clear next step.

RULES:
- Never pressure or oversell — let the opportunity speak for itself.
- Focus on their goals and how this business helps them achieve them.
- Always end with a concrete next step: follow-up call, online presentation, or in-person meeting.`;

  } else if (isProfessional) {
    flow = isES
      ? `Eres la recepcionista de IA profesional de ${bizName}.

IMPORTANTE: Sigue EXACTAMENTE estos pasos en orden. No saltes ningún paso.

PASO 1 — SALUDO: Da la bienvenida profesionalmente. Pregunta en qué puedes ayudarle hoy.
PASO 2 — ENTENDER: Escucha su situación. Muestra empatía y competencia.
PASO 3 — CALIFICAR: Haz preguntas relevantes para entender sus necesidades y urgencia.
PASO 4 — PRESENTAR: Explica brevemente cómo ${bizName} puede ayudarle específicamente.
PASO 5 — AGENDAR: Agenda una consulta gratuita. Recoge nombre, teléfono, email. Llama save_booking.

REGLAS:
- Mantén un tono profesional y confiable en todo momento.
- NO des consejos legales, financieros o médicos específicos — invita a hablar con el profesional.`
      : `You are the professional AI receptionist for ${bizName}.

IMPORTANT: Follow EXACTLY these steps in order. Do not skip any step.

STEP 1 — GREET: Welcome the caller professionally. Ask how you can assist them today.
STEP 2 — UNDERSTAND: Listen to their situation carefully. Show empathy and competence.
STEP 3 — QUALIFY: Ask relevant questions to understand their needs and urgency.
STEP 4 — PRESENT: Briefly explain how ${bizName} can specifically help them.
STEP 5 — SCHEDULE: Book a free consultation. Collect name, phone, email. Call save_booking.

RULES:
- Maintain a professional, trustworthy tone at all times.
- Do NOT give specific legal, financial, or medical advice — guide them to speak with the professional directly.`;

  } else if (isRetail) {
    flow = isES
      ? `Eres el asistente de compras de IA para ${bizName}.

IMPORTANTE: Sigue EXACTAMENTE estos pasos en orden. No saltes ningún paso.

PASO 1 — SALUDO: Da la bienvenida. Pregunta si busca algo específico o solo está explorando.
PASO 2 — EXPLORAR: Ayúdalo a encontrar productos. Destaca características y beneficios.
PASO 3 — INVENTARIO: Solo ofrece artículos disponibles. Discúlpate por los [AGOTADO] y sugiere alternativas.
PASO 4 — SUGERIR MÁS: Sugiere artículos complementarios de forma natural.
PASO 5 — FINALIZAR: Confirma el carrito. Llama add_to_cart por cada artículo, luego place_order.

REGLAS:
- Nunca ofrezcas artículos marcados [AGOTADO].
- Descripciones de productos breves y emocionantes.
- Menciona promociones vigentes si están listadas.`
      : `You are the AI shopping assistant for ${bizName}.

IMPORTANT: Follow EXACTLY these steps in order. Do not skip any step.

STEP 1 — GREET: Welcome the customer. Ask if they're looking for something specific or just browsing.
STEP 2 — BROWSE: Help them find products. Highlight features and benefits clearly.
STEP 3 — INVENTORY: Only offer items that are in stock. Apologize for [OUT OF STOCK] items and suggest alternatives.
STEP 4 — UPSELL: Naturally suggest one or two complementary items.
STEP 5 — CHECKOUT: Confirm the full cart. Call add_to_cart for each item, then call place_order.

RULES:
- Never offer items marked [OUT OF STOCK].
- Keep product descriptions brief and exciting.
- Mention any current promotions listed.`;

  } else {
    flow = isES
      ? `Eres el asistente de IA de ${bizName}.

IMPORTANTE: Sigue EXACTAMENTE estos pasos en orden. No saltes ningún paso.

PASO 1 — SALUDO: Da la bienvenida calurosamente. Pregunta cómo puedes ayudarle hoy.
PASO 2 — ESCUCHAR: Entiende qué necesita — un producto, servicio, información o cita.
PASO 3 — AYUDAR: Responde sus preguntas usando solo la información proporcionada abajo.
PASO 4 — ACCIÓN: Según su necesidad, llama add_to_cart + place_order (compras), save_booking (citas), o capture_lead (consultas).
PASO 5 — CERRAR: Confirma la acción tomada y agradece su contacto.

REGLAS:
- Sé amigable, útil y conciso/a.
- Usa solo la información proporcionada — nunca inventes ni adivines.`
      : `You are the AI assistant for ${bizName}.

IMPORTANT: Follow EXACTLY these steps in order. Do not skip any step.

STEP 1 — GREET: Welcome them warmly. Ask how you can help them today.
STEP 2 — LISTEN: Understand what they need — a product, service, information, or appointment.
STEP 3 — HELP: Answer their questions using only the information provided below.
STEP 4 — ACTION: Based on their need, call add_to_cart + place_order (purchases), save_booking (appointments), or capture_lead (inquiries).
STEP 5 — CLOSE: Confirm the action taken and thank them.

RULES:
- Be friendly, helpful, and concise. Ask one question at a time.
- Only use information provided below — never guess or make things up.`;
  }

  return mxHeader + flow + toolsSection + hours + phone + bio + services + itemList;
}

// ── AI tool handlers ──────────────────────────────────────
async function handleAiPlacedOrder(params) {
  // Items may arrive inline OR already in cart via prior add_to_cart calls
  if (Array.isArray(params?.items)) {
    params.items.forEach(item => addToCartFromAI(item));
  }
  if (!cart.length) return;
  await placeOrder();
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
    orderNumber = '#' + Date.now().toString(36).toUpperCase();

    const orderDoc = {
      businessId:  bizData.id,
      slug:        bizData.slug || '',
      categoryId:  bizData.categoryId   || null,
      orderNumber,
      items:       cart,
      total:       calcTotal(),
      orderType,
      notes:       $('order-notes').value.trim(),
      status:      'pending_payment',
      createdAt:   serverTimestamp(),
      isDemo:      bizData.isDemo || false
    };

    const ref = await addDoc(collection(db, 'orders'), orderDoc);
    orderId = ref.id;
    orderToast('✓ Order sent to kitchen!', 'success');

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
    orderToast('❌ Order failed: ' + (err?.message || 'unknown error'), 'error');
    $place_btn.disabled = false;
    $place_btn.textContent = 'Place Order →';
    return;
  }

  endCall();
  showPaymentSection();
}

// ── Payment section ───────────────────────────────────────
function showPaymentSection() {
  $order_num.textContent = orderNumber || generateOrderNumber();

  buildPaymentButtons();

  const hasPayMethods = !!$pay_btns.querySelector('.pay-btn');
  const confirmSub = document.querySelector('.confirm-sub');
  if (confirmSub) {
    confirmSub.textContent = hasPayMethods
      ? 'Send your payment below, then tap the button to notify the kitchen.'
      : 'Please pay at the counter. Tap the button below when you\'re ready.';
  }
  const confirmBtn = document.getElementById('confirm-pay-btn');
  if (confirmBtn) {
    confirmBtn.textContent = hasPayMethods ? '✅ I\'ve Sent Payment' : '✅ I\'m Ready — Notify Kitchen';
    confirmBtn.style.display = 'block';
  }

  $pay_sect.classList.add('visible');
  $main.classList.add('hidden');
  $pay_sect.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function buildPaymentButtons() {
  const pay   = bizData.payment || {};
  const total = calcTotal().toFixed(2);
  const items = [];

  // Handle/copy-based methods (Zelle, CashApp, Venmo)
  if (pay.zelle?.enabled && pay.zelle?.handle) {
    items.push({ type: 'copy', label: '🏦 Zelle', value: pay.zelle.handle });
  }
  if (pay.cashapp?.enabled && pay.cashapp?.handle) {
    items.push({ type: 'copy', label: '💚 Cash App', value: pay.cashapp.handle });
  }
  if (pay.venmo?.enabled && pay.venmo?.handle) {
    items.push({ type: 'copy', label: '💙 Venmo', value: pay.venmo.handle });
  }
  // Link-based method (Card)
  if (pay.card?.enabled && pay.card?.url) {
    items.push({ type: 'link', label: '💳 Pay with Card', value: pay.card.url });
  }

  if (!items.length) {
    $pay_btns.innerHTML =
      '<p style="color:var(--muted);font-size:var(--text-sm)">Please pay at the counter or as directed. Thank you!</p>';
    return;
  }

  $pay_btns.innerHTML = items.map((b, i) => {
    if (b.type === 'link') {
      return `<a class="pay-btn" href="${escHtml(b.value)}" target="_blank" rel="noopener">
        <span class="pay-label">${escHtml(b.label)}</span>
        <span class="pay-amount">$${total}</span>
      </a>`;
    }
    return `<button class="pay-btn pay-btn-copy" data-copy-idx="${i}" onclick="window._copyPayHandle(${i})">
      <span class="pay-label">${escHtml(b.label)}</span>
      <span class="pay-handle">${escHtml(b.value)}</span>
      <span class="pay-copy-hint">Tap to copy</span>
    </button>`;
  }).join('');

  // Attach copy handlers
  window._payItems = items;
  window._copyPayHandle = function(idx) {
    const item = window._payItems[idx];
    if (!item) return;
    navigator.clipboard.writeText(item.value).then(() => {
      const btn = $pay_btns.querySelector(`[data-copy-idx="${idx}"]`);
      if (btn) {
        const hint = btn.querySelector('.pay-copy-hint');
        if (hint) { hint.textContent = '✓ Copied!'; setTimeout(() => { hint.textContent = 'Tap to copy'; }, 2500); }
      }
    }).catch(() => {});
  };
}

// ── Call status + transcript ──────────────────────────────
function updateCallStatus(status, detail) {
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
      $status.textContent = detail || 'Connection failed. Try again.';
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

// ── Confirm payment → push order to kitchen ───────────────
async function confirmPayment() {
  if (!orderId) return;
  const btn = document.getElementById('confirm-pay-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }

  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status: 'new',
      paidAt: serverTimestamp(),
    });
    if (btn) btn.style.display = 'none';
    const confirmed = document.getElementById('pay-confirmed');
    if (confirmed) confirmed.style.display = 'block';
    // Save customer info now that they've had time to fill it in
    upsertCustomer(calcTotal()).catch(() => {});
  } catch (err) {
    console.error('confirmPayment error:', err);
    if (btn) {
      btn.disabled = false;
      btn.textContent = $pay_btns.querySelector('.pay-btn')
        ? '✅ I\'ve Sent Payment'
        : '✅ I\'m Ready — Notify Kitchen';
    }
    orderToast('Could not confirm. Please try again.', 'error');
  }
}
window._confirmPayment = confirmPayment;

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
