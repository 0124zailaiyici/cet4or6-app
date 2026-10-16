# Convert answer-key PDFs into the .md form the extractors expect.
# Run with Anaconda Python (PyMuPDF as `fitz`).
#
#     D:\ANACONDA\python.exe tools/convert_answer_keys.py            # convert missing only
#     D:\ANACONDA\python.exe tools/convert_answer_keys.py --list      # show what would be written
#     D:\ANACONDA\python.exe tools/convert_answer_keys.py --overwrite # re-convert existing files
#
# ============================ READ THIS FIRST ============================
# This script OVERWRITES files in tmp/key_extracted/. An early version of it
# destroyed the whole 58-file corpus there in one run, and it was NOT recoverable:
# tmp/ is gitignored, no copy existed elsewhere on the machine, and roughly two
# dozen of those files could not be regenerated at all (their PDFs are image-only
# scans, or use subset fonts with no ToUnicode CMap, so PyMuPDF returns gibberish
# or nothing). The derived app data was already committed and is unaffected.
#
# Two guards now exist: conversion is limited to files that do not exist yet, and
# --overwrite must be passed explicitly. If you need to re-convert, copy the
# directory aside first.
# =========================================================================
#
# FORMAT - the part that matters
#   The extractors delimit sections by "# " headings and read the lines BETWEEN
#   them as the section body. So a file where every line carries "# " yields empty
#   bodies, and a file where prose is fragmented into headings loses its sections.
#   Two earlier attempts failed exactly this way:
#     1. prefix every line with "#"          -> every body was empty
#     2. detect headings by font size/bold   -> prose became headings, sections
#                                               fragmented (863 headings in one file)
#   This version marks a line as a heading only when it matches a STRUCTURAL
#   marker, which is deterministic and independent of font metrics.
#
# LIMITS - these PDFs cannot be converted here at all
#   Some answer keys are pure scans (no text layer), and some embed subset fonts
#   without a ToUnicode CMap so extraction yields "!"!"#$#$$!#" style gibberish.
#   Check the result with tmp/check_md_health.js; a usable file is >45% letters+CJK.
import fitz, os, re, sys

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pdf_dir = os.path.join(root, 'answer_keys')
out_dir = os.path.join(root, 'tmp', 'key_extracted')
os.makedirs(out_dir, exist_ok=True)

HEAD_PATTERNS = [
    re.compile(r'^[【\[].{1,30}[】\]]$'),                       # 【参考译文】 【范文评注】
    re.compile(r'^Part\s*[IVX]+', re.I),
    re.compile(r'^Section\s*[ABC]\b', re.I),
    re.compile(r'^(Writing|Translation|Listening|Reading Comprehension)\b', re.I),
    re.compile(r'^Questions?\s+\d'),
    re.compile(r'^(Passage|News Report|Conversation)\s+(One|Two|Three)\b', re.I),
    re.compile(r'^(听力|阅读|写作|翻译|答案详解|参考译文|难点注释|话题词汇|全文翻译|译文|范文|审题立意|思路框架|高分范文|精选词汇|常用句式|词性分析|结构框图)'),
    re.compile(r'^\d{1,2}\s*[.、]\s*(What|How|Why|Where|When|Who|Which)\b'),
]


def is_heading(t):
    return any(p.match(t) for p in HEAD_PATTERNS)


def page_lines(page):
    out = []
    for block in page.get_text('dict').get('blocks', []):
        if block.get('type') != 0:
            continue
        for line in block.get('lines', []):
            spans = line.get('spans', [])
            if not spans:
                continue
            text = ''.join(s.get('text', '') for s in spans).strip()
            if text:
                out.append(text)
    return out


def main():
    args = [a for a in sys.argv[1:]]
    overwrite = '--overwrite' in args
    listing = '--list' in args
    named = [a for a in args if a.endswith('.pdf')]

    pdfs = sorted(f for f in os.listdir(pdf_dir) if f.lower().endswith('.pdf'))
    existing = {f[:-3] for f in os.listdir(out_dir) if f.endswith('.md')}

    if named:
        todo = [f for f in pdfs if f in named and (overwrite or f[:-4] not in existing)]
    else:
        todo = [f for f in pdfs if overwrite or f[:-4] not in existing]

    print('answer_keys PDF: %d   key_extracted md: %d' % (len(pdfs), len(existing)))
    print('本次会写入: %d 个%s' % (len(todo), '  (--overwrite 已开启，将覆盖已有文件!)' if overwrite else ''))
    if not todo:
        print('没有需要转换的文件。已有文件不会被动到。')
        return
    if listing:
        for f in todo:
            print('  ' + f)
        return
    if overwrite:
        print('!! 覆盖前请确认已把 tmp/key_extracted 复制一份备份 !!')
    print('')

    for f in todo:
        doc = fitz.open(os.path.join(pdf_dir, f))
        lines, n_head = [], 0
        for page in doc:
            for t in page_lines(page):
                if is_heading(t):
                    lines.append('# ' + t)
                    n_head += 1
                else:
                    lines.append(t)
                lines.append('')
        total = len(lines) // 2
        with open(os.path.join(out_dir, f[:-4] + '.md'), 'w', encoding='utf-8') as fh:
            fh.write('\n'.join(lines))
        print('%-46s 页=%-3d 行=%-6d 标题=%-5d 正文=%-6d' %
              (f[:46], doc.page_count, total, n_head, total - n_head))
    print('\n完成。请用 tmp/check_md_health.js 检查是否有乱码/空文件。')


if __name__ == '__main__':
    main()
