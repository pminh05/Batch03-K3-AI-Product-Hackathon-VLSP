const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");
const multer = require("multer");
const JSZip = require("jszip");
const { createClient } = require("@supabase/supabase-js");
const { preferIpv4ForSupabasePooler } = require("./supabase-dns");

preferIpv4ForSupabasePooler();

const { Pool } = require("pg");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const app = express();
const port = Number(process.env.PORT || 3000);
const databaseUrl = process.env.DATABASE_URL;
const supabaseSecretKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabaseStorageBucket =
  process.env.SUPABASE_STORAGE_BUCKET || "lecture-pdfs";
const openRouterApiKey = process.env.OPENROUTER_API_KEY;
const openRouterModel =
  process.env.OPENROUTER_MODEL || "nvidia/nemotron-3-ultra-550b-a55b:free";
const openRouterSiteUrl =
  process.env.OPENROUTER_SITE_URL || `http://localhost:${port}`;
const openRouterAppName = process.env.OPENROUTER_APP_NAME || "VLearn Spark";
const geminiApiKey = process.env.GEMINI_API_KEY;
const geminiModel = process.env.GEMINI_MODEL || "gemini-3.6-flash";
const parserServiceUrl = String(
  process.env.PARSER_SERVICE_URL || "http://127.0.0.1:8001"
).replace(/\/+$/, "");
const maxPdfSizeMb = Math.max(1, Number(process.env.MAX_PDF_SIZE_MB || 50));
const dbPoolMax = Math.min(5, Math.max(1, Number(process.env.DB_POOL_MAX || 2)));
const dbIdleTimeoutMs = Math.max(
  1_000,
  Number(process.env.DB_IDLE_TIMEOUT_MS || 10_000)
);
const dbConnectionTimeoutMs = Math.max(
  2_000,
  Number(process.env.DB_CONNECTION_TIMEOUT_MS || 8_000)
);
const dbQueryTimeoutMs = Math.max(
  2_000,
  Number(process.env.DB_QUERY_TIMEOUT_MS || 15_000)
);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxPdfSizeMb * 1024 * 1024, files: 1 }
});

if (!databaseUrl) {
  console.error("Thiếu DATABASE_URL. Hãy copy .env.example thành .env và điền Supabase connection string.");
  process.exit(1);
}

function inferSupabaseUrl(connectionString) {
  try {
    const parsed = new URL(connectionString);
    const directHostMatch = parsed.hostname.match(
      /^db\.([a-z0-9]+)\.supabase\.co$/i
    );
    const poolerUserMatch = decodeURIComponent(parsed.username).match(
      /^postgres\.([a-z0-9]+)$/i
    );
    const projectRef = directHostMatch?.[1] || poolerUserMatch?.[1];
    return projectRef ? `https://${projectRef}.supabase.co` : null;
  } catch {
    return null;
  }
}

const supabaseUrl =
  String(process.env.SUPABASE_URL || "").replace(/\/+$/, "") ||
  inferSupabaseUrl(databaseUrl);
const supabaseStorage =
  supabaseUrl && supabaseSecretKey
    ? createClient(supabaseUrl, supabaseSecretKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false
        }
      })
    : null;

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: process.env.DB_SSL === "false" ? false : { rejectUnauthorized: false },
  max: dbPoolMax,
  idleTimeoutMillis: dbIdleTimeoutMs,
  connectionTimeoutMillis: dbConnectionTimeoutMs,
  query_timeout: dbQueryTimeoutMs,
  statement_timeout: dbQueryTimeoutMs,
  idle_in_transaction_session_timeout: 30_000,
  keepAlive: true
});

const dbCircuit = {
  failures: 0,
  firstFailureAt: 0,
  openUntil: 0
};
const dbCircuitWindowMs = 30_000;
const dbCircuitCooldownMs = Math.max(
  30_000,
  Number(process.env.DB_CIRCUIT_COOLDOWN_MS || 120_000)
);

function isDatabaseAvailabilityError(error) {
  return (
    new Set([
      "53300",
      "57P03",
      "EAI_AGAIN",
      "ENOTFOUND",
      "ETIMEDOUT",
      "ECONNREFUSED",
      "ECONNRESET"
    ]).has(error?.code) ||
    /connection.*timeout|connection terminated|too many connections|circuit breaker/i
      .test(error?.message || "")
  );
}

function recordDatabaseFailure(error) {
  if (!isDatabaseAvailabilityError(error)) return;
  const now = Date.now();
  if (!dbCircuit.firstFailureAt || now - dbCircuit.firstFailureAt > dbCircuitWindowMs) {
    dbCircuit.failures = 0;
    dbCircuit.firstFailureAt = now;
  }
  dbCircuit.failures += 1;
  if (dbCircuit.failures >= 3) {
    dbCircuit.openUntil = now + dbCircuitCooldownMs;
    console.error(
      `Database circuit opened for ${Math.round(dbCircuitCooldownMs / 1_000)} seconds.`
    );
  }
}

pool.on("error", (error) => {
  recordDatabaseFailure(error);
  console.error("Unexpected PostgreSQL pool error:", error);
});

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use((request, response, next) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Frame-Options", "SAMEORIGIN");
  next();
});
app.use("/api", (_request, response, next) => {
  if (dbCircuit.openUntil && Date.now() >= dbCircuit.openUntil) {
    dbCircuit.failures = 0;
    dbCircuit.firstFailureAt = 0;
    dbCircuit.openUntil = 0;
  }
  if (dbCircuit.openUntil > Date.now()) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((dbCircuit.openUntil - Date.now()) / 1_000)
    );
    response.setHeader("Retry-After", String(retryAfterSeconds));
    return response.status(503).json({
      error:
        "Kết nối Supabase đang tạm nghỉ để tránh bị Pooler chặn. " +
        `Vui lòng thử lại sau ${retryAfterSeconds} giây.`
    });
  }
  next();
});

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireUuid(value, fieldName = "id") {
  if (!uuidPattern.test(value || "")) {
    const error = new Error(`${fieldName} không hợp lệ.`);
    error.status = 400;
    throw error;
  }
  return value;
}

function requireText(value, fieldName, maxLength = 20_000) {
  const normalized = String(value || "").trim();
  if (!normalized) {
    const error = new Error(`${fieldName} không được để trống.`);
    error.status = 400;
    throw error;
  }
  if (normalized.length > maxLength) {
    const error = new Error(`${fieldName} vượt quá ${maxLength} ký tự.`);
    error.status = 400;
    throw error;
  }
  return normalized;
}

function clampNumber(value, minimum, maximum, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
}

function inferLessonMetadata(fileName, input = {}) {
  const baseName = path.basename(String(fileName || ""), path.extname(fileName || ""));
  const inferredOrder = baseName.match(/day[ _-]*(\d+)/i)?.[1];
  const requestedOrder = Number(input.lessonOrder);
  return {
    courseId: String(input.courseId || "default-course").trim().slice(0, 200),
    lessonOrder: Number.isInteger(requestedOrder) && requestedOrder > 0
      ? requestedOrder
      : inferredOrder
        ? Number(inferredOrder)
        : null,
    lessonTitle: String(input.lessonTitle || baseName).trim().slice(0, 500)
  };
}

function asyncRoute(handler) {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

function requireSupabaseStorage() {
  if (supabaseStorage) return supabaseStorage;
  const error = new Error(
    "Supabase Storage chưa được cấu hình. Hãy thêm SUPABASE_URL và " +
    "SUPABASE_SECRET_KEY vào codebase/.env."
  );
  error.status = 503;
  throw error;
}

async function uploadOriginalPdf(documentId, fileHash, file) {
  const storage = requireSupabaseStorage();
  const storagePath = `documents/${documentId}/${fileHash}.pdf`;
  const { error: uploadError } = await storage.storage
    .from(supabaseStorageBucket)
    .upload(storagePath, file.buffer, {
      contentType: "application/pdf",
      cacheControl: "3600",
      upsert: true
    });

  if (uploadError) {
    const error = new Error(
      `Không thể lưu PDF vào Supabase Storage: ${uploadError.message}`
    );
    error.status = 502;
    throw error;
  }

  await pool.query(
    `update public.documents
     set storage_bucket = $2,
         storage_path = $3,
         original_file_available = true
     where id = $1`,
    [documentId, supabaseStorageBucket, storagePath]
  );

  return {
    bucket: supabaseStorageBucket,
    path: storagePath
  };
}

function concurrencyLimit(maxConcurrent, message) {
  let active = 0;
  return (request, response, next) => {
    if (active >= maxConcurrent) {
      response.setHeader("Retry-After", "2");
      return response.status(429).json({ error: message });
    }
    active += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - 1);
    };
    response.once("finish", release);
    response.once("close", release);
    next();
  };
}

const limitIngestion = concurrencyLimit(
  Math.max(1, Number(process.env.MAX_INGEST_CONCURRENCY || 1)),
  "Một tài liệu khác đang được xử lý. Vui lòng thử lại sau vài giây."
);
const limitChat = concurrencyLimit(
  Math.max(1, Number(process.env.MAX_CHAT_CONCURRENCY || 4)),
  "Chatbot đang xử lý nhiều câu hỏi. Vui lòng thử lại sau 2 giây."
);

function decodeXml(value) {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'");
}

async function extractPdfSlides(file) {
  const form = new FormData();
  form.append(
    "file",
    new Blob([file.buffer], { type: "application/pdf" }),
    file.originalname
  );
  let parserResponse;
  try {
    parserResponse = await fetch(`${parserServiceUrl}/parse`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(5 * 60 * 1000)
    });
  } catch (cause) {
    const error = new Error(
      `Không kết nối được PyMuPDF4LLM parser tại ${parserServiceUrl}. ` +
      "Hãy chạy parser_service trước."
    );
    error.status = 503;
    error.cause = cause;
    throw error;
  }

  const parsed = await parserResponse.json().catch(() => ({}));
  if (!parserResponse.ok) {
    const error = new Error(
      parsed.detail || parsed.error || `PyMuPDF4LLM parser lỗi ${parserResponse.status}.`
    );
    error.status = parserResponse.status === 413 ? 413 : 422;
    throw error;
  }
  if (!Array.isArray(parsed.chunks) || !parsed.chunks.length) {
    const error = new Error("PyMuPDF4LLM không trả về chunk nội dung nào.");
    error.status = 422;
    throw error;
  }

  const pages = new Map();
  for (const chunk of parsed.chunks) {
    const slideNumber = Number(chunk.pageNumber);
    if (!Number.isInteger(slideNumber) || slideNumber < 1) continue;
    const existing = pages.get(slideNumber) || [];
    existing.push(String(chunk.markdown || ""));
    pages.set(slideNumber, existing);
  }
  const slides = [...pages.entries()]
    .sort(([first], [second]) => first - second)
    .map(([slideNumber, contents]) => ({
      slideNumber,
      content: contents.join("\n\n").trim()
    }));

  return {
    slides,
    rawChunks: parsed.chunks,
    parser: parsed.parser || { name: "pymupdf4llm", version: "unknown" },
    stats: parsed.stats || { pageCount: slides.length }
  };
}

