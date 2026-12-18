"""Run with .venv/celtics-renderer/bin/python -B src/tests/celtics-photo-image.py."""
from pathlib import Path
import struct
import subprocess
import sys
import unittest
import zlib

import pymupdf

WORKER = Path(__file__).resolve().parents[1] / "celtics" / "renderer" / "decode_photo.py"
sys.path.insert(0, str(WORKER.parent))
from photo_image import decode_photo, normalize_photo, MAX_PHOTO_BYTES


def chunk(kind, payload):
    return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)


class PhotoImageTests(unittest.TestCase):
    def setUp(self):
        self.pixels = pymupdf.Pixmap(pymupdf.csRGB, 2, 3, bytes([60, 120, 180]) * 6, False)
        self.png = self.pixels.tobytes("png")
        self.jpeg = self.pixels.tobytes("jpeg")

    def test_png_round_trip_preserves_dimensions_pixels_and_alpha(self):
        for original in [self.png, pymupdf.Pixmap(pymupdf.csRGB, 2, 3, bytes([60, 120, 180, 128]) * 6, True).tobytes("png")]:
            before = pymupdf.Pixmap(original)
            after = pymupdf.Pixmap(normalize_photo(original))
            self.assertEqual((after.width, after.height, after.alpha), (before.width, before.height, before.alpha))
            self.assertEqual(after.samples, before.samples)

    def test_jpeg_decodes_then_reencodes_as_png_without_resizing(self):
        decoded = decode_photo(self.jpeg)
        result = normalize_photo(self.jpeg)
        self.assertTrue(result.startswith(b"\x89PNG\r\n\x1a\n"))
        photo = pymupdf.Pixmap(result)
        self.assertEqual((photo.width, photo.height), (2, 3))
        self.assertEqual(photo.samples, decoded.samples)

    def test_reencoding_removes_source_text_metadata(self):
        marker = b"Comment\x00Synthetic source metadata"
        supplied = self.png[:33] + chunk(b"tEXt", marker) + self.png[33:]
        self.assertIn(marker, supplied)
        self.assertNotIn(marker, normalize_photo(supplied))

    def test_signature_only_truncated_and_checksum_damaged_images_are_rejected(self):
        damaged_crc = bytearray(self.png)
        damaged_crc[29] ^= 1
        for original in [b"", b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff\xe0", self.png[:-12],
                         bytes(damaged_crc), self.jpeg[:-2], b"\xff\xd8\xff\xe0bad\xff\xd9"]:
            with self.subTest(length=len(original)):
                with self.assertRaises(Exception):
                    normalize_photo(original)

    def test_dimension_limits_are_checked_before_pixel_decoding(self):
        for width, height in [(0, 3), (10_000, 10_000), (16_385, 1)]:
            header = struct.pack(">II", width, height) + self.png[24:29]
            supplied = self.png[:8] + chunk(b"IHDR", header) + self.png[33:]
            with self.assertRaisesRegex(ValueError, "dimensions"):
                normalize_photo(supplied)

    def test_input_and_normalized_output_byte_limits(self):
        with self.assertRaisesRegex(ValueError, "10 MB"):
            normalize_photo(b"x" * (MAX_PHOTO_BYTES + 1))
        from unittest.mock import patch
        with patch("photo_image.MAX_PHOTO_BYTES", len(self.jpeg)):
            # Force an output larger than the selected bound after valid decoding.
            with patch("photo_image.decode_photo") as decoder:
                decoder.return_value.tobytes.return_value = b"x" * (len(self.jpeg) + 1)
                with self.assertRaisesRegex(ValueError, "PNG size limit"):
                    normalize_photo(self.jpeg)

    def test_cli_returns_png_only_on_success_and_a_fixed_diagnostic_on_failure(self):
        valid = subprocess.run([sys.executable, "-B", str(WORKER)], input=self.jpeg, capture_output=True)
        self.assertEqual(valid.returncode, 0)
        self.assertEqual(valid.stderr, b"")
        self.assertEqual((pymupdf.Pixmap(valid.stdout).width, pymupdf.Pixmap(valid.stdout).height), (2, 3))
        invalid = subprocess.run([sys.executable, "-B", str(WORKER)], input=b"Synthetic malformed input", capture_output=True)
        self.assertEqual(invalid.returncode, 1)
        self.assertEqual(invalid.stdout, b"")
        self.assertEqual(invalid.stderr, b"The photo could not be decoded within the supported format and size limits.\n")


if __name__ == "__main__":
    unittest.main()
