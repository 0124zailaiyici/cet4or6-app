# Extract CET-4 listening transcripts (原文) from the 解析 PDFs the original
# pipeline never converted. DRY RUN - writes a report + JSON only.
#
# Two segmentation strategies, because the PDFs differ:
#   heading-driven : "News Report One" .. "Passage Three" headings exist
#                    (原文 may sit before OR after that material's Questions marker)
#   marker-driven  : only "Questions N and M are based on the ..." markers exist
#
# The English filter is ASCII-only on purpose. In 2021062 / 2021122 the Chinese
# analysis is OCR'd into non-CJK gibberish ("[ffffil ffil11*᝹M" - Khmer, Lao and
# private-use codepoints), so a CJK test does NOT exclude it. Restricting body
# lines to printable ASCII plus common typographic punctuation does.
#
# Noise handled (all observed in the real files):
#   ,1. What ... ?        question stem preceded by stray punctuation
#   10 / 11 / 25          page numbers on their own line
#   Max,on Tuesday.He     missing space after punctuation (2015.12 PDF)
#   (12-1) (12-2)         multi-part anchor meaning question 12
#   (l) (I)               OCR reads 1 as l/I
#   PasSage Three         OCR case error in a heading
#   based oo the          OCR reads "on" as "oo" in a Questions marker

import fitz, os, re, json

root = r'D:\demo\AI\my-app\opencode\sutdy_english'

MATERIALS = [
    ('News Report One',   [1, 2]),
    ('News Report Two',   [3, 4]),
    ('News Report Three', [5, 6, 7]),
    ('Conversation One',  [8, 9, 10, 11]),
    ('Conversation Two',  [12, 13, 14, 15]),
    ('Passage One',       [16, 17, 18]),
    ('Passage Two',       [19, 20, 21]),
    ('Passage Three',     [22, 23, 24, 25]),
]

TARGETS = [
    ('2015122', '2015.12英语四级解析第2套.pdf'),
    ('2018062', '2018年6月英语四级真题答案解析（卷二）.pdf'),
    ('2021062', '2021年6月英语四级解析第二套.pdf'),
    ('2021122', '2021.12英语四级解析第2套.pdf'),
]

HEAD_RE = re.compile(r'^(news\s*report|conversation|passage)\s*(one|two|three)\s*$', re.I)
# tolerate OCR: "based on the" / "based oo the" / "based or the"
MARK_RE = re.compile(r'^Questions?\s+(\d{1,2})\s*(?:and|to|-|–|—)\s*(\d{1,2})\s*(?:are|is)\s+based\s+o\w?\s+the\b', re.I)
BOUND_RE = re.compile(r'^(Reading\s*Comprehension|Part\s*I{1,3}V?\b|Section\s*[ABC]\s*$)', re.I)
# Full-width punctuation that legitimately appears inside otherwise-English lines.
FULLWIDTH = {'，': ',', '。': '.', '？': '?', '！': '!', '；': ';', '：': ':',
             '（': '(', '）': ')', '“': '"', '”': '"', '‘': "'", '’': "'",
             '、': ',', '－': '-', '　': ' '}
