import unittest
import sys
from pathlib import Path
import pymupdf
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'celtics' / 'renderer'))
from publish_image import convert

class PublishingImageTests(unittest.TestCase):
    def image(self, alpha=False, width=1080):
        doc = pymupdf.open()
        page = doc.new_page(width=width, height=1350)
        page.draw_rect(page.rect, fill=(0.1,0.3,0.2), color=None)
        return page.get_pixmap(alpha=alpha).tobytes('png')
    def test_jpeg_dimensions_and_color(self):
        output = convert(self.image())
        self.assertEqual(output[:2], b'\xff\xd8')
        pix = pymupdf.Pixmap(output)
        self.assertEqual((pix.width,pix.height),(1080,1350))
        for actual, expected in zip(pix.pixel(500,500), (26,76,51)):
            self.assertLess(abs(actual-expected), 5)
    def test_transparent_photo_area_rejected(self):
        doc = pymupdf.open()
        page = doc.new_page(width=1080,height=1350)
        page.draw_rect(pymupdf.Rect(0,900,1080,1350),fill=(0,0.2,0.1))
        with self.assertRaises(ValueError): convert(page.get_pixmap(alpha=True).tobytes('png'))
    def test_invalid_or_wrong_dimensions_rejected(self):
        for data in [b'',b'not an image',self.image(width=10)]:
            with self.assertRaises(ValueError): convert(data)
if __name__ == '__main__': unittest.main()
