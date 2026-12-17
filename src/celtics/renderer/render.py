"""Local PNG renderer. Reads one JSON request from stdin; writes PNG to stdout.

The TypeScript caller supplies text derived from a validated, saved game.
This worker never fetches games/photos, saves reviews, or approves a post.
"""
import hashlib
import json
import re
import sys
from datetime import datetime
from pathlib import Path


ASSETS = Path(__file__).resolve().parent.parent / "assets" / "scorecard-v1"
MAX_PHOTO_BYTES = 10_485_760
MAX_PHOTO_PIXELS = 40_000_000


def validate_request(request):
    if not isinstance(request, dict) or set(request) != {"text", "photoPath"}:
        raise ValueError("Invalid render request.")
    text = request["text"]
    if not isinstance(text, dict) or set(text) != {"boston", "opponent", "nickname", "date", "status"}:
        raise ValueError("Invalid game text.")
    for key in ("boston", "opponent"):
        if not isinstance(text[key], str) or not re.fullmatch(r"0|[1-9][0-9]{0,2}", text[key]):
            raise ValueError("The score does not fit the approved template.")
    if not isinstance(text["nickname"], str) or not re.fullmatch(r"[A-Z]+(?:[ '-][A-Z]+)*", text["nickname"]) or len(text["nickname"]) > 40:
        raise ValueError("The opponent nickname is not supported.")
    if text["status"] != "FINAL":
        raise ValueError("Only a final-score post can be rendered.")
    if not isinstance(text["date"], str) or not re.fullmatch(r"[A-Z]{3} [1-9][0-9]?, [0-9]{4}", text["date"]):
        raise ValueError("Invalid game date.")
    
    months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()
    month, day, year = text["date"].replace(",", "").split()
    if month not in months:
        raise ValueError("Invalid game date.")
    datetime(int(year), months.index(month) + 1, int(day))
    if not isinstance(request["photoPath"], str) or not request["photoPath"].strip() or len(request["photoPath"]) > 4096:
        raise ValueError("Choose a local photo.")
    return text, Path(request["photoPath"])


def load_assets():
    layout = json.loads((ASSETS / "layout.json").read_text())
    expected = {"artwork.pdf", "texture.pdf", "scores.ttf", "labels.ttf"}
    if layout.get("version") != 1 or set(layout.get("assets", {})) != expected:
        raise ValueError("The scorecard assets are not supported.")
    for name, digest in layout["assets"].items():
        if hashlib.sha256((ASSETS / name).read_bytes()).hexdigest() != digest:
            raise ValueError("The scorecard assets have changed.")
    return layout


