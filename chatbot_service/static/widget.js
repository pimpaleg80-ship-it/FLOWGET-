(() => {
  if (window.__FLUXGET_CHATBOT_LOADED__) return;
  window.__FLUXGET_CHATBOT_LOADED__ = true;

  const currentScript =
    document.currentScript ||
    document.querySelector('script[data-fluxget-chatbot="1"]') ||
    Array.from(document.scripts).find((s) => (s.src || "").includes("/static/widget.js"));

  const inferredOrigin = (() => {
    try {
      return currentScript && currentScript.src ? new URL(currentScript.src).origin : window.location.origin;
    } catch {
      return window.location.origin;
    }
  })();

  const API_BASE = ((currentScript && currentScript.dataset.apiUrl) || inferredOrigin).replace(/\/+$/, "");
  const WHATSAPP_NUMBER = ((currentScript && currentScript.dataset.whatsapp) || "919322616210").replace(/[^\d]/g, "");
  const STORAGE_KEY = "fluxio_chatbot_state_v1";

  const SUGGESTIONS = [
    "How does FLUXGET work?",
    "What plans & pricing do you offer?",
    "How does AI Face Search & QR work?",
    "Plan activation aur payment kaise hota hai?",
  ];

  const FLUXIO_LOGO_SVG = `
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <line x1="18" y1="4.5" x2="18" y2="9" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
      <circle cx="18" cy="3.8" r="2.1" fill="#FFD814"/>
      <rect x="6" y="9" width="24" height="19" rx="7.5" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="2"/>
      <rect x="10.2" y="13.8" width="15.6" height="8.2" rx="4.1" fill="currentColor"/>
      <circle cx="14.5" cy="17.9" r="1.55" fill="#611234"/>
      <circle cx="21.5" cy="17.9" r="1.55" fill="#611234"/>
      <path d="M15 24.4c1 .9 2 .1 3 .9 1-.8 2 0 3-.9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      <rect x="3.2" y="15.2" width="2.6" height="6.2" rx="1.3" fill="currentColor"/>
      <rect x="30.2" y="15.2" width="2.6" height="6.2" rx="1.3" fill="currentColor"/>
    </svg>
  `;

  const SEND_SVG = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 12h13m0 0-5-5m5 5-5 5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;

  const RESET_SVG = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 12a8 8 0 0 1 13.66-5.66L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.66 5.66L4 15.5M4 20v-4.5h4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;

  const CLOSE_SVG = `
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    </svg>
  `;

  const WHATSAPP_SVG = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.15 1.6 5.96L0 24l6.3-1.65a11.87 11.87 0 0 0 5.76 1.47h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.45-8.44ZM12.07 21.8h-.01a9.86 9.86 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.23-.37a9.87 9.87 0 0 1-1.52-5.27c0-5.45 4.44-9.89 9.9-9.89 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.9 7c0 5.45-4.44 9.89-9.9 9.89Zm5.43-7.41c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.06 2.88 1.21 3.08.15.2 2.09 3.19 5.06 4.47.71.3 1.26.49 1.69.62.71.23 1.35.2 1.86.12.57-.08 1.76-.72 2.01-1.41.25-.7.25-1.3.17-1.42-.07-.12-.27-.2-.57-.35Z"/>
    </svg>
  `;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderMarkdown(raw) {
    let html = escapeHtml(raw || "");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    html = html.replace(
      /(^|[\s(])(https?:\/\/[^\s<)]+)/g,
      '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>'
    );
    const lines = html.split(/\r?\n/);
    const out = [];
    let inList = false;
    for (const line of lines) {
      const m = line.match(/^\s*(?:[-*]|\d+\.)\s+(.+)$/);
      if (m) {
        if (!inList) {
          out.push("<ul>");
          inList = true;
        }
        out.push(`<li>${m[1]}</li>`);
      } else {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        if (line.trim()) out.push(`<p>${line}</p>`);
      }
    }
    if (inList) out.push("</ul>");
    return out.join("");
  }

  function loadState() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return {
        sessionId: typeof parsed.sessionId === "string" ? parsed.sessionId : "",
        messages: Array.isArray(parsed.messages) ? parsed.messages.slice(-20) : [],
      };
    } catch {
      return { sessionId: "", messages: [] };
    }
  }

  function saveState(state) {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          sessionId: state.sessionId,
          messages: state.messages.slice(-20),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  const host = document.createElement("div");
  host.id = "fluxio-chatbot-root";
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      :host { all: initial; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      * { box-sizing: border-box; }
      button:focus-visible, input:focus-visible, a:focus-visible {
        outline: 2px solid #ffd814;
        outline-offset: 2px;
      }
      .launcher {
        position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
        display: inline-flex; align-items: center; gap: 10px;
        min-height: 50px; padding: 7px 18px 7px 9px;
        background: linear-gradient(135deg, #4e0d29 0%, #611234 55%, #8e1c4a 100%);
        color: #fff; border: 1px solid rgba(255, 217, 230, 0.28); border-radius: 999px;
        cursor: pointer; font-size: 14px; font-weight: 600; letter-spacing: 0.01em;
        box-shadow: 0 14px 34px rgba(78, 13, 41, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.18);
        transition: transform 0.2s ease, box-shadow 0.2s ease;
      }
      .launcher:hover {
        transform: translateY(-2px);
        box-shadow: 0 18px 40px rgba(78, 13, 41, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.22);
      }
      .launcher-badge {
        position: relative; width: 34px; height: 34px; border-radius: 999px;
        background: rgba(255, 255, 255, 0.14); color: #fff;
        display: grid; place-items: center; padding: 5px;
      }
      .launcher-dot {
        position: absolute; right: 0; bottom: 0; width: 9px; height: 9px;
        border-radius: 999px; background: #34d399; border: 2px solid #611234;
      }
      .panel {
        position: fixed; right: 20px; bottom: 84px; z-index: 2147483001;
        width: 400px; max-width: calc(100vw - 24px); height: 590px; max-height: calc(100vh - 108px);
        background: #fff; border-radius: 22px; border: 1px solid #ecd4de;
        box-shadow: 0 28px 64px rgba(42, 8, 23, 0.24);
        display: flex; flex-direction: column; overflow: hidden;
        opacity: 0; pointer-events: none; transform: translateY(14px) scale(0.97);
        transition: opacity 0.2s ease, transform 0.2s ease;
      }
      .panel.open { opacity: 1; pointer-events: auto; transform: translateY(0) scale(1); }
      .header {
        background: linear-gradient(135deg, #4e0d29 0%, #611234 55%, #8e1c4a 100%);
        color: #fff; padding: 14px 14px 13px 16px;
        display: flex; align-items: center; justify-content: space-between; gap: 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.12);
      }
      .brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
      .brand-logo {
        width: 38px; height: 38px; flex-shrink: 0; border-radius: 12px;
        background: rgba(255, 255, 255, 0.15); border: 1px solid rgba(255, 255, 255, 0.2);
        color: #fff; padding: 5px; display: grid; place-items: center;
      }
      .header-title { font-size: 15.5px; font-weight: 700; letter-spacing: -0.01em; line-height: 1.2; }
      .header-sub {
        display: flex; align-items: center; gap: 6px;
        font-size: 12px; color: rgba(255, 233, 241, 0.9); margin-top: 2px;
      }
      .status-dot { width: 7px; height: 7px; border-radius: 999px; background: #34d399; flex-shrink: 0; }
      .header-actions { display: flex; align-items: center; gap: 4px; }
      .icon-btn {
        width: 40px; height: 40px; display: grid; place-items: center;
        background: rgba(255, 255, 255, 0.13); color: #fff; border: none;
        border-radius: 11px; cursor: pointer; transition: background 0.18s ease;
      }
      .icon-btn:hover { background: rgba(255, 255, 255, 0.24); }
      .messages {
        flex: 1; overflow-y: auto; padding: 16px 14px 10px; background: #fdf8fa;
        display: flex; flex-direction: column; gap: 11px;
      }
      .msg-row { display: flex; align-items: flex-end; gap: 8px; }
      .msg-row.user { justify-content: flex-end; }
      .bot-avatar {
        width: 26px; height: 26px; flex-shrink: 0; border-radius: 9px;
        background: linear-gradient(135deg, #611234, #8e1c4a); color: #fff;
        padding: 4px; display: grid; place-items: center;
      }
      .msg {
        max-width: 82%; padding: 11px 14px; border-radius: 16px;
        font-size: 13.75px; line-height: 1.52; word-wrap: break-word;
      }
      .msg.user {
        background: linear-gradient(135deg, #611234, #7d1742); color: #fff;
        border-bottom-right-radius: 5px; box-shadow: 0 4px 12px rgba(97, 18, 52, 0.18);
      }
      .msg.assistant {
        background: #fff; color: #26121b; border: 1px solid #eedbe3;
        border-bottom-left-radius: 5px; box-shadow: 0 2px 8px rgba(97, 18, 52, 0.05);
      }
      .msg p { margin: 0 0 7px; }
      .msg p:last-child { margin-bottom: 0; }
      .msg ul { margin: 5px 0; padding-left: 18px; }
      .msg li { margin: 3px 0; }
      .msg code { background: #f8eaf0; color: #611234; padding: 1px 5px; border-radius: 5px; font-size: 12.2px; }
      .msg.assistant a { color: #8e1c4a; font-weight: 600; text-decoration: underline; }
      .wa-cta {
        display: inline-flex; align-items: center; gap: 7px; margin-top: 10px;
        background: #15803d; color: #fff !important; text-decoration: none !important;
        padding: 8px 13px; border-radius: 999px; font-size: 12.5px; font-weight: 600;
        transition: background 0.18s ease;
      }
      .wa-cta:hover { background: #166534; }
      .suggestions {
        display: flex; flex-wrap: wrap; gap: 7px; padding: 2px 14px 12px; background: #fdf8fa;
      }
      .chip {
        min-height: 36px; background: #fff; border: 1px solid #e4c3d0; color: #56102e;
        border-radius: 999px; padding: 7px 12px; font-size: 12.5px; font-weight: 500;
        cursor: pointer; text-align: left; transition: background 0.18s ease, border-color 0.18s ease;
      }
      .chip:hover { background: #fbebf1; border-color: #8e1c4a; }
      .typing { display: inline-flex; gap: 5px; align-items: center; padding: 4px 2px; }
      .dot { width: 6px; height: 6px; border-radius: 50%; background: #8e1c4a; animation: bounce 1.2s infinite; }
      .dot:nth-child(2) { animation-delay: 0.15s; }
      .dot:nth-child(3) { animation-delay: 0.3s; }
      @keyframes bounce { 0%, 80%, 100% { transform: scale(0.6); opacity: 0.4; } 40% { transform: scale(1); opacity: 1; } }
      .composer-wrap { padding: 10px 12px 12px; background: #fff; border-top: 1px solid #eedbe3; }
      .composer {
        display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 12px;
        border: 1px solid #dfc2cd; border-radius: 15px; background: #fff;
        transition: border-color 0.18s ease, box-shadow 0.18s ease;
      }
      .composer:focus-within { border-color: #8e1c4a; box-shadow: 0 0 0 3px rgba(142, 28, 74, 0.12); }
      .input {
        flex: 1; border: none; padding: 8px 0; font-size: 14px; color: #26121b;
        background: transparent; outline: none; font-family: inherit; min-width: 0;
      }
      .input::placeholder { color: #8c6a78; }
      .send-btn {
        width: 44px; height: 44px; flex-shrink: 0; display: grid; place-items: center;
        background: linear-gradient(135deg, #611234, #8e1c4a); color: #fff;
        border: none; border-radius: 11px; cursor: pointer; transition: opacity 0.18s ease;
      }
      .send-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      @media (max-width: 520px) {
        .panel {
          right: 8px; left: 8px; bottom: calc(76px + env(safe-area-inset-bottom, 0px));
          width: auto; max-width: none; height: 76vh;
        }
        .launcher { right: 14px; bottom: calc(14px + env(safe-area-inset-bottom, 0px)); }
        .input { font-size: 16px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .launcher, .panel, .icon-btn, .chip, .composer, .send-btn, .wa-cta { transition: none; }
        .dot { animation: none; opacity: 0.75; }
      }
    </style>

    <button class="launcher" id="launcher" type="button" aria-label="Open Fluxio AI Support">
      <span class="launcher-badge">
        ${FLUXIO_LOGO_SVG}
        <span class="launcher-dot" aria-hidden="true"></span>
      </span>
      <span>Ask Fluxio</span>
    </button>

    <section class="panel" id="panel" role="dialog" aria-label="Fluxio AI Customer Support">
      <header class="header">
        <div class="brand">
          <div class="brand-logo">${FLUXIO_LOGO_SVG}</div>
          <div>
            <div class="header-title">Fluxio</div>
            <div class="header-sub">
              <span class="status-dot" aria-hidden="true"></span>
              <span>FLUXGET AI • English &amp; Hinglish</span>
            </div>
          </div>
        </div>
        <div class="header-actions">
          <button class="icon-btn" id="clearBtn" type="button" title="Start new conversation" aria-label="Start new conversation">${RESET_SVG}</button>
          <button class="icon-btn" id="closeBtn" type="button" aria-label="Close Fluxio chat">${CLOSE_SVG}</button>
        </div>
      </header>
      <div class="messages" id="messages" aria-live="polite"></div>
      <div class="suggestions" id="suggestions"></div>
      <div class="composer-wrap">
        <form class="composer" id="form">
          <input class="input" id="input" type="text" maxlength="1000" aria-label="Ask Fluxio a question" placeholder="Ask Fluxio about FLUXGET, pricing, QR..." autocomplete="off" />
          <button class="send-btn" id="sendBtn" type="submit" aria-label="Send message">${SEND_SVG}</button>
        </form>
      </div>
    </section>
  `;

  const panel = shadow.getElementById("panel");
  const launcher = shadow.getElementById("launcher");
  const closeBtn = shadow.getElementById("closeBtn");
  const clearBtn = shadow.getElementById("clearBtn");
  const messagesEl = shadow.getElementById("messages");
  const suggestionsEl = shadow.getElementById("suggestions");
  const form = shadow.getElementById("form");
  const input = shadow.getElementById("input");
  const sendBtn = shadow.getElementById("sendBtn");

  let state = loadState();
  let busy = false;

  function whatsappHref(contextText) {
    const text = encodeURIComponent(contextText || "Hi FLUXGET team, I would like help with a plan.");
    return `https://wa.me/${WHATSAPP_NUMBER}?text=${text}`;
  }

  function createAssistantRow(htmlContent, showWhatsapp, waUrl) {
    const row = document.createElement("div");
    row.className = "msg-row assistant";

    const avatar = document.createElement("div");
    avatar.className = "bot-avatar";
    avatar.innerHTML = FLUXIO_LOGO_SVG;
    row.appendChild(avatar);

    const bubble = document.createElement("div");
    bubble.className = "msg assistant";
    bubble.innerHTML = htmlContent;
    if (showWhatsapp) {
      const cta = document.createElement("a");
      cta.className = "wa-cta";
      cta.href = waUrl || whatsappHref();
      cta.target = "_blank";
      cta.rel = "noopener noreferrer";
      cta.innerHTML = `${WHATSAPP_SVG}<span>Chat on WhatsApp</span>`;
      bubble.appendChild(cta);
    }
    row.appendChild(bubble);
    return { row, bubble };
  }

  function renderMessages() {
    messagesEl.innerHTML = "";
    const list = state.messages.length
      ? state.messages
      : [
          {
            role: "assistant",
            content:
              "Hi! I'm **Fluxio**, your FLUXGET AI assistant.\nAsk me anything about QR photo delivery, AI face search, Google Drive sync, pricing, or WhatsApp plan activation.",
            showWhatsapp: false,
          },
        ];

    for (const msg of list) {
      if (msg.role === "user") {
        const row = document.createElement("div");
        row.className = "msg-row user";
        const bubble = document.createElement("div");
        bubble.className = "msg user";
        bubble.textContent = msg.content;
        row.appendChild(bubble);
        messagesEl.appendChild(row);
      } else {
        const { row } = createAssistantRow(renderMarkdown(msg.content), msg.showWhatsapp, msg.whatsappUrl);
        messagesEl.appendChild(row);
      }
    }

    suggestionsEl.style.display = state.messages.length === 0 ? "flex" : "none";
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function renderSuggestions() {
    suggestionsEl.innerHTML = "";
    for (const q of SUGGESTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.textContent = q;
      btn.addEventListener("click", () => sendMessage(q));
      suggestionsEl.appendChild(btn);
    }
  }

  async function sendMessage(rawText) {
    const text = (rawText || "").trim();
    if (!text || busy) return;

    busy = true;
    sendBtn.disabled = true;
    input.value = "";

    state.messages.push({ role: "user", content: text });
    saveState(state);
    renderMessages();

    const { row: loadingRow, bubble: assistantBubble } = createAssistantRow(
      '<div class="typing" aria-label="Fluxio is typing"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>',
      false
    );
    messagesEl.appendChild(loadingRow);
    messagesEl.scrollTop = messagesEl.scrollHeight;

    let finalReply = "";
    let showWhatsapp = false;
    let waUrl = whatsappHref();

    try {
      const resp = await fetch(`${API_BASE}/api/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, session_id: state.sessionId || null }),
      });

      if (resp.ok && resp.body && resp.headers.get("content-type")?.includes("text/event-stream")) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split("\n\n");
          buffer = events.pop() || "";
          for (const evt of events) {
            const line = evt.split("\n").find((l) => l.startsWith("data: "));
            if (!line) continue;
            const data = JSON.parse(line.slice(6));
            if (data.type === "chunk" && data.text) {
              finalReply += data.text;
              assistantBubble.innerHTML = renderMarkdown(finalReply);
              messagesEl.scrollTop = messagesEl.scrollHeight;
            } else if (data.type === "done") {
              if (data.session_id) state.sessionId = data.session_id;
              showWhatsapp = Boolean(data.show_whatsapp_cta);
              if (data.whatsapp_url) waUrl = data.whatsapp_url;
            } else if (data.type === "error") {
              if (!finalReply) {
                finalReply = "__FALLBACK__";
                break;
              }
              throw new Error(data.error || "Unable to respond");
            }
          }
          if (finalReply === "__FALLBACK__") break;
        }
      }
      if (!finalReply || finalReply === "__FALLBACK__") {
        finalReply = "";
        const fallbackResp = await fetch(`${API_BASE}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: text, session_id: state.sessionId || null }),
        });
        const data = await fallbackResp.json();
        if (!fallbackResp.ok) throw new Error(data.error || data.detail || "Unable to respond");
        finalReply = data.reply || "";
        if (data.session_id) state.sessionId = data.session_id;
        showWhatsapp = Boolean(data.show_whatsapp_cta);
        if (data.whatsapp_url) waUrl = data.whatsapp_url;
      }

      if (!finalReply) throw new Error("Empty response");
      state.messages.push({ role: "assistant", content: finalReply, showWhatsapp, whatsappUrl: waUrl });
      saveState(state);
      renderMessages();
    } catch (err) {
      const errText =
        err && err.message
          ? err.message
          : "Unable to reach Fluxio right now. Please chat with us on WhatsApp.";
      state.messages.push({ role: "assistant", content: errText, showWhatsapp: true, whatsappUrl: waUrl });
      saveState(state);
      renderMessages();
    } finally {
      busy = false;
      sendBtn.disabled = false;
      input.focus();
    }
  }

  launcher.addEventListener("click", () => {
    panel.classList.toggle("open");
    if (panel.classList.contains("open")) input.focus();
  });
  closeBtn.addEventListener("click", () => panel.classList.remove("open"));
  clearBtn.addEventListener("click", () => {
    state = { sessionId: "", messages: [] };
    saveState(state);
    renderMessages();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    sendMessage(input.value);
  });

  renderSuggestions();
  renderMessages();
})();
