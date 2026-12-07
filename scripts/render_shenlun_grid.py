#!/usr/bin/env python3
"""将 JSON 中的标题和段落排进可打印方格；训练模板，不冒充某年官方答题卡。"""
import argparse
import json
import math
import re
import sys
from datetime import datetime
from html import escape
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo

OPEN = set('（《〈【〔「『“‘')
CLOSE = set('，。、；：？！）》〉】〕」』”’,.!?;:%‰')
ROOT = Path(__file__).resolve().parent.parent


def wrap_paragraph(text, columns, indent):
    # shortcut: 数字字母也逐字符占格；取得目标实卡的共格规则后再扩展。
    if text and text[0] in CLOSE:
        raise ValueError('原段落以闭标点开头，无法保持原文并避开行首，请先核对原文')
    tokens = []
    for part in re.findall(r'……|——|.', text):
        if tokens and (part[0] in CLOSE or tokens[-1][-1] in OPEN):
            tokens[-1] += part
        else:
            tokens.append(part)
    rows, row = [], [''] * indent
    for token in tokens:
        if len(token) > columns - indent:
            raise ValueError('连续标点过长，无法在保留原文的同时满足本模板换行规则')
        if len(row) + len(token) > columns:
            rows.append(row + [''] * (columns - len(row)))
            row = []
        row.extend(token)
    if row:
        rows.append(row + [''] * (columns - len(row)))
    return rows


def layout(spec):
    if not isinstance(spec, dict):
        raise ValueError('输入须为 JSON 对象')
    columns, capacity_rows = spec.get('columns', 25), spec.get('rows', 40)
    if type(columns) is not int or not 20 <= columns <= 40:
        raise ValueError('columns 须为 20–40 的整数')
    if type(capacity_rows) is not int or not 1 <= capacity_rows <= 200:
        raise ValueError('rows 须为 1–200 的整数')
    title, paragraphs = spec.get('title', ''), spec.get('paragraphs')
    if not isinstance(title, str) or not isinstance(paragraphs, list) or not paragraphs:
        raise ValueError('title 须为文本，paragraphs 须为非空段落数组')
    texts = [title] + paragraphs
    if any(not isinstance(t, str) or any(ord(c) < 32 for c in t) for t in texts):
        raise ValueError('每项须为单行文本；段落之间用数组分隔，不要传 Markdown 或换行控制符')
    texts = [t.strip() for t in texts]
    if any(not t for t in texts[1:]) or sum(map(len, texts)) > 10000:
        raise ValueError('段落不能为空，全文最多 10000 个字符')
    rows = []
    if texts[0]:
        for row in wrap_paragraph(texts[0], columns, 0):
            chars = [c for c in row if c != '']
            left = (columns - len(chars)) // 2
            rows.append([''] * left + chars + [''] * (columns - left - len(chars)))
    for paragraph in texts[1:]:
        rows.extend(wrap_paragraph(paragraph, columns, 2))
    last_column = max(i + 1 for i, ch in enumerate(rows[-1]) if ch != '')
    counts = [sum(not c.isspace() for c in t) for t in texts]
    return rows, {
        'template': '训练模板；未核定为广东某年官方答题卡',
        'columns': columns, 'capacity_rows': capacity_rows,
        'capacity_cells': columns * capacity_rows,
        'title_characters': counts[0], 'body_characters': sum(counts[1:]),
        'text_characters_including_punctuation': sum(counts),
        'used_rows': len(rows), 'last_column': last_column,
        'last_cell_position': (len(rows) - 1) * columns + last_column,
        'overflow': len(rows) > capacity_rows,
        'rules': '每个字符一格（数字字母也各一格）；段首空2格；标点成组移行，留白不挤字；省略号和破折号各2格',
    }


def page_svg(rows, info, start, page, pages):
    columns = info['columns']
    size, pitch, left, top = 1000 / columns, 58, 100, 260
    red = '#b84444'
    result = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1754" viewBox="0 0 1240 1754">',
        '<rect width="1240" height="1754" fill="white"/>',
        '<g font-family="Noto Serif CJK SC,serif" fill="#222">',
    ]

    def text(x, y, content, font_size=23, color='#222', anchor='start'):
        result.append(f'<text x="{x:g}" y="{y:g}" font-size="{font_size:g}" fill="{color}" text-anchor="{anchor}">{escape(str(content))}</text>')

    text(100, 100, '申论方格排版 · 训练样张', 36, red)
    text(100, 150, f"每行 {columns} 格 · 设定答题区 {info['capacity_rows']} 行 / {info['capacity_cells']} 格")
    text(100, 192, '格式用于训练；不代表已核实的某年广东实卡。每页最多展示20行。', 20, '#666')
    for local_row, row in enumerate(rows):
        global_row = start + local_row + 1
        y = top + local_row * pitch
        text(78, y + size * .72, global_row, 17, red, 'end')
        for i in range(columns + 1):
            x = left + i * size
            result.append(f'<path d="M{x:g},{y:g}v{size:g}" stroke="{red}" stroke-width="1"/>')
        result.append(f'<path d="M{left},{y:g}h1000 M{left},{y + size:g}h1000" stroke="{red}" stroke-width="1"/>')
        for col, char in enumerate(row):
            if char:
                text(left + (col + .5) * size, y + size * .76, char, size * .72, '#222', 'middle')
        if global_row % 4 == 0:
            text(1110, y + size * .72, global_row * columns, 16, red)
        if global_row == info['capacity_rows']:
            text(100, y + size + 14, '设定答题区到此结束', 12, red)
        if global_row > info['capacity_rows']:
            text(1142, y + size * .72, '超格', 16, red)
    text(100, 1510, f"原文（含标点、不含空白）：{info['text_characters_including_punctuation']} 字；实际占 {info['used_rows']} 行。", 21)
    text(100, 1548, f"末字在第 {info['used_rows']} 行第 {info['last_column']} 格，即第 {info['last_cell_position']} 格位置。", 21)
    text(100, 1590, '按字符逐格排版；标点避行首采用移行留白，数字与字母不合并格。', 18, '#666')
    text(100, 1622, '占格与字符数不同，不能仅凭末字所在格位判断题目字数是否合格。', 18, '#666')
    text(1140, 1680, f'{page} / {pages}', 20, red, 'end')
    result.append('</g></svg>')
    return ''.join(result)


