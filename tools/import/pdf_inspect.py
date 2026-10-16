#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Diagnose a PDF's text layer BEFORE extracting from it.

WHY THIS EXISTS
Two of this project's worst data incidents came from extracting text out of a PDF that
was never going to yield usable text:

  * `server/pdfs/2017.06 第{1,2,3}套.pdf` are DOUBLE-TEXT-LAYER copies - each page renders
    the same content twice, so extraction interleaved two sets' writing tasks and the
    result looked plausible. (Root cause of the damaged writing prompts.)
  * Some `answer_keys/` PDFs use subset fonts with no ToUnicode CMap
    (`FzBookMaker0DlFont00+ZKYIq3-22`), so PyMuPDF returns `!"!"#$#$$!#` gibberish.
  * Others are pure image scans (0-186 chars) and need OCR, not extraction.

In all three cases "the extraction ran without error" - the damage was only visible later,
in the app. So: inspect first, extract second.

WHAT IT REPORTS (per page and per file)
  chars      characters PyMuPDF can read
  fonts      font names on the page
  latin%     share of letters+CJK among non-space characters (real prose ~0.85+,
             subset-font gibberish <0.3)
  dup%       share of lines that appear more than once (double text layer ~0.4+)

VERDICT
  OK           usable
  DOUBLE       double text layer - do NOT extract, find another copy
  GARBLED      subset font without ToUnicode - do NOT extract
  IMAGE        pure image scan - needs OCR, not extraction
  EMPTY        no text and no images

Usage (Anaconda python has PyMuPDF):
  D:\\ANACONDA\\python.exe tools/import/pdf_inspect.py <file-or-dir> [more...]

