(() => {
  "use strict";

  const STORAGE_KEY = "examplus-assessment-v1";
  const DEFAULT_DURATION_SECONDS = 75 * 60;
  const state = {
    data: null,
    questions: [],
    answers: {},
    doubtfulQuestions: new Set(),
    name: "",
    klass: "",
    timerId: null,
    remaining: DEFAULT_DURATION_SECONDS,
    currentQuestionIndex: 0,
    timeExpired: false,
    submitting: false,
    monitoringActive: false,
    heartbeatIntervalId: null,
    heartbeatTimeoutId: null,
    heartbeatInFlight: false,
    savedDraftIdentity: null,
  };
  let participantLoadSequence = 0;

  const elements = {
    startScreen: document.getElementById("start-screen"),
    name: document.getElementById("participant-name"),
    klass: document.getElementById("participant-class"),
    startError: document.getElementById("start-error"),
    startButton: document.getElementById("start-button"),
    confirmScreen: document.getElementById("confirm-screen"),
    confirmName: document.getElementById("confirm-name"),
    confirmClass: document.getElementById("confirm-class"),
    confirmError: document.getElementById("confirm-error"),
    backToDetails: document.getElementById("back-to-details"),
    confirmStartButton: document.getElementById("confirm-start-button"),
    examScreen: document.getElementById("exam-screen"),
    participantSummary: document.getElementById("participant-summary"),
    monitoringStatus: document.getElementById("monitoring-status"),
    timer: document.getElementById("timer"),
    progressList: document.getElementById("progress-list"),
    progressSummary: document.getElementById("progress-summary"),
    panelTotal: document.getElementById("panel-total"),
    panelToggle: document.getElementById("panel-toggle"),
    questionView: document.getElementById("question-view"),
    requiredAlert: document.getElementById("required-alert"),
    previousButton: document.getElementById("previous-button"),
    nextButton: document.getElementById("next-button"),
    markDoubtButton: document.getElementById("mark-doubt-button"),
    saveButton: document.getElementById("save-button"),
    submitButton: document.getElementById("submit-button"),
    dialog: document.getElementById("submit-dialog"),
    submitSummary: document.getElementById("submit-summary"),
    cancelSubmit: document.getElementById("cancel-submit"),
    confirmSubmit: document.getElementById("confirm-submit"),
    successScreen: document.getElementById("success-screen"),
    backButton: document.getElementById("back-button"),
  };

  function escapeHtml(value) {
    const div = document.createElement("div");
    div.textContent = String(value);
    return div.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function selectedChoice(group) {
    const selected = group.querySelector('input[type="radio"]:checked');
    return selected ? selected.value : "";
  }

  function selectChoice(group, value) {
    const choice = [...group.querySelectorAll('input[type="radio"]')]
      .find(input => input.value === value);
    if (choice) choice.checked = true;
  }

  function focusFirstChoice(group) {
    const firstChoice = group.querySelector('input[type="radio"]');
    if (firstChoice) firstChoice.focus();
  }

  async function loadParticipantsForClass(klass, preferredName = "") {
    const requestId = ++participantLoadSequence;
    elements.startError.textContent = "";
    elements.name.disabled = true;
    const nameOptions = `<legend>Nama lengkap</legend><div class="selection-list name-options">`;
    elements.name.innerHTML = `${nameOptions}<p class="selection-message">${klass ? "Memuat daftar nama..." : "Pilih kelas terlebih dahulu."}</p></div>`;
    if (!klass) return;

    try {
      const response = await window.examApiRequest("participants", { query: { class: klass } });
      const result = await response.json().catch(() => null);
      if (requestId !== participantLoadSequence || klass !== selectedChoice(elements.klass)) return;
      if (!response.ok || !Array.isArray(result)) {
        throw new Error(result && result.error ? result.error : "Daftar peserta tidak dapat dimuat.");
      }
      const options = result.map(participant => `
        <label class="selection-option">
          <input type="radio" name="participant-name" value="${escapeHtml(participant.name)}" />
          <span>${escapeHtml(participant.name)}</span>
        </label>
      `).join("");
      elements.name.innerHTML = `${nameOptions}${options || '<p class="selection-message">Tidak ada peserta terdaftar untuk kelas ini.</p>'}</div>`;
      elements.name.disabled = result.length === 0;
      if (preferredName && result.some(participant => participant.name === preferredName)) {
        selectChoice(elements.name, preferredName);
      }
      elements.startError.textContent = result.length ? "" : "Tidak ada peserta terdaftar untuk kelas ini.";
    } catch (error) {
      if (requestId !== participantLoadSequence) return;
      elements.name.innerHTML = `${nameOptions}<p class="selection-message">Daftar nama tidak tersedia.</p></div>`;
      elements.startError.textContent = error.message || "Daftar peserta tidak dapat dimuat.";
    }
  }

  function discardSavedDraft() {
    localStorage.removeItem(STORAGE_KEY);
    state.answers = {};
    state.doubtfulQuestions.clear();
    state.currentQuestionIndex = 0;
    state.remaining = DEFAULT_DURATION_SECONDS;
    state.timeExpired = false;
    state.savedDraftIdentity = null;
  }

  function loadSavedState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (!saved || typeof saved !== "object") return;
      if (typeof saved.name !== "string" || typeof saved.klass !== "string" || !saved.name || !saved.klass) {
        localStorage.removeItem(STORAGE_KEY);
        return;
      }
      if (saved.answers && typeof saved.answers === "object") state.answers = saved.answers;
      state.name = saved.name;
      state.klass = saved.klass;
      state.savedDraftIdentity = { name: saved.name, klass: saved.klass };
      selectChoice(elements.klass, saved.klass);
      if (Array.isArray(saved.doubtfulQuestions)) {
        state.doubtfulQuestions = new Set(saved.doubtfulQuestions.map(Number).filter(Number.isInteger));
      }
      if (Number.isFinite(saved.remaining)) {
        state.remaining = Math.max(0, Math.min(DEFAULT_DURATION_SECONDS, Math.floor(saved.remaining)));
        state.timeExpired = state.remaining === 0;
      }
      if (Number.isInteger(saved.currentQuestionNumber)) {
        state.currentQuestionIndex = state.questions.findIndex(
          question => question.number === saved.currentQuestionNumber,
        );
        if (state.currentQuestionIndex < 0) state.currentQuestionIndex = 0;
      }
      if (state.klass) loadParticipantsForClass(state.klass, state.name);
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  function saveProgress(showFeedback) {
    const currentQuestion = state.questions[state.currentQuestionIndex];
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      name: selectedChoice(elements.name),
      klass: selectedChoice(elements.klass),
      answers: state.answers,
      doubtfulQuestions: [...state.doubtfulQuestions],
      currentQuestionNumber: currentQuestion ? currentQuestion.number : 1,
      remaining: state.remaining,
      startedAt: Date.now(),
    }));
    if (showFeedback) {
      elements.saveButton.textContent = "Tersimpan";
      setTimeout(() => { elements.saveButton.textContent = "Simpan progres"; }, 1200);
    }
  }

  function getQuestionNumber(section, item) {
    const source = section.title.match(/^Soal Nomor\s+(\d+)/i) ? section.title : item.title;
    const match = source.match(/^\s*(?:Soal Nomor\s+)?(\d+)/i);
    return match ? Number(match[1]) : null;
  }

  function buildQuestions(data) {
    const questions = [];
    data.sections.forEach(section => {
      if (section.title === "IDENTITAS PESERTA DIDIK" || section.items.length === 0) return;
      if (/^Soal Nomor\s+\d+/i.test(section.title)) {
        const number = getQuestionNumber(section, section.items[0]);
        if (number !== null) {
          questions.push({
            number,
            sectionTitle: "BAGIAN III: PILIHAN GANDA KOMPLEKS KATEGORI",
            title: section.title,
            items: section.items,
          });
        }
        return;
      }

      section.items.forEach(item => {
        const number = getQuestionNumber(section, item);
        if (number !== null) {
          questions.push({
            number,
            sectionTitle: section.title,
            title: item.title,
            items: [item],
          });
        }
      });
    });

    questions.sort((left, right) => left.number - right.number);
    if (questions.length !== 45) {
      throw new Error(`Data soal tidak lengkap: ditemukan ${questions.length} dari 45 soal.`);
    }
    return questions;
  }

  function itemIsAnswered(item) {
    const value = state.answers[`entry_${item.entry}`];
    if (Array.isArray(value)) return value.some(answer => String(answer).trim());
    return Boolean(value && String(value).trim());
  }

  function questionIsAnswered(question) {
    return question.items.every(itemIsAnswered);
  }

  function questionStatus(question) {
    if (state.doubtfulQuestions.has(question.number)) return "doubtful";
    return questionIsAnswered(question) ? "answered" : "unanswered";
  }

  function questionStatusText(question) {
    const status = questionStatus(question);
    if (status === "doubtful") return "Ragu";
    return status === "answered" ? "Selesai" : "Belum";
  }

  function renderOptions(item) {
    const key = `entry_${item.entry}`;
    if (item.type === "radio") {
      const selected = state.answers[key] || "";
      return `<div class="option-grid" role="radiogroup" aria-label="${escapeHtml(item.title)}" aria-required="true">
        ${item.options.map(option => `
          <label class="option">
            <input type="radio" name="${key}" data-key="${key}" value="${escapeHtml(option)}"
              ${selected === option ? "checked" : ""} />
            <span>${escapeHtml(option)}</span>
          </label>
        `).join("")}
      </div>`;
    }
    if (item.type === "checkbox") {
      const selected = Array.isArray(state.answers[key]) ? state.answers[key] : [];
      return `<div class="option-grid" role="group" aria-label="${escapeHtml(item.title)}" aria-required="true">
        ${item.options.map(option => `
          <label class="option">
            <input type="checkbox" data-key="${key}" value="${escapeHtml(option)}"
              ${selected.includes(option) ? "checked" : ""} />
            <span>${escapeHtml(option)}</span>
          </label>
        `).join("")}
      </div>`;
    }
    if (item.type === "select") {
      const selected = state.answers[key] || "";
      return `<select data-key="${key}" aria-label="${escapeHtml(item.title)}" required>
        <option value="">Pilih jawaban</option>
        ${item.options.map(option => `
          <option value="${escapeHtml(option)}" ${selected === option ? "selected" : ""}>${escapeHtml(option)}</option>
        `).join("")}
      </select>`;
    }
    if (item.type === "essay") {
      return `<textarea data-key="${key}" aria-label="${escapeHtml(item.title)}" required
        placeholder="Tuliskan jawaban analisismu...">${escapeHtml(state.answers[key] || "")}</textarea>`;
    }
    return "";
  }

  function renderQuestionItem(item) {
    return `
      <article class="question-item">
        <p class="question-title">${escapeHtml(item.title).replace(/\n/g, "<br>")} <span class="required-mark" aria-label="Wajib dijawab">*</span></p>
        ${renderOptions(item)}
      </article>`;
  }

  function renderProgressPanel() {
    elements.panelTotal.textContent = String(state.questions.length);
    elements.progressList.innerHTML = state.questions.map(question => `
      <button class="progress-item" type="button" data-number="${question.number}"
        aria-label="Soal ${question.number}, ${questionStatusText(question)}">
        <span>${question.number}</span>
      </button>
    `).join("");
    elements.progressList.querySelectorAll("[data-number]").forEach(button => {
      button.addEventListener("click", () => {
        const index = state.questions.findIndex(question => question.number === Number(button.dataset.number));
        goToQuestion(index);
      });
    });
    updateProgress();
  }

  function collapsePanelOnMobile() {
    if (!window.matchMedia("(max-width: 760px)").matches) return;
    elements.panelToggle.setAttribute("aria-expanded", "false");
    elements.examScreen.classList.add("panel-collapsed");
  }

  function renderCurrentQuestion() {
    const question = state.questions[state.currentQuestionIndex];
    if (!question) return;
    const isGroup = question.items.length > 1;
    elements.questionView.innerHTML = `
      <article class="exam-card">
        <div class="question-meta">
          <span>${escapeHtml(question.sectionTitle.replace(/^BAGIAN [IVX]+:\s*/i, ""))}</span>
          <strong>SOAL ${question.number} DARI ${state.questions.length}</strong>
        </div>
        ${isGroup ? `
          <h1 class="question-heading">${escapeHtml(question.title)}</h1>
          <p class="group-instruction">Jawab seluruh pernyataan pada soal ini. Semua jawaban wajib diisi.</p>
        ` : ""}
        ${question.items.map(renderQuestionItem).join("")}
      </article>
    `;

    elements.previousButton.disabled = state.currentQuestionIndex === 0;
    elements.nextButton.textContent = state.currentQuestionIndex === state.questions.length - 1
      ? "Soal terakhir"
      : "Berikutnya →";
    const isDoubtful = state.doubtfulQuestions.has(question.number);
    elements.markDoubtButton.classList.toggle("marked", isDoubtful);
    elements.markDoubtButton.setAttribute("aria-pressed", String(isDoubtful));
    elements.markDoubtButton.textContent = isDoubtful ? "Hapus tanda ragu" : "Tandai ragu";

    elements.questionView.querySelectorAll("[data-key]").forEach(control => {
      const eventName = control.type === "checkbox" || control.type === "radio" || control.tagName === "SELECT"
        ? "change"
        : "input";
      control.addEventListener(eventName, () => {
        if (control.type === "checkbox") {
          const key = control.dataset.key;
          state.answers[key] = [...elements.questionView.querySelectorAll(
            `input[type="checkbox"][data-key="${key}"]:checked`,
          )].map(input => input.value);
        } else if (control.type === "radio") {
          if (control.checked) state.answers[control.dataset.key] = control.value;
        } else {
          state.answers[control.dataset.key] = control.value;
        }
        saveProgress(false);
        updateProgress();
        updateRequiredAlert();
      });
    });
  }

  function updateProgress() {
    let answered = 0;
    let unanswered = 0;
    let doubtful = 0;
    state.questions.forEach((question, index) => {
      const status = questionStatus(question);
      if (questionIsAnswered(question)) answered += 1;
      if (status === "unanswered") unanswered += 1;
      if (status === "doubtful") doubtful += 1;

      const button = elements.progressList.querySelector(`[data-number="${question.number}"]`);
      if (button) {
        button.classList.remove("active", "status-answered", "status-unanswered", "status-doubtful");
        button.classList.add(`status-${status}`);
        if (index === state.currentQuestionIndex) button.classList.add("active");
        button.setAttribute("aria-label", `Soal ${question.number}, ${questionStatusText(question)}`);
        button.setAttribute("aria-current", index === state.currentQuestionIndex ? "step" : "false");
      }
    });
    elements.progressSummary.textContent = `${answered}/${state.questions.length} selesai · ${unanswered} belum · ${doubtful} ragu`;
    scheduleMonitoringHeartbeat();
  }

  function scheduleMonitoringHeartbeat() {
    if (!state.monitoringActive || state.heartbeatTimeoutId) return;
    state.heartbeatTimeoutId = window.setTimeout(() => {
      state.heartbeatTimeoutId = null;
      sendMonitoringHeartbeat();
    }, 500);
  }

  async function sendMonitoringHeartbeat() {
    if (!state.monitoringActive || state.heartbeatInFlight) return;
    state.heartbeatInFlight = true;
    try {
      const currentQuestion = state.questions[state.currentQuestionIndex];
      const response = await window.examApiRequest("heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentQuestion: currentQuestion ? currentQuestion.number : 1,
          answeredCount: answerCount(),
          doubtfulCount: state.doubtfulQuestions.size,
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || result.success !== true) {
        throw new Error(result && result.error ? result.error : "Pemantauan tidak dapat diperbarui.");
      }
      elements.monitoringStatus.textContent = "Pemantauan aktif";
      elements.monitoringStatus.classList.remove("disconnected");
    } catch (error) {
      elements.monitoringStatus.textContent = "Pemantauan terputus";
      elements.monitoringStatus.classList.add("disconnected");
      console.error("Monitoring heartbeat failed:", error.message);
    } finally {
      state.heartbeatInFlight = false;
    }
  }

  async function finishMonitoringSession() {
    if (!state.monitoringActive) return;
    state.monitoringActive = false;
    clearInterval(state.heartbeatIntervalId);
    clearTimeout(state.heartbeatTimeoutId);
    state.heartbeatIntervalId = null;
    state.heartbeatTimeoutId = null;
    try {
      const response = await window.examApiRequest("finish", { method: "POST" });
      if (!response.ok) throw new Error(`Monitoring finish failed (HTTP ${response.status}).`);
    } catch (error) {
      console.error("Could not remove monitoring session:", error.message);
    } finally {
      sessionStorage.removeItem("examplus-monitor-session");
    }
  }

  function goToQuestion(index) {
    if (index < 0 || index >= state.questions.length) return;
    state.currentQuestionIndex = index;
    renderCurrentQuestion();
    updateProgress();
    saveProgress(false);
    collapsePanelOnMobile();
    elements.questionView.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function showRequiredAlert() {
    const unanswered = state.questions.filter(question => !questionIsAnswered(question));
    if (unanswered.length === 0) {
      elements.requiredAlert.classList.add("hidden");
      return;
    }
    const message = state.timeExpired
      ? `Waktu habis. Masih ada ${unanswered.length} soal wajib yang belum dijawab. Lengkapi jawaban untuk mengirim.`
      : `Masih ada ${unanswered.length} soal wajib yang belum dijawab. Lengkapi semua jawaban sebelum mengirim.`;
    elements.requiredAlert.textContent = message;
    elements.requiredAlert.classList.remove("hidden");
  }

  function updateRequiredAlert() {
    if (elements.requiredAlert.classList.contains("hidden")) return;
    showRequiredAlert();
  }

  function formatTimer(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return [h, m, s].map(value => String(value).padStart(2, "0")).join(":");
  }

  async function submitAnswers() {
    if (!state.data || state.submitting) return;
    const participantName = state.name || selectedChoice(elements.name);
    const participantClass = state.klass || selectedChoice(elements.klass);
    if (!participantName || !participantClass) {
      elements.submitSummary.textContent = "Data nama dan kelas peserta tidak tersedia. Periksa kembali data peserta.";
      elements.dialog.showModal();
      return;
    }
    state.name = participantName;
    state.klass = participantClass;
    state.answers.entry_1493437007 = participantName;
    state.answers.entry_1096851284 = participantClass;
    saveProgress(false);

    const firstUnansweredIndex = state.questions.findIndex(question => !questionIsAnswered(question));
    if (firstUnansweredIndex >= 0) {
      showRequiredAlert();
      goToQuestion(firstUnansweredIndex);
      return;
    }

    state.submitting = true;
    elements.confirmSubmit.disabled = true;
    elements.confirmSubmit.textContent = "Mengirim...";
    elements.submitSummary.textContent = "Mengirim jawaban ke Google Form...";
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await window.examApiRequest("submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers: state.answers,
          participant: { name: participantName, klass: participantClass },
        }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || result.success !== true) {
        throw new Error(result && typeof result.error === "string"
          ? result.error
          : `Pengiriman gagal (HTTP ${response.status}).`);
      }
      finishSubmission();
    } catch (error) {
      state.submitting = false;
      elements.confirmSubmit.disabled = false;
      elements.confirmSubmit.textContent = "Coba kirim lagi";
      const message = error.name === "AbortError"
        ? "Waktu pengiriman habis. Periksa koneksi lalu coba lagi."
        : error.message || "Jawaban gagal dikirim.";
      elements.submitSummary.textContent = `${message} Jawaban tetap tersimpan di perangkat ini.`;
      if (!elements.dialog.open) elements.dialog.showModal();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function finishSubmission() {
    if (!elements.successScreen.classList.contains("hidden")) return;
    finishMonitoringSession();
    state.submitting = false;
    clearInterval(state.timerId);
    localStorage.removeItem(STORAGE_KEY);
    state.answers = {};
    state.doubtfulQuestions.clear();
    state.name = "";
    state.klass = "";
    state.currentQuestionIndex = 0;
    state.remaining = DEFAULT_DURATION_SECONDS;
    state.timeExpired = false;
    state.timerId = null;
    state.savedDraftIdentity = null;
    state.heartbeatInFlight = false;
    elements.name.innerHTML = `<legend>Nama lengkap</legend><div class="selection-list name-options"><p class="selection-message">Pilih kelas terlebih dahulu.</p></div>`;
    elements.name.disabled = true;
    elements.klass.querySelectorAll('input[type="radio"]').forEach(input => { input.checked = false; });
    elements.participantSummary.textContent = "Peserta";
    elements.timer.textContent = formatTimer(DEFAULT_DURATION_SECONDS);
    elements.timer.parentElement.classList.remove("danger");
    elements.monitoringStatus.textContent = "Pemantauan aktif";
    elements.monitoringStatus.classList.remove("disconnected");
    elements.questionView.innerHTML = "";
    elements.progressList.innerHTML = "";
    elements.examScreen.classList.remove("panel-collapsed");
    elements.panelToggle.setAttribute("aria-expanded", "true");
    elements.requiredAlert.classList.add("hidden");
    elements.startError.textContent = "";
    elements.confirmError.textContent = "";
    elements.saveButton.textContent = "Simpan progres";
    elements.confirmSubmit.disabled = false;
    elements.confirmSubmit.textContent = "Ya, kirim sekarang";
    updateProgress();
    elements.dialog.close();
    elements.examScreen.classList.add("hidden");
    elements.successScreen.classList.remove("hidden");
  }

  function startTimer() {
    const render = () => {
      if (state.remaining <= 0) {
        state.remaining = 0;
        state.timeExpired = true;
        clearInterval(state.timerId);
        elements.timer.textContent = "00:00:00";
        elements.timer.parentElement.classList.add("danger");
        saveProgress(false);
        submitAnswers();
        return;
      }
      elements.timer.textContent = formatTimer(state.remaining);
      elements.timer.parentElement.classList.toggle("danger", state.remaining <= 300);
      state.remaining -= 1;
    };
    render();
    state.timerId = setInterval(render, 1000);
  }

  function answerCount() {
    return state.questions.reduce((count, question) => count + (questionIsAnswered(question) ? 1 : 0), 0);
  }

  elements.klass.addEventListener("change", () => {
    const klass = selectedChoice(elements.klass);
    const savedName = state.savedDraftIdentity && state.savedDraftIdentity.klass === klass
      ? state.savedDraftIdentity.name
      : "";
    loadParticipantsForClass(klass, savedName);
  });

  elements.name.addEventListener("change", () => { elements.startError.textContent = ""; });

  elements.startButton.disabled = true;
  elements.startButton.addEventListener("click", () => {
    const klass = selectedChoice(elements.klass);
    const name = selectedChoice(elements.name);
    if (!klass) {
      elements.startError.textContent = "Pilih kelas terlebih dahulu.";
      focusFirstChoice(elements.klass);
      return;
    }
    if (!name) {
      elements.startError.textContent = "Pilih nama peserta terlebih dahulu.";
      focusFirstChoice(elements.name);
      return;
    }
    if (!state.data) return;

    if (state.savedDraftIdentity
        && (state.savedDraftIdentity.name !== name || state.savedDraftIdentity.klass !== klass)) {
      discardSavedDraft();
    }
    state.name = name;
    state.klass = klass;
    elements.confirmName.textContent = name;
    elements.confirmClass.textContent = klass;
    elements.confirmError.textContent = "";
    elements.startScreen.classList.add("hidden");
    elements.confirmScreen.classList.remove("hidden");
  });

  elements.backToDetails.addEventListener("click", () => {
    elements.confirmScreen.classList.add("hidden");
    elements.startScreen.classList.remove("hidden");
  });

  elements.confirmStartButton.addEventListener("click", async () => {
    if (!state.name || !state.klass || !state.data) return;
    elements.confirmStartButton.disabled = true;
    elements.confirmStartButton.textContent = "Menghubungkan pemantauan...";
    elements.confirmError.textContent = "";
    try {
      const response = await window.examApiRequest("start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: state.name, klass: state.klass }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || result.success !== true) {
        throw new Error(result && result.error ? result.error : `Gagal memulai ujian (HTTP ${response.status}).`);
      }

      if (typeof result.sessionToken !== "string" || !result.sessionToken) {
        throw new Error("Sesi pemantauan tidak valid. Silakan coba kembali.");
      }
      sessionStorage.setItem("examplus-monitor-session", result.sessionToken);
      state.monitoringActive = true;
      state.heartbeatIntervalId = window.setInterval(sendMonitoringHeartbeat, 20_000);
      state.answers.entry_1493437007 = state.name;
      state.answers.entry_1096851284 = state.klass;
      elements.participantSummary.textContent = `${state.name} · Kelas ${state.klass}`;
      elements.confirmScreen.classList.add("hidden");
      elements.examScreen.classList.remove("hidden");
      renderProgressPanel();
      renderCurrentQuestion();
      updateProgress();
      collapsePanelOnMobile();
      saveProgress(false);
      startTimer();
      sendMonitoringHeartbeat();
    } catch (error) {
      elements.confirmError.textContent = error.message || "Pemantauan belum dapat dimulai.";
    } finally {
      elements.confirmStartButton.disabled = false;
      elements.confirmStartButton.textContent = "Data benar, mulai ujian";
    }
    state.answers.entry_1493437007 = name;
    state.answers.entry_1096851284 = klass;
    elements.participantSummary.textContent = `${name} · Kelas ${klass}`;
    elements.startScreen.classList.add("hidden");
    elements.examScreen.classList.remove("hidden");
    renderProgressPanel();
    renderCurrentQuestion();
    updateProgress();
    collapsePanelOnMobile();
    saveProgress(false);
    startTimer();
  });

  elements.panelToggle.addEventListener("click", () => {
    const expanded = elements.panelToggle.getAttribute("aria-expanded") === "true";
    elements.panelToggle.setAttribute("aria-expanded", String(!expanded));
    elements.examScreen.classList.toggle("panel-collapsed", expanded);
  });

  elements.previousButton.addEventListener("click", () => goToQuestion(state.currentQuestionIndex - 1));
  elements.nextButton.addEventListener("click", () => {
    if (state.currentQuestionIndex < state.questions.length - 1) {
      goToQuestion(state.currentQuestionIndex + 1);
    }
  });
  elements.markDoubtButton.addEventListener("click", () => {
    const question = state.questions[state.currentQuestionIndex];
    if (state.doubtfulQuestions.has(question.number)) {
      state.doubtfulQuestions.delete(question.number);
    } else {
      state.doubtfulQuestions.add(question.number);
    }
    renderCurrentQuestion();
    updateProgress();
    saveProgress(false);
  });
  elements.saveButton.addEventListener("click", () => saveProgress(true));

  elements.submitButton.addEventListener("click", () => {
    const unanswered = state.questions.length - answerCount();
    if (unanswered > 0) {
      showRequiredAlert();
      const firstUnansweredIndex = state.questions.findIndex(question => !questionIsAnswered(question));
      goToQuestion(firstUnansweredIndex);
      return;
    }
    elements.requiredAlert.classList.add("hidden");
    const doubtful = state.doubtfulQuestions.size;
    elements.submitSummary.textContent = `Semua ${state.questions.length} soal sudah terjawab. ${doubtful} soal ditandai ragu.`;
    elements.dialog.showModal();
  });

  elements.cancelSubmit.addEventListener("click", () => elements.dialog.close());
  elements.confirmSubmit.addEventListener("click", event => {
    event.preventDefault();
    submitAnswers();
  });

  elements.backButton.addEventListener("click", () => {
    elements.successScreen.classList.add("hidden");
    elements.startScreen.classList.remove("hidden");
  });

  fetch("./assessment-data.json")
    .then(response => {
      if (!response.ok) throw new Error("Data soal tidak dapat dimuat.");
      return response.json();
    })
    .then(data => {
      state.data = data;
      state.questions = buildQuestions(data);
      elements.panelTotal.textContent = String(state.questions.length);
      loadSavedState();
      elements.startButton.disabled = false;
    })
    .catch(error => {
      elements.startError.textContent = error.message;
      elements.startButton.disabled = true;
    });
})();
