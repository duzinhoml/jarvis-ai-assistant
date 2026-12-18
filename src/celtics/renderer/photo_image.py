"""Shared, local-only photo decoding. No network, filenames, or logging."""
import struct
import zlib

import pymupdf

MAX_PHOTO_BYTES = 10_485_760
MAX_PHOTO_PIXELS = 40_000_000
MAX_PHOTO_EDGE = 16_384
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def check_dimensions(width, height):
    if width <= 0 or height <= 0 or max(width, height) > MAX_PHOTO_EDGE or width * height > MAX_PHOTO_PIXELS:
        raise ValueError("The photo dimensions are too large or invalid.")


def check_png(data):
    """Check complete PNG chunks/CRCs before invoking a tolerant image decoder."""
    offset, index, has_pixels = 8, 0, False
    view = memoryview(data)
    while offset + 12 <= len(data):
        length = struct.unpack_from(">I", data, offset)[0]
        end = offset + 12 + length
        if end > len(data):
            raise ValueError("Incomplete PNG chunk.")
        kind = data[offset + 4:offset + 8]
        expected_crc = struct.unpack_from(">I", data, offset + 8 + length)[0]
        if zlib.crc32(view[offset + 4:offset + 8 + length]) & 0xFFFFFFFF != expected_crc:
            raise ValueError("Invalid PNG checksum.")
        if index == 0:
            if kind != b"IHDR" or length != 13:
                raise ValueError("Invalid PNG header.")
            check_dimensions(*struct.unpack_from(">II", data, offset + 8))
        elif kind == b"IHDR":
            raise ValueError("Duplicate PNG header.")
        if kind == b"acTL":
            raise ValueError("Animated images are not supported.")
        if kind == b"IDAT":
            has_pixels = True
        if kind == b"IEND":
            if length or end != len(data) or not has_pixels:
                raise ValueError("Invalid PNG ending.")
            return
        offset = end
        index += 1
    raise ValueError("Incomplete PNG.")


def decode_photo(data):
    if not data or len(data) > MAX_PHOTO_BYTES:
        raise ValueError("Choose a photo no larger than 10 MB.")
    if data.startswith(PNG_SIGNATURE):
        check_png(data)
        photo_type = "png"
    elif data.startswith(b"\xff\xd8\xff") and data.endswith(b"\xff\xd9"):
        photo_type = "jpeg"
    else:
        raise ValueError("Choose a complete PNG or JPEG photo.")

    pymupdf.TOOLS.mupdf_display_errors(False)
    pymupdf.TOOLS.mupdf_display_warnings(False)
    pymupdf.TOOLS.mupdf_warnings(reset=True)
    with pymupdf.open(stream=data, filetype=photo_type) as image_doc:
        if len(image_doc) != 1:
            raise ValueError("Choose a single still image.")
        images = image_doc[0].get_image_info()
        if len(images) != 1:
            raise ValueError("The photo could not be decoded.")
        check_dimensions(images[0]["width"], images[0]["height"])
    photo = pymupdf.Pixmap(data)
    check_dimensions(photo.width, photo.height)
    if photo.colorspace is None:
        raise ValueError("The photo could not be decoded.")
    if photo.colorspace.n != 3:
        photo = pymupdf.Pixmap(pymupdf.csRGB, photo)
    if pymupdf.TOOLS.mupdf_warnings(reset=True):
        raise ValueError("The image decoder reported damaged or unsupported data.")
    return photo


def normalize_photo(data):
    photo = decode_photo(data)
    encoded = photo.tobytes("png")
    if len(encoded) > MAX_PHOTO_BYTES:
        raise ValueError("The decoded photo exceeds the PNG size limit.")
    return encoded
