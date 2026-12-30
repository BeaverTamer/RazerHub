(() => {
  "use strict";

  const WORKER = "https://tornproxy.thebeavertamer.workers.dev";
  const TOKEN_KEY = "razers_member_session";
  const API_KEY_KEY = "razers_member_api_key";
  const SESSION_API_KEY_KEY = "razers_member_session_api_key";
  const USER_KEY = "razers_member_user";
  const SESSION_ENDPOINT = WORKER + "/member/session";
  const AUTH_ENDPOINT = WORKER + "/member/auth";

  // This script must be loaded synchronously from the document <head>.
  document.documentElement.classList.add("rzt-auth-pending");

  const style = document.createElement("style");
  style.textContent = [
    "html.rzt-auth-pending body > *:not(#rzt-member-gate){display:none!important}",
    "#rzt-member-gate{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:20px;background:#090d14;color:#edf3fb;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}",
    "#rzt-member-gate *{box-sizing:border-box}",
    "#rzt-member-gate .rzt-card{width:min(440px,100%);padding:26px;background:#121a27;border:1px solid #304056;border-radius:14px;box-shadow:0 18px 60px #0009}",
    "#rzt-member-gate h1{margin:0 0 8px;font-size:22px;text-align:center}",
    "#rzt-member-gate p{margin:8px 0 16px;color:#a9b8cc;text-align:center;font-size:13px}",
    "#rzt-member-gate input[type=password],#rzt-member-gate input[type=text]{width:100%;padding:12px;border:1px solid #394b63;border-radius:8px;background:#080e17;color:#fff;font:inherit}",
    "#rzt-member-gate label{display:flex;align-items:center;gap:9px;margin:13px 0;color:#c7d2e1;font-size:13px}",
    "#rzt-member-gate button{width:100%;padding:11px 14px;border:0;border-radius:8px;background:#c63d35;color:white;font:600 14px system-ui;cursor:pointer}",
    "#rzt-member-gate button:disabled{opacity:.6;cursor:wait}",
    "#rzt-member-gate .rzt-error{min-height:1.4em;margin:12px 0 0;color:#ff9b91;text-align:center}",
    "#rzt-member-gate .rzt-foot{margin:14px 0 0;font-size:11px}"
  ].join("");
  (document.head || document.documentElement).appendChild(style);

  const read = (key) => {
    try { return localStorage.getItem(key) || ""; } catch (_) { return ""; }
  };
  const write = (key, value) => {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch (_) {}
  };
  const parseUser = (value) => {
    try { return JSON.parse(value || "null"); } catch (_) { return null; }
  };
  const writeSessionKey = (key) => {
    try {
      if (key) sessionStorage.setItem(SESSION_API_KEY_KEY, key);
      else sessionStorage.removeItem(SESSION_API_KEY_KEY);
    } catch (_) {}
  };
  const readSessionKey = () => {
    try { return sessionStorage.getItem(SESSION_API_KEY_KEY) || ""; } catch (_) { return ""; }
  };

  let gate, form, keyInput, rememberInput, errorNode, submitButton;
  let released = false;
  let sessionReloadTimer = null;

  function clearGate() {
    if (gate) gate.remove();
    gate = null;
    form = null;
    keyInput = null;
    rememberInput = null;
    errorNode = null;
    submitButton = null;
  }

  function showGate(message) {
    document.documentElement.classList.add("rzt-auth-pending");
    if (gate && gate.isConnected) {
      errorNode.textContent = message || "";
      return;
    }
    clearGate();
    gate = document.createElement("div");
    gate.id = "rzt-member-gate";
    gate.innerHTML = [
      '<form class="rzt-card" autocomplete="off">',
      '<h1>Razers Member Access</h1>',
      '<p>Sign in with your Torn public API key. Access is limited to active members of the Razers alliance, plus the two permanent administrators.</p>',
      '<input type="password" name="apiKey" placeholder="Torn public API key" autocomplete="off" spellcheck="false" required>',
      '<label><input type="checkbox" name="remember"> Remember this device (stores the key only in this browser)</label>',
      '<button type="submit">Verify membership</button>',
      '<div class="rzt-error" role="status" aria-live="polite"></div>',
      '<p class="rzt-foot">Your key is sent securely to TornProxy for verification. It is not saved unless you select Remember this device.</p>',
      '</form>'
    ].join("");
    (document.body || document.documentElement).appendChild(gate);
    form = gate.querySelector("form");
    keyInput = form.elements.apiKey;
    rememberInput = form.elements.remember;
    errorNode = gate.querySelector(".rzt-error");
    submitButton = form.querySelector("button");
    if (message) errorNode.textContent = message;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const key = String(keyInput.value || "").trim();
      if (!/^[A-Za-z0-9]{16,32}$/.test(key)) {
        errorNode.textContent = "Enter a valid Torn public API key.";
        return;
      }
      submitButton.disabled = true;
      submitButton.textContent = "Verifying…";
      errorNode.textContent = "";
      try {
        const response = await fetch(AUTH_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ apiKey: key }),
          cache: "no-store"
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok || !result.token) {
          throw new Error(result.error || "Membership verification failed.");
        }
        scheduleSessionReload(result.expiresAt);
        write(TOKEN_KEY, result.token);
        writeSessionKey(key);
        if (rememberInput.checked) write(API_KEY_KEY, key);
        else write(API_KEY_KEY, "");
        release(result.user);
      } catch (error) {
        errorNode.textContent = error && error.message ? error.message : "Could not verify membership. Please try again.";
      } finally {
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = "Verify membership";
        }
      }
    });
  }

  function scheduleSessionReload(expiresAt) {
    const expiryMs = Number(expiresAt || 0) * 1000;
    if (!Number.isFinite(expiryMs) || expiryMs <= 0) return;
    if (sessionReloadTimer) clearTimeout(sessionReloadTimer);
    // Revalidate in place at expiry. A full page reload discards drafts and
    // keyboard focus in every open Razer tool using this shared auth script.
    sessionReloadTimer = setTimeout(async () => {
      sessionReloadTimer = null;
      released = false;
      document.documentElement.classList.add("rzt-auth-pending");
      const savedKey = read(API_KEY_KEY) || readSessionKey();
      write(TOKEN_KEY, "");
      if (savedKey) {
        try {
          const result = await authenticateSavedKey(savedKey);
          release(result.user);
          return;
        } catch (_) {
          write(API_KEY_KEY, "");
          writeSessionKey("");
        }
      }
      showGate("Your Razer member session expired. Sign in again.");
    }, Math.max(1000, expiryMs - Date.now() + 1000));
  }

  function release(user) {
    if (released) return;
    released = true;
    write(USER_KEY, JSON.stringify(user || {}));
    document.documentElement.classList.remove("rzt-auth-pending");
    clearGate();
    window.dispatchEvent(new CustomEvent("razers-member-authenticated", { detail: user || {} }));
  }

  async function validateSession(token) {
    const response = await fetch(SESSION_ENDPOINT, {
      method: "GET",
      headers: { "Authorization": "Bearer " + token },
      cache: "no-store"
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error("Session expired");
    scheduleSessionReload(result.expiresAt);
    return result;
  }

  async function authenticateSavedKey(key) {
    const response = await fetch(AUTH_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey: key }),
      cache: "no-store"
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok || !result.token) {
      throw new Error(result.error || "Saved key is no longer authorized.");
    }
    scheduleSessionReload(result.expiresAt);
    write(TOKEN_KEY, result.token);
    writeSessionKey(key);
    return result;
  }

  async function start() {
    const token = read(TOKEN_KEY);
    let expiredSession = false;
    if (token) {
      try {
        const result = await validateSession(token);
        release(result.user || parseUser(read(USER_KEY)));
        return;
      } catch (_) {
        write(TOKEN_KEY, "");
        expiredSession = true;
      }
    }

    // A tab-scoped key may renew an expired session in that same tab, but it
    // cannot silently undo an explicit logout (where the shared token is absent).
    const savedKey = read(API_KEY_KEY) || (expiredSession ? readSessionKey() : "");
    if (savedKey) {
      try {
        const result = await authenticateSavedKey(savedKey);
        release(result.user);
        return;
      } catch (error) {
        write(API_KEY_KEY, "");
        writeSessionKey("");
        showGate(error && error.message ? error.message : "Saved key is no longer authorized. Sign in again.");
        return;
      }
    }
    showGate("");
  }

  window.addEventListener("storage", (event) => {
    if (event.key === TOKEN_KEY && event.newValue && !released) {
      validateSession(event.newValue).then(result => release(result.user)).catch(() => {});
    }
    if (event.key === TOKEN_KEY && !event.newValue && released) {
      // Another tab explicitly ended the shared session. Gate this tab in
      // place instead of reloading and destroying any unsaved page state.
      released = false;
      if (sessionReloadTimer) clearTimeout(sessionReloadTimer);
      sessionReloadTimer = null;
      writeSessionKey("");
      showGate("Your Razer member session ended in another tab. Sign in again.");
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();