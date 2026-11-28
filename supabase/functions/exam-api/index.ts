import assessmentDataJson from "../../../assessment-data.json" with {
  type: "json",
};
import participantsJson from "../../../participants.json" with { type: "json" };

type FormItem = {
  entry?: number | string;
  title: string;
  type: string;
  options?: string[];
};

type AssessmentData = {
  action: string;
  sections: Array<{ title: string; items: FormItem[] }>;
};

type Participant = { name: string; klass: string };
type SessionPayload = { sessionId: string; expiresAt: number };
type AdminPayload = { role: "admin"; expiresAt: number };

const assessment = assessmentDataJson as AssessmentData;
const participants = participantsJson as Participant[];
const SESSION_TTL_SECONDS = 2 * 60 * 60;
const ADMIN_TTL_SECONDS = 8 * 60 * 60;
const ACTIVE_WINDOW_MS = 90 * 1000;
const encoder = new TextEncoder();
const responseUrl = assessment.action;
const viewFormUrl = responseUrl.replace(
  /\/formResponse(?:\?.*)?$/,
  "/viewform",
);
const hiddenFieldNames = [
  "fvv",
  "partialResponse",
  "fbzx",
  "submissionTimestamp",
];
const allowedFields = new Map<string, FormItem>();
const identitySection = assessment.sections.find((section) =>
  section.title === "IDENTITAS PESERTA DIDIK"
);
const participantNameEntry = identitySection?.items.find((item) =>
  /^nama lengkap$/i.test(item.title)
)?.entry;
const participantClassEntry = identitySection?.items.find((item) =>
  /^kelas$/i.test(item.title)
)?.entry;

for (const section of assessment.sections) {
  for (const item of section.items) {
    if (item.entry) allowedFields.set(String(item.entry), item);
  }
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) {
    throw new HttpError(503, `Konfigurasi server belum lengkap (${name}).`);
  }
  return value;
}

function requireSecret(name: string): string {
  const value = requireEnv(name);
  if (value.length < 32) {
    throw new HttpError(503, `${name} harus berisi minimal 32 karakter.`);
  }
  return value;
}

function allowedOrigins(): Set<string> {
  const configured = Deno.env.get("EXAM_ALLOWED_ORIGINS") || "";
  return new Set([
    "https://cakmat0107.github.io",
    ...configured.split(",").map((origin) => origin.trim()).filter(Boolean),
  ]);
}

function corsHeaders(request: Request): Headers {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins().has(origin)) {
    throw new HttpError(403, "Asal permintaan tidak diizinkan.");
  }
  const headers = new Headers({
    "Access-Control-Allow-Headers":
      "apikey, authorization, content-type, x-client-info, x-exam-admin, x-exam-session",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function sendJson(status: number, value: unknown, headers: Headers): Response {
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(value), { status, headers });
}

async function requestBody(request: Request): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (encoder.encode(raw).length > 100_000) {
    throw new HttpError(413, "Ukuran jawaban terlalu besar.");
  }
  try {
    const value = raw ? JSON.parse(raw) : {};
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new HttpError(400, "Format permintaan tidak valid.");
    }
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Format permintaan tidak valid.");
  }
}

function supabaseConfig(): { url: string; key: string } {
  return {
    url: requireEnv("SUPABASE_URL").replace(/\/+$/, ""),
    key: requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  };
}

async function supabaseRequest(path: string, options: {
  method?: string;
  prefer?: string;
  body?: unknown;
} = {}): Promise<unknown> {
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
    ...(options.body !== undefined
      ? { body: JSON.stringify(options.body) }
      : {}),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error("Supabase request failed:", response.status);
    throw new HttpError(502, "Database pemantauan gagal diakses.");
  }
  return text ? JSON.parse(text) : null;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(
    /=+$/,
    "",
  );
}

function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function hmacKey(secret: string, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usage,
  );
}

