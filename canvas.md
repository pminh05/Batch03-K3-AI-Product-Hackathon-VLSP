# CP1 CANVAS — BẢN HOÀN CHỈNH

## 1. Hướng đề bài
**Hướng A — VLearn** (Tối ưu AI Tutor)

## 2. Job Executor
Học viên đang theo học trực tiếp các buổi giảng (lecture) trên lớp.

## 3. Pain (Một câu)
Học viên khi học trên lớp gặp khó khăn trong việc tra cứu bài giảng cũ và định hướng nội dung cần chuẩn bị cho buổi sau, dẫn đến việc không theo kịp tiến độ học tập và dễ bỏ cuộc (drop) giữa chừng.

## 4. Evidence ban đầu
- **Tỷ lệ thiếu trích dẫn:** Số lượng câu trả lời của AI Tutor không có trích dẫn cao gần bằng số câu có trích dẫn (582 câu không trích dẫn vs 679 câu có trích dẫn).
- **Trường hợp thất bại (Failure cases):** Số phản hồi thất bại lớn nhất của AI là từ chối/báo *"Không tìm thấy"* và *"Xin lỗi"* với **122 lần**, cao gấp 1.6 lần so với nhóm lỗi *"Cung cấp thêm loại phản hồi"* (76 lần).

## 5. Lát cắt MỘT CÂU
Học viên chuẩn bị vào buổi học mới **·** cần tóm tắt nhanh kiến thức trọng tâm của buổi học trước **·** AI phân tích tài liệu/transcript bài giảng cũ và quyết định chỉ trích dẫn đúng các đoạn thông tin có trong bài giảng buổi trước **·** giúp học viên nắm đúng kiến thức cốt lõi và theo kịp ngay tiến độ buổi học hôm nay.

## 6. Automation dự kiến
**Conditional** — AI chỉ tự động đưa ra tóm tắt/trích dẫn khi tìm thấy đúng đoạn căn cứ trong tài liệu bài giảng buổi trước; nếu thông tin mơ hồ hoặc không nằm trong bài giảng cũ thì từ chối hoặc yêu cầu học viên làm rõ.

> **Lý do (cost-of-error):** Nếu AI tự bịa kiến thức (hallucinate) hoặc tóm tắt sai nội dung bài cũ, học viên sẽ hiểu sai bản chất môn học (sửa ĐẮT về mặt niềm tin và điểm số), do đó AI chỉ được làm tự động khi có căn cứ chắc chắn 100%.s

## 7. Willing Users & Phân công
### Willing Users (3 người ngoài nhóm)
1. **Phạm Tuấn Anh** — Học viên Khóa 4 (Lớp Lab D – 301)
2. **Cao Nguyệt Ánh** — Học viên Khóa 3 (Lớp Lab E – 302)
3. **Phạm Văn Minh** — Học viên Khóa 4 (Lớp Lab D – 301)
4. **Nguyễn Tiến Đạt** — Học viên Khóa 3 (Lớp Lab E - 302)
5. **Nguyễn Huy Hùng** — Học viên Khóa 4 (Lớp Lab D - 301)
6. **** — Tutor Vlearn Codelabs


### Phân công nhóm
- **Phạm Phúc Minh:** Mining Chatlog + Viết Evidence & Spec (§1-§2)
- **Nguyễn Xuân Huy:** Build Prototype 
- **Dương Đức Trung:** Prompt Engineering + Gọi API Gemini + Golden set
- **Trần Quốc Việt:** Validation log với 3 Willing Users + Slide demo