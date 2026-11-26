const { createHmac, randomUUID, timingSafeEqual } = require("node:crypto");

const SESSION_COOKIE = "exam_monitor_session";
const ADMIN_COOKIE = "exam_monitor_admin";
const SESSION_TTL_SECONDS = 2 * 60 * 60;
const ADMIN_TTL_SECONDS = 8 * 60 * 60;
const ACTIVE_WINDOW_MS = 90 * 1000;

const participants = [
  ["ALANA CHAIRLA ROHMANIAH", "XI.2"],
  ["AMANDA LINAWATI", "XI.2"],
  ["ANNISA APRILIANI PUTRI", "XI.2"],
  ["APRILLIA FITROTUZZAHRA", "XI.2"],
  ["AULIA NAJMA SAKANA", "XI.2"],
  ["AULIA ULFAH", "XI.2"],
  ["CANTIKA NUR AZIZAH", "XI.2"],
  ["CHARENIA AZAHRA", "XI.2"],
  ["DINA RAHMAWATI", "XI.2"],
  ["EKA AFRILIANI", "XI.2"],
  ["FADILLA NURUL QOYIMAH", "XI.2"],
  ["FAHIMA NURIL CHIKMAH", "XI.2"],
  ["FAUZA LAILATUN NURI SA'ADAH", "XI.2"],
  ["HALIEF NATHA KHARISMA WATI", "XI.2"],
  ["IFFAA FACHRUN NISAA", "XI.2"],
  ["KAMILIA NABILAH", "XI.2"],
  ["KAYLA RAHMAD DWI NUR ASHIFA", "XI.2"],
  ["KHUSNUL KHULUQI", "XI.2"],
  ["KIREINA ZAHROTUL AN", "XI.2"],
  ["MASNA CHAFIDHOH", "XI.2"],
  ["MAYLA KHIDMATUZ ZAHRO'", "XI.2"],
  ["MIRNA NUR ZARROH", "XI.2"],
  ["NAELA AZKA MAULIDA", "XI.2"],
  ["NAILA ACHIDA", "XI.2"],
  ["NAYLA TSABITA", "XI.2"],
  ["NISA SYIFA MADUSARI", "XI.2"],
  ["NUR ASNA NAILUL FITRAH", "XI.2"],
  ["NURUL AMIROTIZZAHRO'", "XI.2"],
  ["RAHIL NAJWA SABITA", "XI.2"],
  ["RIKA SHOFANNADA", "XI.2"],
  ["SAADATUN KHANIFAH", "XI.2"],
  ["SABRINA JIHAN JAZILA", "XI.2"],
  ["SAFA'AH MAULIDA", "XI.2"],
  ["SHEILA FITRI ANDARISTA", "XI.2"],
  ["SILVIA AMINATUZ ZAHRA", "XI.2"],
  ["SYIFA LAILATUL LATIFAH", "XI.2"],
  ["YULFA KANIA PUTRI", "XI.2"],
  ["AGIV BRIYANDANI", "XI.1"],
  ["AGUS LUTHFI KHOIRUDDIN", "XI.1"],
  ["FALIH LABIBUDIN", "XI.1"],
  ["M ALAMUDIN", "XI.1"],
  ["M ALI GUFRON", "XI.1"],
  ["M ALI MASKUR", "XI.1"],
  ["M ANIQ DHIYAUL HAQ", "XI.1"],
  ["M DANIAL HAMSA", "XI.1"],
  ["M FARID ILHAM MAULANA", "XI.1"],
  ["M IN'AM MAHYA SULHAN", "XI.1"],
  ["M IZZUDIN AL-QOSSAM", "XI.1"],
  ["M NAILUL HUFRON", "XI.1"],
  ["M QIFARI", "XI.1"],
  ["M SOLIH BUSHOIRI", "XI.1"],
  ["M SYAFIQ AL QARAFI", "XI.1"],
  ["M SYARIFUL MUNA", "XI.1"],
  ["M TAUFIQUR ROCHMAN", "XI.1"],
  ["M TAUHID PUTRA", "XI.1"],
  ["MUAZAM AZKA MARWAN", "XI.1"],
  ["NAWAL AQILU NABIH", "XI.1"],
  ["NIKO FAHRI", "XI.1"],
  ["NUR AHMAD CAHYANTO", "XI.1"],
  ["NURUL SYAHRI ROMADHON", "XI.1"],
  ["RAIHAN MAULID TIANTO", "XI.1"],
  ["WILDAN ALFAN FAUZAN", "XI.1"],
  ["ZAKARIA", "XI.1"],
].map(([name, klass]) => ({ name, klass }));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, value) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(value));
}

function requireSameOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin || !host) return;
  try {
    if (new URL(origin).host !== host) throw new HttpError(403, "Asal permintaan tidak diizinkan.");
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(403, "Asal permintaan tidak valid.");
  }
}

function getBody(req) {
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      throw new HttpError(400, "Format permintaan tidak valid.");
    }
  }
  return req.body && typeof req.body === "object" ? req.body : {};
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new HttpError(503, `Konfigurasi server belum lengkap (${name}).`);
  return value;
}

function requireSecret(name) {
  const value = requireEnv(name);
  if (value.length < 32) throw new HttpError(503, `${name} harus berisi minimal 32 karakter.`);
  return value;
}

function supabaseConfig() {
  const url = requireEnv("SUPABASE_URL").replace(/\/+$/, "");
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  return { url, key };
}

async function supabaseRequest(path, options = {}) {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method: options.method || "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(options.prefer ? { Prefer: options.prefer } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error("Supabase request failed:", response.status);
    throw new HttpError(502, "Database pemantauan gagal diakses.");
  }
  return text ? JSON.parse(text) : null;
}

function getCookie(req, name) {
  const cookieHeader = req.headers.cookie || "";
  const value = cookieHeader.split(";").map(part => part.trim())
    .find(part => part.startsWith(`${name}=`));
  return value ? decodeURIComponent(value.slice(name.length + 1)) : "";
}

