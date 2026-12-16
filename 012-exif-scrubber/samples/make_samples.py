"""Regenerates the SAMPLE photos in this folder (synthetic images, made-up metadata).

The pictures are plain colour gradients; the metadata imitates what a phone
or camera writes, so the scrubber has something realistic to find:
GPS coordinates, camera make/model/serial number, capture time, XMP and text
comments. Requires Pillow:  python3 samples/make_samples.py
"""
from pathlib import Path
from PIL import Image
from PIL.PngImagePlugin import PngInfo
from PIL.TiffImagePlugin import IFDRational as R

HERE = Path(__file__).parent


def gradient(w, h, tint):
    img = Image.new("RGB", (w, h))
    img.putdata([((x * 255) // w, (y * 255) // h, tint) for y in range(h) for x in range(w)])
    return img


def exif(make, model, when, serial, lat, lon, alt, orientation=1):
    e = Image.Exif()
    e[0x010F] = make
    e[0x0110] = model
    e[0x0131] = "SampleCam Firmware 17.1"
    e[0x0112] = orientation
    ex = e.get_ifd(0x8769)
    ex[0x9003] = when
    ex[0xA431] = serial
    gps = e.get_ifd(0x8825)

    def dms(v):
        v = abs(v)
        d = int(v); m = int((v - d) * 60); s = round(((v - d) * 60 - m) * 60, 2)
        return (R(d, 1), R(m, 1), R(int(s * 100), 100))

    gps[1] = "N" if lat >= 0 else "S"
    gps[2] = dms(lat)
    gps[3] = "E" if lon >= 0 else "W"
    gps[4] = dms(lon)
    gps[5] = 0
    gps[6] = R(alt, 1)
    gps[29] = when[:10]
    return e


XMP = (b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
       b'<rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="12,58.297N" '
       b'exif:GPSLongitude="77,35.677E"/></rdf:RDF></x:xmpmeta>')

# 1. A phone photo taken in portrait (Orientation 6 = rotate 90 deg clockwise to display).
e = exif("SamplePhone", "Model X12", "2026:11:02 18:41:07", "SN-4410-2291-07", 12.971611, 77.594611, 920, 6)
gradient(96, 64, 90).save(HERE / "phone-photo.jpg", exif=e, comment=b"Sample: shared from home wifi", xmp=XMP, quality=80)

# 2. A PNG edited on a laptop: eXIf with GPS plus text chunks naming the author.
info = PngInfo()
info.add_text("Author", "Sample Person")
info.add_text("Comment", "Sample: flat 4B, Green Park road")
info.add_itxt("XML:com.adobe.xmp", XMP.decode())
e = exif("SampleCam", "Mirrorless M5", "2026:10:21 09:15:44", "CAM-88213", 28.613939, 77.209021, 216)
gradient(80, 60, 200).save(HERE / "edited-screenshot.png", pnginfo=info, exif=e)

# 3. A WebP sticker/photo with EXIF and XMP.
e = exif("SamplePhone", "Model Y7", "2026:12:01 07:05:12", "SN-0091-7731", 19.07609, 72.877426, 14)
gradient(64, 64, 30).save(HERE / "chat-image.webp", exif=e, xmp=XMP, quality=80)
print("wrote", *sorted(p.name for p in HERE.iterdir() if p.suffix in {".jpg", ".png", ".webp"}))
