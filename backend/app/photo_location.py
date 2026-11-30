"""Read the location a camera stored inside a JPEG photo (its EXIF GPS tags).

Phones write the position into the photo when location tagging is on in the
camera. Many phones and browsers strip it before upload, so None is a normal
answer. Only the start of the file is needed: the EXIF block comes first and
is at most 64 KB.

No image library is used: this reads the few tags it needs and gives up on
anything it does not understand, rather than failing the upload.
"""
import math
import struct

HEADER_BYTES = 128 * 1024

_TAG_EXIF_IFD = 0x8769
_TAG_GPS_IFD = 0x8825
_TAG_DATE_TAKEN = 0x9003       # DateTimeOriginal, the camera's own clock
_GPS_LAT_REF, _GPS_LAT, _GPS_LNG_REF, _GPS_LNG = 1, 2, 3, 4

# EXIF value type -> bytes per value
_TYPE_SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8}


def photo_location(data: bytes):
    """{"lat", "lng", "taken_at"} from a JPEG's EXIF, or None when the photo
    carries no usable location. taken_at is the camera's local time with no
    time zone ("2026-11-26T14:03:11"), or None."""
    try:
        tiff = _exif_block(data)
        return _read_tiff(tiff) if tiff else None
    except (IndexError, ValueError, KeyError, struct.error, ZeroDivisionError, UnicodeDecodeError):
        return None


def _exif_block(data):
    """The TIFF data inside the JPEG's APP1 Exif segment, or None."""
    if data[:2] != b"\xff\xd8":
        return None
    pos = 2
    while pos + 4 <= len(data):
        if data[pos] != 0xFF:
            return None
        marker = data[pos + 1]
        if marker == 0xFF:            # padding byte before a marker
            pos += 1
            continue
        if marker in (0xD9, 0xDA):    # end of image / image data starts
            return None
        length = struct.unpack(">H", data[pos + 2:pos + 4])[0]
        segment = data[pos + 4:pos + 2 + length]
        if marker == 0xE1 and segment[:6] == b"Exif\x00\x00":
            return segment[6:]
        pos += 2 + length
    return None


def _read_tiff(t):
    order = {b"II": "<", b"MM": ">"}.get(t[:2])
    if not order:
        return None

    def u16(o):
        return struct.unpack(order + "H", t[o:o + 2])[0]

    def u32(o):
        return struct.unpack(order + "I", t[o:o + 4])[0]

    def entries(ifd):
        out = {}
        for i in range(u16(ifd)):
            e = ifd + 2 + 12 * i
            out[u16(e)] = (u16(e + 2), u32(e + 4), e + 8)
        return out

    def where(entry):
        typ, count, field = entry
        return field if _TYPE_SIZE.get(typ, 1) * count <= 4 else u32(field)

    def text(entry):
        o = where(entry)
        return t[o:o + entry[1]].split(b"\x00")[0].decode("ascii").strip()

    def degrees(entry):
        o = where(entry)
        d, m, s = (u32(o + 8 * i) / u32(o + 8 * i + 4) for i in range(3))
        return d + m / 60 + s / 3600

    ifd0 = entries(u32(4))
    if _TAG_GPS_IFD not in ifd0:
        return None
    gps = entries(u32(ifd0[_TAG_GPS_IFD][2]))
    if not all(tag in gps for tag in (_GPS_LAT, _GPS_LNG)):
        return None

    lat = degrees(gps[_GPS_LAT])
    lng = degrees(gps[_GPS_LNG])
    if _GPS_LAT_REF in gps and text(gps[_GPS_LAT_REF]).upper() == "S":
        lat = -lat
    if _GPS_LNG_REF in gps and text(gps[_GPS_LNG_REF]).upper() == "W":
        lng = -lng
    # 0,0 is what some cameras write when they had no fix.
    if not (math.isfinite(lat) and math.isfinite(lng)) or abs(lat) > 90 or abs(lng) > 180 or (lat == 0 and lng == 0):
        return None

    taken_at = None
    if _TAG_EXIF_IFD in ifd0:
        exif = entries(u32(ifd0[_TAG_EXIF_IFD][2]))
        if _TAG_DATE_TAKEN in exif:
            raw = text(exif[_TAG_DATE_TAKEN])   # "2026:11:26 14:03:11"
            if len(raw) == 19:
                taken_at = raw[:10].replace(":", "-") + "T" + raw[11:]

    return {"lat": round(lat, 6), "lng": round(lng, 6), "taken_at": taken_at}
