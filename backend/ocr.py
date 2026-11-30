import os
import shutil
import subprocess
from pathlib import Path

import pymupdf
from fastapi import HTTPException


def ocr_text(pdf_page):
    executable = os.getenv("VOXPDF_TESSERACT") or shutil.which("tesseract")
    if not executable and os.name == "nt":
        candidate = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Tesseract-OCR" / "tesseract.exe"
        if candidate.is_file():
            executable = str(candidate)
    if not executable:
        raise HTTPException(503, "Instale o Tesseract e os idiomas português e inglês para usar o OCR.")
    dpi = min(200, max(10, int(2400 * 72 / max(pdf_page.rect.width, pdf_page.rect.height))))
    pixels = pdf_page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY, alpha=False)
    try:
        result = subprocess.run(
            [executable, "stdin", "stdout", "-l", os.getenv("VOXPDF_OCR_LANGUAGE", "por+eng")],
            input=pixels.tobytes("png"), capture_output=True, timeout=90, check=True,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except (subprocess.SubprocessError, OSError) as error:
        raise HTTPException(503, "O OCR falhou. Confira a instalação do Tesseract e dos idiomas configurados.") from error
    return result.stdout.decode("utf-8", errors="replace")