async function signPayload(
  payload: SessionPayload | AdminPayload,
  secret: string,
): Promise<string> {
  const encoded = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret, ["sign"]),
    encoder.encode(encoded),
  );
  return `${encoded}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function verifyPayload<T extends { expiresAt: number }>(
  token: string,
  secret: string,
): Promise<T | null> {
  const [encoded, suppliedSignature, extra] = token.split(".");
  if (!encoded || !suppliedSignature || extra) return null;
  try {
    const isValid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret, ["verify"]),
      base64UrlDecode(suppliedSignature),
      encoder.encode(encoded),
    );
    if (!isValid) return null;
    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(encoded)),
    ) as T;
    return payload.expiresAt > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

function findParticipant(
  name: unknown,
  klass: unknown,
): Participant | undefined {
  return participants.find((participant) =>
    participant.name === name && participant.klass === klass
  );
}

async function cleanInactiveSessions(): Promise<void> {
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const query = new URLSearchParams({ last_seen_at: `lt.${staleBefore}` });
  await supabaseRequest(`exam_sessions?${query}`, {
    method: "DELETE",
    prefer: "return=minimal",
  });
}

async function requireStudentSession(
  request: Request,
): Promise<SessionPayload> {
  const token = request.headers.get("x-exam-session") || "";
  const payload = await verifyPayload<SessionPayload>(
    token,
    requireSecret("MONITORING_SESSION_SECRET"),
  );
  if (!payload || !payload.sessionId) {
    throw new HttpError(401, "Sesi ujian tidak ditemukan atau sudah berakhir.");
  }
  return payload;
}

async function requireAdmin(request: Request): Promise<void> {
  const token = request.headers.get("x-exam-admin") || "";
  const payload = await verifyPayload<AdminPayload>(
    token,
    requireSecret("ADMIN_SESSION_SECRET"),
  );
  if (!payload || payload.role !== "admin") {
    throw new HttpError(401, "Silakan masuk ke dashboard pemantauan.");
  }
}

async function handleParticipants(
  request: Request,
  url: URL,
): Promise<unknown> {
  if (request.method !== "GET") {
    throw new HttpError(405, "Metode tidak diizinkan.");
  }
  const klass = url.searchParams.get("class");
  if (!["XI.1", "XI.2"].includes(klass || "")) {
    throw new HttpError(400, "Pilih kelas yang valid.");
  }
  return participants.filter((participant) => participant.klass === klass).map((
    { name },
  ) => ({ name }));
}

async function handleStart(request: Request): Promise<unknown> {
  if (request.method !== "POST") {
    throw new HttpError(405, "Metode tidak diizinkan.");
  }
  const body = await requestBody(request);
  const participant = findParticipant(body.name, body.klass);
  if (!participant) {
    throw new HttpError(
      400,
      "Nama dan kelas tidak cocok dengan daftar peserta.",
    );
  }

  const sessionSecret = requireSecret("MONITORING_SESSION_SECRET");
  await cleanInactiveSessions();
  const sessionId = crypto.randomUUID();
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
  const sessionToken = await signPayload(
    { sessionId, expiresAt },
    sessionSecret,
  );
  return { success: true, sessionToken };
}

async function handleHeartbeat(request: Request): Promise<unknown> {
  if (request.method !== "POST") {
    throw new HttpError(405, "Metode tidak diizinkan.");
  }
  const session = await requireStudentSession(request);
  const body = await requestBody(request);
  const validCount = (value: unknown) =>
    typeof value === "number" &&
    Number.isInteger(value) && value >= 0 && value <= 45;
  const currentQuestion = body.currentQuestion;
  if (
    typeof currentQuestion !== "number" || !Number.isInteger(currentQuestion) ||
    currentQuestion < 1 || currentQuestion > 45 ||
    !validCount(body.answeredCount) || !validCount(body.doubtfulCount)
  ) {
    throw new HttpError(400, "Status progres tidak valid.");
  }
  const query = new URLSearchParams({
    id: `eq.${session.sessionId}`,
    select: "id",
  });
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
  if (!Array.isArray(updated) || updated.length === 0) {
    throw new HttpError(410, "Sesi ujian sudah berakhir.");
  }
  return { success: true };
}

async function handleFinish(request: Request): Promise<unknown> {
  if (request.method !== "POST") {
    throw new HttpError(405, "Metode tidak diizinkan.");
  }
  const session = await requireStudentSession(request);
  const query = new URLSearchParams({ id: `eq.${session.sessionId}` });
  await supabaseRequest(`exam_sessions?${query}`, {
    method: "DELETE",
    prefer: "return=minimal",
  });
  return { success: true };
}

function equalSecret(actual: string, expected: string): boolean {
  const actualBytes = encoder.encode(actual);
  const expectedBytes = encoder.encode(expected);
  if (actualBytes.length !== expectedBytes.length) return false;
  let difference = 0;
  for (let index = 0; index < actualBytes.length; index += 1) {
    difference |= actualBytes[index] ^ expectedBytes[index];
  }
  return difference === 0;
}

async function handleAdminLogin(request: Request): Promise<unknown> {
  if (request.method !== "POST") {
    throw new HttpError(405, "Metode tidak diizinkan.");
  }
  const body = await requestBody(request);
  const expectedPassword = requireEnv("ADMIN_PASSWORD");
  if (expectedPassword.length < 16) {
    throw new HttpError(
      503,
      "ADMIN_PASSWORD harus berisi minimal 16 karakter.",
    );
  }
  if (
    typeof body.password !== "string" ||
    !equalSecret(body.password, expectedPassword)
  ) {
    throw new HttpError(401, "Kata sandi dashboard salah.");
  }
  const expiresAt = Date.now() + ADMIN_TTL_SECONDS * 1000;
  const adminToken = await signPayload(
    { role: "admin", expiresAt },
    requireSecret("ADMIN_SESSION_SECRET"),
  );
  return { success: true, adminToken };
}

async function handleAdminSessions(request: Request): Promise<unknown> {
  if (request.method !== "GET") {
    throw new HttpError(405, "Metode tidak diizinkan.");
  }
  await requireAdmin(request);
  await cleanInactiveSessions();
  const activeAfter = new Date(Date.now() - ACTIVE_WINDOW_MS).toISOString();
  const query = new URLSearchParams({
    select:
      "id,participant_name,class_name,started_at,last_seen_at,current_question,answered_count,doubtful_count",
    last_seen_at: `gt.${activeAfter}`,
    order: "last_seen_at.desc",
  });
  const sessions = await supabaseRequest(`exam_sessions?${query}`);
  return { sessions: Array.isArray(sessions) ? sessions : [] };
}

async function validateAnswers(
  value: unknown,
): Promise<Map<string, string | string[]>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "Jawaban tidak valid.");
  }
  const normalized = new Map<string, string | string[]>();
  for (const [key, answer] of Object.entries(value)) {
    const match = key.match(/^entry_(\d+)$/);
    if (!match) {
      throw new HttpError(400, "Ada field jawaban yang tidak dikenali.");
    }
    const entry = match[1];
    const item = allowedFields.get(entry);
    if (!item) {
      throw new HttpError(
        400,
        "Ada field jawaban yang tidak cocok dengan form.",
      );
    }
    if (item.type === "checkbox") {
      if (
        !Array.isArray(answer) || answer.length === 0 ||
        answer.some((option) =>
          typeof option !== "string" || !item.options?.includes(option)
        )
      ) {
        throw new HttpError(
          400,
          `Pilih jawaban yang valid untuk: ${item.title}`,
        );
      }
      if (new Set(answer).size !== answer.length) {
        throw new HttpError(400, `Jawaban duplikat untuk: ${item.title}`);
      }
      normalized.set(entry, answer as string[]);
      continue;
    }
    if (typeof answer !== "string" || !answer.trim()) {
      throw new HttpError(400, `Jawaban wajib diisi: ${item.title}`);
    }
    if (answer.length > 10_000) {
      throw new HttpError(400, `Jawaban terlalu panjang: ${item.title}`);
    }
    if (item.options && !item.options.includes(answer)) {
      throw new HttpError(400, `Pilih jawaban yang valid untuk: ${item.title}`);
    }
    normalized.set(entry, answer);
  }
  for (const [entry, item] of allowedFields) {
    if (!normalized.has(entry)) {
      throw new HttpError(400, `Jawaban wajib diisi: ${item.title}`);
    }
  }
  return normalized;
}

function addParticipantIdentity(
  body: Record<string, unknown>,
): unknown {
  const answers = body.answers;
  const participant = body.participant;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    return answers;
  }
  if (
    !participant || typeof participant !== "object" ||
    Array.isArray(participant)
  ) return answers;
  const normalized = { ...(answers as Record<string, unknown>) };
  const identity = participant as Record<string, unknown>;
  if (participantNameEntry && typeof identity.name === "string") {
    normalized[`entry_${participantNameEntry}`] = identity.name;
  }
  if (participantClassEntry && typeof identity.klass === "string") {
    normalized[`entry_${participantClassEntry}`] = identity.klass;
  }
  return normalized;
}

function getAttribute(tag: string, name: string): string | null {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = tag.match(
    new RegExp(
      `\\b${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
      "i",
    ),
  );
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

