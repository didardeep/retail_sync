"""One store per store manager, as in seed_data.json.

Older databases had some managers on two or three stores (P. Rao ran Phoenix
Mall and Pacific Hub). A store manager looks after one store; a cluster head
covers a region. This creates any missing manager (login = surname, password
"pass", like seed.py) and points each seeded store at its manager. Stores not
in seed_data.json are left alone. Safe to run more than once.

    python fix_store_managers.py            # show what would change
    python fix_store_managers.py --apply    # change it
"""
import sys

from app.auth import hash_password
from app.db import SessionLocal
from app.models import ROLE_STORE_MANAGER, Store, User
from seed import DEFAULT_PASSWORD, load_seed


def login_for(name):
    parts = [p for p in name.lower().replace(".", " ").split() if p]
    return parts[-1]


def main(apply):
    s = SessionLocal()
    try:
        changes = 0
        for st in load_seed()["stores"]:
            name = st.get("manager")
            store = s.get(Store, st["id"])
            if not name or not store:
                continue
            mgr = s.query(User).filter_by(role=ROLE_STORE_MANAGER, name=name).first()
            if not mgr:
                login = login_for(name)
                if s.query(User).filter_by(email=login).first():
                    print(f"  skip {store.name}: login '{login}' is taken by another user")
                    continue
                print(f"  new store manager {name} (login '{login}')")
                mgr = User(name=name, email=login, role=ROLE_STORE_MANAGER,
                           password_hash=hash_password(DEFAULT_PASSWORD),
                           designation="Store Manager", active=True)
                s.add(mgr)
                s.flush()
            if store.manager_id != mgr.id:
                print(f"  {store.name}: manager -> {name}")
                store.manager_id = mgr.id
                changes += 1
        if apply:
            s.commit()
            print(f"Done: {changes} store(s) updated.")
        else:
            s.rollback()
            print(f"Dry run: {changes} store(s) would change. Run with --apply to save.")
    finally:
        s.close()


if __name__ == "__main__":
    main("--apply" in sys.argv)
