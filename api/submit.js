const assessment = require("../assessment-data.json");

const responseUrl = assessment.action;
const viewFormUrl = responseUrl.replace(/\/formResponse(?:\?.*)?$/, "/viewform");
const hiddenFieldNames = ["fvv", "partialResponse", "fbzx", "submissionTimestamp"];
const allowedFields = new Map();
const identitySection = assessment.sections.find(section => section.title === "IDENTITAS PESERTA DIDIK");
const participantNameEntry = identitySection && identitySection.items.find(item => /^nama lengkap$/i.test(item.title))?.entry;
const participantClassEntry = identitySection && identitySection.items.find(item => /^kelas$/i.test(item.title))?.entry;

for (const section of assessment.sections) {
  for (const item of section.items) {
    if (item.entry) allowedFields.set(String(item.entry), item);
  }
}

function getAttribute(tag, name) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = tag.match(new RegExp(`\\b${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

function decodeHtml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function getPageHistory(html) {
  const marker = "FB_PUBLIC_LOAD_DATA_ = ";
  const start = html.indexOf(marker);
  const end = html.indexOf(";</script>", start);
  if (start < 0 || end < 0) throw new Error("Google Form page metadata is unavailable.");

  const publicData = JSON.parse(html.slice(start + marker.length, end));
  const questions = publicData[1] && publicData[1][1];
  if (!Array.isArray(questions)) throw new Error("Google Form page structure is invalid.");

  const pageBreaks = questions.filter(question => Array.isArray(question) && question[3] === 8).length;
  return Array.from({ length: pageBreaks + 1 }, (_, index) => String(index)).join(",");
}

function readHiddenFields(html) {
  const fields = {};
  const tags = html.match(/<input\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if ((getAttribute(tag, "type") || "").toLowerCase() !== "hidden") continue;
    const name = getAttribute(tag, "name");
    if (hiddenFieldNames.includes(name)) {
      const value = getAttribute(tag, "value");
      if (value !== null) fields[name] = decodeHtml(value);
    }
  }

  for (const name of hiddenFieldNames) {
    if (!fields[name]) throw new Error(`Google Form is missing required session field: ${name}.`);
  }
  return fields;
}

function validateAnswers(answers) {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    throw new Error("Jawaban tidak valid.");
  }

  const normalized = new Map();
  for (const [key, value] of Object.entries(answers)) {
    const match = key.match(/^entry_(\d+)$/);
    if (!match) throw new Error("Ada field jawaban yang tidak dikenali.");
    const entry = match[1];
    const item = allowedFields.get(entry);
    if (!item) throw new Error("Ada field jawaban yang tidak cocok dengan form.");

    if (item.type === "checkbox") {
      if (!Array.isArray(value) || value.length === 0 || value.some(answer => !item.options.includes(answer))) {
        throw new Error(`Pilih jawaban yang valid untuk: ${item.title}`);
      }
      if (new Set(value).size !== value.length) throw new Error(`Jawaban duplikat untuk: ${item.title}`);
      normalized.set(entry, value);
      continue;
    }

    if (typeof value !== "string" || !value.trim()) {
      throw new Error(`Jawaban wajib diisi: ${item.title}`);
    }
    if (value.length > 10000) throw new Error(`Jawaban terlalu panjang: ${item.title}`);
    if (item.options && !item.options.includes(value)) {
      throw new Error(`Pilih jawaban yang valid untuk: ${item.title}`);
    }
    normalized.set(entry, value);
  }

  for (const [entry, item] of allowedFields) {
    if (!normalized.has(entry)) throw new Error(`Jawaban wajib diisi: ${item.title}`);
  }
  return normalized;
}

function addParticipantIdentity(requestBody) {
  const answers = requestBody && requestBody.answers;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return answers;

  const participant = requestBody.participant;
  if (!participant || typeof participant !== "object") return answers;

  const withIdentity = { ...answers };
  if (participantNameEntry && typeof participant.name === "string") {
    withIdentity[`entry_${participantNameEntry}`] = participant.name;
  }
  if (participantClassEntry && typeof participant.klass === "string") {
    withIdentity[`entry_${participantClassEntry}`] = participant.klass;
  }
  return withIdentity;
}

function buildSubmissionBody(answers, hiddenFields, pageHistory) {
  const body = new URLSearchParams();
  Object.entries(hiddenFields).forEach(([name, value]) => body.append(name, value));
  body.set("pageHistory", pageHistory);
  answers.forEach((value, entry) => {
    (Array.isArray(value) ? value : [value]).forEach(answer => {
      body.append(`entry.${entry}`, answer);
    });
  });
  return body;
}

function wasRecorded(html) {
  const text = decodeHtml(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").toLowerCase();
  return /your response has been recorded|response has been recorded|jawaban anda telah direkam|jawaban telah direkam|terima kasih|thank you/.test(text);
}

function sendJson(res, status, value) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(value));
}

async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Metode tidak diizinkan." });
  }
  if (Number(req.headers["content-length"]) > 100_000) {
    return sendJson(res, 413, { error: "Ukuran jawaban terlalu besar." });
  }

  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) return sendJson(res, 403, { error: "Asal permintaan tidak diizinkan." });
    } catch {
      return sendJson(res, 403, { error: "Asal permintaan tidak valid." });
    }
  }

  let answers;
  try {
    const requestBody = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    answers = validateAnswers(addParticipantIdentity(requestBody));
  } catch (error) {
    return sendJson(res, 400, { error: error.message || "Jawaban tidak valid." });
  }

  try {
    const formResponse = await fetch(viewFormUrl, {
      headers: {
        Accept: "text/html",
        "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8",
        "User-Agent": "Mozilla/5.0 (compatible; ExamPlus/1.0)",
      },
    });
    if (!formResponse.ok) throw new Error("Tidak dapat memuat sesi Google Form.");

    const formHtml = await formResponse.text();
    const hiddenFields = readHiddenFields(formHtml);
    const pageHistory = getPageHistory(formHtml);
    const body = buildSubmissionBody(answers, hiddenFields, pageHistory);
    const response = await fetch(responseUrl, {
      method: "POST",
      headers: {
        Accept: "text/html",
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        Origin: "https://docs.google.com",
        Referer: viewFormUrl,
        "User-Agent": "Mozilla/5.0 (compatible; ExamPlus/1.0)",
      },
      body: body.toString(),
      redirect: "follow",
    });

    const responseHtml = await response.text();
    if (!response.ok || !wasRecorded(responseHtml)) {
      throw new Error("Google Form tidak mengonfirmasi jawaban tersimpan. Periksa kembali lalu coba kirim lagi.");
    }
    return sendJson(res, 200, { success: true });
  } catch (error) {
    console.error("Google Forms submission failed:", error.message);
    return sendJson(res, 502, { error: error.message || "Jawaban gagal dikirim ke Google Form." });
  }
}

module.exports = handler;
module.exports._test = { getPageHistory, readHiddenFields, validateAnswers, addParticipantIdentity, buildSubmissionBody, wasRecorded };