function decodeHtml(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function getPageHistory(html: string): string {
  const marker = "FB_PUBLIC_LOAD_DATA_ = ";
  const start = html.indexOf(marker);
  const end = html.indexOf(";</script>", start);
  if (start < 0 || end < 0) {
    throw new Error("Google Form page metadata is unavailable.");
  }
  const publicData = JSON.parse(html.slice(start + marker.length, end));
  const questions = publicData[1]?.[1];
  if (!Array.isArray(questions)) {
    throw new Error("Google Form page structure is invalid.");
  }
  const pageBreaks =
    questions.filter((question: unknown) =>
      Array.isArray(question) && question[3] === 8
    ).length;
  return Array.from({ length: pageBreaks + 1 }, (_, index) => String(index))
    .join(",");
}

function readHiddenFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const tag of html.match(/<input\b[^>]*>/gi) || []) {
    if ((getAttribute(tag, "type") || "").toLowerCase() !== "hidden") continue;
    const name = getAttribute(tag, "name");
    if (name && hiddenFieldNames.includes(name)) {
      const value = getAttribute(tag, "value");
      if (value !== null) fields[name] = decodeHtml(value);
    }
  }
  for (const name of hiddenFieldNames) {
    if (!fields[name]) {
      throw new Error(
        `Google Form is missing required session field: ${name}.`,
      );
    }
  }
  return fields;
}

