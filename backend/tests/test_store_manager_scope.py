"""A store manager runs exactly one store and sees only that store's data.

conftest: sm1 runs T001; sm2 runs no store; T002 has no manager.
"""
from app.models import ROLE_STORE_MANAGER, Store

from conftest import PASSWORD, _user


def test_store_cannot_be_given_to_a_manager_who_already_runs_one(client, tokens, user_ids):
    r = client.put("/api/stores/T002", headers=tokens["manager"],
                   json={"manager_id": user_ids["sm1@test"]})
    assert r.status_code == 409
    assert "already manages Test Store 1" in r.json()["error"]
    # saving the store they already run is fine
    r = client.put("/api/stores/T001", headers=tokens["manager"],
                   json={"manager_id": user_ids["sm1@test"], "city": "Delhi"})
    assert r.status_code == 200


def test_new_store_cannot_take_a_busy_manager(client, tokens, user_ids):
    r = client.post("/api/stores", headers=tokens["manager"], json={
        "id": "T9SM", "name": "Busy Manager Store", "manager_id": user_ids["sm1@test"]})
    assert r.status_code == 409


def test_store_manager_must_be_a_store_manager(client, tokens, user_ids):
    r = client.put("/api/stores/T002", headers=tokens["manager"],
                   json={"manager_id": user_ids["auditor1@test"]})
    assert r.status_code == 409


def test_admin_cannot_put_a_new_manager_on_a_managed_store(client, tokens):
    r = client.post("/api/admin/users", headers=tokens["admin"], json={
        "name": "Second Manager", "email": "sm-dup@test", "password": PASSWORD,
        "role": ROLE_STORE_MANAGER, "store_id": "T001"})
    assert r.status_code == 409
    assert "already managed by Store Manager One" in r.json()["error"]


def test_admin_moving_a_manager_keeps_one_store(client, tokens, db):
    a = _user(db, "sm-move@test", "Mover", ROLE_STORE_MANAGER)
    db.add(Store(id="T9MA", name="Move A", manager_id=a.id))
    db.add(Store(id="T9MB", name="Move B"))
    db.commit()
    r = client.patch(f"/api/admin/users/{a.id}", headers=tokens["admin"], json={"store_id": "T9MB"})
    assert r.status_code == 200, r.text
    db.expire_all()
    assert [s.id for s in db.query(Store).filter_by(manager_id=a.id)] == ["T9MB"]
    # moving onto a store someone else runs is refused and changes nothing
    r = client.patch(f"/api/admin/users/{a.id}", headers=tokens["admin"], json={"store_id": "T001"})
    assert r.status_code == 409
    db.expire_all()
    assert [s.id for s in db.query(Store).filter_by(manager_id=a.id)] == ["T9MB"]


def test_admin_can_unassign_a_managers_store(client, tokens, db):
    # The User Management assignment list sends store_id: null for "No store".
    m = _user(db, "sm-unassign@test", "Unassign Me", ROLE_STORE_MANAGER)
    db.add(Store(id="T9UA", name="Unassign A", manager_id=m.id))
    db.commit()
    r = client.patch(f"/api/admin/users/{m.id}", headers=tokens["admin"], json={"store_id": None})
    assert r.status_code == 200, r.text
    assert r.json()["store_id"] is None
    db.expire_all()
    assert db.get(Store, "T9UA").manager_id is None


def test_store_manager_sees_only_their_store(client, tokens):
    stores = client.get("/api/stores", headers=tokens["sm1"]).json()
    assert [s["id"] for s in stores] == ["T001"]
    assert client.get("/api/stores", headers=tokens["sm2"]).json() == []
    assert client.get("/api/stores/T001/auditees", headers=tokens["sm1"]).status_code == 200
    assert client.get("/api/stores/T002/auditees", headers=tokens["sm1"]).status_code == 403
    assert client.get("/api/stores/T002/auditors", headers=tokens["sm1"]).status_code == 403


def test_store_manager_issue_assignee_must_run_the_issues_store(client, tokens, user_ids):
    r = client.post("/api/issues", headers=tokens["manager"], json={
        "title": "Other store", "store_id": "T002", "assignee_id": user_ids["sm1@test"]})
    assert r.status_code == 400
    r = client.post("/api/issues", headers=tokens["manager"], json={
        "title": "Own store", "store_id": "T001", "assignee_id": user_ids["sm1@test"]})
    assert r.status_code == 201


def test_store_manager_issue_list_is_their_store_only(client, tokens, db, user_ids):
    # An old issue at another store that still names sm1 stays out of their list.
    from app.models import Issue
    stray = Issue(title="Stray", store_id="T002", assignee_id=user_ids["sm1@test"])
    db.add(stray)
    db.commit()
    ids = {i["id"] for i in client.get("/api/issues", headers=tokens["sm1"]).json()}
    assert stray.id not in ids
    assert client.put(f"/api/issues/{stray.id}", headers=tokens["sm1"],
                      json={"status": "In Progress"}).status_code == 403


def test_auditor_store_list_is_the_stores_of_their_audits(client, db):
    from app.models import ROLE_AUDITOR, Audit
    aud = _user(db, "auditor-scope@test", "Scoped Auditor", ROLE_AUDITOR)
    db.add(Audit(id="AUD-9901", store_id="T002", auditor_id=aud.id, status="Planned"))
    db.add(Audit(id="AUD-9902", store_id="T001", auditor_id=aud.id, status="Cancelled"))
    db.commit()
    tok = client.post("/api/auth/login", json={"email": "auditor-scope@test",
                                               "password": PASSWORD}).json()["token"]
    stores = client.get("/api/stores", headers={"Authorization": "Bearer " + tok}).json()
    assert [s["id"] for s in stores] == ["T002"]  # T001 only had a cancelled audit