async function extractPptxSlides(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  return Promise.all(entries.map(async (name, index) => {
    const xml = await zip.file(name).async("string");
    const content = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)]
      .map((match) => decodeXml(match[1]).trim())
      .filter(Boolean)
      .join("\n");
    return { slideNumber: index + 1, content };
  }));
}

async function extractSlides(file) {
  const extension = path.extname(file.originalname).toLowerCase();
  if (extension === ".pdf") return extractPdfSlides(file);
  if (extension === ".pptx") {
    const slides = await extractPptxSlides(file.buffer);
    return {
      slides,
      rawChunks: slides.map((slide) => ({
        pageNumber: slide.slideNumber,
        chunkIndex: 0,
        markdown: slide.content,
        charCount: slide.content.length,
        metadata: { sourceFormat: "pptx" }
      })),
      parser: { name: "jszip-pptx", version: "1" },
      stats: { pageCount: slides.length, chunkCount: slides.length }
    };
  }
  const error = new Error("Chỉ hỗ trợ PDF và PPTX.");
  error.status = 415;
  throw error;
}

function parseJsonResponse(raw, providerName) {
  const normalized = String(raw || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  try {
    return JSON.parse(normalized);
  } catch {
    const objectStart = normalized.indexOf("{");
    const objectEnd = normalized.lastIndexOf("}");
    if (objectStart >= 0 && objectEnd > objectStart) {
      try {
        return JSON.parse(normalized.slice(objectStart, objectEnd + 1));
      } catch {
        // Use the provider-specific error below.
      }
    }
    const error = new Error(`${providerName} trả về JSON không hợp lệ.`);
    error.status = 502;
    throw error;
  }
}

async function callOpenRouterJson(prompt, timeoutMs) {
  if (!openRouterApiKey) {
    const error = new Error("Thiếu OPENROUTER_API_KEY trong codebase/.env.");
    error.status = 503;
    throw error;
  }

  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let apiResponse;
    try {
      apiResponse = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openRouterApiKey}`,
          "HTTP-Referer": openRouterSiteUrl,
          "X-Title": openRouterAppName
        },
        body: JSON.stringify({
          model: openRouterModel,
          messages: [{ role: "user", content: prompt }],
          temperature: 0.2,
          max_tokens: 4_096,
          stream: false
        }),
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (cause) {
      lastError = new Error(`OpenRouter không kết nối được: ${cause.message}`);
      lastError.status = 503;
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        continue;
      }
      throw lastError;
    }

    const payload = await apiResponse.json().catch(() => ({}));
    if (apiResponse.ok) {
      const content = payload.choices?.[0]?.message?.content;
      const raw = Array.isArray(content)
        ? content.map((part) => part.text || "").join("")
        : content;
      if (!String(raw || "").trim()) {
        lastError = new Error("OpenRouter không trả về nội dung.");
        lastError.status = 502;
      } else {
        return {
          data: parseJsonResponse(raw, "OpenRouter"),
          provider: "openrouter",
          model: payload.model || openRouterModel
        };
      }
    } else {
      lastError = new Error(
        payload.error?.message || `OpenRouter API thất bại (${apiResponse.status}).`
      );
      lastError.status = apiResponse.status;
    }

    const retryable = [408, 429, 500, 502, 503, 504].includes(lastError.status);
    if (!retryable || attempt === 2) throw lastError;
    const retryAfter = Number(apiResponse.headers.get("retry-after"));
    const delay = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryAfter * 1_000, 5_000)
      : attempt * 800;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw lastError;
}

async function callGeminiJson(prompt, timeoutMs) {
  if (!geminiApiKey) {
    const error = new Error("Thiếu GEMINI_API_KEY trong codebase/.env.");
    error.status = 503;
    throw error;
  }

  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
  let apiResponse;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    apiResponse = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" }
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (![429, 500, 502, 503, 504].includes(apiResponse.status) || attempt === 2) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 700));
  }

  const payload = await apiResponse.json().catch(() => ({}));
  if (!apiResponse.ok) {
    const error = new Error(payload.error?.message || "Gemini API thất bại.");
    error.status = apiResponse.status;
    throw error;
  }
  const raw = (payload.candidates?.[0]?.content?.parts || [])
    .map((part) => part.text || "")
    .join("");
  return {
    data: parseJsonResponse(raw, "Gemini"),
    provider: "gemini",
    model: geminiModel
  };
}

async function callLlmJson(
  prompt,
  { timeoutMs = 120_000, validate = null } = {}
) {
  const failures = [];
  const validateCompletion = (completion, providerName) => {
    if (validate && !validate(completion.data)) {
      const error = new Error(`${providerName} trả về JSON thiếu trường bắt buộc.`);
      error.status = 502;
      throw error;
    }
    return completion;
  };

  if (openRouterApiKey) {
    try {
      const completion = await callOpenRouterJson(prompt, timeoutMs);
      return validateCompletion(completion, "OpenRouter");
    } catch (error) {
      failures.push(`OpenRouter: ${error.message}`);
      console.warn("OpenRouter failed, switching to Gemini backup:", error.message);
    }
  }

  if (geminiApiKey) {
    try {
      const completion = await callGeminiJson(prompt, timeoutMs);
      return validateCompletion(completion, "Gemini");
    } catch (error) {
      failures.push(`Gemini: ${error.message}`);
    }
  }

  const error = new Error(
    failures.length
      ? `Tất cả LLM provider đều thất bại. ${failures.join(" | ")}`
      : "Thiếu OPENROUTER_API_KEY và GEMINI_API_KEY trong codebase/.env."
  );
  error.status = 503;
  throw error;
}

async function understandSlides(slides) {
  const source = slides
    .filter((slide) => slide.content)
    .map((slide) => `[SLIDE ${slide.slideNumber}]\n${slide.content}`)
    .join("\n\n");
  if (!source) {
    const error = new Error("Không trích xuất được chữ trong tài liệu.");
    error.status = 422;
    throw error;
  }
  const prompt = `Bạn là AI đọc slide. Chỉ dùng SOURCE, tuyệt đối không thêm kiến thức ngoài.
Hãy trả về đúng một JSON object:
{
  "title": "tên chủ đề chính",
  "summary": "tóm tắt tiếng Việt 120-220 từ",
  "citations": [các số slide thực sự hỗ trợ],
  "confidence": số từ 0 đến 1,
  "source_slide": một số slide tiêu biểu,
  "source_excerpt": "trích đoạn ngắn nguyên ý từ slide tiêu biểu"
}

SOURCE:
${source.slice(0, 500000)}`;
  const validSlides = new Set(slides.map((slide) => slide.slideNumber));
  const completion = await callLlmJson(prompt, {
    timeoutMs: 180_000,
    validate: (result) =>
      Boolean(String(result?.title || "").trim()) &&
      Boolean(String(result?.summary || "").trim()) &&
      Array.isArray(result?.citations) &&
      result.citations.some((number) => validSlides.has(Number(number)))
  });
  const result = completion.data;
  const citations = [...new Set(
    (Array.isArray(result.citations) ? result.citations : [])
      .map(Number)
      .filter((number) => validSlides.has(number))
  )].sort((a, b) => a - b);
  if (!result.title || !result.summary || !citations.length) {
    const error = new Error("Kết quả AI thiếu title, summary hoặc citation hợp lệ.");
    error.status = 502;
    throw error;
  }
  const sourceSlide = validSlides.has(Number(result.source_slide))
    ? Number(result.source_slide)
    : citations[0];
  return {
    title: String(result.title).trim(),
    summary: String(result.summary).trim(),
    citations,
    confidence: clampNumber(result.confidence, 0, 1, 0),
    sourceSlide,
    sourceExcerpt: String(result.source_excerpt || "").trim(),
    llm: {
      provider: completion.provider,
      model: completion.model
    }
  };
}

const vietnameseStopWords = new Set([
  "ai", "bao", "bạn", "các", "cái", "cho", "có", "của", "đang", "được",
  "gì", "hãy", "hay", "học", "khi", "không", "là", "làm", "mình", "một",
  "nào", "những", "này", "nội", "ra", "sao", "sinh", "tài", "thế", "theo",
  "thì", "tôi", "trong", "trả", "từ", "và", "về", "với"
]);

const searchCache = new Map();
const chatCache = new Map();
const searchCacheTtlMs = Math.max(
  10_000,
  Number(process.env.SEARCH_CACHE_TTL_MS || 5 * 60_000)
);
const chatCacheTtlMs = Math.max(
  10_000,
  Number(process.env.CHAT_CACHE_TTL_MS || 10 * 60_000)
);
const maxCacheEntries = Math.max(
  20,
  Number(process.env.SEARCH_CACHE_MAX_ENTRIES || 300)
);

function normalizeCacheKey(value) {
  return String(value).trim().toLocaleLowerCase("vi").replace(/\s+/g, " ");
}

function cleanChatAnswer(value) {
  return String(value || "")
    .replace(/\\?\*\\?\*/g, "")
    .trim();
}

function getCached(cache, key, ttlMs) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > ttlMs) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function setCached(cache, key, value) {
  cache.set(key, { value, createdAt: Date.now() });
  while (cache.size > maxCacheEntries) {
    cache.delete(cache.keys().next().value);
  }
}

function invalidateKnowledgeCaches() {
  searchCache.clear();
  chatCache.clear();
}

function extractSearchTerms(question) {
  return [...new Set(
    String(question)
      .toLocaleLowerCase("vi")
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter((term) => term.length >= 2 && !vietnameseStopWords.has(term)) || []
  )].slice(0, 12);
}

function isDifficultQuestion(question) {
  return (
    question.length > 120 ||
    /(so sánh|phân tích|tại sao|khi nào|đánh giá|đề xuất|suy luận|liên hệ|ví dụ|ứng dụng)/i
      .test(question)
  );
}

function isDocumentSummaryQuestion(question) {
  const normalized = normalizeCacheKey(question);
  const asksForSummary =
    /(tóm tắt|tổng quan|ý chính|điểm chính|trọng tâm|khái quát)/i.test(
      normalized
    );
  const refersToWholeDocument =
    /(toàn bộ|cả bài|bài giảng|tài liệu|bài học|nội dung bài|slide bài|buổi)/i.test(
      normalized
    );
  const refersToOneSlide =
    /(?:slide|trang)\s*(?:số\s*)?\d+/i.test(normalized) ||
    /(?:slide|trang)\s+(?:này|hiện tại|đang xem)/i.test(normalized);
  return asksForSummary && refersToWholeDocument && !refersToOneSlide;
}

async function getApprovedDocumentSummary(documentId) {
  const result = await pool.query(
    `select
       cd.title,
       cd.summary,
       cd.citations,
       cd.confidence,
       cd.reviewed_by,
       d.file_name
     from public.content_drafts cd
     join public.documents d on d.id = cd.document_id
     where cd.document_id = $1
       and cd.status = 'approved'
       and d.status = 'published'
     order by cd.version desc
     limit 1`,
    [documentId]
  );
  return result.rows[0] || null;
}

function detectLessonReference(question) {
  const normalized = normalizeCacheKey(question);
  const explicitLesson = normalized.match(
    /(?:buổi(?:\s+học)?|bài(?:\s+học)?)\s*(?:số\s*)?(\d{1,3})/i
  );
  if (explicitLesson) {
    return { type: "specific", lessonOrder: Number(explicitLesson[1]) };
  }
  if (
    /(?:buổi|bài(?:\s+học)?|bài giảng)\s+(?:học\s+)?(?:trước|trước đó)/i
      .test(normalized)
  ) {
    return { type: "previous", offset: -1 };
  }
  if (
    /(?:buổi|bài(?:\s+học)?|bài giảng)\s+(?:học\s+)?(?:sau|tiếp theo|kế tiếp)/i
      .test(normalized)
  ) {
    return { type: "next", offset: 1 };
  }
  return null;
}

async function resolveLessonReference(currentDocumentId, question) {
  const reference = detectLessonReference(question);
  if (!reference) return null;

  const currentResult = await pool.query(
    `select
       id,
       file_name,
       coalesce(course_id, 'default-course') as course_id,
       lesson_order,
       coalesce(lesson_title, file_name) as lesson_title
     from public.documents
     where id = $1
       and status = 'published'`,
    [currentDocumentId]
  );
  if (!currentResult.rowCount) return { reference, current: null, target: null };

  const current = currentResult.rows[0];
  const targetOrder = reference.type === "specific"
    ? reference.lessonOrder
    : Number(current.lesson_order || 0) + reference.offset;
  if (!Number.isInteger(targetOrder) || targetOrder < 1) {
    return { reference, current, target: null, targetOrder };
  }

  const targetResult = await pool.query(
    `select
       id,
       file_name,
       coalesce(course_id, 'default-course') as course_id,
       lesson_order,
       coalesce(lesson_title, file_name) as lesson_title,
       page_count
     from public.documents
     where coalesce(course_id, 'default-course') = $1
       and lesson_order = $2
       and status = 'published'
     order by updated_at desc
     limit 1`,
    [current.course_id, targetOrder]
  );

  return {
    reference,
    current,
    target: targetResult.rows[0] || null,
    targetOrder
  };
}

function isQuizQuestion(question) {
  return /(quiz|trắc nghiệm|câu hỏi kiểm tra|kiểm tra kiến thức|bài kiểm tra)/i
    .test(normalizeCacheKey(question));
}

function isLessonOverviewQuestion(question) {
  return /(học gì|nói về gì|có gì|nội dung|chuẩn bị|định hướng|tổng quan|tóm tắt|ý chính|trọng tâm)/i
    .test(normalizeCacheKey(question));
}

function getQuizConfig(question) {
  const normalized = normalizeCacheKey(question);
  const vietnameseCounts = {
    một: 1,
    hai: 2,
    ba: 3,
    bốn: 4,
    năm: 5,
    sáu: 6,
    bảy: 7,
    tám: 8,
    chín: 9,
    mười: 10
  };
  const wordCount = normalized.match(
    /(một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)\s+câu/i
  )?.[1];
  const requestedCount = Number(
    normalized.match(/(\d{1,2})\s*câu/)?.[1] ||
    normalized.match(/(?:quiz|trắc nghiệm)\s*(\d{1,2})/)?.[1] ||
    vietnameseCounts[wordCount] ||
    5
  );
  const difficulty = /(khó|nâng cao|thử thách)/i.test(normalized)
    ? "hard"
    : /(dễ|cơ bản)/i.test(normalized)
      ? "easy"
      : "medium";
  const topicMatch = normalized.match(
    /(?:về|chủ đề|phần)\s+(.+?)(?:\s+(?:trong|của)\s+(?:bài|buổi|tài liệu)|$)/i
  );
  return {
    count: Math.trunc(clampNumber(requestedCount, 1, 10, 5)),
    difficulty,
    topic: topicMatch?.[1]?.trim() || null
  };
}

async function getRepresentativeKnowledgeChunks(documentId, limit = 12) {
  const result = await pool.query(
    `with bucketed as (
       select
         kc.id,
         kc.document_id,
         kc.title,
         kc.content,
         kc.citation,
         kc.approved_by,
         kc.created_at,
         kc.chunk_index,
         d.file_name,
         ntile($2::int) over (order by kc.chunk_index) as bucket
       from public.knowledge_chunks kc
       join public.documents d on d.id = kc.document_id
       where kc.document_id = $1
         and d.status = 'published'
     )
     select distinct on (bucket)
       id,
       document_id,
       title,
       content,
       citation,
       approved_by,
       created_at,
       file_name,
       1::int as lexical_matches
     from bucketed
     order by bucket, chunk_index`,
    [documentId, limit]
  );
  result.rows.searchMeta = {
    cacheHit: false,
    strategy: "representative-approved-slides"
  };
  return result.rows;
}

function extractRequestedSlideNumbers(question, currentSlide = null) {
  const normalized = String(question || "").toLocaleLowerCase("vi");
  const pages = new Set();
  const rangePattern =
    /(?:slide|trang)\s*(?:số\s*)?(\d{1,4})\s*(?:-|–|—|đến|tới)\s*(\d{1,4})/giu;
  for (const match of normalized.matchAll(rangePattern)) {
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (start < 1 || end < start || end - start > 9) continue;
    for (let page = start; page <= end; page += 1) pages.add(page);
  }

  const pagePattern = /(?:slide|trang)\s*(?:số\s*)?(\d{1,4})/giu;
  for (const match of normalized.matchAll(pagePattern)) {
    const page = Number(match[1]);
    if (page > 0) pages.add(page);
  }

  if (
    !pages.size &&
    Number(currentSlide) > 0 &&
    /(?:slide|trang)\s+(?:này|hiện tại|đang xem)/iu.test(normalized)
  ) {
    pages.add(Number(currentSlide));
  }
  return [...pages].slice(0, 10);
}

async function getApprovedSlideChunks(documentId, pageNumbers) {
  if (!pageNumbers.length) return [];
  const result = await pool.query(
    `select
       kc.id,
       kc.document_id,
       kc.title,
       kc.content,
       kc.citation,
       kc.approved_by,
       kc.created_at,
       d.file_name,
       1::int as lexical_matches
     from public.knowledge_chunks kc
     join public.documents d on d.id = kc.document_id
     where kc.document_id = $1
       and d.status = 'published'
       and exists (
         select 1
         from jsonb_array_elements_text(
           coalesce(kc.citation->'items', '[]'::jsonb)
         ) cited_page(value)
         where cited_page.value::int = any($2::int[])
       )
     order by kc.chunk_index
     limit 50`,
    [documentId, pageNumbers]
  );

  if (result.rowCount) {
    result.rows.searchMeta = {
      cacheHit: false,
      strategy: "explicit-approved-slide",
      requestedSlides: pageNumbers
    };
    return result.rows;
  }

  const rawResult = await pool.query(
    `select
       rdc.id,
       rdc.document_id,
       concat('Slide ', rdc.page_number) as title,
       rdc.markdown as content,
       jsonb_build_object(
         'items', jsonb_build_array(rdc.page_number),
         'pageStart', rdc.page_number,
         'pageEnd', rdc.page_number,
         'parser', rdc.parser_name
       ) as citation,
       null::text as approved_by,
       rdc.created_at,
       d.file_name,
       1::int as lexical_matches
     from public.raw_document_chunks rdc
     join public.documents d on d.id = rdc.document_id
     where rdc.document_id = $1
       and d.status = 'published'
       and rdc.page_number = any($2::int[])
     order by rdc.page_number, rdc.chunk_index
     limit 50`,
    [documentId, pageNumbers]
  );
  rawResult.rows.searchMeta = {
    cacheHit: false,
    strategy: "explicit-raw-slide-fallback",
    requestedSlides: pageNumbers
  };
  return rawResult.rows;
}

async function searchApprovedKnowledge(question, limit = 5, documentId = null) {
  const started = performance.now();
  const cacheKey =
    `${documentId || "all-documents"}:${limit}:${normalizeCacheKey(question)}`;
  const cached = getCached(searchCache, cacheKey, searchCacheTtlMs);
  if (cached) {
    const rows = cached.rows.map((row) => ({ ...row }));
    rows.searchMeta = {
      cacheHit: true,
      strategy: cached.strategy,
      retrievalMs: Math.round((performance.now() - started) * 100) / 100
    };
    return rows;
  }

  const terms = extractSearchTerms(question);
  if (/(là gì|khái niệm|định nghĩa)/i.test(question)) {
    terms.push("khái niệm", "định nghĩa", "chức năng");
  }
  if (/(lịch sử|quá trình phát triển)/i.test(question)) {
    terms.push("lịch sử", "phát triển", "thế hệ");
  }
  if (/(chức năng|vai trò|nhiệm vụ)/i.test(question)) {
    terms.push("chức năng", "vai trò", "nhiệm vụ");
  }
  const uniqueTerms = [...new Set(terms)].slice(0, 16);
  const summaryIntent =
    /(tóm tắt|tổng quan|ý chính|trọng tâm|toàn bộ tài liệu)/i.test(question);

  if (!uniqueTerms.length || summaryIntent) {
    const latest = await pool.query(
      `select
         kc.id,
         kc.document_id,
         kc.title,
         kc.content,
         kc.citation,
         kc.approved_by,
         kc.created_at,
         d.file_name,
         1::int as lexical_matches
       from public.knowledge_chunks kc
       join public.documents d on d.id = kc.document_id
       where d.status = 'published'
         and ($2::uuid is null or kc.document_id = $2)
       order by kc.created_at desc
       limit $1`,
      [limit, documentId]
    );
    setCached(searchCache, cacheKey, {
      rows: latest.rows,
      strategy: "recent-approved"
    });
    latest.rows.searchMeta = {
      cacheHit: false,
      strategy: "recent-approved",
      retrievalMs: Math.round((performance.now() - started) * 100) / 100
    };
    return latest.rows;
  }

  const ftsTerms = [...new Set(
    uniqueTerms.flatMap((term) => term.match(/[\p{L}\p{N}]+/gu) || [])
  )].slice(0, 24);
  const ftsQuery = ftsTerms.map((term) => `${term}:*`).join(" | ");
  const candidateLimit = Math.min(200, Math.max(80, limit * 6));

  let result;
  let strategy = "gin+lexical-rerank";
  try {
    result = await pool.query(
      `with query as (
       select to_tsquery('simple', $3) as value
     ),
     terms as (
       select unnest($1::text[]) as term
     ),
     candidates as materialized (
       select
         kc.id,
         kc.document_id,
         kc.title,
         kc.content,
         kc.citation,
         kc.approved_by,
         kc.created_at,
         d.file_name,
         ts_rank_cd(kc.search_vector, query.value) as fts_rank
       from public.knowledge_chunks kc
       join public.documents d on d.id = kc.document_id
       cross join query
       where d.status = 'published'
         and ($5::uuid is null or kc.document_id = $5)
         and kc.search_vector @@ query.value
       order by fts_rank desc
       limit $4
     )
     select
       candidates.*,
       score.lexical_matches
     from candidates
     cross join lateral (
       select coalesce(
         sum(
           least(
             3,
             (
               length(lower(candidates.title || ' ' || candidates.content)) -
               length(replace(
                 lower(candidates.title || ' ' || candidates.content),
                 terms.term,
                 ''
               ))
             ) / greatest(length(terms.term), 1)
           )
         ),
         0
       )::int as lexical_matches
       from terms
     ) score
     where score.lexical_matches > 0
     order by score.lexical_matches desc, candidates.fts_rank desc,
              candidates.created_at desc
     limit $2`,
      [uniqueTerms, limit, ftsQuery, candidateLimit, documentId]
    );
  } catch (error) {
    console.warn("GIN retrieval failed, using lexical fallback:", error.message);
    result = { rows: [], rowCount: 0 };
    strategy = "lexical-fallback-after-gin-error";
  }

  if (!result.rowCount) {
    result = await pool.query(
      `with terms as (
         select unnest($1::text[]) as term
       )
       select
         kc.id,
         kc.document_id,
         kc.title,
         kc.content,
         kc.citation,
         kc.approved_by,
         kc.created_at,
         d.file_name,
         0::real as fts_rank,
         sum(
           least(
             3,
             (
               length(lower(kc.title || ' ' || kc.content)) -
               length(replace(lower(kc.title || ' ' || kc.content), terms.term, ''))
             ) / greatest(length(terms.term), 1)
           )
         )::int as lexical_matches
       from public.knowledge_chunks kc
       join public.documents d on d.id = kc.document_id
       cross join terms
       where d.status = 'published'
         and ($3::uuid is null or kc.document_id = $3)
       group by kc.id, d.file_name
       having sum(
         (
           length(lower(kc.title || ' ' || kc.content)) -
           length(replace(lower(kc.title || ' ' || kc.content), terms.term, ''))
         ) / greatest(length(terms.term), 1)
       ) > 0
       order by lexical_matches desc, kc.created_at desc
       limit $2`,
      [uniqueTerms, limit, documentId]
    );
    if (strategy === "gin+lexical-rerank") {
      strategy = "lexical-fallback";
    }
  }

  setCached(searchCache, cacheKey, { rows: result.rows, strategy });
  result.rows.searchMeta = {
    cacheHit: false,
    strategy,
    retrievalMs: Math.round((performance.now() - started) * 100) / 100
  };
  return result.rows;
}

async function synthesizeGroundedAnswer(question, chunks, learningContext = {}) {
  const sources = chunks.map((chunk, index) => {
    const citation = chunk.citation || {};
    const pages = Array.isArray(citation.items) ? citation.items.join(", ") : "";
    return [
      `[SOURCE ${index + 1}]`,
      `Tài liệu: ${chunk.file_name}`,
      `Tiêu đề: ${chunk.title}`,
      pages ? `Trang/slide: ${pages}` : "",
      `Nội dung đã duyệt: ${chunk.content}`
    ].filter(Boolean).join("\n");
  }).join("\n\n");

  const documentName =
    String(learningContext.documentName || chunks[0]?.file_name || "").trim();
  const currentSlide = Number(learningContext.currentSlide || 0);
  const prompt = `Bạn là chatbot học tập. Học viên đang học đúng một bộ slide.

LEARNING CONTEXT:
- Tài liệu đang mở: ${documentName || "Không xác định"}
${currentSlide > 0 ? `- Slide đang hiển thị trên màn hình: ${currentSlide}` : ""}

Trước khi viết câu trả lời, hãy tự xác định:
1. Đây là bộ slide/bài giảng nào dựa trên tên tài liệu và APPROVED SOURCES.
2. Những slide/trang nguồn nào thực sự liên quan đến câu hỏi.
3. Chỉ sau khi xác định đúng ngữ cảnh mới tổng hợp câu trả lời.

Chỉ trả lời dựa trên APPROVED SOURCES của tài liệu đang mở bên dưới.
Không dùng kiến thức ngoài nguồn. Nếu nguồn chưa đủ, hãy nói rõ phần nào chưa đủ.
Không lấy hoặc suy diễn nội dung từ một bài giảng khác.
Slide đang hiển thị chỉ là ngữ cảnh hỗ trợ; vẫn tìm đúng slide nguồn trong toàn bộ tài liệu.
Trong câu trả lời, không nhắc các mã kỹ thuật như "SOURCE 1"; hãy gọi tên tài liệu hoặc chủ đề.
Chỉ dùng văn bản thuần. Tuyệt đối không dùng Markdown để nhấn mạnh và không được tạo ký tự **.
Phải trả lời trực tiếp đúng trọng tâm câu hỏi, không chép lại phần tổng quan của cả bài:
- Câu hỏi "là gì/khái niệm": nêu định nghĩa và chức năng liên quan trong 2-5 câu.
- Câu hỏi "lịch sử": chỉ trình bày quá trình phát triển theo thứ tự thời gian.
- Câu hỏi so sánh: chỉ ra các tiêu chí và điểm khác nhau.
- Chỉ tóm tắt toàn bài khi người học yêu cầu tóm tắt.
Trả về đúng một JSON object:
{
  "answer": "câu trả lời tiếng Việt rõ ràng, có thể dùng xuống dòng",
  "used_sources": [các số SOURCE thực sự đã dùng],
  "confidence": số từ 0 đến 1
}

QUESTION:
${question}

APPROVED SOURCES:
${sources.slice(0, 80_000)}`;
  const completion = await callLlmJson(prompt, {
    timeoutMs: 120_000,
    validate: (result) => Boolean(String(result?.answer || "").trim())
  });
  const result = completion.data;
  const usedSources = [...new Set(
    (Array.isArray(result.used_sources) ? result.used_sources : [])
      .map(Number)
      .filter((number) => Number.isInteger(number) && number >= 1 && number <= chunks.length)
  )];
  if (!String(result.answer || "").trim()) {
    const error = new Error("LLM không trả về nội dung trả lời.");
    error.status = 502;
    throw error;
  }
  return {
    answer: cleanChatAnswer(result.answer),
    usedSources: usedSources.length ? usedSources : [1],
    confidence: clampNumber(result.confidence, 0, 1, 0),
    llm: {
      provider: completion.provider,
      model: completion.model
    }
  };
}

async function synthesizeStructuredQuiz(chunks, config, learningContext = {}) {
  const sources = chunks.map((chunk, index) => {
    const pages = Array.isArray(chunk.citation?.items)
      ? chunk.citation.items.join(", ")
      : "";
    return [
      `[SOURCE ${index + 1}]`,
      `Tài liệu: ${chunk.file_name}`,
      pages ? `Slide: ${pages}` : "",
      `Tiêu đề: ${chunk.title}`,
      `Nội dung: ${chunk.content}`
    ].filter(Boolean).join("\n");
  }).join("\n\n");
  const difficultyLabel = {
    easy: "dễ",
    medium: "trung bình",
    hard: "khó"
  }[config.difficulty] || "trung bình";

  const prompt = `Bạn là hệ thống tạo quiz học tập có căn cứ nguồn.
Tài liệu: ${learningContext.documentName || chunks[0]?.file_name || "Không xác định"}
Số câu: ${config.count}
Độ khó: ${difficultyLabel}
${config.topic ? `Chủ đề người học yêu cầu: ${config.topic}` : "Phạm vi: toàn bộ bài giảng"}

Chỉ dùng APPROVED SOURCES bên dưới. Không dùng kiến thức bên ngoài.
Mỗi câu phải có đúng 4 lựa chọn, đúng 1 đáp án và giải thích ngắn gọn.
source_slides phải chứa số slide thực sự hỗ trợ đáp án.
Không dùng Markdown, không dùng ký tự **.
Không tạo câu hỏi mẹo hoặc câu hỏi mà nguồn không đủ để xác định đáp án.

Trả về đúng một JSON object:
{
  "title": "tên quiz ngắn gọn",
  "questions": [
    {
      "question": "nội dung câu hỏi",
      "options": ["lựa chọn A", "lựa chọn B", "lựa chọn C", "lựa chọn D"],
      "correct_option_index": 0,
      "explanation": "giải thích vì sao đáp án đúng",
      "source_slides": [1]
    }
  ]
}

APPROVED SOURCES:
${sources.slice(0, 80_000)}`;
  const completion = await callLlmJson(prompt, {
    timeoutMs: 120_000,
    validate: (result) =>
      Array.isArray(result?.questions) && result.questions.length > 0
  });

  const questions = completion.data.questions
    .slice(0, config.count)
    .map((item, index) => {
      const options = Array.isArray(item?.options)
        ? item.options.slice(0, 4).map(cleanChatAnswer)
        : [];
      const correctOptionIndex = Number(
        item?.correct_option_index ?? item?.correctOptionIndex
      );
      if (
        !cleanChatAnswer(item?.question) ||
        options.length !== 4 ||
        options.some((option) => !option) ||
        !Number.isInteger(correctOptionIndex) ||
        correctOptionIndex < 0 ||
        correctOptionIndex > 3
      ) {
        return null;
      }
      const sourceSlides = Array.isArray(item?.source_slides)
        ? [...new Set(
            item.source_slides
              .map(Number)
              .filter((page) => Number.isInteger(page) && page > 0)
          )]
        : [];
      return {
        id: index + 1,
        question: cleanChatAnswer(item.question),
        options,
        correctOptionIndex,
        explanation: cleanChatAnswer(item.explanation),
        sourceSlides
      };
    })
    .filter(Boolean);

  if (!questions.length) {
    const error = new Error("LLM không tạo được câu hỏi quiz hợp lệ.");
    error.status = 502;
    throw error;
  }

  return {
    quiz: {
      title: cleanChatAnswer(completion.data.title) || "Quiz bài giảng",
      difficulty: config.difficulty,
      questions
    },
    llm: {
      provider: completion.provider,
      model: completion.model
    }
  };
}

app.get("/api/health", asyncRoute(async (_request, response) => {
  const result = await pool.query("select now() as database_time");
  let parser = { ok: false, url: parserServiceUrl };
  try {
    const parserResponse = await fetch(`${parserServiceUrl}/health`, {
      signal: AbortSignal.timeout(2_000)
    });
    const parserPayload = await parserResponse.json();
    parser = { ...parserPayload, url: parserServiceUrl };
  } catch {
    // Database health remains available even if the parser worker is offline.
  }
  response.json({
    ok: true,
    databaseTime: result.rows[0].database_time,
    parser,
    storage: {
      configured: Boolean(supabaseStorage),
      bucket: supabaseStorageBucket
    },
    llm: {
      primary: {
        provider: "openrouter",
        model: openRouterModel,
        configured: Boolean(openRouterApiKey)
      },
      backup: {
        provider: "gemini",
        model: geminiModel,
        configured: Boolean(geminiApiKey)
      }
    }
  });
}));

app.post(
  "/api/process",
  limitIngestion,
  upload.single("slideFile"),
  asyncRoute(async (request, response) => {
  if (!request.file) {
    const error = new Error("Chưa có file slide.");
    error.status = 400;
    throw error;
  }
  if (path.extname(request.file.originalname || "").toLowerCase() !== ".pdf") {
    const error = new Error("Hiện tại hệ thống chỉ nhận file PDF.");
    error.status = 415;
    throw error;
  }
  const lessonMetadata = inferLessonMetadata(
    request.file.originalname,
    request.body
  );
  const fileHash = crypto.createHash("sha256").update(request.file.buffer).digest("hex");
  const existing = await pool.query(
    `select
       d.id as existing_document_id,
       d.file_name,
       d.page_count,
       d.parser_name,
       d.parser_version,
       d.storage_bucket,
       d.storage_path,
       d.original_file_available,
       cd.id as existing_draft_id,
       cd.version,
       cd.title,
       cd.summary,
       cd.citations,
       cd.confidence,
       cd.source_page_start,
       (
         select count(*)::int
         from public.raw_document_chunks rdc
         where rdc.document_id = d.id
       ) as raw_chunk_count
     from public.documents d
     left join lateral (
       select * from public.content_drafts
       where document_id = d.id
       order by version desc limit 1
     ) cd on true
     where d.file_hash = $1`,
    [fileHash]
  );
  const existingRow = existing.rows[0] || null;
  if (
    existingRow &&
    existingRow.raw_chunk_count > 0 &&
    existingRow.existing_draft_id
  ) {
    const row = existing.rows[0];
    let storage = row.original_file_available
      ? { bucket: row.storage_bucket, path: row.storage_path }
      : null;
    if (!storage?.path) {
      storage = await uploadOriginalPdf(
        row.existing_document_id,
        fileHash,
        request.file
      );
    }
    return response.json({
      documentId: row.existing_document_id,
      draftId: row.existing_draft_id,
      fileName: row.file_name,
      pageCount: row.page_count,
      deduplicated: true,
      parser: {
        name: row.parser_name || "unknown",
        version: row.parser_version || "unknown"
      },
      storage: {
        available: true,
        bucket: storage.bucket,
        path: storage.path
      },
      draft: {
        title: row.title,
        summary: row.summary,
        citations: row.citations,
        confidence: Number(row.confidence),
        version: row.version,
        sourceSlide: row.source_page_start,
        sourceExcerpt: ""
      }
    });
  }

  const extraction = await extractSlides(request.file);
  const slides = extraction.slides;
  const ai = await understandSlides(slides);
  const rawChunks = extraction.rawChunks
    .map((chunk) => {
      const markdown = String(chunk.markdown || "").trim();
      if (!markdown) return null;
      return {
        page_number: Number(chunk.pageNumber),
        chunk_index: Number(chunk.chunkIndex || 0),
        markdown,
        char_count: Number(chunk.charCount || markdown.length),
        metadata: chunk.metadata || {},
        parser_name: String(extraction.parser?.name || "unknown")
      };
    })
    .filter(Boolean);
  if (!rawChunks.length) {
    const error = new Error("Tài liệu không có raw chunk hợp lệ để lưu.");
    error.status = 422;
    throw error;
  }
  let document;
  let draftRow;
  const client = await pool.connect();
  try {
    await client.query("begin");
    let nextVersion = 1;
    if (existingRow) {
      const documentResult = await client.query(
        `update public.documents
         set file_name = $2,
             mime_type = $3,
             file_size_bytes = $4,
             page_count = $5,
             status = 'pending_review',
             parser_name = $6,
             parser_version = $7,
             course_id = coalesce($8, course_id),
             lesson_order = coalesce($9, lesson_order),
             lesson_title = coalesce($10, lesson_title),
             parse_error = null,
             parsed_at = now()
         where id = $1
         returning *`,
        [
          existingRow.existing_document_id,
          request.file.originalname,
          request.file.mimetype,
          request.file.size,
          Number(extraction.stats?.pageCount || slides.length),
          String(extraction.parser?.name || "unknown"),
          String(extraction.parser?.version || "unknown"),
          lessonMetadata.courseId,
          lessonMetadata.lessonOrder,
          lessonMetadata.lessonTitle
        ]
      );
      document = documentResult.rows[0];
      const versionResult = await client.query(
        `select coalesce(max(version), 0) + 1 as next_version
         from public.content_drafts
         where document_id = $1`,
        [document.id]
      );
      nextVersion = Number(versionResult.rows[0].next_version);
    } else {
      const documentResult = await client.query(
        `insert into public.documents
          (file_name, file_hash, mime_type, file_size_bytes, page_count, status,
           uploaded_by, parser_name, parser_version, parsed_at,
           course_id, lesson_order, lesson_title)
         values (
           $1, $2, $3, $4, $5, 'pending_review', $6, $7, $8, now(),
           $9, $10, $11
         )
         returning *`,
        [
          request.file.originalname,
          fileHash,
          request.file.mimetype,
          request.file.size,
          Number(extraction.stats?.pageCount || slides.length),
          String(request.body.uploadedBy || "demo-teacher").slice(0, 200),
          String(extraction.parser?.name || "unknown"),
          String(extraction.parser?.version || "unknown"),
          lessonMetadata.courseId,
          lessonMetadata.lessonOrder,
          lessonMetadata.lessonTitle
        ]
      );
      document = documentResult.rows[0];
    }
    await client.query(
      "delete from public.raw_document_chunks where document_id = $1",
      [document.id]
    );
    await client.query(
      `insert into public.raw_document_chunks
        (document_id, page_number, chunk_index, markdown, char_count,
         metadata, parser_name)
       select
         $1,
         chunk.page_number,
         chunk.chunk_index,
         chunk.markdown,
         chunk.char_count,
         chunk.metadata,
         chunk.parser_name
       from jsonb_to_recordset($2::jsonb) as chunk(
         page_number integer,
         chunk_index integer,
         markdown text,
         char_count integer,
         metadata jsonb,
         parser_name text
       )`,
      [document.id, JSON.stringify(rawChunks)]
    );
    const draftResult = await client.query(
      `insert into public.content_drafts
        (document_id, version, title, summary, citations, source_page_start,
         source_page_end, confidence, status)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 'pending_review')
       returning *`,
      [
        document.id,
        nextVersion,
        ai.title,
        ai.summary,
        JSON.stringify(ai.citations),
        Math.min(...ai.citations),
        Math.max(...ai.citations),
        ai.confidence
      ]
    );
    await client.query("commit");
    draftRow = draftResult.rows[0];
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }

  const storage = await uploadOriginalPdf(
    document.id,
    fileHash,
    request.file
  );
  response.status(201).json({
    documentId: document.id,
    draftId: draftRow.id,
    fileName: document.file_name,
    pageCount: document.page_count,
    deduplicated: false,
    storage: {
      available: true,
      bucket: storage.bucket,
      path: storage.path
    },
    draft: {
      ...ai,
      version: draftRow.version
    },
    parser: extraction.parser,
    parseStats: extraction.stats
  });
}));

app.post("/api/documents", asyncRoute(async (request, response) => {
  const fileName = requireText(request.body.fileName, "fileName", 500);
  const fileSize = clampNumber(request.body.fileSize, 0, 100 * 1024 * 1024, 0);
  const pageCount = clampNumber(request.body.pageCount, 0, 10_000, 0);
  const uploadedBy = String(request.body.uploadedBy || "demo-teacher").slice(0, 200);

  const result = await pool.query(
    `insert into public.documents
      (file_name, file_size_bytes, page_count, status, uploaded_by)
     values ($1, $2, $3, 'processing', $4)
     returning *`,
    [fileName, fileSize, pageCount, uploadedBy]
  );

  response.status(201).json({ document: result.rows[0] });
}));

app.post("/api/documents/:documentId/drafts", asyncRoute(async (request, response) => {
  const documentId = requireUuid(request.params.documentId, "documentId");
  const title = requireText(request.body.title, "title", 500);
  const summary = requireText(request.body.summary, "summary");
  const citations = Array.isArray(request.body.citations) ? request.body.citations : [];
  const confidence = clampNumber(request.body.confidence, 0, 1, null);
  const sourcePageStart = clampNumber(request.body.sourcePageStart, 0, 10_000, null);
  const sourcePageEnd = clampNumber(request.body.sourcePageEnd, 0, 10_000, null);

  const client = await pool.connect();
  try {
    await client.query("begin");
    const documentLock = await client.query(
      "select id from public.documents where id = $1 for update",
      [documentId]
    );
    if (!documentLock.rowCount) {
      const error = new Error("Không tìm thấy tài liệu.");
      error.status = 404;
      throw error;
    }
    const versionResult = await client.query(
      `select coalesce(max(version), 0) + 1 as next_version
       from public.content_drafts
       where document_id = $1`,
      [documentId]
    );
    const version = Number(versionResult.rows[0].next_version);

    const draftResult = await client.query(
      `insert into public.content_drafts
        (document_id, version, title, summary, citations,
         source_page_start, source_page_end, confidence, status)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 'pending_review')
       returning *`,
      [
        documentId,
        version,
        title,
        summary,
        JSON.stringify(citations),
        sourcePageStart,
        sourcePageEnd,
        confidence
      ]
    );

    await client.query(
      "update public.documents set status = 'pending_review' where id = $1",
      [documentId]
    );
    await client.query("commit");
    response.status(201).json({ draft: draftResult.rows[0] });
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
  })
);

app.post("/api/documents/:documentId/regenerate", asyncRoute(async (request, response) => {
  const documentId = requireUuid(request.params.documentId, "documentId");
  const sourceResult = await pool.query(
    `select
       d.file_name,
       d.page_count,
       rdc.page_number,
       rdc.chunk_index,
       rdc.markdown
     from public.documents d
     left join public.raw_document_chunks rdc on rdc.document_id = d.id
     where d.id = $1
     order by rdc.page_number, rdc.chunk_index`,
    [documentId]
  );

  if (!sourceResult.rowCount) {
    const error = new Error("Không tìm thấy tài liệu.");
    error.status = 404;
    throw error;
  }

  const document = sourceResult.rows[0];
  const pages = new Map();
  for (const row of sourceResult.rows) {
    const pageNumber = Number(row.page_number);
    const markdown = String(row.markdown || "").trim();
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || !markdown) continue;
    const contents = pages.get(pageNumber) || [];
    contents.push(markdown);
    pages.set(pageNumber, contents);
  }
  const slides = [...pages.entries()]
    .sort(([first], [second]) => first - second)
    .map(([slideNumber, contents]) => ({
      slideNumber,
      content: contents.join("\n\n")
    }));

  if (!slides.length) {
    const error = new Error(
      "Tài liệu chưa có nội dung đã parse. Hãy upload và xử lý lại PDF trước."
    );
    error.status = 422;
    throw error;
  }

  const ai = await understandSlides(slides);
  const client = await pool.connect();
  try {
    await client.query("begin");
    const documentLock = await client.query(
      "select id from public.documents where id = $1 for update",
      [documentId]
    );
    if (!documentLock.rowCount) {
      const error = new Error("Không tìm thấy tài liệu.");
      error.status = 404;
      throw error;
    }
    const versionResult = await client.query(
      `select coalesce(max(version), 0) + 1 as next_version
       from public.content_drafts
       where document_id = $1`,
      [documentId]
    );
    const version = Number(versionResult.rows[0].next_version);
    const draftResult = await client.query(
      `insert into public.content_drafts
        (document_id, version, title, summary, citations, source_page_start,
         source_page_end, confidence, status)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 'pending_review')
       returning id, version`,
      [
        documentId,
        version,
        ai.title,
        ai.summary,
        JSON.stringify(ai.citations),
        Math.min(...ai.citations),
        Math.max(...ai.citations),
        ai.confidence
      ]
    );
    await client.query(
      "update public.documents set status = 'pending_review' where id = $1",
      [documentId]
    );
    await client.query("commit");

    response.status(201).json({
      documentId,
      draftId: draftResult.rows[0].id,
      fileName: document.file_name,
      pageCount: Number(document.page_count || slides.length),
      draft: {
        ...ai,
        version: draftResult.rows[0].version
      }
    });
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}));

app.put("/api/drafts/:draftId", asyncRoute(async (request, response) => {
  const draftId = requireUuid(request.params.draftId, "draftId");
  const title = requireText(request.body.title, "title", 500);
  const summary = requireText(request.body.summary, "summary");
  const citations = Array.isArray(request.body.citations) ? request.body.citations : [];
  const teacherNote = String(request.body.teacherNote || "").slice(0, 5_000);

  const result = await pool.query(
    `update public.content_drafts
     set title = $2,
         summary = $3,
         citations = $4::jsonb,
         teacher_note = $5
     where id = $1 and status = 'pending_review'
     returning *`,
    [draftId, title, summary, JSON.stringify(citations), teacherNote]
  );

  if (!result.rowCount) {
    return response.status(409).json({
      error: "Không tìm thấy bản nháp đang chờ duyệt hoặc bản nháp đã được phê duyệt."
    });
  }
  response.json({ draft: result.rows[0] });
}));

app.post("/api/drafts/:draftId/approve", asyncRoute(async (request, response) => {
  const draftId = requireUuid(request.params.draftId, "draftId");
  const reviewedBy = String(request.body.reviewedBy || "demo-teacher").slice(0, 200);
  const confirmations = request.body.confirmations || {};
  const allConfirmed =
    confirmations.sourceAccurate === true &&
    confirmations.noOutsideKnowledge === true &&
    confirmations.levelAppropriate === true;

  if (!allConfirmed) {
    return response.status(400).json({
      error: "Cần xác nhận đủ ba tiêu chí trước khi phê duyệt."
    });
  }

  const client = await pool.connect();
  try {
    await client.query("begin");
    const draftResult = await client.query(
      `select *
       from public.content_drafts
       where id = $1
       for update`,
      [draftId]
    );
    const draft = draftResult.rows[0];

    if (!draft) {
      const error = new Error("Không tìm thấy bản nháp.");
      error.status = 404;
      throw error;
    }
    if (draft.status !== "pending_review") {
      const error = new Error("Bản nháp này không còn ở trạng thái chờ duyệt.");
      error.status = 409;
      throw error;
    }

    await client.query(
      `update public.content_drafts
       set status = 'rejected'
       where document_id = $1 and id <> $2 and status = 'pending_review'`,
      [draft.document_id, draftId]
    );

    await client.query(
      `update public.content_drafts
       set status = 'rejected'
       where document_id = $1 and id <> $2 and status = 'approved'`,
      [draft.document_id, draftId]
    );

    await client.query(
      "delete from public.knowledge_chunks where document_id = $1",
      [draft.document_id]
    );

    const approvedResult = await client.query(
      `update public.content_drafts
       set status = 'approved', reviewed_by = $2, reviewed_at = now()
       where id = $1
       returning *`,
      [draftId, reviewedBy]
    );

    const chunkResult = await client.query(
      `with ordered_chunks as (
         select
           rdc.*,
           row_number() over (
             order by rdc.page_number, rdc.chunk_index
           ) - 1 as knowledge_chunk_index
         from public.raw_document_chunks rdc
         where rdc.document_id = $1
       )
       insert into public.knowledge_chunks
        (document_id, draft_id, chunk_index, title, content, citation, approved_by)
       select
         $1,
         $2,
         knowledge_chunk_index,
         $3,
         markdown,
         jsonb_build_object(
           'items', jsonb_build_array(page_number),
           'pageStart', page_number,
           'pageEnd', page_number,
           'originalChunkIndex', chunk_index,
           'parser', parser_name,
           'confidence', $4::numeric
         ),
         $5
       from ordered_chunks
       on conflict (draft_id, chunk_index)
       do update set
         title = excluded.title,
         content = excluded.content,
         citation = excluded.citation,
         approved_by = excluded.approved_by
       returning id`,
      [
        draft.document_id,
        draftId,
        draft.title,
        draft.confidence,
        reviewedBy
      ]
    );
    if (!chunkResult.rowCount) {
      const error = new Error(
        "Tài liệu chưa có nội dung đầy đủ đã parse nên không thể phát hành."
      );
      error.status = 422;
      throw error;
    }

    await client.query(
      "update public.documents set status = 'published' where id = $1",
      [draft.document_id]
    );
    await client.query("commit");
    invalidateKnowledgeCaches();

    response.json({
      draft: approvedResult.rows[0],
      knowledgeChunkCount: chunkResult.rowCount
    });
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}));

app.post("/api/knowledge/search", asyncRoute(async (request, response) => {
  const question = requireText(request.body.question, "question", 2_000);
  const limit = clampNumber(request.body.limit, 1, 10, 3);
  const documentId = request.body.documentId
    ? requireUuid(request.body.documentId, "documentId")
    : null;
  const requestedSlides = documentId
    ? extractRequestedSlideNumbers(question, request.body.currentSlide)
    : [];
  const results = requestedSlides.length
    ? await getApprovedSlideChunks(documentId, requestedSlides)
    : await searchApprovedKnowledge(question, limit, documentId);

  response.json({
    results,
    needsLlmSynthesis: isDifficultQuestion(question) && results.length > 0,
    grounded: results.length > 0,
    retrieval: results.searchMeta,
    requestedSlides
  });
}));

app.get("/api/student/documents", asyncRoute(async (_request, response) => {
  const result = await pool.query(
    `select
       d.id,
       d.file_name,
       d.page_count,
       d.parser_name,
       d.original_file_available,
       d.course_id,
       d.lesson_order,
       d.lesson_title,
       d.updated_at,
       coalesce(approved.title, d.file_name) as title
     from public.documents d
     left join lateral (
       select cd.title
       from public.content_drafts cd
       where cd.document_id = d.id
         and cd.status = 'approved'
       order by cd.version desc
       limit 1
     ) approved on true
     where d.status = 'published'
     order by
       d.course_id nulls last,
       d.lesson_order nulls last,
       d.updated_at desc
     limit 50`
  );

  response.json({
    documents: result.rows.map((document) => ({
      id: document.id,
      fileName: document.file_name,
      title: document.title,
      pageCount: Number(document.page_count || 0),
      parserName: document.parser_name,
      originalFileAvailable: Boolean(document.original_file_available),
      courseId: document.course_id,
      lessonOrder: document.lesson_order == null
        ? null
        : Number(document.lesson_order),
      lessonTitle: document.lesson_title,
      updatedAt: document.updated_at
    }))
  });
}));

app.get("/api/student/documents/:documentId/pdf-url", asyncRoute(async (request, response) => {
  const documentId = requireUuid(request.params.documentId, "documentId");
  const result = await pool.query(
    `select storage_bucket, storage_path
     from public.documents
     where id = $1
       and status = 'published'
       and original_file_available = true
       and storage_path is not null`,
    [documentId]
  );

  if (!result.rowCount) {
    return response.status(404).json({
      error: "Tài liệu này chưa có file PDF gốc trong Storage."
    });
  }

  const document = result.rows[0];
  const storage = requireSupabaseStorage();
  const { data, error: signedUrlError } = await storage.storage
    .from(document.storage_bucket || supabaseStorageBucket)
    .createSignedUrl(document.storage_path, 3600);

  if (signedUrlError || !data?.signedUrl) {
    const error = new Error(
      `Không thể tạo đường dẫn xem PDF: ${signedUrlError?.message || "không có URL"}`
    );
    error.status = 502;
    throw error;
  }

  response.setHeader("Cache-Control", "private, no-store");
  response.json({
    pdfUrl: data.signedUrl,
    expiresIn: 3600
  });
}));

app.get("/api/student/documents/:documentId/slides/:pageNumber", asyncRoute(async (request, response) => {
  const documentId = requireUuid(request.params.documentId, "documentId");
  const pageNumber = Math.trunc(
    clampNumber(request.params.pageNumber, 1, 100_000, 1)
  );
  const result = await pool.query(
    `select
       d.id,
       d.file_name,
       d.page_count,
       coalesce(approved.title, d.file_name) as title,
       coalesce(
         string_agg(rdc.markdown, E'\n\n' order by rdc.chunk_index),
         ''
       ) as markdown
     from public.documents d
     left join lateral (
       select cd.title
       from public.content_drafts cd
       where cd.document_id = d.id
         and cd.status = 'approved'
       order by cd.version desc
       limit 1
     ) approved on true
     left join public.raw_document_chunks rdc
       on rdc.document_id = d.id
      and rdc.page_number = $2
     where d.id = $1
       and d.status = 'published'
     group by d.id, approved.title`,
    [documentId, pageNumber]
  );

  if (!result.rowCount) {
    return response.status(404).json({
      error: "Không tìm thấy bài giảng đã được duyệt."
    });
  }

  const document = result.rows[0];
  const pageCount = Math.max(1, Number(document.page_count || 1));
  if (pageNumber > pageCount) {
    return response.status(404).json({
      error: `Bài giảng chỉ có ${pageCount} slide.`
    });
  }

  response.json({
    document: {
      id: document.id,
      fileName: document.file_name,
      title: document.title,
      pageCount
    },
    slide: {
      pageNumber,
      markdown: document.markdown,
      reconstructedFromParsedContent: true
    }
  });
}));

app.post("/api/chat", limitChat, asyncRoute(async (request, response) => {
  const requestStarted = performance.now();
  const question = requireText(request.body.question, "question", 2_000);
  const documentId = requireUuid(request.body.documentId, "documentId");
  const currentSlide = Math.trunc(
    clampNumber(request.body.currentSlide, 1, 100_000, 1)
  );
  const lessonNavigation = await resolveLessonReference(documentId, question);
  if (lessonNavigation && !lessonNavigation.target) {
    const directionLabel = lessonNavigation.reference.type === "previous"
      ? "buổi trước"
      : lessonNavigation.reference.type === "next"
        ? "buổi tiếp theo"
        : `buổi ${lessonNavigation.targetOrder}`;
    return response.json({
      answer:
        `Mình chưa tìm thấy ${directionLabel} đã được giảng viên phát hành ` +
        "trong khóa học này.",
      grounded: false,
      mode: "lesson-navigation-no-match",
      context: {
        documentId,
        currentSlide,
        navigation: lessonNavigation.reference.type,
        targetLessonOrder: lessonNavigation.targetOrder
      },
      sources: [],
      cache: { answerHit: false, searchHit: false },
      timing: {
        retrievalMs: 0,
        llmMs: 0,
        totalMs: Math.round((performance.now() - requestStarted) * 100) / 100
      }
    });
  }
  const retrievalDocumentId = lessonNavigation?.target?.id || documentId;
  const quizIntent = isQuizQuestion(question);
  const documentSummaryIntent =
    isDocumentSummaryQuestion(question) ||
    Boolean(lessonNavigation && isLessonOverviewQuestion(question));
  const chatCacheKey =
    `${retrievalDocumentId}:` +
    `${quizIntent ? "quiz" : documentSummaryIntent ? "document-summary" : currentSlide}:` +
    normalizeCacheKey(question);
  const cachedAnswer = getCached(chatCache, chatCacheKey, chatCacheTtlMs);
  if (cachedAnswer) {
    return response.json({
      ...cachedAnswer,
      answer: cleanChatAnswer(cachedAnswer.answer),
      cache: { answerHit: true, searchHit: true },
      timing: {
        retrievalMs: 0,
        llmMs: 0,
        totalMs: Math.round((performance.now() - requestStarted) * 100) / 100
      }
    });
  }

  if (quizIntent) {
    const quizStarted = performance.now();
    const quizConfig = getQuizConfig(question);
    const requestedQuizSlides = extractRequestedSlideNumbers(
      question,
      lessonNavigation ? null : currentSlide
    );
    let quizChunks;
    if (requestedQuizSlides.length) {
      quizChunks = await getApprovedSlideChunks(
        retrievalDocumentId,
        requestedQuizSlides
      );
    } else if (quizConfig.topic) {
      quizChunks = await searchApprovedKnowledge(
        quizConfig.topic,
        16,
        retrievalDocumentId
      );
    } else {
      quizChunks = await getRepresentativeKnowledgeChunks(
        retrievalDocumentId,
        14
      );
    }

    if (!quizChunks.length) {
      return response.json({
        answer: "Mình chưa có đủ nội dung đã duyệt để tạo quiz cho buổi học này.",
        grounded: false,
        mode: "quiz-no-source",
        quiz: null,
        sources: [],
        context: {
          selectedDocumentId: documentId,
          documentId: retrievalDocumentId,
          documentName: lessonNavigation?.target?.file_name || null,
          currentSlide,
          navigation: lessonNavigation?.reference?.type || null
        },
        cache: { answerHit: false, searchHit: false },
        timing: {
          retrievalMs:
            Math.round((performance.now() - quizStarted) * 100) / 100,
          llmMs: 0,
          totalMs:
            Math.round((performance.now() - requestStarted) * 100) / 100
        }
      });
    }

    const llmStarted = performance.now();
    try {
      const generated = await synthesizeStructuredQuiz(
        quizChunks,
        quizConfig,
        {
          documentName:
            lessonNavigation?.target?.file_name || quizChunks[0]?.file_name
        }
      );
      const sourcePages = [...new Set(
        generated.quiz.questions.flatMap((item) => item.sourceSlides)
      )].sort((a, b) => a - b);
      const payload = {
        answer:
          `Mình đã tạo ${generated.quiz.questions.length} câu quiz ` +
          "từ nội dung đã được giảng viên duyệt. Chọn một đáp án để kiểm tra nhé!",
        grounded: true,
        mode: "structured-quiz",
        quiz: generated.quiz,
        warning: null,
        llm: generated.llm,
        context: {
          selectedDocumentId: documentId,
          documentId: retrievalDocumentId,
          documentName:
            lessonNavigation?.target?.file_name || quizChunks[0]?.file_name,
          lessonOrder:
            lessonNavigation?.target?.lesson_order || null,
          currentSlide,
          navigation: lessonNavigation?.reference?.type || null
        },
        sources: [{
          documentId: retrievalDocumentId,
          fileName:
            lessonNavigation?.target?.file_name || quizChunks[0]?.file_name,
          title: generated.quiz.title,
          pages: sourcePages,
          approvedBy: quizChunks[0]?.approved_by || null
        }],
        retrieval: {
          strategy: requestedQuizSlides.length
            ? "explicit-approved-slide"
            : quizConfig.topic
              ? "topic-approved-slides"
              : "representative-approved-slides",
          requestedSlides: requestedQuizSlides
        },
        cache: { answerHit: false, searchHit: false },
        timing: {
          retrievalMs:
            Math.round((llmStarted - quizStarted) * 100) / 100,
          llmMs:
            Math.round((performance.now() - llmStarted) * 100) / 100,
          totalMs:
            Math.round((performance.now() - requestStarted) * 100) / 100
        }
      };
      setCached(chatCache, chatCacheKey, payload);
      return response.json(payload);
    } catch (error) {
      console.warn("Structured quiz generation failed:", error.message);
      return response.json({
        answer:
          "Mình chưa thể tạo quiz có cấu trúc lúc này. Bạn hãy thử lại sau ít phút.",
        grounded: true,
        mode: "quiz-generation-error",
        quiz: null,
        warning: error.message,
        sources: [],
        context: {
          selectedDocumentId: documentId,
          documentId: retrievalDocumentId,
          documentName:
            lessonNavigation?.target?.file_name || quizChunks[0]?.file_name,
          currentSlide,
          navigation: lessonNavigation?.reference?.type || null
        },
        cache: { answerHit: false, searchHit: false },
        timing: {
          retrievalMs:
            Math.round((llmStarted - quizStarted) * 100) / 100,
          llmMs:
            Math.round((performance.now() - llmStarted) * 100) / 100,
          totalMs:
            Math.round((performance.now() - requestStarted) * 100) / 100
        }
      });
    }
  }

  if (documentSummaryIntent) {
    const summaryStarted = performance.now();
    const approvedDraft = await getApprovedDocumentSummary(retrievalDocumentId);
    if (approvedDraft) {
      const citations = Array.isArray(approvedDraft.citations)
        ? approvedDraft.citations
            .map(Number)
            .filter((page) => Number.isInteger(page) && page > 0)
        : [];
      const retrievalMs =
        Math.round((performance.now() - summaryStarted) * 100) / 100;
      const payload = {
        answer: cleanChatAnswer(approvedDraft.summary),
        grounded: true,
        mode: "content-draft-summary",
        confidence: approvedDraft.confidence == null
          ? null
          : Number(approvedDraft.confidence),
        warning: null,
        llm: null,
        context: {
          selectedDocumentId: documentId,
          documentId: retrievalDocumentId,
          documentName: approvedDraft.file_name,
          currentSlide,
          source: "content_drafts",
          lessonOrder: lessonNavigation?.target?.lesson_order || null,
          navigation: lessonNavigation?.reference?.type || null
        },
        sources: [{
          documentId: retrievalDocumentId,
          fileName: approvedDraft.file_name,
          title: approvedDraft.title,
          pages: citations,
          approvedBy: approvedDraft.reviewed_by || null
        }],
        retrieval: {
          cacheHit: false,
          strategy: "approved-content-draft",
          retrievalMs
        },
        cache: { answerHit: false, searchHit: false },
        timing: {
          retrievalMs,
          llmMs: 0,
          totalMs:
            Math.round((performance.now() - requestStarted) * 100) / 100
        }
      };
      setCached(chatCache, chatCacheKey, payload);
      return response.json(payload);
    }
  }

  const requestedSlides = extractRequestedSlideNumbers(
    question,
    lessonNavigation ? null : currentSlide
  );
  let chunks;
  if (requestedSlides.length) {
    const explicitSlideStarted = performance.now();
    chunks = await getApprovedSlideChunks(retrievalDocumentId, requestedSlides);
    chunks.searchMeta = {
      ...(chunks.searchMeta || {}),
      retrievalMs:
        Math.round((performance.now() - explicitSlideStarted) * 100) / 100
    };
  } else {
    chunks = await searchApprovedKnowledge(question, 20, retrievalDocumentId);
  }
  const retrievalMeta = chunks.searchMeta || {};

  if (!chunks.length) {
    const payload = {
      answer: requestedSlides.length
        ? `Mình không tìm thấy nội dung của slide ${requestedSlides.join(", ")} ` +
          "trong bài giảng đang mở."
        : "Mình chưa tìm thấy nội dung phù hợp với câu hỏi này trong bài giảng đang mở. " +
          "Bạn hãy hỏi cụ thể hơn hoặc kiểm tra xem mình đã chọn đúng tài liệu chưa.",
      grounded: false,
      mode: "no-match",
      sources: [],
      retrieval: retrievalMeta,
      cache: { answerHit: false, searchHit: Boolean(retrievalMeta.cacheHit) },
      timing: {
        retrievalMs: retrievalMeta.retrievalMs || 0,
        llmMs: 0,
        totalMs: Math.round((performance.now() - requestStarted) * 100) / 100
      }
    };
    setCached(chatCache, chatCacheKey, payload);
    return response.json(payload);
  }

  let answer;
  let selectedChunks;
  let confidence;
  let mode;
  let warning = null;
  let llm = null;
  const llmStarted = performance.now();

  try {
    const synthesis = await synthesizeGroundedAnswer(question, chunks, {
      documentName: chunks[0]?.file_name,
      currentSlide: lessonNavigation ? null : currentSlide
    });
    answer = synthesis.answer;
    selectedChunks = synthesis.usedSources.map((number) => chunks[number - 1]);
    confidence = synthesis.confidence;
    mode = "database+llm";
    llm = synthesis.llm;
  } catch (error) {
    console.warn("LLM synthesis failed, returning approved database excerpts:", error.message);
    selectedChunks = chunks.slice(0, 2);
    answer = selectedChunks
      .map((chunk) => chunk.content)
      .join("\n\n")
      .slice(0, 4_000);
    confidence = 0;
    mode = "database-extract";
    warning = "LLM tổng hợp tạm thời không khả dụng; đang trả đoạn trích nguồn gần nhất.";
  }

  const payload = {
    answer: cleanChatAnswer(answer),
    grounded: true,
    mode,
    confidence,
    warning,
    llm,
    context: {
      selectedDocumentId: documentId,
      documentId: retrievalDocumentId,
      documentName: chunks[0]?.file_name || null,
      currentSlide,
      lessonOrder: lessonNavigation?.target?.lesson_order || null,
      navigation: lessonNavigation?.reference?.type || null
    },
    sources: selectedChunks.map((chunk) => ({
      documentId: chunk.document_id,
      fileName: chunk.file_name,
      title: chunk.title,
      pages: Array.isArray(chunk.citation?.items) ? chunk.citation.items : [],
      approvedBy: chunk.approved_by || null
    })),
    retrieval: retrievalMeta,
    cache: { answerHit: false, searchHit: Boolean(retrievalMeta.cacheHit) },
    timing: {
      retrievalMs: retrievalMeta.retrievalMs || 0,
      llmMs: Math.round((performance.now() - llmStarted) * 100) / 100,
      totalMs: Math.round((performance.now() - requestStarted) * 100) / 100
    }
  };
  setCached(chatCache, chatCacheKey, payload);
  response.json(payload);
}));

app.get("/api/documents/:documentId", asyncRoute(async (request, response) => {
  const documentId = requireUuid(request.params.documentId, "documentId");
  const result = await pool.query(
    `select
       d.*,
       coalesce(
         json_agg(cd order by cd.version desc)
           filter (where cd.id is not null),
         '[]'
       ) as drafts
     from public.documents d
     left join public.content_drafts cd on cd.document_id = d.id
     where d.id = $1
     group by d.id`,
    [documentId]
  );

  if (!result.rowCount) {
    return response.status(404).json({ error: "Không tìm thấy tài liệu." });
  }
  response.json({ document: result.rows[0] });
}));

app.get("/api/documents/:documentId/raw-chunks", asyncRoute(async (request, response) => {
  const documentId = requireUuid(request.params.documentId, "documentId");
  const result = await pool.query(
    `select
       id,
       page_number,
       chunk_index,
       markdown,
       char_count,
       metadata,
       parser_name
     from public.raw_document_chunks
     where document_id = $1
     order by page_number, chunk_index`,
    [documentId]
  );
  response.json({ chunks: result.rows });
}));

app.use(express.static(__dirname, {
  extensions: ["html"],
  index: "index.html",
  setHeaders(response, filePath) {
    if (/\.(?:html|js|css)$/i.test(filePath)) {
      response.setHeader("Cache-Control", "no-store");
    }
  }
}));

app.use((error, _request, response, _next) => {
  recordDatabaseFailure(error);
  const status = Number(error.status || 500);
  if (status >= 500) console.error(error);
  const safeUpstreamError =
    [502, 503, 504].includes(status) &&
    /OpenRouter|Nemotron|Gemini|LLM|AI|JSON|title|summary|citation|PyMuPDF|parser|PDF|Supabase|connection/i
      .test(error.message || "");
  response.status(status).json({
    error:
      status >= 500 && !safeUpstreamError
        ? "Lỗi máy chủ. Vui lòng thử lại."
        : error.message
  });
});

async function start() {
  await pool.query("select 1");
  app.listen(port, () => {
    console.log(`VLearn Spark đang chạy tại http://localhost:${port}`);
  });
}

