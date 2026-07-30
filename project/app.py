import hashlib
import json
import os
import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from google import genai
from google.genai import errors as genai_errors
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from database import (
    ContentDraft,
    Document,
    KnowledgeChunk,
    init_database,
    session_scope,
)
from slide_processor import extract_slides


FRONTEND = ROOT.parent / "codebase"
TEMP_DIR = ROOT / "data" / "uploads"
TEMP_DIR.mkdir(parents=True, exist_ok=True)
init_database()
app = FastAPI(title="VLearn Spark")


class Approval(BaseModel):
    title: str
    summary: str
    citations: list[int]


class Question(BaseModel):
    document_id: str | None = None
    question: str


def call_ai(prompt: str) -> dict:
    key = os.getenv("GEMINI_API_KEY")
    if not key:
        raise HTTPException(503, "Chưa có GEMINI_API_KEY trong project/.env.")
    model = os.getenv("GEMINI_MODEL", "gemini-3.6-flash")
    try:
        response = genai.Client(api_key=key).models.generate_content(
            model=model,
            contents=prompt,
            config={"response_mime_type": "application/json"},
        )
    except genai_errors.APIError as exc:
        status = getattr(exc, "status_code", 502)
        messages = {
            401: "GEMINI_API_KEY không hợp lệ.",
            403: "API key chưa có quyền dùng model.",
            404: f"Model Gemini '{model}' không khả dụng.",
            429: "Gemini đã hết quota hoặc đang giới hạn tốc độ.",
        }
        raise HTTPException(
            status if 400 <= status < 500 else 502,
            messages.get(status, f"Gemini API gặp lỗi ({status})."),
        ) from exc
    try:
        return json.loads(response.text)
    except (TypeError, json.JSONDecodeError) as exc:
        raise HTTPException(502, "AI trả về JSON không hợp lệ.") from exc


def parse_uuid(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except (ValueError, TypeError) as exc:
        raise HTTPException(400, "Mã tài liệu không hợp lệ.") from exc


def get_document(session, document_id: str) -> Document:
    document = session.scalar(
        select(Document)
        .where(Document.id == parse_uuid(document_id))
        .options(
            selectinload(Document.drafts),
            selectinload(Document.chunks),
        )
    )
    if not document:
        raise HTTPException(404, "Không tìm thấy tài liệu.")
    return document


def latest_draft(document: Document) -> ContentDraft:
    if not document.drafts:
        raise HTTPException(404, "Tài liệu chưa có bản nháp.")
    return max(document.drafts, key=lambda draft: draft.version)


def draft_payload(draft: ContentDraft) -> dict:
    return {
        "title": draft.topic_title,
        "summary": draft.summary,
        "citations": draft.citations,
        "confidence": float(draft.confidence or 0),
        "ai_generated": True,
        "version": draft.version,
    }


def source_text(slides: list[dict], limit: int = 500_000) -> str:
    text = "\n\n".join(
        f"[SLIDE {slide['slide_number']}]\n{slide['content']}"
        for slide in slides
        if slide["content"].strip()
    )
    if len(text) > limit:
        raise HTTPException(413, "Tài liệu quá dài, hãy chia thành các phần nhỏ.")
    return text


def normalize_draft(result: dict, slides: list[dict]) -> dict:
    valid = {slide["slide_number"] for slide in slides}
    citations = []
    for value in result.get("citations", []):
        try:
            number = int(value)
        except (TypeError, ValueError):
            continue
        if number in valid and number not in citations:
            citations.append(number)
    if not result.get("title") or not result.get("summary") or not citations:
        raise HTTPException(502, "AI chưa tạo đủ nội dung hoặc citation hợp lệ.")
    return {
        "title": str(result["title"]).strip(),
        "summary": str(result["summary"]).strip(),
        "citations": sorted(citations),
        "confidence": max(0.0, min(1.0, float(result.get("confidence", 0)))),
    }


def create_ai_draft(slides: list[dict]) -> dict:
    return normalize_draft(
        call_ai(
            """Bạn là AI đọc slide. Chỉ dùng SOURCE, không thêm kiến thức ngoài.
Tạo tổng quan tiếng Việt 120-220 từ. Trả JSON gồm title, summary,
citations (mảng số slide thực sự hỗ trợ), confidence (0..1).

SOURCE:
"""
            + source_text(slides)
        ),
        slides,
    )


def relevant_chunks(question: str, chunks: list[KnowledgeChunk], count: int = 8):
    terms = set(re.findall(r"\w+", question.lower(), flags=re.UNICODE))
    terms -= {"là", "gì", "có", "và", "của", "cho", "tôi", "trong", "slide"}

    def score(chunk):
        content = f"{chunk.title} {chunk.content}".lower()
        return sum(1 + min(content.count(term), 3) for term in terms if term in content)

    ranked = sorted(chunks, key=score, reverse=True)
    matched = [chunk for chunk in ranked if score(chunk) > 0]
    return (matched or ranked)[:count]


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "ai_configured": bool(os.getenv("GEMINI_API_KEY")),
        "database": "supabase" if os.getenv("DATABASE_URL") else "sqlite",
    }


