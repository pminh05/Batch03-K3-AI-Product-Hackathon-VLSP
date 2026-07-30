import io
import sys

sys.path.insert(0, str(__import__("pathlib").Path(__file__).parent))

from fastapi.testclient import TestClient
from pptx import Presentation
from sqlalchemy import func, select

import app as app_module
from database import Document, KnowledgeChunk, SessionLocal


def fake_ai(prompt: str):
    if "QUESTION:" in prompt:
        return {
            "answer": "Học máy là mô hình học từ dữ liệu.",
            "citations": [1],
            "grounded": True,
            "confidence": 0.9,
        }
    return {
        "title": "Nhập môn học máy",
        "summary": "Tài liệu giới thiệu cách mô hình học từ dữ liệu.",
        "citations": [1],
        "confidence": 0.9,
    }


def make_pptx() -> bytes:
    presentation = Presentation()
    slide = presentation.slides.add_slide(presentation.slide_layouts[1])
    slide.shapes.title.text = "Học máy"
    slide.placeholders[1].text = "Mô hình học từ dữ liệu"
    output = io.BytesIO()
    presentation.save(output)
    return output.getvalue()


def run():
    app_module.call_ai = fake_ai
    client = TestClient(app_module.app)
    pptx_bytes = make_pptx()

    uploaded = client.post(
        "/api/documents",
        files={
            "file": (
                "machine-learning.pptx",
                pptx_bytes,
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            )
        },
    )
    assert uploaded.status_code == 200, uploaded.text
    document_id = uploaded.json()["document_id"]

    duplicate = client.post(
        "/api/documents",
        files={
            "file": (
                "renamed-copy.pptx",
                pptx_bytes,
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            )
        },
    )
    assert duplicate.status_code == 200, duplicate.text
    assert duplicate.json()["document_id"] == document_id
    assert duplicate.json()["deduplicated"] is True

    approved = client.post(
        f"/api/documents/{document_id}/approve",
        json={
            "title": "Nhập môn học máy",
            "summary": "Mô hình học từ dữ liệu.",
            "citations": [1],
        },
    )
    assert approved.status_code == 200, approved.text
    approved_again = client.post(
        f"/api/documents/{document_id}/approve",
        json={
            "title": "Nhập môn học máy",
            "summary": "Mô hình học từ dữ liệu.",
            "citations": [1],
        },
    )
    assert approved_again.json()["already_saved"] is True

    with SessionLocal() as session:
        assert session.scalar(select(func.count()).select_from(Document)) == 1
        assert session.scalar(select(func.count()).select_from(KnowledgeChunk)) == 1

    restored = client.get(f"/api/documents/{document_id}")
    assert restored.json()["approved"] is True

    answer = client.post(
        "/api/ask",
        json={"document_id": document_id, "question": "Học máy là gì?"},
    )
    assert answer.status_code == 200, answer.text
    assert answer.json()["citations"] == [1]
    print("Database flow OK:", document_id)


if __name__ == "__main__":
    run()
