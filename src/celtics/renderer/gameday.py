"""Render the user's Canva Gameday artwork with validated, editable game fields.
No fetching, credentials, filters, publishing, or changes to the Canva master.
"""
import hashlib
import json
import re
import sys
from pathlib import Path
from photo_image import MAX_PHOTO_BYTES, decode_photo

ASSETS = Path(__file__).resolve().parent.parent / 'assets' / 'gameday-v1'
FIELDS = {'nickname', 'bostonRecord', 'opponentRecord', 'date', 'time', 'venue', 'side', 'season'}


def validate(request):
    if not isinstance(request, dict) or set(request) != {'text', 'photoPath'}:
        raise ValueError('Invalid request.')
    text = request['text']
    if not isinstance(text, dict) or set(text) != FIELDS:
        raise ValueError('Invalid game fields.')
    for key, value in text.items():
        if not isinstance(value, str) or not value or len(value) > 150 or not re.fullmatch(r"[A-Z0-9 :.,'\-]+", value):
            raise ValueError('Unsupported game label.')
    for key in ['bostonRecord', 'opponentRecord']:
        if not re.fullmatch(r'(0|[1-9]\d{0,2})-(0|[1-9]\d{0,2})', text[key]):
            raise ValueError('Invalid team record.')
    if text['side'] not in ['VS', 'AT'] or text['season'] not in ['PRESEASON', 'REGULAR SEASON', 'PLAYOFFS']:
        raise ValueError('Invalid matchup.')
    if not re.fullmatch(r'[A-Z]{3} \d{1,2}, \d{4}', text['date']) or not re.fullmatch(r'(?:[1-9]|1[0-2]):[0-5]\d [AP]M ET', text['time']):
        raise ValueError('Invalid date or tipoff.')
    if not isinstance(request['photoPath'], str) or not request['photoPath'].strip() or len(request['photoPath']) > 4096:
        raise ValueError('Choose a photo.')
    return text, Path(request['photoPath'])


def render(request):
    text, path = validate(request)
    import pymupdf
    from fontTools.ttLib import TTFont
    layout = json.loads((ASSETS / 'layout.json').read_text())
    if layout.get('version') != 1 or set(layout.get('assets', {})) != {'artwork.pdf', 'labels.ttf'}:
        raise ValueError('Unsupported artwork.')
    for name, digest in layout['assets'].items():
        if hashlib.sha256((ASSETS / name).read_bytes()).hexdigest() != digest:
            raise ValueError('Artwork changed.')
    with path.open('rb') as handle:
        photo = decode_photo(handle.read(MAX_PHOTO_BYTES + 1))
    cream, green = (1, 232/255, 178/255), (0, 53/255, 31/255)
    with pymupdf.open(ASSETS / 'artwork.pdf') as doc, TTFont(ASSETS / 'labels.ttf') as font:
        page = doc[0]
        if len(doc) != 1 or tuple(page.rect) != (0, 0, 810, 1012.5):
            raise ValueError('Artwork size changed.')
        page.insert_font(fontname='GamedayLabels', fontfile=str(ASSETS / 'labels.ttf'))
        cmap, units = font.getBestCmap(), font['head'].unitsPerEm
        def width(value, size, tracking=0):
            if any(ord(c) not in cmap for c in value):
                raise ValueError('Unsupported lettering.')
            return sum(font['hmtx'].metrics[cmap[ord(c)]][0] for c in value) / units * size + max(0, len(value)-1)*tracking*size
        for key, value in text.items():
            if key in ('bostonRecord', 'opponentRecord'):
                value = value.replace('-', '\u2013')
            cx, baseline, size, max_width, tracking = layout['fields'][key]
            size *= min(1, max_width / width(value, size, tracking))
            if size < 14:
                raise ValueError('A game label does not fit the artwork.')
            if key in layout.get('verticalCenters', {}):
                glyphs = [font['glyf'][cmap[ord(c)]] for c in value if c != ' ']
                ymin = min(g.yMin for g in glyphs)
                ymax = max(g.yMax for g in glyphs)
                baseline = layout['verticalCenters'][key] + (ymin + ymax) / units * size / 2 - 0.325
            face = green if key == 'season' else cream
            left = cx - width(value, size, tracking)/2
            if key in layout.get('horizontalInkCenters', []):
                cursor, bounds = 0, []
                for char in value:
                    if char != ' ':
                        glyph = font['glyf'][cmap[ord(char)]]
                        bounds.append((cursor + glyph.xMin / units * size,
                                       cursor + glyph.xMax / units * size))
                    cursor += width(char, size) + tracking * size
                left = cx - (min(b[0] for b in bounds) + max(b[1] for b in bounds)) / 2 - 0.325
            for offset, opacity in [(0.65, .35), (0, 1)]:
                x = left
                for char in value:
                    page.insert_text((x+offset, baseline+offset), char, fontname='GamedayLabels', fontsize=size,
                                     color=face if opacity == 1 else (0, 0, 0), fill_opacity=opacity)
                    x += width(char, size) + tracking*size
        with pymupdf.open() as result:
            canvas = result.new_page(width=1080, height=1350)
            canvas.draw_rect(canvas.rect, color=None, fill=(1, 1, 1))
            scale = max(1080/photo.width, 1350/photo.height)
            w, h = photo.width*scale, photo.height*scale
            canvas.insert_image(pymupdf.Rect((1080-w)/2, (1350-h)/2, (1080+w)/2, (1350+h)/2), pixmap=photo)
            overlay = page.get_pixmap(matrix=pymupdf.Matrix(4/3, 4/3), alpha=True)
            canvas.insert_image(canvas.rect, pixmap=overlay)
            return canvas.get_pixmap(alpha=False).tobytes('png')


def main():
    try:
        raw = sys.stdin.buffer.read(16385)
        if len(raw) > 16384:
            raise ValueError('Request too large.')
        png = render(json.loads(raw))
    except Exception:
        sys.stderr.write('The Gameday post could not be rendered. Check the game, photo, and renderer setup.\n')
        return 1
    sys.stdout.buffer.write(png)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
