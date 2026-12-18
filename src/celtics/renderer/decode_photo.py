"""Read bounded photo bytes from stdin; emit a decoded, re-encoded PNG only."""
import sys

from photo_image import MAX_PHOTO_BYTES, normalize_photo


def main():
    try:
        data = sys.stdin.buffer.read(MAX_PHOTO_BYTES + 1)
        result = normalize_photo(data)
    except Exception:
        sys.stderr.write("The photo could not be decoded within the supported format and size limits.\n")
        return 1
    sys.stdout.buffer.write(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
