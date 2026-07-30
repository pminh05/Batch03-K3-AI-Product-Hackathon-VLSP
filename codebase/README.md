# VLearn Spark

Luồng hiện tại chạy thật:

1. Giảng viên tải PDF hoặc PPTX (tối đa 50 MB).
2. Backend trích xuất chữ, bảng và speaker notes theo từng số slide.
3. Gemini đọc nội dung, tạo bản tổng quan và trả citation theo slide.
4. Giảng viên đối chiếu, chỉnh sửa và phê duyệt.
5. Sau khi duyệt, chatbot trả lời có căn cứ từ chính tài liệu; nếu không đủ
   nguồn thì từ chối đoán.

## Chạy dự án

Từ thư mục gốc:

```powershell
.\venv\Scripts\python.exe -m pip install -r project\requirements.txt
Copy-Item project\.env.example project\.env
# Điền GEMINI_API_KEY trong project\.env
# Model mặc định: GEMINI_MODEL=gemini-3.6-flash
.\venv\Scripts\python.exe -m uvicorn app:app --app-dir project --reload
```

Mở `http://127.0.0.1:8000/?view=teacher`.

PDF scan chỉ chứa ảnh hiện chưa OCR; hãy dùng PDF có text hoặc PPTX gốc.

## Kết nối Supabase

Lấy PostgreSQL connection string trong:

`Supabase > Project Settings > Database > Connection string > URI`

Sau đó thêm vào `project/.env`:

```dotenv
DATABASE_URL=postgresql://postgres.PROJECT_REF:PASSWORD@HOST:6543/postgres?sslmode=require
```

Khởi động lại backend. Ứng dụng sẽ tự tạo hai bảng `documents` và `slides`.
Không đưa connection string hoặc database password vào Git.
