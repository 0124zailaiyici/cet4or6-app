# Render a PDF's pages to PNGs, for OCR of image-only PDFs.
#
# Needed because several 解析 PDFs in answer_keys/ are pure scans: every page is
# one full-page image and the only real text is the page number. tools/win_ocr_pages.ps1
# then reads these PNGs with the Windows built-in OCR engine.
#
# USAGE (Anaconda Python has PyMuPDF as `fitz`)
#   D:\ANACONDA\python.exe tools/render_pdf_pages.py <pdf> <outdir> [dpi] [first] [last]
#
# NOTE on dpi: 300 is the default. Raising it to 600 did NOT improve the Windows
# OCR on 2023.06 set 1 - the damaged-word rate went from 10.09% to 12.99%.
import fitz, os, sys

if len(sys.argv) < 3:
    print(__doc__ or 'usage: render_pdf_pages.py <pdf> <outdir> [dpi] [first] [last]')
    sys.exit(2)

src = sys.argv[1]
outdir = sys.argv[2]
dpi = int(sys.argv[3]) if len(sys.argv) > 3 else 300
first = int(sys.argv[4]) if len(sys.argv) > 4 else 0
last = int(sys.argv[5]) if len(sys.argv) > 5 else -1

os.makedirs(outdir, exist_ok=True)
doc = fitz.open(src)
end = doc.page_count if last < 0 else min(last + 1, doc.page_count)
for i in range(first, end):
    pix = doc[i].get_pixmap(dpi=dpi)
    p = os.path.join(outdir, 'p%02d.png' % i)
    pix.save(p)
    print('p%02d  %dx%d  %.0f KB' % (i, pix.width, pix.height, os.path.getsize(p) / 1024))
print('rendered %d page(s) at %d dpi into %s' % (end - first, dpi, outdir))