def render(request):
    text, photo_path = validate_request(request)
    import pymupdf
    from fontTools.ttLib import TTFont

    layout = load_assets()
    with photo_path.open("rb") as handle:
        photo_bytes = handle.read(MAX_PHOTO_BYTES + 1)
    if not photo_bytes or len(photo_bytes) > MAX_PHOTO_BYTES:
        raise ValueError("Choose a photo no larger than 10 MB.")
    if photo_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        photo_type = "png"
    elif photo_bytes.startswith(b"\xff\xd8\xff"):
        photo_type = "jpeg"
    else:
        raise ValueError("Choose a PNG or JPEG photo.")

    with pymupdf.open(stream=photo_bytes, filetype=photo_type) as image_doc:
        image_page = image_doc[0]
        images = image_page.get_image_info()
        if len(images) != 1 or images[0]["width"] * images[0]["height"] > MAX_PHOTO_PIXELS:
            raise ValueError("The photo dimensions are too large.")
    photo = pymupdf.Pixmap(photo_bytes)
    if photo.width * photo.height > MAX_PHOTO_PIXELS:
        raise ValueError("The photo dimensions are too large.")
    if photo.colorspace is None:
        raise ValueError("The photo could not be decoded.")
    if photo.colorspace.n != 3:
        photo = pymupdf.Pixmap(pymupdf.csRGB, photo)

    colors = {key: tuple(v / 255 for v in rgb) for key, rgb in layout["colors"].items()}
    with pymupdf.open(ASSETS / "artwork.pdf") as overlay:
        page = overlay[0]
        if len(overlay) != 1 or tuple(page.rect) != (0, 0, 810, 1012.5):
            raise ValueError("The scorecard page size has changed.")
        page.insert_font(fontname="ScoreRender", fontfile=str(ASSETS / "scores.ttf"))
        page.insert_font(fontname="LabelRender", fontfile=str(ASSETS / "labels.ttf"))
        with TTFont(ASSETS / "scores.ttf") as score_font, TTFont(ASSETS / "labels.ttf") as label_font:
            def width(value, font, size, tracking=0):
                cmap = font.getBestCmap()
                if not all(ord(c) in cmap for c in value):
                    raise ValueError("A text character is not supported by the scorecard.")
                return sum(font["hmtx"].metrics[cmap[ord(c)]][0] for c in value) / font["head"].unitsPerEm * size + max(0, len(value) - 1) * tracking * size

            score_style = layout["scores"]
            size = score_style["fontSize"]
            for value, position in zip([text["boston"], text["opponent"]], score_style["positions"]):
                advance = width(value, score_font, size)
                if advance + score_style["creamStroke"] > 270:
                    raise ValueError("The score does not fit the approved template.")
                for stroke, color in [(score_style["creamStroke"], colors["cream"]), (score_style["greenStroke"], colors["green"])]:
                    page.insert_text((position["centerX"] - advance / 2, position["baselineY"]), value,
                        fontname="ScoreRender", fontsize=size, render_mode=2,
                        color=color, fill=colors["cream"], border_width=stroke / size, miter_limit=4)

            for role in ("opponent", "date"):
                value = text["nickname"] if role == "opponent" else text["date"]
                style = layout[role]
                size = style["fontSize"]
                tracking = style["trackingEm"]
                size *= min(1, style["maxWidth"] / width(value, label_font, size, tracking))
                if size < 18:
                    raise ValueError("The label does not fit the approved template.")
                left = style["centerX"] - width(value, label_font, size, tracking) / 2
                passes = style.get("shadows", []) + [{"dx": 0, "dy": 0, "opacity": 1}]
                for shadow in passes:
                    x = left + shadow["dx"]
                    opacity = shadow["opacity"]
                    for char in value:
                        if char != " ":
                            face = colors["cream"] if opacity == 1 else colors["shadow"]
                            page.insert_text((x, style["baselineY"] + shadow["dy"]), char,
                                fontname="LabelRender", fontsize=size,
                                color=colors["shadow"] if role == "date" else face, fill=face,
                                render_mode=2 if role == "date" else 0,
                                border_width=style.get("strokeEm", 0.05), miter_limit=4,
                                fill_opacity=opacity, stroke_opacity=opacity)
                        x += width(char, label_font, size) + tracking * size
        with pymupdf.open(ASSETS / "texture.pdf") as texture:
            page.show_pdf_page(page.rect, texture, 0, overlay=True)

        with pymupdf.open() as result:
            canvas = result.new_page(width=1080, height=1350)
            canvas.draw_rect(canvas.rect, color=None, fill=(1, 1, 1))
            scale = max(1080 / photo.width, 1350 / photo.height)
            w, h = photo.width * scale, photo.height * scale
            canvas.insert_image(pymupdf.Rect((1080 - w) / 2, (1350 - h) / 2,
                                            (1080 + w) / 2, (1350 + h) / 2), pixmap=photo)
            artwork = page.get_pixmap(matrix=pymupdf.Matrix(4 / 3, 4 / 3), alpha=True)
            canvas.insert_image(canvas.rect, pixmap=artwork)
            png = canvas.get_pixmap(alpha=False)
            if (png.width, png.height) != (1080, 1350):
                raise ValueError("The finished post has an unexpected size.")
            return png.tobytes("png")


def main():
    try:
        raw = sys.stdin.buffer.read(16_385)
        if len(raw) > 16_384:
            raise ValueError("The render request is too large.")
        result = render(json.loads(raw))
    except Exception:
        sys.stderr.write("The Celtics post could not be rendered. Check the game data, photo, and renderer setup.\n")
        return 1
    sys.stdout.buffer.write(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