# A body line must be PREDOMINANTLY Latin. A strict "must be pure ASCII" test
# wrongly drops English lines that carry one full-width comma (2018.06卷二 L269),
# while a CJK test wrongly keeps the OCR gibberish Chinese in 2021062/2021122
# ("[ffffil ffil11*᝹M" - Khmer/Lao/private-use, not CJK). A ratio separates both.
LATIN_RE = re.compile(r'[A-Za-z]')
MIN_LATIN_RATIO = 0.70
STEM_RE = re.compile(r'^[^A-Za-z]{0,3}\d{1,2}\s*[.、]\s*\S.*[?？]\s*$')
# A stem may wrap over several lines, so its FIRST line often has no question
# mark ("9. What do we learn about the" / "man from the conversation?").
# Requiring the leading number to be one of THIS material's questions keeps
# ordinary prose such as "25 centuries ago" from being mistaken for a stem.
#
# The prefix class must EXCLUDE digits: with [^A-Za-z]{0,3} the prefix swallows
# the first digit of a two-digit number, so "10. What" parses as prefix "1" plus
# question 0 and never matches the material's question range.
STEM_START_RE = re.compile(r'^[^A-Za-z0-9]{0,3}(\d{1,2})\s*[.、]\s*[A-Z]')
OPT_RE = re.compile(r'^[A-D]\s*[）).、]\s')
DIGITS_RE = re.compile(r'^\d{1,3}$')
STOP_RE = re.compile(r'^(答案|详解|解析|未听先知|听前预测|做题提示|听力原文|参考译文|译文|【|Section|Part|Questions?)', re.I)
# [1] (1) (l) (12-1) (12-2) (5-l)  -- the part after '-' can itself be an OCR'd 1
ANCHOR_RE = re.compile(r'[\[(]\s*(\d{1,2}|l|I|i)\s*(?:-\s*(?:\d+|l|I|i))?\s*[\])]')
SENT_END_RE = re.compile(r'[.?!](?=\s|$)')


def pdf_lines(name):
    doc = fitz.open(os.path.join(root, 'answer_keys', name))
    lines = []
    for page in doc:
        for ln in page.get_text('text').splitlines():
            t = ln.strip()
            if t:
                lines.append(t)
    return lines


def repair_spacing(s):
    s = re.sub(r'([,;:!?])([A-Za-z])', r'\1 \2', s)
    s = re.sub(r'\.([A-Z])', r'. \1', s)
    s = re.sub(r'([A-Za-z])\.(\d)', r'\1. \2', s)   # 'centuries.25' -> 'centuries. 25'
    s = re.sub(r'\s+([,.;:!?])', r'\1', s)
    s = re.sub(r'\s{2,}', ' ', s)
    return s.strip()


def normalize(l):
    """map full-width punctuation to ASCII, then drop any residual non-ASCII"""
    for a, b in FULLWIDTH.items():
        l = l.replace(a, b)
    return ''.join(c for c in l if '\x20' <= c <= '\x7e')


def latin_ratio(l):
    nonspace = [c for c in l if not c.isspace()]
    if not nonspace:
        return 0.0
    return len(LATIN_RE.findall(l)) / len(nonspace)


def is_body(l):
    if latin_ratio(l) < MIN_LATIN_RATIO:
        return False
    l = normalize(l)
    if DIGITS_RE.match(l):
        return False
    if STEM_RE.match(l) or OPT_RE.match(l) or STOP_RE.match(l) or HEAD_RE.match(l) or MARK_RE.match(l):
        return False
    return True


def find_headings(lines):
    hits, seen = [], set()
    for i, l in enumerate(lines):
        m = HEAD_RE.match(l)
        if not m:
            continue
        key = m.group(1).lower().replace(' ', '') + m.group(2).lower()
        for name, qs in MATERIALS:
            if name.lower().replace(' ', '') == key and name not in seen:
                seen.add(name)
                hits.append((i, name, qs))
    hits.sort(key=lambda x: x[0])
    return hits


def find_markers(lines):
    return [(i, int(m.group(1)), int(m.group(2)))
            for i, l in enumerate(lines) for m in [MARK_RE.match(l)] if m]


def listening_end(lines, start):
    """first Reading/Part boundary after the listening section begins"""
    for j in range(start + 1, len(lines)):
        if re.match(r'^Reading\s*Comprehension', lines[j], re.I):
            return j
        if re.match(r'^Part\s*I{1,3}V?\b', lines[j], re.I) and j > start + 20:
            return j
    return len(lines)


def collect_anchors(text, qs):
    a = {}
    for m in ANCHOR_RE.finditer(text):
        raw = m.group(1)
        q = 1 if raw.lower() in ('l', 'i') else int(raw)
        if q in qs and q not in a:
            a[q] = m.start()
    return a


def highlight_for(text, off):
    if off is None or off >= len(text):
        return ''
    tail = ANCHOR_RE.sub('', text[off:], count=1).lstrip()
    m = SENT_END_RE.search(tail)
    return (tail[:m.end()] if m else tail[:200]).strip()


