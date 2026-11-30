"""Photo and video evidence: upload, read back, the file checks, and the
auditor's evidence reaching the auditee through the issue."""
import struct

import pytest

from app.photo_location import photo_location
from app.routers import evidence
from test_classic_audit_flow import _answer, _checklist, _start


@pytest.fixture(autouse=True)
def evidence_folder(tmp_path, monkeypatch):
    monkeypatch.setattr(evidence, "EVIDENCE_FOLDER", tmp_path)
    return tmp_path


def _upload(client, headers, name="shelf.jpg", content=b"fake-image"):
    return client.post("/api/evidence", headers=headers, files={"file": (name, content)})


def test_uploaded_photo_can_be_read_back(client, tokens):
    r = _upload(client, tokens["auditor1"])
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["type"] == "photo"
    assert body["name"] == "shelf.jpg"

    got = client.get(body["url"], headers=tokens["ae1"])
    assert got.status_code == 200
    assert got.content == b"fake-image"
    assert got.headers["content-type"] == "image/jpeg"
    assert got.headers["x-content-type-options"] == "nosniff"


def test_video_is_typed_as_video(client, tokens):
    r = _upload(client, tokens["auditor1"], name="WALK.MP4")
    assert r.status_code == 201, r.text
    assert r.json()["type"] == "video"


def test_upload_and_read_need_a_login(client, tokens):
    assert _upload(client, {}).status_code == 401
    url = _upload(client, tokens["auditor1"]).json()["url"]
    assert client.get(url).status_code == 401


@pytest.mark.parametrize("name", ["virus.exe", "page.html", "logo.svg", "noextension"])
def test_other_file_types_are_refused(client, tokens, evidence_folder, name):
    assert _upload(client, tokens["auditor1"], name=name).status_code == 422
    assert not list(evidence_folder.iterdir())


def test_empty_and_oversized_files_leave_nothing_behind(client, tokens, evidence_folder, monkeypatch):
    assert _upload(client, tokens["auditor1"], content=b"").status_code == 422
    monkeypatch.setattr(evidence, "MAX_BYTES", 4)
    assert _upload(client, tokens["auditor1"], content=b"12345").status_code == 413
    assert not list(evidence_folder.iterdir())


@pytest.mark.parametrize("name", ["secret.jpg", "0" * 32 + ".exe", "0" * 32 + ".jpg"])
def test_only_stored_files_can_be_read(client, tokens, evidence_folder, name):
    (evidence_folder / "secret.jpg").write_bytes(b"not an upload")
    assert client.get(f"/api/evidence/{name}", headers=tokens["manager"]).status_code == 404


def test_auditee_sees_the_auditors_evidence_and_adds_their_own(client, tokens, db, user_ids):
    file = _upload(client, tokens["auditor1"]).json()
    audit = _start(client, tokens, _checklist(db, [(1, False)])).json()
    r = _answer(client, tokens, audit, 0, "No", evidence=[file])
    assert r.status_code == 200, r.text

    rid = audit["responses"][0]["id"]
    issue = client.post(f"/api/audits/{audit['id']}/responses/{rid}/issue", headers=tokens["auditor1"],
                        json={"assignee_id": user_ids["ae1@test"], "priority": "High"})
    assert issue.status_code == 201, issue.text
    assert issue.json()["response_evidence"] == [file]

    reply = _upload(client, tokens["ae1"], name="fixed.png").json()
    r = client.put(f"/api/issues/{issue.json()['id']}", headers=tokens["ae1"], json={"evidence": [reply]})
    assert r.status_code == 200, r.text
    assert r.json()["evidence"] == [reply]
    assert r.json()["response_evidence"] == [file]


# ---- Location stored inside the photo (EXIF GPS) ----

def _jpeg_with_gps(lat, lng, taken="2026:11:26 14:03:11", order="<"):
    """A minimal JPEG whose EXIF carries a GPS position and the date taken."""
    def dms(value):
        value = abs(value)
        d = int(value)
        m = int((value - d) * 60)
        s = round(((value - d) * 60 - m) * 60 * 1000)
        return struct.pack(order + "6I", d, 1, m, 1, s, 1000)

    def entry(tag, typ, count, field):
        return struct.pack(order + "HHI", tag, typ, count) + field

    def off(n):
        return struct.pack(order + "I", n)

    ifd0, exif_ifd, date_at = 8, 38, 56
    gps_ifd, lat_at, lng_at = 76, 130, 154
    out = (b"II*\x00" if order == "<" else b"MM\x00*") + off(ifd0)
    out += struct.pack(order + "H", 2) + entry(0x8769, 4, 1, off(exif_ifd)) + entry(0x8825, 4, 1, off(gps_ifd)) + off(0)
    out += struct.pack(order + "H", 1) + entry(0x9003, 2, 20, off(date_at)) + off(0)
    out += taken.encode() + b"\x00"
    out += struct.pack(order + "H", 4)
    out += entry(1, 2, 2, (b"N" if lat >= 0 else b"S") + b"\x00\x00\x00")
    out += entry(2, 5, 3, off(lat_at))
    out += entry(3, 2, 2, (b"E" if lng >= 0 else b"W") + b"\x00\x00\x00")
    out += entry(4, 5, 3, off(lng_at)) + off(0)
    out += dms(lat) + dms(lng)
    app1 = b"Exif\x00\x00" + out
    return b"\xff\xd8\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1 + b"\xff\xda\x00\x02fake\xff\xd9"


@pytest.mark.parametrize("order", ["<", ">"])
def test_location_inside_the_photo_is_read(order):
    got = photo_location(_jpeg_with_gps(28.6139, 77.209, order=order))
    assert got == {"lat": pytest.approx(28.6139, abs=1e-5), "lng": pytest.approx(77.209, abs=1e-5),
                   "taken_at": "2026-11-26T14:03:11"}


def test_south_and_west_are_negative():
    got = photo_location(_jpeg_with_gps(-33.8688, -70.6693))
    assert got["lat"] == pytest.approx(-33.8688, abs=1e-5)
    assert got["lng"] == pytest.approx(-70.6693, abs=1e-5)


@pytest.mark.parametrize("data", [
    b"", b"fake-image", b"\xff\xd8\xff\xd9",               # not a JPEG / no EXIF
    _jpeg_with_gps(0, 0),                                   # camera had no fix
    _jpeg_with_gps(28.6, 77.2)[:60],                        # cut short
])
def test_photo_without_a_usable_location_gives_none(data):
    assert photo_location(data) is None


def test_upload_keeps_both_the_photo_and_the_device_location(client, tokens):
    r = client.post("/api/evidence", headers=tokens["auditor1"],
                    files={"file": ("shelf.jpg", _jpeg_with_gps(28.6139, 77.209))},
                    data={"lat": "28.62", "lng": "77.21"})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["geo"]["lat"] == 28.62
    assert body["photo_geo"]["lat"] == pytest.approx(28.6139, abs=1e-5)
    assert body["photo_geo"]["taken_at"] == "2026-11-26T14:03:11"


def test_photo_without_gps_has_no_photo_location(client, tokens):
    assert "photo_geo" not in _upload(client, tokens["auditor1"]).json()