@app.get("/api/documents/{document_id}")
def document_status(document_id: str):
    with session_scope() as session:
        document = get_document(session, document_id)
        draft = latest_draft(document)
        return {
            "document_id": str(document.id),
            "filename": document.file_name,
            "page_count": document.page_count,
            "draft": draft_payload(draft),
            "approved": document.status == "published",
            "deduplicated": False,
        }


@app.post("/api/documents")
async def upload_document(file: UploadFile = File(...)):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in {".pdf", ".pptx"}:
        raise HTTPException(415, "Chỉ hỗ trợ PDF và PPTX.")
    body = await file.read(50 * 1024 * 1024 + 1)
    if not body or len(body) > 50 * 1024 * 1024:
        raise HTTPException(413, "Tệp rỗng hoặc vượt quá 50 MB.")

    file_hash = hashlib.sha256(body).hexdigest()
    # Fast path: do not call Gemini again and do not insert any duplicate rows.
    with session_scope() as session:
        existing = session.scalar(
            select(Document)
            .where(Document.file_hash == file_hash)
            .options(selectinload(Document.drafts))
        )
        if existing:
            draft = latest_draft(existing)
            return {
                "document_id": str(existing.id),
                "filename": existing.file_name,
                "page_count": existing.page_count,
                "draft": draft_payload(draft),
                "preview": [],
                "approved": existing.status == "published",
                "deduplicated": True,
            }

    temporary = TEMP_DIR / f"{uuid.uuid4()}{suffix}"
    temporary.write_bytes(body)
    try:
        slides = extract_slides(temporary)
    except Exception as exc:
        raise HTTPException(422, f"Không đọc được tệp: {exc}") from exc
    finally:
        temporary.unlink(missing_ok=True)
    if not slides or not source_text(slides):
        raise HTTPException(422, "Không trích xuất được chữ từ tài liệu.")

    generated = create_ai_draft(slides)
    document = Document(
        file_name=Path(file.filename or "slides").name,
        file_hash=file_hash,
        file_size_bytes=len(body),
        page_count=len(slides),
        status="pending_review",
    )
    draft = ContentDraft(
        document=document,
        version=1,
        topic_title=generated["title"],
        summary=generated["summary"],
        citations=generated["citations"],
        source_page_start=min(generated["citations"]),
        source_page_end=max(generated["citations"]),
        confidence=Decimal(str(generated["confidence"])),
        status="pending_review",
    )
    chunks = [
        KnowledgeChunk(
            document=document,
            draft=draft,
            chunk_index=index,
            title=(
                next(
                    (
                        line.strip()
                        for line in slide["content"].splitlines()
                        if line.strip()
                    ),
                    f"Slide {slide['slide_number']}",
                )[:500]
            ),
            content=slide["content"],
            citation={"slides": [slide["slide_number"]]},
        )
        for index, slide in enumerate(slides)
        if slide["content"].strip()
    ]
    with session_scope() as session:
        session.add_all([document, draft, *chunks])
        try:
            session.flush()
        except IntegrityError:
            # Race-safe: another request inserted this same hash concurrently.
            session.rollback()
            existing = session.scalar(
                select(Document)
                .where(Document.file_hash == file_hash)
                .options(selectinload(Document.drafts))
            )
            if not existing:
                raise
            existing_draft = latest_draft(existing)
            return {
                "document_id": str(existing.id),
                "filename": existing.file_name,
                "page_count": existing.page_count,
                "draft": draft_payload(existing_draft),
                "preview": [],
                "approved": existing.status == "published",
                "deduplicated": True,
            }
        document_id = str(document.id)

    return {
        "document_id": document_id,
        "filename": document.file_name,
        "page_count": document.page_count,
        "draft": {**generated, "ai_generated": True, "version": 1},
        "preview": slides[:3],
        "approved": False,
        "deduplicated": False,
    }