function signPayload(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

function verifyPayload(token, secret) {
  if (!token) return null;
  const [encoded, suppliedSignature] = token.split(".");
  if (!encoded || !suppliedSignature) return null;
  const expected = createHmac("sha256", secret).update(encoded).digest();
  let actual;
  try {
    actual = Buffer.from(suppliedSignature, "base64url");
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    return payload.expiresAt > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

function secureCookie(req) {
  return req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
}

function setCookie(res, req, name, value, maxAge) {
  res.setHeader("Set-Cookie",
    `${name}=${encodeURIComponent(value)}; Path=/api/monitoring; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookie(req)}`);
}

function clearCookie(res, req, name) {
  setCookie(res, req, name, "", 0);
}

function requireStudentSession(req) {
  const secret = requireSecret("MONITORING_SESSION_SECRET");
  const payload = verifyPayload(getCookie(req, SESSION_COOKIE), secret);
  if (!payload || !payload.sessionId) throw new HttpError(401, "Sesi ujian tidak ditemukan atau sudah berakhir.");
  return payload;
}

function requireAdmin(req) {
  const secret = requireSecret("ADMIN_SESSION_SECRET");
  const payload = verifyPayload(getCookie(req, ADMIN_COOKIE), secret);
  if (!payload || payload.role !== "admin") throw new HttpError(401, "Silakan masuk ke dashboard pemantauan.");
}

function findParticipant(name, klass) {
  return participants.find(participant => participant.name === name && participant.klass === klass);
}

async function cleanInactiveSessions() {
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const query = new URLSearchParams({ last_seen_at: `lt.${staleBefore}` });
  await supabaseRequest(`exam_sessions?${query}`, { method: "DELETE", prefer: "return=minimal" });
}

async function handleParticipants(req, res, url) {
  if (req.method !== "GET") throw new HttpError(405, "Metode tidak diizinkan.");
  const klass = url.searchParams.get("class");
  if (!["XI.1", "XI.2"].includes(klass)) throw new HttpError(400, "Pilih kelas yang valid.");
  return sendJson(res, 200, participants
    .filter(participant => participant.klass === klass)
    .map(({ name }) => ({ name })));
}

async function handleStart(req, res) {
  if (req.method !== "POST") throw new HttpError(405, "Metode tidak diizinkan.");
  requireSameOrigin(req);
  const { name, klass } = getBody(req);
  const participant = findParticipant(name, klass);
  if (!participant) throw new HttpError(400, "Nama dan kelas tidak cocok dengan daftar peserta.");

  const sessionSecret = requireSecret("MONITORING_SESSION_SECRET");
  await cleanInactiveSessions();
  const sessionId = randomUUID();
  const now = new Date().toISOString();
  await supabaseRequest("exam_sessions", {
    method: "POST",
    prefer: "return=minimal",
    body: {
      id: sessionId,
      participant_name: participant.name,
      class_name: participant.klass,
      started_at: now,
      last_seen_at: now,
      current_question: 1,
      answered_count: 0,
      doubtful_count: 0,
    },
  });
  const expiresAt = Date.now() + SESSION_TTL_SECONDS * 1000;
  const token = signPayload({ sessionId, expiresAt }, sessionSecret);
  setCookie(res, req, SESSION_COOKIE, token, SESSION_TTL_SECONDS);
  return sendJson(res, 200, { success: true });
}

async function handleHeartbeat(req, res) {
  if (req.method !== "POST") throw new HttpError(405, "Metode tidak diizinkan.");
  requireSameOrigin(req);
  const session = requireStudentSession(req);
  const body = getBody(req);
  const validCount = value => Number.isInteger(value) && value >= 0 && value <= 45;
  if (!Number.isInteger(body.currentQuestion) || body.currentQuestion < 1 || body.currentQuestion > 45
      || !validCount(body.answeredCount) || !validCount(body.doubtfulCount)) {
    throw new HttpError(400, "Status progres tidak valid.");
  }

  const query = new URLSearchParams({ id: `eq.${session.sessionId}`, select: "id" });
  const updated = await supabaseRequest(`exam_sessions?${query}`, {
    method: "PATCH",
    prefer: "return=representation",
    body: {
      last_seen_at: new Date().toISOString(),
      current_question: body.currentQuestion,
      answered_count: body.answeredCount,
      doubtful_count: body.doubtfulCount,
    },
  });
  if (!Array.isArray(updated) || updated.length === 0) throw new HttpError(410, "Sesi ujian sudah berakhir.");
  return sendJson(res, 200, { success: true });
}

async function handleFinish(req, res) {
  if (req.method !== "POST") throw new HttpError(405, "Metode tidak diizinkan.");
  requireSameOrigin(req);
  const session = requireStudentSession(req);
  const query = new URLSearchParams({ id: `eq.${session.sessionId}` });
  await supabaseRequest(`exam_sessions?${query}`, { method: "DELETE", prefer: "return=minimal" });
  clearCookie(res, req, SESSION_COOKIE);
  return sendJson(res, 200, { success: true });
}

function equalSecret(actual, expected) {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

async function handleAdminLogin(req, res) {
  if (req.method !== "POST") throw new HttpError(405, "Metode tidak diizinkan.");
  requireSameOrigin(req);
  const body = getBody(req);
  const expectedPassword = requireEnv("ADMIN_PASSWORD");
  if (expectedPassword.length < 16) {
    throw new HttpError(503, "ADMIN_PASSWORD harus berisi minimal 16 karakter.");
  }
  if (typeof body.password !== "string" || !equalSecret(body.password, expectedPassword)) {
    throw new HttpError(401, "Kata sandi dashboard salah.");
  }
  const expiresAt = Date.now() + ADMIN_TTL_SECONDS * 1000;
  const token = signPayload({ role: "admin", expiresAt }, requireSecret("ADMIN_SESSION_SECRET"));
  setCookie(res, req, ADMIN_COOKIE, token, ADMIN_TTL_SECONDS);
  return sendJson(res, 200, { success: true });
}

async function handleAdminSessions(req, res) {
  if (req.method !== "GET") throw new HttpError(405, "Metode tidak diizinkan.");
  requireAdmin(req);
  await cleanInactiveSessions();
  const activeAfter = new Date(Date.now() - ACTIVE_WINDOW_MS).toISOString();
  const query = new URLSearchParams({
    select: "id,participant_name,class_name,started_at,last_seen_at,current_question,answered_count,doubtful_count",
    last_seen_at: `gt.${activeAfter}`,
    order: "last_seen_at.desc",
  });
  const sessions = await supabaseRequest(`exam_sessions?${query}`);
  return sendJson(res, 200, { sessions: Array.isArray(sessions) ? sessions : [] });
}

async function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const action = url.searchParams.get("action");
  try {
    switch (action) {
      case "participants": return await handleParticipants(req, res, url);
      case "start": return await handleStart(req, res);
      case "heartbeat": return await handleHeartbeat(req, res);
      case "finish": return await handleFinish(req, res);
      case "admin-login": return await handleAdminLogin(req, res);
      case "admin-sessions": return await handleAdminSessions(req, res);
      case "admin-logout":
        requireSameOrigin(req);
        requireAdmin(req);
        clearCookie(res, req, ADMIN_COOKIE);
        return sendJson(res, 200, { success: true });
      default: throw new HttpError(404, "Layanan pemantauan tidak ditemukan.");
    }
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status >= 500) console.error("Monitoring API failed:", error.message);
    return sendJson(res, status, { error: error.message || "Terjadi kesalahan server." });
  }
}

module.exports = handler;
module.exports._test = { participants, signPayload, verifyPayload, findParticipant };