function buildSubmissionBody(
  answers: Map<string, string | string[]>,
  hiddenFields: Record<string, string>,
  pageHistory: string,
): URLSearchParams {
  const body = new URLSearchParams();
  Object.entries(hiddenFields).forEach(([name, value]) =>
    body.append(name, value)
  );
  body.set("pageHistory", pageHistory);
  answers.forEach((value, entry) => {
    (Array.isArray(value) ? value : [value]).forEach((answer) =>
      body.append(`entry.${entry}`, answer)
    );
  });
  return body;
}

function wasRecorded(html: string): boolean {
  const text = decodeHtml(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ")
    .toLowerCase();
  return /your response has been recorded|response has been recorded|jawaban anda telah direkam|jawaban telah direkam|terima kasih|thank you/
    .test(text);
}

async function handleSubmission(request: Request): Promise<unknown> {
  if (request.method !== "POST") {
    throw new HttpError(405, "Metode tidak diizinkan.");
  }
  const requestBodyValue = await requestBody(request);
  const answers = await validateAnswers(
    addParticipantIdentity(requestBodyValue),
  );
  try {
    const formResponse = await fetch(viewFormUrl, {
      headers: {
        Accept: "text/html",
        "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8",
        "User-Agent": "Mozilla/5.0 (compatible; ExamPlus/1.0)",
      },
    });
    if (!formResponse.ok) {
      throw new Error("Tidak dapat memuat sesi Google Form.");
    }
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
      throw new Error(
        "Google Form tidak mengonfirmasi jawaban tersimpan. Periksa kembali lalu coba kirim lagi.",
      );
    }
    return { success: true };
  } catch (error) {
    console.error(
      "Google Forms submission failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    throw new HttpError(
      502,
      error instanceof Error
        ? error.message
        : "Jawaban gagal dikirim ke Google Form.",
    );
  }
}

Deno.serve(async (request) => {
  let headers: Headers;
  try {
    headers = corsHeaders(request);
  } catch (error) {
    const blockedHeaders = new Headers({ "Cache-Control": "no-store" });
    const status = error instanceof HttpError ? error.status : 500;
    return sendJson(status, {
      error: error instanceof Error
        ? error.message
        : "Asal permintaan tidak diizinkan.",
    }, blockedHeaders);
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }

  try {
    const url = new URL(request.url);
    const action = url.searchParams.get("action");
    let result: unknown;
    switch (action) {
      case "participants":
        result = await handleParticipants(request, url);
        break;
      case "start":
        result = await handleStart(request);
        break;
      case "heartbeat":
        result = await handleHeartbeat(request);
        break;
      case "finish":
        result = await handleFinish(request);
        break;
      case "admin-login":
        result = await handleAdminLogin(request);
        break;
      case "admin-sessions":
        result = await handleAdminSessions(request);
        break;
      case "admin-logout":
        if (request.method !== "POST") {
          throw new HttpError(405, "Metode tidak diizinkan.");
        }
        await requireAdmin(request);
        result = { success: true };
        break;
      case "submit":
        result = await handleSubmission(request);
        break;
      default:
        throw new HttpError(404, "Layanan tidak ditemukan.");
    }
    return sendJson(200, result, headers);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status >= 500) {
      console.error(
        "Exam API failed:",
        error instanceof Error ? error.message : "unknown error",
      );
    }
    return sendJson(status, {
      error: error instanceof Error
        ? error.message
        : "Terjadi kesalahan server.",
    }, headers);
  }
});
