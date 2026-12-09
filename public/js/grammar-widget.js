/**
 * EP Local Pro — Grammar, Spelling & Translate floating widget.
 * Self-contained: injects its own CSS + HTML on load.
 * Floats bottom-left so it never conflicts with the AI FAB (bottom-right).
 *
 * APIs used (both free, no key required):
 *   Grammar/Spelling → LanguageTool public API (api.languagetool.org)
 *   Translation      → MyMemory public API    (api.mymemory.translated.net)
 */
(function () {
  'use strict';
  if (document.getElementById('gst-fab')) return; // guard against double-load

  // ── Language data ────────────────────────────────────────────────────
  const GRAMMAR_LANGS = [
    { code: 'en-US', label: 'English (US)' },
    { code: 'en-GB', label: 'English (UK)' },
    { code: 'es',    label: 'Spanish' },
    { code: 'fr',    label: 'French' },
    { code: 'pt-BR', label: 'Portuguese (BR)' },
    { code: 'pt-PT', label: 'Portuguese (PT)' },
    { code: 'de-DE', label: 'German' },
    { code: 'it',    label: 'Italian' },
    { code: 'nl',    label: 'Dutch' },
    { code: 'pl-PL', label: 'Polish' },
    { code: 'ru-RU', label: 'Russian' },
    { code: 'uk-UA', label: 'Ukrainian' },
    { code: 'ar',    label: 'Arabic' },
  ];

  const TRANSLATE_LANGS = [
    { code: 'en', label: 'English' },
    { code: 'es', label: 'Spanish' },
    { code: 'fr', label: 'French' },
    { code: 'pt', label: 'Portuguese' },
    { code: 'de', label: 'German' },
    { code: 'it', label: 'Italian' },
    { code: 'zh', label: 'Chinese' },
    { code: 'ja', label: 'Japanese' },
    { code: 'ko', label: 'Korean' },
    { code: 'ar', label: 'Arabic' },
    { code: 'hi', label: 'Hindi' },
    { code: 'ru', label: 'Russian' },
    { code: 'nl', label: 'Dutch' },
    { code: 'pl', label: 'Polish' },
    { code: 'tr', label: 'Turkish' },
    { code: 'uk', label: 'Ukrainian' },
    { code: 'id', label: 'Indonesian' },
    { code: 'vi', label: 'Vietnamese' },
  ];

  // ── Styles ───────────────────────────────────────────────────────────
  const CSS = `
    #gst-fab {
      position: fixed;
      bottom: 24px;
      left: 20px;
      z-index: 9950;
      width: 52px;
      height: 52px;
      border-radius: 50%;
      background: linear-gradient(135deg, #1e40af, #2563eb);
      color: #fff;
      border: none;
      cursor: grab;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 22px;
      box-shadow: 0 4px 18px rgba(30,64,175,.45);
      transition: transform .15s, box-shadow .15s;
    }
    #gst-fab:hover { transform: scale(1.1); box-shadow: 0 6px 24px rgba(30,64,175,.6); cursor: grab; }
    #gst-fab:active { cursor: grabbing; }

    #gst-fab .gst-tip {
      position: absolute;
      bottom: 115%;
      left: 50%;
      transform: translateX(-50%);
      background: #1e293b;
      color: #fff;
      font-size: 11px;
      white-space: nowrap;
      padding: 4px 9px;
      border-radius: 6px;
      pointer-events: none;
      opacity: 0;
      transition: opacity .15s;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }
    #gst-fab:hover .gst-tip { opacity: 1; }

    #gst-panel {
      position: fixed;
      bottom: 86px;
      left: 20px;
      z-index: 9951;
      width: 390px;
      max-width: calc(100vw - 32px);
      max-height: calc(100vh - 110px);
      background: #fff;
      border-radius: 18px;
      box-shadow: 0 12px 50px rgba(0,0,0,.2), 0 2px 8px rgba(0,0,0,.07);
      display: none;
      flex-direction: column;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 14px;
      color: #111827;
    }
    #gst-panel.gst-open { display: flex; }

    #gst-hdr {
      background: linear-gradient(135deg, #1e40af, #2563eb);
      color: #fff;
      padding: 12px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      cursor: grab;
      user-select: none;
      flex-shrink: 0;
    }
    #gst-hdr:active { cursor: grabbing; }
    #gst-hdr h3 { margin: 0; font-size: .84rem; font-weight: 700; }

    #gst-close {
      background: rgba(255,255,255,.18); border: none; color: #fff;
      cursor: pointer; width: 26px; height: 26px; border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      font-size: 14px; transition: background .12s;
    }
    #gst-close:hover { background: rgba(255,255,255,.32); }

    #gst-tabs {
      display: flex;
      border-bottom: 2px solid #f1f5f9;
      flex-shrink: 0;
      background: #f8fafc;
    }
    .gst-tab {
      flex: 1; padding: 10px 6px; text-align: center;
      cursor: pointer; font-size: .77rem; font-weight: 600;
      color: #6b7280; border: none; background: none;
      border-bottom: 3px solid transparent; margin-bottom: -2px;
      transition: color .15s, border-color .15s;
    }
    .gst-tab.gst-on { color: #1e40af; border-bottom-color: #1e40af; }

    .gst-pane {
      padding: 14px 15px 16px;
      display: none; flex-direction: column; gap: 10px;
      overflow-y: auto;
    }
    .gst-pane.gst-on { display: flex; }

    .gst-pane textarea {
      width: 100%; box-sizing: border-box;
      border: 1.5px solid #e2e8f0; border-radius: 10px;
      padding: 10px 12px; font-size: .84rem; resize: vertical;
      min-height: 90px; font-family: inherit; line-height: 1.55;
      outline: none; color: #1e293b; background: #f8fafc;
      transition: border-color .15s, background .15s;
    }
    .gst-pane textarea:focus { border-color: #3b82f6; background: #fff; }
    .gst-pane textarea::placeholder { color: #94a3b8; }

    .gst-row { display: flex; gap: 8px; align-items: center; }

    .gst-sel {
      flex: 1; border: 1.5px solid #e2e8f0; border-radius: 8px;
      padding: 7px 10px; font-size: .81rem; background: #f8fafc;
      cursor: pointer; outline: none; color: #374151;
    }
    .gst-sel:focus { border-color: #3b82f6; }

    .gst-btn {
      padding: 8px 14px; border-radius: 8px; border: 1.5px solid transparent;
      cursor: pointer; font-size: .79rem; font-weight: 700; transition: all .13s;
      white-space: nowrap;
    }
    .gst-btn:disabled { opacity: .5; cursor: not-allowed; }
    .gst-primary { background: #1e40af; color: #fff; border-color: #1e40af; }
    .gst-primary:hover:not(:disabled) { background: #1d4ed8; }
    .gst-ghost  { background: #f1f5f9; color: #374151; border-color: #e2e8f0; }
    .gst-ghost:hover:not(:disabled)  { background: #e2e8f0; }
    .gst-full   { width: 100%; }

    #gst-g-results {
      border-radius: 10px; background: #f8fafc;
      border: 1.5px solid #e2e8f0; padding: 12px;
      font-size: .81rem; line-height: 1.6;
    }
    #gst-t-output {
      border-radius: 10px; background: #f0fdf4;
      border: 1.5px solid #bbf7d0; padding: 12px;
      font-size: .83rem; line-height: 1.65;
      white-space: pre-wrap; word-break: break-word; min-height: 50px;
    }

    .gst-eitem {
      padding: 9px 11px; background: #fff; border-radius: 8px;
      border: 1px solid #fecaca; border-left: 3px solid #ef4444;
      margin-bottom: 8px;
    }
    .gst-eitem:last-child { margin-bottom: 0; }
    .gst-emsg  { color: #b91c1c; font-weight: 700; font-size: .78rem; margin-bottom: 3px; }
    .gst-ectx  { color: #374151; font-size: .78rem; margin-bottom: 3px; word-break: break-word; }
    .gst-esug  { color: #15803d; font-size: .77rem; }
    .gst-eword { background: #fca5a5; border-radius: 3px; padding: 0 2px; }

    .gst-ok    { color: #15803d; font-weight: 700; text-align: center; padding: 6px 0; }
    .gst-spin  { color: #64748b; font-style: italic; text-align: center; padding: 6px 0; }
    .gst-elerr { color: #dc2626; font-size: .81rem; }

    .gst-wc {
      font-size: .71rem; color: #94a3b8; text-align: right; margin-top: -4px;
    }
    .gst-swap {
      background: none; border: none; cursor: pointer; font-size: .95rem;
      color: #64748b; padding: 4px 6px; border-radius: 6px; transition: background .12s;
    }
    .gst-swap:hover { background: #f1f5f9; color: #1e40af; }

    .gst-mic {
      background: #f1f5f9; border: 1.5px solid #e2e8f0;
      border-radius: 8px; cursor: pointer; padding: 7px 10px;
      font-size: .9rem; transition: all .13s; flex-shrink: 0;
      color: #374151; display: flex; align-items: center; gap: 4px;
      font-weight: 600; font-size: .78rem;
    }
    .gst-mic:hover { background: #e2e8f0; }
    .gst-mic.gst-recording {
      background: #fee2e2; border-color: #ef4444; color: #dc2626;
      animation: gst-pulse 1.1s ease-in-out infinite;
    }
    @keyframes gst-pulse {
      0%, 100% { box-shadow: 0 0 0 0 rgba(239,68,68,.45); }
      50%       { box-shadow: 0 0 0 7px rgba(239,68,68,0); }
    }

    .gst-mic-status {
      font-size: .72rem; color: #ef4444; font-weight: 600;
      text-align: center; letter-spacing: .3px;
    }

    @media (max-width: 480px) {
      #gst-panel { width: calc(100vw - 24px); left: 12px; bottom: 80px; }
      #gst-fab   { left: 12px; }
    }
  `;

  // ── Build HTML ───────────────────────────────────────────────────────
  function gOpts() {
    return GRAMMAR_LANGS.map(l =>
      `<option value="${l.code}"${l.code === 'en-US' ? ' selected' : ''}>${l.label}</option>`
    ).join('');
  }
  function tOpts(def) {
    return TRANSLATE_LANGS.map(l =>
      `<option value="${l.code}"${l.code === def ? ' selected' : ''}>${l.label}</option>`
    ).join('');
  }

  const HTML = `
    <button id="gst-fab">
      ✏️<span class="gst-tip">Grammar · Spelling · Translate — drag to move</span>
    </button>

    <div id="gst-panel">
      <div id="gst-hdr">
        <h3>✏️ Grammar, Spelling &amp; Translate</h3>
        <button id="gst-close" onclick="window._gstToggle()">✕</button>
      </div>
      <div id="gst-tabs">
        <button class="gst-tab gst-on" onclick="window._gstTab('g')">📝 Grammar &amp; Spelling</button>
        <button class="gst-tab" onclick="window._gstTab('t')">🌐 Translate</button>
      </div>

      <!-- Grammar pane -->
      <div id="gst-pane-g" class="gst-pane gst-on">
        <div class="gst-row">
          <select id="gst-g-lang" class="gst-sel">${gOpts()}</select>
          <button class="gst-btn gst-ghost" onmousedown="event.preventDefault()" onclick="window._gstGrab('gst-g-text')" title="Grab highlighted text from page">📋 Grab</button>
          <button class="gst-mic" id="gst-g-mic" onclick="window._gstVoice('g')" title="Voice input — speak in selected language">🎙 Speak</button>
        </div>
        <div id="gst-g-micstatus" class="gst-mic-status" style="display:none;">🔴 Listening… click Stop when done</div>
        <textarea id="gst-g-text" placeholder="Paste, type, or use 🎙 Speak to dictate your text…" rows="5"
          oninput="window._gstWc(this,'gst-g-wc')"></textarea>
        <div id="gst-g-wc" class="gst-wc"></div>
        <button id="gst-g-btn" class="gst-btn gst-primary gst-full" onclick="window._gstCheck()">
          Check Grammar &amp; Spelling
        </button>
        <div id="gst-g-results" style="display:none;"></div>
      </div>

      <!-- Translate pane -->
      <div id="gst-pane-t" class="gst-pane">
        <div class="gst-row">
          <select id="gst-t-from" class="gst-sel">${tOpts('en')}</select>
          <button class="gst-swap" onclick="window._gstSwap()" title="Swap languages">⇄</button>
          <select id="gst-t-to" class="gst-sel">${tOpts('es')}</select>
        </div>
        <div class="gst-row">
          <button class="gst-btn gst-ghost" onmousedown="event.preventDefault()" onclick="window._gstGrab('gst-t-text')" title="Grab highlighted text">📋 Grab</button>
          <button class="gst-mic" id="gst-t-mic" onclick="window._gstVoice('t')" title="Voice input — speaks in From language">🎙 Speak</button>
        </div>
        <div id="gst-t-micstatus" class="gst-mic-status" style="display:none;">🔴 Listening… click Stop when done</div>
        <textarea id="gst-t-text" placeholder="Paste, type, or use 🎙 Speak to dictate…" rows="4"
          oninput="window._gstWc(this,'gst-t-wc')"></textarea>
        <div id="gst-t-wc" class="gst-wc"></div>
        <button id="gst-t-btn" class="gst-btn gst-primary gst-full" onclick="window._gstTranslate()">Translate</button>
        <div id="gst-t-output" style="display:none;"></div>
        <div id="gst-t-copy" style="display:none;justify-content:flex-end;">
          <button class="gst-btn gst-ghost" onclick="window._gstCopy()" style="font-size:.76rem;padding:5px 12px;">📋 Copy Translation</button>
        </div>
      </div>
    </div>`;

  // ── Inject ───────────────────────────────────────────────────────────
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const wrap = document.createElement('div');
  wrap.innerHTML = HTML.trim();
  document.body.appendChild(wrap);

  // ── Track last text selection (survives button clicks that clear it) ─
  let _gstLastSel = '';
  document.addEventListener('selectionchange', () => {
    const s = window.getSelection()?.toString()?.trim();
    if (s) _gstLastSel = s;
  });

  // ── Helpers ──────────────────────────────────────────────────────────
  function _esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ── API calls ────────────────────────────────────────────────────────
  async function _checkGrammar(text, lang) {
    const res = await fetch('https://api.languagetool.org/v2/check', {
      method:  'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body:    new URLSearchParams({ text, language: lang }).toString(),
    });
    if (!res.ok) throw new Error(`Grammar API error ${res.status}`);
    return res.json();
  }

  async function _translate(text, from, to) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${from}|${to}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Translation API error ${res.status}`);
    return res.json();
  }

  // ── Widget functions (exposed globally) ──────────────────────────────
  window._gstToggle = () => {
    const panel   = document.getElementById('gst-panel');
    const opening = !panel.classList.contains('gst-open');
    panel.classList.toggle('gst-open');
    if (opening) _gstPositionPanel();
  };

  function _gstPositionPanel() {
    const fab   = document.getElementById('gst-fab');
    const panel = document.getElementById('gst-panel');
    if (!fab || !panel) return;
    const fr   = fab.getBoundingClientRect();
    const panW = panel.offsetWidth  || 390;
    const panH = panel.offsetHeight || 450;
    let left   = fr.left;
    let top    = fr.top - panH - 10;
    if (top < 8)                             top  = fr.bottom + 10;
    if (left + panW > window.innerWidth - 8) left = window.innerWidth - panW - 8;
    panel.style.bottom = 'auto';
    panel.style.right  = 'auto';
    panel.style.top    = Math.max(8, top) + 'px';
    panel.style.left   = Math.max(8, left) + 'px';
  }

  window._gstTab = (tab) => {
    document.querySelectorAll('.gst-tab').forEach((el, i) =>
      el.classList.toggle('gst-on', (i === 0) === (tab === 'g'))
    );
    document.getElementById('gst-pane-g').classList.toggle('gst-on', tab === 'g');
    document.getElementById('gst-pane-t').classList.toggle('gst-on', tab === 't');
  };

  window._gstGrab = (id) => {
    const sel = window.getSelection()?.toString()?.trim() || _gstLastSel;
    if (!sel) { alert('Select some text on the page first, then click Grab.'); return; }
    const el = document.getElementById(id);
    el.value = sel;
    _gstLastSel = '';
    window._gstWc(el, id === 'gst-g-text' ? 'gst-g-wc' : 'gst-t-wc');
  };

  window._gstWc = (el, wcId) => {
    const v = el.value.trim();
    const words = v ? v.split(/\s+/).length : 0;
    const wcEl = document.getElementById(wcId);
    if (wcEl) wcEl.textContent = words ? `${words} words · ${el.value.length} characters` : '';
  };

  window._gstSwap = () => {
    const f = document.getElementById('gst-t-from');
    const t = document.getElementById('gst-t-to');
    [f.value, t.value] = [t.value, f.value];
  };

  window._gstCheck = async () => {
    const text = document.getElementById('gst-g-text').value.trim();
    const lang = document.getElementById('gst-g-lang').value;
    const res  = document.getElementById('gst-g-results');
    const btn  = document.getElementById('gst-g-btn');
    if (!text) { alert('Enter some text to check.'); return; }

    btn.disabled = true; btn.textContent = '⏳ Checking…';
    res.style.display = 'block';
    res.innerHTML = '<div class="gst-spin">Checking grammar and spelling…</div>';

    try {
      const data    = await _checkGrammar(text, lang);
      const matches = data.matches || [];
      if (!matches.length) {
        res.innerHTML = '<div class="gst-ok">✅ No grammar or spelling errors found!</div>';
      } else {
        const label = matches.length === 1 ? '1 issue found' : `${matches.length} issues found`;
        res.innerHTML = `<div style="font-weight:700;color:#374151;margin-bottom:8px;font-size:.79rem;">${label}:</div>` +
          matches.map(m => {
            const ctx    = m.context?.text || '';
            const off    = m.context?.offset ?? 0;
            const len    = m.context?.length ?? 0;
            const before = _esc(ctx.slice(0, off));
            const word   = _esc(ctx.slice(off, off + len));
            const after  = _esc(ctx.slice(off + len));
            const sugs   = m.replacements?.slice(0, 4).map(r => `<strong>${_esc(r.value)}</strong>`).join(', ')
                           || '<em style="color:#94a3b8;">no suggestions</em>';
            return `<div class="gst-eitem">
              <div class="gst-emsg">${_esc(m.message)}</div>
              <div class="gst-ectx">…${before}<span class="gst-eword">${word}</span>${after}…</div>
              <div class="gst-esug">💡 ${sugs}</div>
            </div>`;
          }).join('');
      }
    } catch (e) {
      res.innerHTML = `<div class="gst-elerr">⚠️ ${e.message.includes('fetch') ? 'Network error — check your connection.' : _esc(e.message)}</div>`;
    }
    btn.disabled = false; btn.textContent = 'Check Grammar & Spelling';
  };

  window._gstTranslate = async () => {
    const text = document.getElementById('gst-t-text').value.trim();
    const from = document.getElementById('gst-t-from').value;
    const to   = document.getElementById('gst-t-to').value;
    const out  = document.getElementById('gst-t-output');
    const copy = document.getElementById('gst-t-copy');
    const btn  = document.getElementById('gst-t-btn');
    if (!text) { alert('Enter text to translate.'); return; }
    if (from === to) { alert('Source and target languages must differ.'); return; }

    btn.disabled = true; btn.textContent = '⏳ Translating…';
    out.style.display = 'block'; copy.style.display = 'none';
    out.textContent = 'Translating…';

    try {
      const data = await _translate(text, from, to);
      if (data.responseStatus === 200 && data.responseData?.translatedText) {
        out.textContent = data.responseData.translatedText;
        copy.style.display = 'flex';
      } else {
        out.textContent = data.responseDetails || 'Translation failed — try a shorter text or different language pair.';
      }
    } catch (e) {
      out.textContent = e.message.includes('fetch') ? '⚠️ Network error — check your connection.' : `⚠️ ${e.message}`;
    }
    btn.disabled = false; btn.textContent = 'Translate';
  };

  window._gstCopy = () => {
    const text = document.getElementById('gst-t-output').textContent;
    const btn  = document.querySelector('#gst-t-copy .gst-btn');
    navigator.clipboard.writeText(text).then(() => {
      if (!btn) return;
      const orig = btn.textContent;
      btn.textContent = '✅ Copied!';
      setTimeout(() => { btn.textContent = orig; }, 1500);
    });
  };

  // ── Voice input ──────────────────────────────────────────────────────
  // Maps grammar lang codes → SpeechRecognition BCP-47 locale
  function _gstGLang(code) {
    return { 'es': 'es-ES', 'fr': 'fr-FR', 'it': 'it-IT',
             'nl': 'nl-NL', 'ar': 'ar-SA' }[code] || code;
  }
  // Maps translate short codes → SpeechRecognition BCP-47 locale
  function _gstTLang(code) {
    return {
      'en': 'en-US', 'es': 'es-ES', 'fr': 'fr-FR', 'pt': 'pt-BR',
      'de': 'de-DE', 'it': 'it-IT', 'zh': 'zh-CN', 'ja': 'ja-JP',
      'ko': 'ko-KR', 'ar': 'ar-SA', 'hi': 'hi-IN', 'ru': 'ru-RU',
      'nl': 'nl-NL', 'pl': 'pl-PL', 'tr': 'tr-TR', 'uk': 'uk-UA',
      'id': 'id-ID', 'vi': 'vi-VN',
    }[code] || code;
  }

  let _gstRec      = null;  // SpeechRecognition instance
  let _gstRecActive = false; // whether currently recording
  let _gstFinal    = '';    // accumulated final transcript

  window._gstVoice = (pane) => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      alert('Voice input is not supported in this browser.\nPlease use Google Chrome or Microsoft Edge.');
      return;
    }

    const micBtn   = document.getElementById(`gst-${pane}-mic`);
    const statusEl = document.getElementById(`gst-${pane}-micstatus`);
    const textarea = document.getElementById(pane === 'g' ? 'gst-g-text' : 'gst-t-text');
    const wcId     = pane === 'g' ? 'gst-g-wc' : 'gst-t-wc';

    // If already recording — stop
    if (_gstRecActive) {
      _gstRec?.stop();
      return;
    }

    const lang = pane === 'g'
      ? _gstGLang(document.getElementById('gst-g-lang').value)
      : _gstTLang(document.getElementById('gst-t-from').value);

    _gstRec = new SR();
    _gstRec.lang = lang;
    _gstRec.continuous = true;
    _gstRec.interimResults = true;
    _gstFinal = textarea.value.trim();

    _gstRec.onstart = () => {
      _gstRecActive = true;
      micBtn.classList.add('gst-recording');
      micBtn.innerHTML = '⏹ Stop';
      micBtn.title = 'Click to stop recording';
      if (statusEl) statusEl.style.display = 'block';
    };

    _gstRec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          _gstFinal += (_gstFinal && !_gstFinal.endsWith(' ') ? ' ' : '') + t;
        } else {
          interim += t;
        }
      }
      textarea.value = _gstFinal + (interim ? ' ' + interim : '');
      window._gstWc(textarea, wcId);
    };

    _gstRec.onerror = (e) => {
      if (e.error === 'not-allowed') {
        alert('Microphone access denied.\nPlease allow microphone access in your browser settings and try again.');
      } else if (e.error === 'language-not-supported') {
        alert(`Voice input is not supported for the selected language in this browser.\nTry English or Spanish.`);
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        console.warn('Speech recognition error:', e.error);
      }
    };

    _gstRec.onend = () => {
      _gstRecActive = false;
      micBtn.classList.remove('gst-recording');
      micBtn.innerHTML = '🎙 Speak';
      micBtn.title = 'Voice input';
      if (statusEl) statusEl.style.display = 'none';
      textarea.value = _gstFinal;
      window._gstWc(textarea, wcId);
    };

    _gstRec.start();
  };

  // ── Drag (FAB + panel header, mouse + touch) ─────────────────────────
  (function () {
    const fab   = document.getElementById('gst-fab');
    const hdr   = document.getElementById('gst-hdr');
    const panel = document.getElementById('gst-panel');
    if (!fab || !hdr || !panel) return;

    let mode     = null; // 'fab' | 'panel'
    let ox = 0, oy = 0;
    let fabMoved = false;

    // ── Panel header drag ───────────────────────────────────────────
    hdr.addEventListener('mousedown', e => {
      if (e.target.closest('#gst-close')) return;
      mode = 'panel';
      const r = panel.getBoundingClientRect();
      ox = e.clientX - r.left; oy = e.clientY - r.top;
      panel.style.bottom = 'auto'; panel.style.right = 'auto';
      panel.style.top  = r.top  + 'px';
      panel.style.left = r.left + 'px';
      e.preventDefault();
    });

    // ── FAB drag (mouse) ────────────────────────────────────────────
    fab.addEventListener('mousedown', e => {
      mode = 'fab'; fabMoved = false;
      const r = fab.getBoundingClientRect();
      ox = e.clientX - r.left; oy = e.clientY - r.top;
      fab.style.bottom = 'auto'; fab.style.right = 'auto';
      fab.style.top  = r.top  + 'px';
      fab.style.left = r.left + 'px';
      e.preventDefault();
    });

    document.addEventListener('mousemove', e => {
      if (!mode) return;
      if (mode === 'panel') {
        const maxX = window.innerWidth  - panel.offsetWidth;
        const maxY = window.innerHeight - panel.offsetHeight;
        panel.style.left = Math.max(0, Math.min(e.clientX - ox, maxX)) + 'px';
        panel.style.top  = Math.max(0, Math.min(e.clientY - oy, maxY)) + 'px';
      } else {
        fabMoved = true;
        const maxX = window.innerWidth  - fab.offsetWidth;
        const maxY = window.innerHeight - fab.offsetHeight;
        fab.style.left = Math.max(0, Math.min(e.clientX - ox, maxX)) + 'px';
        fab.style.top  = Math.max(0, Math.min(e.clientY - oy, maxY)) + 'px';
      }
    });

    document.addEventListener('mouseup', () => {
      if (mode === 'fab' && !fabMoved) window._gstToggle();
      mode = null;
    });

    // ── FAB drag (touch) ────────────────────────────────────────────
    fab.addEventListener('touchstart', e => {
      const t = e.touches[0];
      mode = 'fab'; fabMoved = false;
      const r = fab.getBoundingClientRect();
      ox = t.clientX - r.left; oy = t.clientY - r.top;
      fab.style.bottom = 'auto'; fab.style.right = 'auto';
      fab.style.top  = r.top  + 'px';
      fab.style.left = r.left + 'px';
      e.preventDefault();
    }, { passive: false });

    document.addEventListener('touchmove', e => {
      if (mode !== 'fab') return;
      const t = e.touches[0];
      fabMoved = true;
      const maxX = window.innerWidth  - fab.offsetWidth;
      const maxY = window.innerHeight - fab.offsetHeight;
      fab.style.left = Math.max(0, Math.min(t.clientX - ox, maxX)) + 'px';
      fab.style.top  = Math.max(0, Math.min(t.clientY - oy, maxY)) + 'px';
      e.preventDefault();
    }, { passive: false });

    document.addEventListener('touchend', () => {
      if (mode === 'fab' && !fabMoved) window._gstToggle();
      mode = null;
    });
  })();

})();
