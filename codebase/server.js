const path = require("node:path");
const express = require("express");
const { Pool } = require("pg");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const app = express();
const port = Number(process.env.PORT || 3000);
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error("Thiếu DATABASE_URL. Hãy copy .env.example thành .env và điền Supabase connection string.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: process.env.DB_SSL === "false" ? false : { rejectUnauthorized: false },
  max: 8,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000
});

pool.on("error", (error) => {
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

function asyncRoute(handler) {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

app.get("/api/health", asyncRoute(async (_request, response) => {
  const result = await pool.query("select now() as database_time");
  response.json({ ok: true, databaseTime: result.rows[0].database_time });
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
  const topicTitle = requireText(request.body.topicTitle, "topicTitle", 500);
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
        (document_id, version, topic_title, summary, citations,
         source_page_start, source_page_end, confidence, status)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 'pending_review')
       returning *`,
      [
        documentId,
        version,
        topicTitle,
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
}));

app.put("/api/drafts/:draftId", asyncRoute(async (request, response) => {
  const draftId = requireUuid(request.params.draftId, "draftId");
  const topicTitle = requireText(request.body.topicTitle, "topicTitle", 500);
  const summary = requireText(request.body.summary, "summary");
  const citations = Array.isArray(request.body.citations) ? request.body.citations : [];
  const teacherNote = String(request.body.teacherNote || "").slice(0, 5_000);

  const result = await pool.query(
    `update public.content_drafts
     set topic_title = $2,
         summary = $3,
         citations = $4::jsonb,
         teacher_note = $5
     where id = $1 and status = 'pending_review'
     returning *`,
    [draftId, topicTitle, summary, JSON.stringify(citations), teacherNote]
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

    const approvedResult = await client.query(
      `update public.content_drafts
       set status = 'approved', reviewed_by = $2, reviewed_at = now()
       where id = $1
       returning *`,
      [draftId, reviewedBy]
    );

    const citation = {
      items: draft.citations,
      pageStart: draft.source_page_start,
      pageEnd: draft.source_page_end,
      confidence: draft.confidence
    };

    const chunkResult = await client.query(
      `insert into public.knowledge_chunks
        (document_id, draft_id, chunk_index, title, content, citation, approved_by)
       values ($1, $2, 0, $3, $4, $5::jsonb, $6)
       on conflict (draft_id, chunk_index)
       do update set
         title = excluded.title,
         content = excluded.content,
         citation = excluded.citation,
         approved_by = excluded.approved_by
       returning *`,
      [
        draft.document_id,
        draftId,
        draft.topic_title,
        draft.summary,
        JSON.stringify(citation),
        reviewedBy
      ]
    );

    await client.query(
      "update public.documents set status = 'published' where id = $1",
      [draft.document_id]
    );
    await client.query("commit");

    response.json({
      draft: approvedResult.rows[0],
      knowledgeChunk: chunkResult.rows[0]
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

  const result = await pool.query(
    `with query as (
       select websearch_to_tsquery('simple', $1) as value
     )
     select
       kc.id,
       kc.document_id,
       kc.title,
       kc.content,
       kc.citation,
       ts_rank(kc.search_vector, query.value) as rank
     from public.knowledge_chunks kc, query
     where kc.search_vector @@ query.value
        or kc.title ilike '%' || $1 || '%'
        or kc.content ilike '%' || $1 || '%'
     order by rank desc, kc.created_at desc
     limit $2`,
    [question, limit]
  );

  const difficult =
    question.length > 120 ||
    /(so sánh|phân tích|tại sao|khi nào|đánh giá|đề xuất|suy luận)/i.test(question);

  response.json({
    results: result.rows,
    needsLlmSynthesis: difficult && result.rows.length > 0,
    grounded: result.rows.length > 0
  });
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

app.use(express.static(__dirname, {
  extensions: ["html"],
  index: "index.html"
}));

app.use((error, _request, response, _next) => {
  const status = Number(error.status || 500);
  if (status >= 500) console.error(error);
  response.status(status).json({
    error: status >= 500 ? "Lỗi máy chủ. Vui lòng thử lại." : error.message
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
  if (error.code === "ENOTFOUND" && /db\..+\.supabase\.co/i.test(error.hostname || "")) {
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
