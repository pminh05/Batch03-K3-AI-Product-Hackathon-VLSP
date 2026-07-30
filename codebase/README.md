# VLearn Spark — Prototype + Supabase PostgreSQL

Prototype cho luồng:

1. Giảng viên tải slide lên.
2. Python service dùng PyMuPDF4LLM parse PDF thành Markdown theo từng trang.
3. Raw chunks được lưu vào Supabase với số trang và metadata.
4. Gemini đọc nội dung đã parse để tạo nội dung nháp có citation.
5. Giảng viên đối chiếu nguồn, chỉnh sửa hoặc yêu cầu LLM tạo lại.
6. Chỉ sau khi giảng viên phê duyệt, nội dung mới được lưu vào database.
7. Học viên hỏi trong chatbot.
8. Chatbot mô phỏng truy xuất database; câu hỏi khó hiển thị thêm bước gọi LLM lần hai.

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

## 3. Cấu hình Gemini và parser

Trong `.env`:

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.6-flash
PARSER_SERVICE_URL=http://127.0.0.1:8001
MAX_PDF_SIZE_MB=50
```

## 4. Cài Node dependencies và migrate database

```powershell
npm install
npm run db:migrate
```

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
| `POST` | `/api/process` | Upload → parse PDF/PPTX → Gemini draft → lưu Supabase |
| `POST` | `/api/documents` | Tạo tài liệu sau khi upload |
| `POST` | `/api/documents/:id/drafts` | Lưu bản nháp do LLM tạo |
| `PUT` | `/api/drafts/:id` | Lưu chỉnh sửa của giảng viên |
| `POST` | `/api/drafts/:id/approve` | Phê duyệt và tạo knowledge chunk trong một transaction |
| `POST` | `/api/knowledge/search` | Tìm nội dung đã được phê duyệt |
| `GET` | `/api/documents/:id` | Xem tài liệu và lịch sử bản nháp |
| `GET` | `/api/documents/:id/raw-chunks` | Xem Markdown chunks theo trang |

## Dữ liệu được lưu

- `documents`: metadata của file và trạng thái xử lý.
- `raw_document_chunks`: Markdown gốc do PyMuPDF4LLM parse, giữ page number.
- `content_drafts`: từng phiên bản LLM tạo, nội dung giảng viên sửa và trạng thái kiểm duyệt.
- `knowledge_chunks`: chỉ chứa nội dung đã được phê duyệt, dùng cho chatbot truy xuất.

## Phạm vi hiện tại

- PDF được parse thật bằng PyMuPDF4LLM; PPTX dùng JSZip để đọc text trong slide XML.
- Gemini được gọi thật để tạo bản nháp.
- File gốc chưa được lưu vào Supabase Storage; database lưu hash, metadata và raw chunks.
- Chưa có embedding/vector search; chatbot hiện tìm trên `tsvector` của PostgreSQL.
- Nút “Tạo lại bằng LLM” trên màn hình review vẫn dùng phương án demo; bước upload
  ban đầu đã gọi Gemini thật.
