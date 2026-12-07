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
  const STORAGE_KEY = "fluxget_chatbot_state_v1";

  const SUGGESTIONS = [
    "How does FLUXGET work?",
    "What plans & pricing do you offer?",
    "How does AI Face Search & QR work?",
    "Plan activation aur payment kaise hota hai?",
  ];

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
      const m = line.match(/^\s*[-*]\s+(.+)$/);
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
  host.id = "fluxget-chatbot-root";
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      :host { all: initial; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      * { box-sizing: border-box; }
      .launcher {
        position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
        display: flex; align-items: center; gap: 10px;
        background: linear-gradient(135deg, #611234, #8e1c4a);
        color: #fff; border: none; border-radius: 999px;
        padding: 13px 18px; cursor: pointer; font-size: 14px; font-weight: 600;
        box-shadow: 0 12px 32px rgba(97, 18, 52, 0.35);
        transition: transform 0.2s ease, box-shadow 0.2s ease;
      }
      .launcher:hover { transform: translateY(-2px); box-shadow: 0 16px 36px rgba(97, 18, 52, 0.45); }
      .panel {
        position: fixed; right: 20px; bottom: 84px; z-index: 2147483001;
        width: 390px; max-width: calc(100vw - 24px); height: 560px; max-height: calc(100vh - 110px);
        background: #fff; border-radius: 20px; border: 1px solid #f0d7e0;
        box-shadow: 0 24px 60px rgba(45, 10, 26, 0.24);
        display: flex; flex-direction: column; overflow: hidden;
        opacity: 0; pointer-events: none; transform: translateY(14px) scale(0.97);
        transition: opacity 0.2s ease, transform 0.2s ease;
      }
      .panel.open { opacity: 1; pointer-events: auto; transform: translateY(0) scale(1); }
      .header {
        background: linear-gradient(135deg, #611234, #8e1c4a);
        color: #fff; padding: 14px 16px; display: flex; align-items: center; justify-content: space-between;
      }
      .header-title { font-size: 15px; font-weight: 700; margin: 0; }
      .header-sub { font-size: 12px; opacity: 0.88; margin-top: 2px; }
      .header-actions { display: flex; align-items: center; gap: 6px; }
      .icon-btn {
        background: rgba(255, 255, 255, 0.16); color: #fff; border: none;
        border-radius: 8px; padding: 6px 9px; font-size: 12px; cursor: pointer;
      }
      .icon-btn:hover { background: rgba(255, 255, 255, 0.28); }
      .messages {
        flex: 1; overflow-y: auto; padding: 14px; background: #fff9fb;
        display: flex; flex-direction: column; gap: 10px;
      }
      .msg { max-width: 86%; padding: 10px 13px; border-radius: 14px; font-size: 13.5px; line-height: 1.48; word-wrap: break-word; }
      .msg.user { align-self: flex-end; background: #611234; color: #fff; border-bottom-right-radius: 4px; }
      .msg.assistant { align-self: flex-start; background: #fff; color: #24131b; border: 1px solid #f0dbe3; border-bottom-left-radius: 4px; }
      .msg p { margin: 0 0 6px; }
      .msg p:last-child { margin-bottom: 0; }
      .msg ul { margin: 4px 0; padding-left: 18px; }
      .msg li { margin: 2px 0; }
      .msg code { background: #f8eaf0; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
      .msg.assistant a { color: #8e1c4a; font-weight: 600; text-decoration: underline; }
      .wa-cta {
        display: inline-flex; align-items: center; gap: 6px; margin-top: 8px;
        background: #16a34a; color: #fff !important; text-decoration: none !important;
        padding: 7px 12px; border-radius: 999px; font-size: 12.5px; font-weight: 600;
      }
      .wa-cta:hover { background: #15803d; }
      .suggestions { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 14px 10px; background: #fff9fb; }
      .chip {
        background: #fff; border: 1px solid #e7c4d1; color: #611234;
        border-radius: 999px; padding: 6px 11px; font-size: 12px; cursor: pointer;
      }
      .chip:hover { background: #fdf0f5; }
      .typing { display: inline-flex; gap: 4px; align-items: center; padding: 4px 2px; }
      .dot { width: 6px; height: 6px; border-radius: 50%; background: #8e1c4a; animation: bounce 1.2s infinite; }
      .dot:nth-child(2) { animation-delay: 0.15s; }
      .dot:nth-child(3) { animation-delay: 0.3s; }
      @keyframes bounce { 0%, 80%, 100% { transform: scale(0.6); opacity: 0.4; } 40% { transform: scale(1); opacity: 1; } }
      .composer {
        display: flex; gap: 8px; padding: 10px 12px; background: #fff; border-top: 1px solid #f0dbe3;
      }
      .input {
        flex: 1; border: 1px solid #dfc2cd; border-radius: 12px; padding: 9px 12px;
        font-size: 13.5px; outline: none; font-family: inherit;
      }
      .input:focus { border-color: #8e1c4a; }
      .send-btn {
        background: #611234; color: #fff; border: none; border-radius: 12px;
        padding: 0 15px; font-size: 13.5px; font-weight: 600; cursor: pointer;
      }
      .send-btn:disabled { opacity: 0.55; cursor: not-allowed; }
      @media (max-width: 520px) {
        .panel { right: 8px; left: 8px; bottom: 76px; width: auto; max-width: none; height: 74vh; }
        .launcher { right: 14px; bottom: 14px; }
      }
    </style>

    <button class="launcher" id="launcher" aria-label="Open FLUXGET AI Support">
      <span>💬</span>
      <span>FLUXGET Support</span>
    </button>

    <section class="panel" id="panel" role="dialog" aria-label="FLUXGET AI Customer Support">
      <header class="header">
        <div>
          <div class="header-title">FLUXGET Assistant</div>
          <div class="header-sub">AI Support • English & Hinglish</div>
        </div>
        <div class="header-actions">
          <button class="icon-btn" id="clearBtn" title="New chat">Clear</button>
          <button class="icon-btn" id="closeBtn" aria-label="Close chat">✕</button>
        </div>
      </header>
      <div class="messages" id="messages"></div>
      <div class="suggestions" id="suggestions"></div>
      <form class="composer" id="form">
        <input class="input" id="input" type="text" maxlength="1000" placeholder="Ask about FLUXGET, pricing, QR, Drive..." autocomplete="off" />
        <button class="send-btn" id="sendBtn" type="submit">Send</button>
      </form>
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

  function renderMessages() {
    messagesEl.innerHTML = "";
    const list = state.messages.length
      ? state.messages
      : [
          {
            role: "assistant",
            content:
              "Hi! Welcome to **FLUXGET by FLUXORA** 👋\nAsk me anything about QR photo delivery, AI face search, Google Drive sync, pricing, or WhatsApp plan activation.",
            showWhatsapp: false,
          },
        ];

    for (const msg of list) {
      const bubble = document.createElement("div");
      bubble.className = `msg ${msg.role === "user" ? "user" : "assistant"}`;
      bubble.innerHTML = msg.role === "user" ? escapeHtml(msg.content) : renderMarkdown(msg.content);
      if (msg.role === "assistant" && msg.showWhatsapp) {
        const cta = document.createElement("a");
        cta.className = "wa-cta";
        cta.href = msg.whatsappUrl || whatsappHref();
        cta.target = "_blank";
        cta.rel = "noopener noreferrer";
        cta.textContent = "Chat on WhatsApp";
        bubble.appendChild(cta);
      }
      messagesEl.appendChild(bubble);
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

    const assistantBubble = document.createElement("div");
    assistantBubble.className = "msg assistant";
    assistantBubble.innerHTML = '<div class="typing"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>';
    messagesEl.appendChild(assistantBubble);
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
              throw new Error(data.error || "Unable to respond");
            }
          }
        }
      } else {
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
          : "Unable to reach AI support right now. Please chat with us on WhatsApp.";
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