async function shutdown(signal) {
  console.log(`\nNhận ${signal}, đang đóng kết nối database...`);
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

start().catch((error) => {
  if (
    error.code === "ENOTFOUND" &&
    /\.pooler\.supabase\.com$/i.test(error.hostname || "")
  ) {
    console.error(
      [
        `Không thể phân giải Supabase Pooler: ${error.hostname}`,
        "DNS mạng hiện tại không phản hồi. Hãy chạy ipconfig /flushdns,",
        "đổi DNS Windows sang 1.1.1.1 hoặc 8.8.8.8, rồi chạy lại npm start."
      ].join("\n")
    );
  } else if (error.code === "ENOTFOUND" && /db\..+\.supabase\.co/i.test(error.hostname || "")) {
    console.error(
      [
        `Không thể phân giải Direct connection host: ${error.hostname}`,
        "Direct connection của Supabase thường chỉ có IPv6.",
        "Nếu máy/mạng đang dùng IPv4, vào Supabase Dashboard → Connect",
        "→ Session pooler và copy connection string cổng 5432 vào DATABASE_URL.",
        "Lưu ý user của pooler có dạng postgres.<PROJECT_REF>, không phải postgres."
      ].join("\n")
    );
  } else if (error.code === "28P01") {
    console.error(
      [
        "Supabase từ chối đăng nhập: database password không chính xác.",
        "Hãy dùng DATABASE PASSWORD, không dùng mật khẩu tài khoản, anon key hay service_role key.",
        "Nếu không nhớ: Supabase Dashboard → Database → Settings → Reset database password.",
        "Sau khi reset, cập nhật DATABASE_URL trong .env và đợi vài phút trước khi chạy lại."
      ].join("\n")
    );
  } else {
    console.error("Không thể khởi động server:", error);
  }
  process.exit(1);
});
