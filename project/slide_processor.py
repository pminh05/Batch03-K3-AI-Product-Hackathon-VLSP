from pathlib import Path

import fitz


def extract_slides(file_path) -> list[dict]:
    path = Path(file_path)
    if path.suffix.lower() == ".pdf":
        with fitz.open(path) as document:
            return [
                {
                    "slide_number": index + 1,
                    "content": page.get_text("text", sort=True).strip(),
                }
                for index, page in enumerate(document)
            ]
    if path.suffix.lower() == ".pptx":
        from pptx import Presentation

        result = []
        for index, slide in enumerate(Presentation(path).slides):
            parts = []
            for shape in slide.shapes:
                if getattr(shape, "has_text_frame", False):
                    parts.extend(
                        p.text.strip()
                        for p in shape.text_frame.paragraphs
                        if p.text.strip()
                    )
                if getattr(shape, "has_table", False):
                    parts.extend(
                        " | ".join(cell.text.strip() for cell in row.cells)
                        for row in shape.table.rows
                    )
            if slide.has_notes_slide:
                notes = slide.notes_slide.notes_text_frame.text.strip()
                if notes:
                    parts.append(f"Ghi chú: {notes}")
            result.append(
                {"slide_number": index + 1, "content": "\n".join(parts)}
            )
        return result
    raise ValueError("Chỉ hỗ trợ PDF và PPTX.")
