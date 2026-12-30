"""Convert a reviewed opaque PNG to the JPEG required by Instagram. No artwork changes."""
import sys
import pymupdf

def convert(data):
    if not data or len(data) > 10485760 or data[:8] != b'\x89PNG\r\n\x1a\n':
        raise ValueError('Invalid PNG')
    pix = pymupdf.Pixmap(data)
    if (pix.width, pix.height) != (1080, 1350):
        raise ValueError('Invalid dimensions')
    if pix.alpha:
        if any(value != 255 for value in pix.samples[pix.n-1::pix.n]):
            raise ValueError('Choose a finished image with an opaque background')
        pix = pymupdf.Pixmap(pix, 0)
    result = pix.tobytes('jpg', jpg_quality=95)
    if len(result) > 8388608:
        raise ValueError('JPEG too large')
    return result

if __name__ == '__main__':
    try:
        sys.stdout.buffer.write(convert(sys.stdin.buffer.read(10485761)))
    except Exception:
        print('Instagram image conversion failed. Use a complete opaque post image.', file=sys.stderr)
        sys.exit(1)
