"""Every audit has an end date, so it can become overdue."""
import datetime as dt


def test_every_audit_gets_an_end_that_cannot_be_removed(client, tokens):
    body = {"store_id": "T001", "scheduled_at": "2030-03-04T10:00:00"}
    r = client.post("/api/audits", headers=tokens["manager"], json=body)
    assert r.status_code == 201, r.text
    audit = r.json()
    assert dt.datetime.fromisoformat(audit["due_at"]) == dt.datetime(2030, 3, 4, 18)
    r = client.patch(f"/api/audits/{audit['id']}", headers=tokens["manager"], json={"due_at": None})
    assert r.status_code == 200, r.text
    assert r.json()["due_at"] is not None