def render(spec, output):
    import cairosvg
    import fitz

    rows, info = layout(spec)
    total_rows = max(len(rows), info['capacity_rows'])
    rows += [[''] * info['columns'] for _ in range(total_rows - len(rows))]
    pages = math.ceil(total_rows / 20)
    output.mkdir(parents=True, exist_ok=False)
    images, pdf = [], fitz.open()
    try:
        for page in range(pages):
            svg = page_svg(rows[page * 20:(page + 1) * 20], info, page * 20, page + 1, pages)
            image_path = output / f'page-{page + 1:02}.png'
            (output / f'page-{page + 1:02}.svg').write_text(svg, encoding='utf-8')
            cairosvg.svg2png(bytestring=svg.encode(), write_to=str(image_path))
            sheet = pdf.new_page(width=595.28, height=841.89)
            sheet.insert_image(sheet.rect, filename=str(image_path))
            images.append(str(image_path.resolve()))
        pdf.save(output / 'answer-sheet.pdf')
    finally:
        pdf.close()
    (output / 'input.json').write_text(json.dumps(spec, ensure_ascii=False, indent=2), encoding='utf-8')
    (output / 'layout.json').write_text(json.dumps({'summary': info, 'cells': rows}, ensure_ascii=False, indent=2), encoding='utf-8')
    return {'ok': True, 'summary': info, 'images': images, 'pdf': str((output / 'answer-sheet.pdf').resolve())}


def self_test():
    for columns in (20, 25):
        for text in ('甲' * 23 + '，乙。', '甲' * 24 + '“乙”。', '甲' * 23 + '……乙——丙。', '<script>甲&乙</script>'):
            rows = wrap_paragraph(text, columns, 2)
            assert all(len(row) == columns for row in rows)
            assert ''.join(c for row in rows for c in row) == text
            assert all(next((c for c in row if c), '') not in CLOSE for row in rows)
            assert all(next((c for c in reversed(row) if c), '') not in OPEN for row in rows)
    rows, info = layout({'title': '标题', 'paragraphs': ['甲' * 48], 'rows': 2})
    assert rows[0][11:13] == ['标', '题']
    assert rows[1][:2] == ['', ''] and info['used_rows'] == 3
    assert info['overflow'] and info['last_cell_position'] == 75
    assert info['text_characters_including_punctuation'] == 50
    rows, info = layout({'title': '长标题' * 20, 'paragraphs': ['正文。']})
    assert ''.join(c for row in rows for c in row) == '长标题' * 20 + '正文。'
    assert info['used_rows'] == 4
    rows, info = layout({'paragraphs': ['甲' * 1000]})
    assert info['overflow'] and info['used_rows'] == 41
    for spec in ({}, {'paragraphs': ['甲\n乙']}, {'paragraphs': ['甲'], 'columns': True}, {'paragraphs': ['，甲']}):
        try:
            layout(spec)
        except ValueError:
            pass
        else:
            raise AssertionError('未拒绝不合法输入')
    print('self-test: PASS (原文保全、20/25列、标点禁则、标题、缩进、超格、非法输入)')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--spec-file', type=Path, help='UTF-8 JSON；不传则从标准输入读取')
    parser.add_argument('--output-dir', type=Path, help='输出到一个尚不存在的目录')
    parser.add_argument('--self-test', action='store_true')
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    try:
        spec = json.loads(args.spec_file.read_text('utf-8') if args.spec_file else sys.stdin.read())
        stamp = datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y%m%d-%H%M%S')
        output = args.output_dir or ROOT / 'public/q-images/shenlun' / f'{stamp}-{uuid4().hex[:8]}'
        result = render(spec, output)
        public = ROOT / 'public'
        if output.resolve().is_relative_to(public.resolve()):
            result['markdown'] = [f'![申论方格第{i + 1}页](/{Path(path).relative_to(public.resolve()).as_posix()})' for i, path in enumerate(result['images'])]
            result['pdf_url'] = '/' + Path(result['pdf']).relative_to(public.resolve()).as_posix()
        print(json.dumps(result, ensure_ascii=False))
    except (ValueError, OSError, ImportError) as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False))
        raise SystemExit(1)


if __name__ == '__main__':
    main()
