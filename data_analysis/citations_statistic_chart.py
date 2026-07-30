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

# Vẽ biểu đồ cột
import matplotlib.pyplot as plt

counts = tutor_df["Có trích dẫn"].value_counts()

labels = ["Không có trích dẫn", "Có trích dẫn"]
values = [
    counts.get(False, 0),
    counts.get(True, 0)
]

plt.figure(figsize=(6,4))
bars = plt.bar(labels, values)

plt.title("Số lượng câu trả lời có và không có trích dẫn")
plt.ylabel("Số câu trả lời")

for bar in bars:
    height = bar.get_height()
    plt.text(
        bar.get_x() + bar.get_width()/2,
        height,
        int(height),
        ha="center",
        va="bottom",
        fontsize=11
    )

plt.show()