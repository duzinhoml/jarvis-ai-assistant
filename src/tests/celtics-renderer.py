"""Run with the Python interpreter configured for the Celtics renderer."""
import copy
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import pymupdf

WORKER = Path(__file__).resolve().parents[1] / "celtics" / "renderer" / "render.py"
sys.path.insert(0, str(WORKER.parent))
spec = importlib.util.spec_from_file_location("celtics_renderer", WORKER)
renderer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(renderer)


class RendererTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.photo = Path(self.tmp.name) / "photo.png"
        with pymupdf.open() as doc:
            page = doc.new_page(width=144, height=96)
            page.draw_rect(page.rect, fill=(0.5, 0.2, 0.8))
            page.get_pixmap().save(self.photo)
        self.request = {"text": {"boston": "115", "opponent": "105", "nickname": "NETS",
                                 "date": "DEC 13, 2026", "status": "FINAL"},
                        "photoPath": str(self.photo)}

    def test_layout_variants_render_and_leave_input_untouched(self):
        for boston, opponent, nickname in [("115", "105", "NETS"), ("94", "106", "TRAIL BLAZERS"), ("8", "9", "HEAT")]:
            with self.subTest(nickname=nickname):
                request = copy.deepcopy(self.request)
                request["text"].update(boston=boston, opponent=opponent, nickname=nickname)
                before = copy.deepcopy(request)
                result = renderer.render(request)
                pix = pymupdf.Pixmap(result)
                self.assertEqual((pix.width, pix.height, pix.alpha), (1080, 1350, 0))
                self.assertEqual(request, before)
                self.assertFalse((Path(self.tmp.name) / "post.png").exists())

    def test_invalid_game_fields_are_rejected(self):
        for key, value in [("boston", "1000"), ("opponent", "-1"), ("nickname", "NÉTS"),
                           ("status", "LIVE"), ("date", "FEB 30, 2026")]:
            with self.subTest(key=key):
                request = copy.deepcopy(self.request)
                request["text"][key] = value
                with self.assertRaises(ValueError):
                    renderer.render(request)

    def test_missing_photo_is_rejected(self):
        self.request["photoPath"] = str(Path(self.tmp.name) / "missing.png")
        with self.assertRaises(OSError):
            renderer.render(self.request)

    def test_corrupt_photo_is_rejected(self):
        self.photo.write_bytes(b"\x89PNG\r\n\x1a\nnot an image")
        with self.assertRaises(Exception):
            renderer.render(self.request)

    def test_oversized_photo_is_rejected(self):
        self.photo.write_bytes(b"x" * (renderer.MAX_PHOTO_BYTES + 1))
        with self.assertRaisesRegex(ValueError, "10 MB"):
            renderer.render(self.request)

    def test_changed_asset_fails_closed(self):
        assets = Path(self.tmp.name) / "assets"
        assets.mkdir()
        layout = json.loads((renderer.ASSETS / "layout.json").read_text())
        (assets / "layout.json").write_text(json.dumps(layout))
        (assets / "artwork.pdf").write_bytes(b"changed artwork")
        with patch.object(renderer, "ASSETS", assets):
            with self.assertRaisesRegex(ValueError, "assets have changed"):
                renderer.render(self.request)

    def test_cli_failure_has_no_png_and_does_not_expose_photo_path(self):
        self.request["photoPath"] = str(Path(self.tmp.name) / "private-photo.png")
        result = subprocess.run([sys.executable, str(WORKER)], input=json.dumps(self.request).encode(), capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, b"")
        self.assertNotIn(self.request["photoPath"].encode(), result.stderr)
        self.assertIn(b"could not be rendered", result.stderr)

    def test_cli_rejects_oversized_request(self):
        result = subprocess.run([sys.executable, str(WORKER)], input=b" " * 16_385, capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, b"")


if __name__ == "__main__":
    unittest.main()
