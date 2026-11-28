(() => {
  "use strict";

  const SESSION_TOKEN_KEY = "examplus-monitor-session";
  const ADMIN_TOKEN_KEY = "examplus-monitor-admin";

  window.examApiRequest = (action, options = {}) => {
    const apiBase = window.EXAM_API_BASE;
    const publishableKey = window.EXAM_SUPABASE_PUBLISHABLE_KEY;
    if (!apiBase || !publishableKey) {
      return Promise.reject(new Error("Konfigurasi API belum tersedia. Muat ulang halaman atau hubungi pengelola."));
    }

    const { query, ...fetchOptions } = options;
    const url = new URL(apiBase);
    url.searchParams.set("action", action);
    Object.entries(query || {}).forEach(([key, value]) => url.searchParams.set(key, value));

    const headers = new Headers(fetchOptions.headers || {});
    headers.set("apikey", publishableKey);
    headers.set("Accept", "application/json");
    if (fetchOptions.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    if (action === "heartbeat" || action === "finish") {
      const sessionToken = sessionStorage.getItem(SESSION_TOKEN_KEY);
      if (sessionToken) headers.set("x-exam-session", sessionToken);
    }
    if (action === "admin-sessions" || action === "admin-logout") {
      const adminToken = sessionStorage.getItem(ADMIN_TOKEN_KEY);
      if (adminToken) headers.set("x-exam-admin", adminToken);
    }

    return fetch(url.toString(), {
      ...fetchOptions,
      headers,
      credentials: "omit",
    });
  };
})();