@app.post("/api/documents/{document_id}/regenerate")
def regenerate(document_id: str):
    with session_scope() as session:
        document = get_document(session, document_id)
        current = latest_draft(document)
        if current.status == "approved":
            raise HTTPException(409, "Bản đã duyệt không được tạo lại.")
        # Schema does not store raw slides before approval. Use the existing,
        # source-grounded draft to create a deliberate new version.
        generated = normalize_draft(
            call_ai(
                f"""Chỉ diễn giải lại SOURCE dưới đây, không thêm kiến thức.
Trả JSON gồm title, summary, citations, confidence.

SOURCE:
[SLIDE {current.source_page_start}-{current.source_page_end}]
{current.summary}"""
            ),
            [
                {"slide_number": number, "content": current.summary}
                for number in current.citations
            ],
        )
        new_draft = ContentDraft(
            document=document,
            version=current.version + 1,
            topic_title=generated["title"],
            summary=generated["summary"],
            citations=generated["citations"],
            source_page_start=min(generated["citations"]),
            source_page_end=max(generated["citations"]),
            confidence=Decimal(str(generated["confidence"])),
            status="pending_review",
        )
        session.add(new_draft)
        session.flush()
        # Copy the already extracted source chunks to the new intentional version.
        for old_chunk in current.chunks:
            session.add(
                KnowledgeChunk(
                    document=document,
                    draft=new_draft,
                    chunk_index=old_chunk.chunk_index,
                    title=old_chunk.title,
                    content=old_chunk.content,
                    citation=old_chunk.citation,
                )
            )
        return {"draft": draft_payload(new_draft)}


@app.post("/api/documents/{document_id}/approve")
def approve(document_id: str, approval: Approval):
    with session_scope() as session:
        document = get_document(session, document_id)
        draft = latest_draft(document)

        # Idempotent endpoint: repeated approval performs no second insert.
        if document.status == "published" and draft.status == "approved":
            return {"approved": True, "already_saved": True}

        citations = sorted(set(approval.citations))
        if (
            not approval.title.strip()
            or not approval.summary.strip()
            or not citations
            or any(number < 1 or number > document.page_count for number in citations)
        ):
            raise HTTPException(400, "Nội dung hoặc citation không hợp lệ.")

        draft.topic_title = approval.title.strip()
        draft.summary = approval.summary.strip()
        draft.citations = citations
        draft.source_page_start = min(citations)
        draft.source_page_end = max(citations)
        draft.status = "approved"
        draft.reviewed_at = datetime.now(timezone.utc)
        document.status = "published"

        draft_chunks = list(draft.chunks)
        if not draft_chunks:
            session.add(
                KnowledgeChunk(
                    document=document,
                    draft=draft,
                    chunk_index=0,
                    title=draft.topic_title,
                    content=draft.summary,
                    citation={"slides": citations},
                    approved_by="teacher",
                )
            )
        else:
            for chunk in draft_chunks:
                chunk.approved_by = "teacher"
    return {"approved": True, "already_saved": False}


@app.post("/api/ask")
def ask(question: Question):
    if not question.question.strip():
        raise HTTPException(400, "Câu hỏi không được để trống.")
    with session_scope() as session:
        if question.document_id:
            document = get_document(session, question.document_id)
        else:
            document = session.scalar(
                select(Document)
                .where(Document.status == "published")
                .order_by(Document.created_at.desc())
                .options(selectinload(Document.chunks))
            )
            if not document:
                raise HTTPException(404, "Chưa có tài liệu được phát hành.")
        if document.status != "published":
            raise HTTPException(409, "Tài liệu chưa được phê duyệt.")
        chunks = relevant_chunks(question.question, document.chunks)
        if not chunks:
            raise HTTPException(404, "Tài liệu chưa có knowledge chunk.")
        context = "\n\n".join(
            f"[SLIDE {','.join(map(str, chunk.citation.get('slides', [])))}]\n"
            f"{chunk.title}\n{chunk.content}"
            for chunk in chunks
        )

    result = call_ai(
        f"""Chỉ trả lời QUESTION dựa trên SOURCE lấy từ knowledge_chunks.
Nếu không đủ căn cứ, trả citations=[] và nói rõ không tìm thấy; không đoán.
Trả JSON gồm answer, citations, grounded, confidence.

QUESTION: {question.question}

SOURCE:
{context}"""
    )
    allowed = {
        int(number)
        for chunk in chunks
        for number in chunk.citation.get("slides", [])
    }
    result["citations"] = sorted(
        {
            int(number)
            for number in result.get("citations", [])
            if str(number).isdigit() and int(number) in allowed
        }
    )
    result["grounded"] = bool(result["citations"])
    return result


app.mount("/static", StaticFiles(directory=FRONTEND), name="static")


@app.get("/")
def index():
    return FileResponse(FRONTEND / "index.html")
