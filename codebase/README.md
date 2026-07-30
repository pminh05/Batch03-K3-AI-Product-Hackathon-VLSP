# VLearn Spark — Prototype + Supabase PostgreSQL

Prototype cho luồng:

1. Giảng viên tải slide lên.
2. Hệ thống mô phỏng đọc slide và gọi LLM để tạo nội dung nháp.
3. Giảng viên đối chiếu nguồn, chỉnh sửa hoặc yêu cầu LLM tạo lại.
4. Chỉ sau khi giảng viên phê duyệt, nội dung mới được lưu vào database.
5. Học viên hỏi trong chatbot.
6. Chatbot mô phỏng truy xuất database; câu hỏi khó hiển thị thêm bước gọi LLM lần hai.

## 1. Tạo database trên Supabase

1. Mở **SQL Editor** trong Supabase Dashboard.
2. Copy toàn bộ nội dung `db/schema.sql`.
3. Chạy script một lần để tạo:
   - `documents`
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

## 3. Cài và chạy

```powershell
npm install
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
| `POST` | `/api/documents` | Tạo tài liệu sau khi upload |
| `POST` | `/api/documents/:id/drafts` | Lưu bản nháp do LLM tạo |
| `PUT` | `/api/drafts/:id` | Lưu chỉnh sửa của giảng viên |
| `POST` | `/api/drafts/:id/approve` | Phê duyệt và tạo knowledge chunk trong một transaction |
| `POST` | `/api/knowledge/search` | Tìm nội dung đã được phê duyệt |
| `GET` | `/api/documents/:id` | Xem tài liệu và lịch sử bản nháp |

## Dữ liệu được lưu

- `documents`: metadata của file và trạng thái xử lý.
- `content_drafts`: từng phiên bản LLM tạo, nội dung giảng viên sửa và trạng thái kiểm duyệt.
- `knowledge_chunks`: chỉ chứa nội dung đã được phê duyệt, dùng cho chatbot truy xuất.

## Phạm vi còn mock

- File PDF/PPTX chưa được upload lên Supabase Storage; backend hiện lưu metadata.
- Chưa trích xuất PDF/PPTX thật.
- Không gọi LLM thật.
- Khi backend hoạt động, tài liệu, bản nháp, nội dung chỉnh sửa, phê duyệt và
  knowledge chunks được lưu thật.
- Nếu backend chưa chạy, frontend tự fallback về dữ liệu demo để vẫn trình diễn được.
