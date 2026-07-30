# VLearn Spark — Prototype + Supabase PostgreSQL

Prototype cho luồng:

1. Giảng viên tải slide lên.
2. Python service dùng PyMuPDF4LLM parse PDF thành Markdown theo từng trang.
3. Raw chunks được lưu vào Supabase với số trang và metadata.
4. OpenRouter/Nemotron đọc nội dung đã parse để tạo nội dung nháp có citation;
   Gemini là provider dự phòng.
5. Giảng viên đối chiếu nguồn, chỉnh sửa hoặc yêu cầu LLM tạo lại.
6. Sau khi phê duyệt, toàn bộ raw chunks theo trang được phát hành vào kho kiến thức.
7. Học viên hỏi trong chatbot.
8. Chatbot tìm các trang liên quan trong Supabase rồi dùng Nemotron trả lời đúng trọng tâm;
   nếu OpenRouter lỗi thì tự chuyển sang Gemini.

## 1. Tạo database trên Supabase

1. Mở **SQL Editor** trong Supabase Dashboard.
2. Copy toàn bộ nội dung `db/schema.sql`.
3. Chạy script một lần để tạo:
   - `documents`
   - `raw_document_chunks`
   - `content_drafts`
   - `knowledge_chunks`
   - Full-text search index và trigger `updated_at`

## 2. Cấu hình connection string

Copy `.env.example` thành `.env`:

```powershell
Copy-Item .env.example .env
```

Mở `.env` và thay `DATABASE_URL` bằng connection string lấy từ nút
**Connect** trong Supabase Dashboard.

Nếu mật khẩu có ký tự đặc biệt như `@`, `:`, `/` hoặc `#`, hãy URL-encode
mật khẩu trước khi đặt vào connection string.

Với Node server chạy liên tục trên máy local/VPS, ưu tiên **Session pooler**
(port `5432`) nếu direct connection IPv6 không dùng được. Với serverless,
dùng **Transaction pooler** (port `6543`).

Connection string chỉ được dùng trong `server.js`; không đặt nó trong
`index.html` hoặc `app.js`.

Để tránh giữ quá nhiều connection trên Supavisor:

```env
DB_POOL_MAX=2
DB_IDLE_TIMEOUT_MS=10000
DB_CONNECTION_TIMEOUT_MS=8000
DB_QUERY_TIMEOUT_MS=15000
DB_CIRCUIT_COOLDOWN_MS=120000
DB_MIGRATION_MAX_ATTEMPTS=2
```

Nếu Supavisor báo `Circuit breaker open` hoặc liên tục timeout:

1. Dừng các tiến trình `npm start`/migration đang retry.
2. Xác nhận lại database password trong `DATABASE_URL`.
3. Chờ ít nhất 2 phút rồi chỉ khởi động một Node server.
4. Không chạy nhiều terminal `npm start` hoặc `db:migrate` cùng lúc.

## 3. Cấu hình LLM và parser

Trong `.env`:

```env
OPENROUTER_API_KEY=your_openrouter_api_key
OPENROUTER_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free
OPENROUTER_SITE_URL=http://localhost:3000
OPENROUTER_APP_NAME=VLearn Spark

GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.6-flash

SEARCH_CACHE_TTL_MS=300000
CHAT_CACHE_TTL_MS=600000
SEARCH_CACHE_MAX_ENTRIES=300
MAX_INGEST_CONCURRENCY=1
MAX_CHAT_CONCURRENCY=4

PARSER_SERVICE_URL=http://127.0.0.1:8001
MAX_PDF_SIZE_MB=50
```

Thứ tự provider:

1. OpenRouter với `nvidia/nemotron-3-ultra-550b-a55b:free`.
2. Gemini chỉ được gọi khi OpenRouter lỗi HTTP, rate-limit, timeout, không có nội dung
   hoặc trả JSON thiếu trường bắt buộc.

Không đưa API key vào `server.js`, `app.js` hoặc Git.

## 4. Cài Node dependencies và migrate database

```powershell
npm install
npm run db:migrate
npm run db:reindex
```

`db:reindex` chuyển các tài liệu đã duyệt trước đây từ một summary duy nhất sang
toàn bộ full-content chunks. Với dự án mới chưa có dữ liệu, lệnh này có thể bỏ qua.

## 5. Chạy PyMuPDF4LLM parser

Mở terminal thứ nhất:

```powershell
cd parser_service
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8001 --reload
```

Kiểm tra parser:

```text
http://127.0.0.1:8001/health
```

## 6. Chạy Node API và giao diện

Mở terminal thứ hai:

```powershell
npm start
```

Sau đó mở:

```text
http://localhost:3000
```

Kiểm tra kết nối database:

```text
http://localhost:3000/api/health
```

## API chính

| Method | Endpoint | Mục đích |
|---|---|---|
| `POST` | `/api/process` | Upload → parse PDF/PPTX → LLM draft → lưu Supabase |
| `POST` | `/api/documents` | Tạo tài liệu sau khi upload |
| `POST` | `/api/documents/:id/drafts` | Lưu bản nháp do LLM tạo |
| `POST` | `/api/documents/:id/regenerate` | Tạo phiên bản kiểm duyệt mới bằng LLM |
| `PUT` | `/api/drafts/:id` | Lưu chỉnh sửa của giảng viên |
| `POST` | `/api/drafts/:id/approve` | Phê duyệt và publish toàn bộ raw chunks |
| `POST` | `/api/knowledge/search` | Tìm nội dung đã được phê duyệt |
| `POST` | `/api/chat` | Retrieval full-content chunks → grounded LLM answer |
| `GET` | `/api/documents/:id` | Xem tài liệu và lịch sử bản nháp |
| `GET` | `/api/documents/:id/raw-chunks` | Xem Markdown chunks theo trang |

## Dữ liệu được lưu

- `documents`: metadata của file và trạng thái xử lý.
- `raw_document_chunks`: Markdown gốc do PyMuPDF4LLM parse, giữ page number.
- `content_drafts`: tổng quan phục vụ giảng viên kiểm duyệt; không phải nguồn trả lời chatbot.
- `knowledge_chunks`: toàn bộ Markdown theo trang đã được phê duyệt, dùng cho chatbot truy xuất.

## Phạm vi hiện tại

- PDF được parse thật bằng PyMuPDF4LLM; PPTX dùng JSZip để đọc text trong slide XML.
- OpenRouter/Nemotron là LLM chính; Gemini là backup.
- File gốc chưa được lưu vào Supabase Storage; database lưu hash, metadata và raw chunks.
- Chưa có embedding/vector search; chatbot hiện dùng lexical retrieval có mở rộng intent,
  GIN `tsvector` prefilter và lexical rerank trên tập ứng viên nhỏ; sau đó provider LLM
  đang hoạt động chọn và tổng hợp từ tối đa 20 chunks liên quan.
- Search results được cache 5 phút; câu trả lời hoàn chỉnh được cache 10 phút và tự
  invalidated khi giảng viên phê duyệt nội dung mới.
- Node chỉ giữ tối đa 2 database connections. Upload được giới hạn 1 tài liệu và chatbot
  tối đa 4 request đồng thời để tránh làm Supavisor quá tải.
- Raw chunks được lưu bằng một bulk insert thay vì một query riêng cho mỗi chunk.
- Nút “Tạo lại bằng LLM” gọi provider chính/fallback thật và lưu thành phiên bản draft mới.
