# PyMuPDF4LLM Parser Service

Service này nhận PDF, parse cục bộ bằng PyMuPDF4LLM và trả về Markdown
theo từng trang. Không gửi PDF đến LLM hoặc dịch vụ bên ngoài.

## Chạy

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8001 --reload
```

Kiểm tra:

```text
http://127.0.0.1:8001/health
```

API:

```text
POST /parse
Content-Type: multipart/form-data
Field: file
```