def build(code, fname, report):
    lines = pdf_lines(fname)
    heads = find_headings(lines)
    marks = find_markers(lines)
    mode = 'heading' if len(heads) >= 8 else 'marker'
    report.append('  行数 %d  标题 %d  标记 %d  -> %s 模式' % (len(lines), len(heads), len(marks), mode))

    segs = []
    if mode == 'heading':
        for k, (idx, name, qs) in enumerate(heads):
            end = heads[k + 1][0] if k + 1 < len(heads) else listening_end(lines, idx)
            segs.append((name, qs, idx + 1, end))
    else:
        stop = listening_end(lines, marks[0][0])
        marks = [m for m in marks if m[0] < stop]
        # pad to 8 using the standard ranges
        have = [(a, b) for _, a, b in marks]
        for name, qs in MATERIALS:
            if (qs[0], qs[-1]) not in have:
                marks.append((None, qs[0], qs[-1]))
        marks.sort(key=lambda m: m[1])
        for k, (idx, a, b) in enumerate(marks):
            start = (idx + 1) if idx is not None else None
            end = marks[k + 1][0] if k + 1 < len(marks) and marks[k + 1][0] is not None else stop
            qs = [q for q in range(a, b + 1)]
            name = next((n for n, qq in MATERIALS if qq == qs), 'Q%d-%d' % (a, b))
            if start is None:
                report.append('    !! %s 没有 Questions 标记，跳过' % name)
                continue
            segs.append((name, qs, start, end))

    mats = []
    for name, qs, start, end in segs:
        # In every layout seen (2015.12 heading+A, 2018.06 heading+B, 2021.06/12
        # marker), the transcript comes BEFORE this material's question stems.
        # Stopping at the first stem therefore drops the stems, the A-D options
        # and the Chinese analysis in one move - including the OCR'd-to-gibberish
        # analysis that a Latin-ratio test cannot recognise as Chinese.
        body = []
        for i in range(start, end):
            l = lines[i]
            m = STEM_START_RE.match(l)
            if m and int(m.group(1)) in qs:
                break
            if is_body(l):
                body.append(normalize(l))
        raw = repair_spacing(' '.join(body))
        anchors = collect_anchors(raw, qs)
        hl = {}
        for q in qs:
            h = highlight_for(raw, anchors.get(q))
            if h:
                hl[q] = h
        # existing data keeps 原文 free of anchors, so strip them for the text
        text = repair_spacing(ANCHOR_RE.sub('', raw))
        # every highlight must still be findable in the cleaned text
        for q, h in list(hl.items()):
            if h not in text:
                report.append('    !! Q%d 高亮在正文里找不到，已丢弃: %s' % (q, h[:60]))
                del hl[q]
        mats.append({'name': name, 'questions': qs, 'text': text,
                     'highlights': {str(k): v for k, v in hl.items()}})
        report.append('    %-18s 题 %-14s 原文 %4d 字  高亮 %s'
                      % (name, str(qs), len(text), sorted(hl.keys())))
        report.append('        %s' % text[:100])
    return mats


def main():
    report, parsed = [], {}
    for code, fname in TARGETS:
        p = os.path.join(root, 'answer_keys', fname)
        report.append('=' * 74)
        report.append('%s   <- %s' % (code, fname))
        if not os.path.exists(p):
            report.append('  MISSING')
            continue
        mats = build(code, fname, report)
        parsed[code] = mats
        miss = [q for m in mats for q in m['questions'] if str(q) not in m['highlights']]
        report.append('  材料 %d  缺高亮: %s' % (len(mats), miss if miss else '无'))
        report.append('')
    with open(os.path.join(root, 'tmp', 'extracted_listening_report.txt'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(report))
    with open(os.path.join(root, 'tmp', 'extracted_listening.json'), 'w', encoding='utf-8') as f:
        json.dump(parsed, f, ensure_ascii=False, indent=1)
    print('written tmp/extracted_listening_report.txt + .json')
    for code, mats in parsed.items():
        print('  %s  materials=%d  chars=%d' % (code, len(mats), sum(len(m['text']) for m in mats)))


main()
