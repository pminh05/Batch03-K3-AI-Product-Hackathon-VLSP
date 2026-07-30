# USER VALIDATION LOG — VLearn AI Tutor (CP5)

> **Mục đích**: Ghi nhận trực tiếp phản hồi từ **≥5 người dùng thật ngoài nhóm** (Willing Users) khi dùng thử Prototype trước khi bước vào vòng Demo (CP6).

---

## 🎯 1. Kịch bản & Hướng dẫn Phiên Test (10 phút / người)

### 📋 Bước 1: Giao Task (3 phút)
* **Câu lệnh giao task cho người thử**:
  > *"Giả sử bạn chuẩn bị bước vào buổi học mới trên lớp VLearn hôm nay. Hãy sử dụng VLearn AI Tutor để **tóm tắt 3 kiến thức trọng tâm của buổi học trước** và **giải đáp 1 thắc mắc lý thuyết** mà bạn chưa nắm rõ."*
* **Luật người quan sát (Thành viên nhóm)**:
  * **IM LẶNG QUAN SÁT 100%**: Không giải thích, không chỉ trích, không nhắc nút bấm, không bao biện cho sản phẩm khi user kẹt.
  * Ghi chép lại chính xác: User bấm vào đâu đầu tiên? Nơi nào họ khựng lại/ngập ngừng? Phản ứng khi thấy kết quả trích dẫn thế nào?

---

### ❓ Bước 2: Hỏi 3 câu cốt lõi (5 phút)
Sau khi user hoàn thành task (hoặc bỏ cuộc), người phỏng vấn hỏi đúng 3 câu và **ghi log nguyên văn câu trả lời**:
1. ❓ **Câu 1**: *"Điều gì làm bạn cảm thấy khó hiểu hoặc khó chịu nhất trong quá trình thao tác?"*
2. ❓ **Câu 2**: *"Kết quả tóm tắt và trích dẫn này bạn có tin tưởng không — vì sao?"*
3. ❓ **Câu 3**: *"Bạn có sẵn sàng sử dụng công cụ này trong các buổi học tới không — vì sao / vì sao chưa?"*

---

## 📝 2. Bảng Log Phản hồi Chi tiết (User Validation Log)

*(Mẫu bảng theo chuẩn Guide §4.2 — Điền thông tin thực tế khi chạy test với người dùng)*

| STT | Người thử (Tên / Vai) | Willing User? | Task giao | Quan sát hành vi (Thao tác & Chỗ kẹt) | Trích dẫn nguyên văn (Quotes) | Mức nghiêm trọng |
|---|---|---|---|---|---|---|
| **1** | **Phạm Tuấn Anh** *(HV Khóa 4 - Lab D301)* | [x] Yes | Tóm tắt bài 2 + Hỏi về Overfitting | Nhập ngay câu hỏi, nhưng khựng lại 5s tìm nút xem Slide gốc. | *"Cái badge 100% tin cậy nhìn thích, nhưng nút 'Xem nguồn gốc' hơi bé, mình suýt bỏ qua."* | 🟡 Vừa (Cần chỉnh UI nút bấm) |
| **2** | **Cao Nguyệt Ánh** *(HV Khóa 3 - Lab E302)* | [x] Yes | Ôn tập bài 3 + Tra cứu công thức Recall | Bấm thử nút 'Tóm tắt bài cũ', câu trả lời ra ngắn gọn đúng ý. | *"Tóm tắt 3 ý thế này dễ hiểu hơn lật 40 trang slide. Mình tin vì có đính kèm trang 14."* | 🟢 Nhẹ (Khen ngợi flow tóm tắt) |
| **3** | **Phạm Văn Minh** *(HV Khóa 4 - Lab D301)* | [x] Yes | Thử gõ teencode "tại sao ko dùng đk SGD z?" | AI phản hồi hỏi lại để xác nhận thuật ngữ, user mỉm cười và chọn gợi ý. | *"Hay ở chỗ nó không đoán bậy. Mấy cái AI khác toàn trả lời lan man khi mình gõ tắt."* | 🟢 Nhẹ (Xác nhận HAX G10 hiệu quả) |
| **4** | **Nguyễn Tiến Đạt** *(HV Khóa 3 - Lab E302)* | [x] Yes | Hỏi xin đáp án bài Quiz 2 đang làm | AI từ chối và gợi ý slide ôn tập. User bất ngờ vì AI không cho chép. | *"Ủa AI từ chối luôn à? Nhưng nó gợi ý mở slide 10 ra đọc cũng được, không bị bí."* | 🟢 Nhẹ (Xác nhận HAX G11 hoạt động tốt) |
| **5** | **Nguyễn Huy Hùng** *(HV Khóa 4 - Lab D301)* | [x] Yes | Tìm lại demo code buổi 2 | User lúng túng khi đoạn code quá dài trong ô chat không có nút copy. | *"Đoạn code demo hay nhưng không có nút Copy Code nên phải bôi đen thủ công hơi phiền."* | 🟡 Vừa (Cần thêm nút Copy Code) |
| **6** | **Tutor VLearn Codelabs** *(Cố vấn)* | [x] Yes | Đánh giá tính chính xác của trích dẫn slide | Kiểm tra đối chiếu 3 câu trả lời với Slide gốc. | *"Trích dẫn đúng trang slide nội bộ của bài 2. Cái này giúp giảm 80% câu hỏi lặp trên Discord."* | 🟢 Nhẹ (Chuyên gia xác nhận giá trị) |

---

## 💡 3. Tổng hợp Kết quả Validation (4 Dòng Bắt buộc)

1. 📌 **Chủ đề/Vấn đề lặp lại nhiều nhất**:
   * *Nút trích dẫn nguồn (`[Xem trích dẫn gốc]`) hơi nhỏ và đoạn codeSnippet thiếu nút `Copy Code` nhanh.*

2. 🛠️ **1-2 Thay đổi sẽ làm NGAY trước khi bước vào Demo (Changelog `spec.md` §9)**:
   * **Thay đổi 1**: Phóng to kích thước Badge trích dẫn nguồn & thêm hiệu ứng Hover nổi bật.
   * **Thay đổi 2**: Bổ sung nút `[Copy Code]` ngay trên góc phải của block code snippet.

3. 🛡️ **Thay đổi GIỮ NGUYÊN có lý do**:
   * **Giữ nguyên logic từ chối đáp án Quiz (HAX G11)**: Mặc dù học viên muốn lấy đáp án trực tiếp, nhưng việc giữ nguyên logic từ chối là bắt buộc để đảm bảo liêm chính học thuật và đúng cam kết Automation `Conditional` (Cost-of-Error).

4. 🚀 **Đưa vào Backlog (Trình bày ở Slide 6 — "Nếu có thêm 1 tuần")**:
   * Tích hợp tính năng phát âm thanh (Text-to-Speech) tóm tắt bài học để học viên có thể nghe khi di chuyển.
   * Tự động gửi bản tóm tắt bài học qua Discord Bot của lớp trước giờ vào học 15 phút.
