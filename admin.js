(() => {
  "use strict";

  const elements = {
    loginPanel: document.getElementById("login-panel"),
    loginForm: document.getElementById("login-form"),
    password: document.getElementById("admin-password"),
    loginButton: document.getElementById("login-button"),
    loginError: document.getElementById("login-error"),
    adminActions: document.getElementById("admin-actions"),
    monitorPanel: document.getElementById("monitor-panel"),
    monitorError: document.getElementById("monitor-error"),
    activeCount: document.getElementById("active-count"),
    lastUpdated: document.getElementById("last-updated"),
    rows: document.getElementById("session-rows"),
    refreshButton: document.getElementById("refresh-button"),
    logoutButton: document.getElementById("logout-button"),
  };

  let refreshTimer = null;
  const ADMIN_TOKEN_KEY = "examplus-monitor-admin";

  async function request(action, options = {}) {
    const response = await window.examApiRequest(action, {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(result && result.error ? result.error : `Permintaan gagal (HTTP ${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function showDashboard() {
    elements.loginPanel.classList.add("hidden");
    elements.monitorPanel.classList.remove("hidden");
    elements.adminActions.classList.remove("hidden");
    loadSessions();
    refreshTimer = window.setInterval(loadSessions, 10_000);
  }

  function showLogin() {
    if (refreshTimer) window.clearInterval(refreshTimer);
    refreshTimer = null;
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    elements.monitorPanel.classList.add("hidden");
    elements.adminActions.classList.add("hidden");
    elements.loginPanel.classList.remove("hidden");
    elements.password.value = "";
  }

  function addCell(row, value, className = "") {
    const cell = document.createElement("td");
    cell.textContent = value;
    if (className) cell.className = className;
    row.appendChild(cell);
  }

  function renderSessions(sessions) {
    elements.activeCount.textContent = String(sessions.length);
    elements.rows.replaceChildren();
    if (sessions.length === 0) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 6;
      cell.className = "empty-state";
      cell.textContent = "Belum ada peserta aktif.";
      row.appendChild(cell);
      elements.rows.appendChild(row);
      return;
    }

    sessions.forEach(session => {
      const row = document.createElement("tr");
      const lastSeen = new Date(session.last_seen_at);
      const freshness = Date.now() - lastSeen.getTime() < 30_000 ? "activity-fresh" : "";
      addCell(row, session.participant_name);
      addCell(row, session.class_name);
      addCell(row, `Soal ${session.current_question}`);
      addCell(row, `${session.answered_count}/45`);
      addCell(row, String(session.doubtful_count));
      addCell(row, Number.isNaN(lastSeen.getTime()) ? "-" : lastSeen.toLocaleTimeString("id-ID"), freshness);
      elements.rows.appendChild(row);
    });
  }

  async function loadSessions() {
    try {
      const result = await request("admin-sessions");
      renderSessions(Array.isArray(result.sessions) ? result.sessions : []);
      elements.lastUpdated.textContent = `Diperbarui ${new Date().toLocaleTimeString("id-ID")}`;
      elements.monitorError.classList.add("hidden");
    } catch (error) {
      if (error.status === 401) {
        showLogin();
        elements.loginError.textContent = "Sesi dashboard berakhir. Silakan masuk kembali.";
        return;
      }
      elements.monitorError.textContent = error.message;
      elements.monitorError.classList.remove("hidden");
    }
  }

  elements.loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    elements.loginButton.disabled = true;
    elements.loginButton.textContent = "Memeriksa...";
    elements.loginError.textContent = "";
    try {
      const result = await request("admin-login", {
        method: "POST",
        body: JSON.stringify({ password: elements.password.value }),
      });
      if (typeof result.adminToken !== "string" || !result.adminToken) {
        throw new Error("Sesi dashboard tidak valid. Silakan coba kembali.");
      }
      sessionStorage.setItem(ADMIN_TOKEN_KEY, result.adminToken);
      showDashboard();
    } catch (error) {
      elements.loginError.textContent = error.message;
    } finally {
      elements.loginButton.disabled = false;
      elements.loginButton.textContent = "Masuk";
    }
  });

  elements.refreshButton.addEventListener("click", loadSessions);
  elements.logoutButton.addEventListener("click", async () => {
    try {
      await request("admin-logout", { method: "POST" });
    } catch (error) {
      elements.monitorError.textContent = error.message;
      elements.monitorError.classList.remove("hidden");
    } finally {
      showLogin();
    }
  });

  request("admin-sessions").then(() => showDashboard()).catch(error => {
    if (error.status !== 401) {
      elements.loginError.textContent = error.message;
    }
  });
})();
