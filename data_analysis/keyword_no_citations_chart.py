## Thống kê trích dẫn trong câu trả lời của AI

import pandas as pd

# Đọc dữ liệu
df = pd.read_csv("data/vlearn-pack/chatlog/chat_history_anonymized_for_hackathon.csv")

# Chỉ lấy câu trả lời của AI
tutor_df = df[df["role"] == "tutor"].copy()

# Kiểm tra có citation hay không
def has_citation(x):
    if pd.isna(x):
        return False
    x = str(x).strip()
    return x != "[]" and x != ""

tutor_df["Có trích dẫn"] = tutor_df["citations"].apply(has_citation)

import matplotlib.pyplot as plt

# Dữ liệu
phan_hoi = [
    "Không tìm thấy",
    "Xin lỗi",
    "Cung cấp thêm",
    "Không có đủ",
    "Không xác định"
]

so_lan = [122, 114, 76, 2, 3]

# Vẽ biểu đồ
plt.figure(figsize=(8,5))

bars = plt.bar(
    phan_hoi,
    so_lan,
    edgecolor="black"
)

# Tiêu đề
plt.title("Top các phản hồi thất bại của AI", fontsize=15, fontweight="bold")
plt.xlabel("Loại phản hồi")
plt.ylabel("Số lần xuất hiện")

# Hiển thị số trên đầu cột
for bar in bars:
    height = bar.get_height()
    plt.text(
        bar.get_x() + bar.get_width()/2,
        height + 1,
        str(int(height)),
        ha='center',
        fontsize=11
    )

# Thêm đường lưới
plt.grid(axis='y', linestyle='--', alpha=0.5)

plt.tight_layout()
plt.show()