Writes tmp/pdf_inspect.txt (UTF-8) and prints an ASCII summary.
"""
import os
import re
import sys

try:
    import fitz  # PyMuPDF
except ImportError:
    print('need PyMuPDF: use D:\\ANACONDA\\python.exe')
    sys.exit(2)

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'tmp', 'pdf_inspect.txt')

LETTER = re.compile(r'[A-Za-z\u4e00-\u9fff]')

# Overlay detection thresholds, measured against server/pdfs (69 files, 2026-10):
#   geometric bbox overlap > 0.25  AND  longest common substring >= 15
# gives 10 DOUBLE / 0 borderline / 59 OK, and the 10 it flags are exactly the files whose
# extracted data actually had to be repaired (2015.06第1套, 2017.06x3, 2018.12x3,
# 2019.12x3). Pair count alone does not work: 2017.06第1套 has only 2 overlapping pairs
# and IS double-layered, while several clean files also have 2-3 incidental overlaps.
MIN_OVERLAP = 0.25
MIN_LCS = 15


def lcs_len(a, b):
    """Longest common substring length. Inputs are single lines, so DP is cheap."""
    if not a or not b:
        return 0
    best = 0
    prev = [0] * (len(b) + 1)
    for i in range(1, len(a) + 1):
        cur = [0] * (len(b) + 1)
        ai = a[i - 1]
        for j in range(1, len(b) + 1):
            if ai == b[j - 1]:
                cur[j] = prev[j - 1] + 1
                if cur[j] > best:
                    best = cur[j]
        prev = cur
    return best


def analyse_page(page):
    text = page.get_text() or ''
    stripped = text.strip()
    chars = len(stripped)
    fonts = set()
    try:
        d = page.get_text('dict')
        for b in d.get('blocks', []):
            for line in b.get('lines', []):
                for span in line.get('spans', []):
                    if span.get('font'):
                        fonts.add(span['font'])
    except Exception:
        pass

    nonspace = [c for c in stripped if not c.isspace()]
    latin = sum(1 for c in nonspace if LETTER.match(c))
    latin_ratio = (latin / len(nonspace)) if nonspace else 0.0

    lines = [l.strip() for l in stripped.split('\n') if len(l.strip()) >= 12]
    dup_ratio = 0.0
    if len(lines) >= 6:
        seen = {}
        for l in lines:
            seen[l] = seen.get(l, 0) + 1
        dup = sum(v for v in seen.values() if v > 1)
        dup_ratio = dup / len(lines)

    # Overlapping text layers: the reliable signal.
    #
    # Line-identical duplication (dup_ratio above) MISSES the common case, because two
    # superimposed layers usually wrap their text differently, so no line matches exactly.
    # Measured on `server/pdfs/2017.06四级真题第{1,2,3}套.pdf`: page 1 carries the writing
    # Directions TWICE at y=171 and y=179 with different line breaks
    # ("...specifications/features," vs "...features,condition"), so dup_ratio stayed 0.00
    # and the file looked clean.
    #
    # Two independent text layers on one page must occupy the same space AND carry the same
    # words, so require both: substantial bbox overlap, and a long common substring (which
    # survives differing line wrapping). Normal typesetting never does this.
    overlap_pairs = 0
    boxes = []
    try:
        d = page.get_text('dict')
        for b in d.get('blocks', []):
            if b.get('type') != 0:
                continue
            for line in b.get('lines', []):
                s = ''.join(sp.get('text', '') for sp in line.get('spans', [])).strip()
                if len(s) >= 8:
                    boxes.append((line['bbox'], s))
    except Exception:
        pass
    for i in range(len(boxes)):
        for j in range(i + 1, len(boxes)):
            (ax0, ay0, ax1, ay1), at = boxes[i]
            (bx0, by0, bx1, by1), bt = boxes[j]
            if at == bt:
                continue
            iw = min(ax1, bx1) - max(ax0, bx0)
            ih = min(ay1, by1) - max(ay0, by0)
            if iw <= 0 or ih <= 0:
                continue
            inter = iw * ih
            small = min((ax1 - ax0) * (ay1 - ay0), (bx1 - bx0) * (by1 - by0))
            if small <= 0 or inter / small <= MIN_OVERLAP:
                continue
            if lcs_len(at, bt) >= MIN_LCS:
                overlap_pairs += 1

    images = len(page.get_images(full=True))

    if chars < 100 and images > 0:
        verdict = 'IMAGE'
    elif chars < 40 and images == 0:
        verdict = 'EMPTY'
    elif latin_ratio < 0.30 and chars > 200:
        verdict = 'GARBLED'
    elif overlap_pairs >= 2 or dup_ratio >= 0.35:
        verdict = 'DOUBLE'
    else:
        verdict = 'OK'

    return {
        'chars': chars, 'fonts': sorted(fonts), 'latin': latin_ratio,
        'dup': dup_ratio, 'overlap': overlap_pairs, 'images': images, 'verdict': verdict,
    }


def analyse_file(path):
    doc = fitz.open(path)
    pages = [analyse_page(p) for p in doc]
    doc.close()
    verdicts = [p['verdict'] for p in pages]
    n = max(1, len(pages))

    # File-level verdict by MAJORITY, not by the worst page. A 15-page answer-key PDF with
    # one image-only cover page is not an "image scan", and calling it one would send the
    # reader looking for another copy for no reason. Pages that are bad are always listed
    # separately, and a minority of bad pages downgrades the verdict to PARTIAL so the
    # warning is still visible.
    worst = 'OK'
    for v in ['GARBLED', 'DOUBLE', 'IMAGE']:
        if verdicts.count(v) / n >= 0.5:
            worst = v
            break
    else:
        if verdicts.count('EMPTY') == n:
            worst = 'EMPTY'
        elif any(v != 'OK' for v in verdicts):
            worst = 'PARTIAL'

    fonts = sorted({f for p in pages for f in p['fonts']})
    total_chars = sum(p['chars'] for p in pages)
    bad = [(i + 1, pages[i]['verdict']) for i in range(len(pages)) if pages[i]['verdict'] != 'OK']
    return {
        'path': path, 'pages': len(pages), 'page_info': pages,
        'verdict': worst, 'fonts': fonts, 'chars': total_chars,
        'bad_pages': [b[0] for b in bad], 'bad_detail': bad,
    }


def collect(targets):
    files = []
    for t in targets:
        if os.path.isdir(t):
            for dirpath, _, names in os.walk(t):
                for n in sorted(names):
                    if n.lower().endswith('.pdf'):
                        files.append(os.path.join(dirpath, n))
        elif os.path.isfile(t) and t.lower().endswith('.pdf'):
            files.append(t)
        else:
            print('skip (not a pdf): ' + t)
    return files


ADVICE = {
    'OK': '可用',
    'PARTIAL': '多数页可用，但列出的页有问题 —— 若你要抽的内容正好在这些页上，换一份副本',
    'DOUBLE': '双文本层 - 不要从这里抽，换一份副本',
    'GARBLED': '子集字体无 ToUnicode - 抽出来是乱码，不要抽',
    'IMAGE': '纯图片扫描 - 需要 OCR，不是抽取',
    'EMPTY': '无文本也无图片',
}
VERDICT_ORDER = ['OK', 'PARTIAL', 'DOUBLE', 'GARBLED', 'IMAGE', 'EMPTY']


def main():
    targets = sys.argv[1:]
    if not targets:
        print('usage: pdf_inspect.py <file-or-dir> [...]')
        return 2
    files = collect(targets)
    if not files:
        print('no pdf found')
        return 2

    lines = []
    lines.append('=== PDF 文本层诊断 ===')
    lines.append('共 %d 个文件' % len(files))
    lines.append('')
    lines.append('%-52s %4s %7s %6s %6s %6s  %s' % ('文件', '页', '可读字符', 'latin%', 'dup%', '叠印', '结论'))
    summary = {}
    details = []
    for f in files:
        try:
            info = analyse_file(f)
        except Exception as e:
            lines.append('%-52s 打开失败: %s' % (os.path.basename(f)[:50], e))
            continue
        summary[info['verdict']] = summary.get(info['verdict'], 0) + 1
        n = max(1, len(info['page_info']))
        avg_latin = sum(p['latin'] for p in info['page_info']) / n
        avg_dup = sum(p['dup'] for p in info['page_info']) / n
        total_overlap = sum(p['overlap'] for p in info['page_info'])
        rel = os.path.relpath(f, ROOT)
        lines.append('%-52s %4d %7d %6.2f %6.2f %6d  %s' % (
            rel[-52:], info['pages'], info['chars'], avg_latin, avg_dup, total_overlap, info['verdict']))
        if info['verdict'] != 'OK':
            details.append((rel, info))

    lines.append('')
    lines.append('=== 汇总 ===')
    for k in VERDICT_ORDER:
        if k in summary:
            lines.append('  %-9s %3d 个  (%s)' % (k, summary[k], ADVICE[k]))

    if details:
        lines.append('')
        lines.append('=== 有问题的文件 ===')
        for rel, info in details:
            lines.append('  %s' % rel)
            lines.append('      结论 %s - %s' % (info['verdict'], ADVICE[info['verdict']]))
            if info['verdict'] == 'PARTIAL':
                lines.append('      问题页: %s' % ', '.join('%d(%s)' % (p, v) for p, v in info['bad_detail'][:20]))
            else:
                lines.append('      问题页: %s' % (info['bad_pages'][:20],))
            lines.append('      字体: %s' % (', '.join(info['fonts'][:6]) or '(无)'))

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines) + '\n')

    # ASCII-only console summary (the Windows console mangles Chinese).
    print('written tmp/pdf_inspect.txt   files=%d' % len(files))
    for k in VERDICT_ORDER:
        if k in summary:
            print('  %-8s %d' % (k, summary[k]))
    return 0


if __name__ == '__main__':
    sys.exit(main())
