# VLearn Spark — UI Prototype

Prototype frontend tĩnh cho luồng:

1. Giảng viên tải slide lên.
2. Hệ thống mô phỏng đọc slide và gọi LLM để tạo nội dung nháp.
3. Giảng viên đối chiếu nguồn, chỉnh sửa hoặc yêu cầu LLM tạo lại.
4. Chỉ sau khi giảng viên phê duyệt, nội dung mới được lưu vào database.
5. Học viên hỏi trong chatbot.
6. Chatbot mô phỏng truy xuất database; câu hỏi khó hiển thị thêm bước gọi LLM lần hai.

## Chạy prototype

Mở trực tiếp `index.html` bằng trình duyệt, hoặc chạy một static server bất kỳ trong thư mục này.

Ví dụ với Node.js:

```powershell
npx serve .
```

## Phạm vi mock

- Không upload file lên máy chủ.
- Không có database hoặc backend thật.
- Không gọi LLM thật.
- Nội dung trả lời, citation và tiến trình xử lý đều là dữ liệu demo ở `app.js`.
