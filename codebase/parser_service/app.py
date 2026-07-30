from __future__ import annotations

import asyncio
import hashlib
import json
import os
import tempfile
import time
from pathlib import Path
from typing import Any

import pymupdf4llm
from fastapi import FastAPI, File, HTTPException, Response, UploadFile


MAX_FILE_SIZE = int(os.getenv("MAX_PDF_SIZE_MB", "50")) * 1024 * 1024
MAX_CHUNK_CHARS = int(os.getenv("MAX_CHUNK_CHARS", "6000"))
CHUNK_OVERLAP_CHARS = int(os.getenv("CHUNK_OVERLAP_CHARS", "300"))

app = FastAPI(
    title="VLearn PyMuPDF4LLM Parser",
    version="1.0.0",
    description="Local PDF-to-Markdown parser for the VLearn ingestion pipeline.",
)


def json_safe(value: Any) -> Any:
    """Convert PyMuPDF-specific values into JSON-safe primitives."""
    return json.loads(json.dumps(value, ensure_ascii=False, default=str))


def split_markdown(text: str) -> list[str]:
    """Split an oversized page while keeping a small overlap for retrieval."""
    normalized = text.strip()
    if not normalized:
        return []
    if len(normalized) <= MAX_CHUNK_CHARS:
        return [normalized]

    chunks: list[str] = []
    start = 0
    while start < len(normalized):
        hard_end = min(start + MAX_CHUNK_CHARS, len(normalized))
        end = hard_end
        if hard_end < len(normalized):
            paragraph_break = normalized.rfind("\n\n", start, hard_end)
            line_break = normalized.rfind("\n", start, hard_end)
            candidate = max(paragraph_break, line_break)
            if candidate > start + (MAX_CHUNK_CHARS // 2):
                end = candidate

        chunk = normalized[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(normalized):
            break
        start = max(end - CHUNK_OVERLAP_CHARS, start + 1)
    return chunks


def parse_pdf(file_path: str, original_name: str, sha256: str) -> dict[str, Any]:
    started = time.perf_counter()
    try:
        pages = pymupdf4llm.to_markdown(
            file_path,
            page_chunks=True,
            use_ocr=True,
            force_ocr=False,
            show_progress=False,
            write_images=False,
            embed_images=False,
            page_separators=False,
        )
    except Exception as error:
        raise RuntimeError(f"PyMuPDF4LLM không parse được PDF: {error}") from error

    if not isinstance(pages, list):
        raise RuntimeError("PyMuPDF4LLM không trả về page chunks.")

    chunks: list[dict[str, Any]] = []
    empty_pages = 0
    total_chars = 0

    for fallback_page_number, page in enumerate(pages, start=1):
        metadata = page.get("metadata") or {}
        page_number = int(
            metadata.get("page_number")
            or metadata.get("page")
            or fallback_page_number
        )
        markdown = str(page.get("text") or "").strip()
        if not markdown:
            empty_pages += 1
            continue

        page_metadata = {
            "documentTitle": metadata.get("title") or "",
            "author": metadata.get("author") or "",
            "format": metadata.get("format") or "",
            "pageCount": metadata.get("page_count") or len(pages),
            "tocItems": page.get("toc_items") or [],
            "pageBoxes": page.get("page_boxes") or metadata.get("page_boxes") or {},
        }

        for chunk_index, chunk_text in enumerate(split_markdown(markdown)):
            total_chars += len(chunk_text)
            chunks.append(
                {
                    "pageNumber": page_number,
                    "chunkIndex": chunk_index,
                    "markdown": chunk_text,
                    "charCount": len(chunk_text),
                    "metadata": json_safe(page_metadata),
                }
            )

    if not chunks:
        raise RuntimeError(
            "PDF không tạo được nội dung chữ. Hãy kiểm tra OCR hoặc chất lượng file."
        )

    version = str(getattr(pymupdf4llm, "__version__", "unknown"))
    return {
        "parser": {"name": "pymupdf4llm", "version": version},
        "file": {"name": original_name, "sha256": sha256},
        "stats": {
            "pageCount": len(pages),
            "chunkCount": len(chunks),
            "emptyPageCount": empty_pages,
            "totalChars": total_chars,
            "parseDurationMs": round((time.perf_counter() - started) * 1000),
        },
        "chunks": chunks,
    }


@app.get("/", include_in_schema=False)
async def root() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "VLearn PyMuPDF4LLM Parser",
        "health": "/health",
        "apiDocs": "/docs",
        "parseEndpoint": "POST /parse",
    }


@app.get("/favicon.ico", include_in_schema=False)
async def favicon() -> Response:
    return Response(status_code=204)


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "parser": "pymupdf4llm",
        "version": str(getattr(pymupdf4llm, "__version__", "unknown")),
    }


@app.post("/parse")
async def parse(file: UploadFile = File(...)) -> dict[str, Any]:
    filename = Path(file.filename or "document.pdf").name
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Chỉ hỗ trợ file PDF.")

    sha256 = hashlib.sha256()
    total_size = 0
    temporary_path: str | None = None

    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=".pdf") as temporary:
            temporary_path = temporary.name
            first_bytes = b""
            while content := await file.read(1024 * 1024):
                if not first_bytes:
                    first_bytes = content[:5]
                total_size += len(content)
                if total_size > MAX_FILE_SIZE:
                    raise HTTPException(
                        status_code=413,
                        detail=f"PDF vượt quá giới hạn {MAX_FILE_SIZE // 1024 // 1024} MB.",
                    )
                sha256.update(content)
                temporary.write(content)

        if first_bytes != b"%PDF-":
            raise HTTPException(status_code=400, detail="PDF signature không hợp lệ.")

        return await asyncio.to_thread(
            parse_pdf,
            temporary_path,
            filename,
            sha256.hexdigest(),
        )
    except HTTPException:
        raise
    except RuntimeError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        await file.close()
        if temporary_path:
            Path(temporary_path).unlink(missing_ok=True)
