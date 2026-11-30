# Decisions: location stored inside evidence photos

Date: 2026-11-27

## What was promised

Geotagging of evidence photos: record the location values and show them.
Nothing more. The app does not block, flag or score a photo on its location,
and does not check it against the store's address.

## What the app records

Each uploaded photo can carry two locations:

| Field | Where it comes from | When |
|---|---|---|
| `geo` | The device's position (browser / phone location) | At upload |
| `photo_geo` | The GPS tags the camera wrote into the JPEG (EXIF) | When the photo was taken |

Both are shown under the photo with map links, plus the distance between them
("40 m apart"). Either can be missing.

## Decision log

| Decision | Why | Alternatives considered |
|---|---|---|
| Read EXIF GPS on the server, from the saved file | Works for every client (web and phone app) and cannot be skipped by a client that does not send it | Read it in the browser before upload (needs the same parser in JS, and the client could leave it out) |
| Small built-in EXIF reader (`backend/app/photo_location.py`), no new dependency | Only four GPS tags and the date taken are needed; no new package to install on the deployment machine | Pillow or exifread (full libraries, extra install step) |
| JPEG only | Phone cameras save JPEG; browsers convert iPhone HEIC to JPEG on upload | PNG / WebP EXIF (rarely carries GPS) |
| Keep both locations; show the distance and judge nothing | Matches what was promised: the values, shown. Flagging needs a threshold that nobody has agreed | Warn above N metres; block uploads whose photo location is far from the store |
| A photo at 0,0 counts as "no location" | Some cameras write 0,0 when they had no GPS fix | Store it as is (would show a point in the Atlantic) |
| `taken_at` kept as the camera's local time with no time zone | EXIF DateTimeOriginal has no zone; inventing one would be wrong | Use the EXIF GPS UTC date/time tags (often missing) |
| Unreadable or odd EXIF gives "no location", never a failed upload | The photo is the evidence; the location is extra | Refuse the upload |

## Limits to tell the client

- Many phones and browsers strip the location from a photo before upload
  (privacy settings, gallery pickers, messaging apps). Then only the upload
  location is shown.
- The camera app must have location tagging turned on.
- EXIF can be edited by anyone with the file, so the photo location is a
  record, not proof.
- Upload location is where the device was at upload, which can differ from
  where the photo was taken if it was uploaded later.
