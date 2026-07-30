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

khong_citation = tutor_df[tutor_df["Có trích dẫn"] == False]

print("===== MỘT SỐ CÂU TRẢ LỜI KHÔNG CÓ TRÍCH DẪN =====\n")

for i, text in enumerate(khong_citation["content"].head(10), start=1):
    print(f"{i}. {text}")
    print("-"*100)