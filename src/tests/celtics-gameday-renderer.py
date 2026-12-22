import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest
import pymupdf
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'celtics'/'renderer'))
import gameday

class GamedayRendererTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.photo=Path(self.tmp.name)/'photo.png'
        with pymupdf.open() as d:
            p=d.new_page(width=108,height=135);p.draw_rect(p.rect,color=None,fill=(.5,.2,.8));p.get_pixmap().save(self.photo)
        self.request={'photoPath':str(self.photo),'text':{'nickname':'TRAIL BLAZERS','bostonRecord':'21-8','opponentRecord':'17-11','date':'DEC 23, 2026','time':'7:30 PM ET','venue':'MADISON SQUARE GARDEN','side':'AT','season':'REGULAR SEASON'}}
    def test_original_artwork_has_transparent_photo_area_and_no_sample_game(self):
        with pymupdf.open(gameday.ASSETS/'artwork.pdf') as d:
            self.assertEqual(d[0].get_text().split(),['CELTICS','GAMEDAY'])
            pix=d[0].get_pixmap(alpha=True)
            self.assertEqual(pix.pixel(400,400)[3],0)
            self.assertEqual(pix.pixel(400,820)[3],255)
    def test_home_away_and_long_names_fit_and_photo_is_unfiltered(self):
        for side,nickname in [('VS','NETS'),('AT','TRAIL BLAZERS'),('VS','TIMBERWOLVES')]:
            req=copy.deepcopy(self.request);req['text'].update(side=side,nickname=nickname)
            png=gameday.render(req);pix=pymupdf.Pixmap(png)
            self.assertEqual((pix.width,pix.height,pix.alpha),(1080,1350,0))
            actual=pix.pixel(600,400)
            for a,b in zip(actual,(127,51,204)):self.assertLessEqual(abs(a-b),1)
    def test_bad_fields_and_extra_tv_fields_rejected(self):
        for key,value in [('side','HOME'),('bostonRecord','unknown'),('time','TBD'),('nickname','<script>'),('broadcast','NBCS')]:
            req=copy.deepcopy(self.request);req['text'][key]=value
            with self.assertRaises(ValueError):gameday.render(req)
    def test_missing_or_malformed_photo_rejected(self):
        self.photo.write_bytes(b'not a photo')
        with self.assertRaises(Exception):gameday.render(self.request)
        self.photo.unlink()
        with self.assertRaises(OSError):gameday.render(self.request)

if __name__=='__main__':unittest.main()
