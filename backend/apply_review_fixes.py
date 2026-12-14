"""Checklists by store type (December 2026 review). Safe to run more than once.

    python apply_review_fixes.py            # make the changes
    python apply_review_fixes.py --dry-run  # show them without saving

"Full Store Audit" is limited to Flagship and Standard stores, and a shorter
"Compact Store Audit" (its High-criticality questions) is added for Compact and
Kiosk stores. Existing audits keep the questions they were scheduled with.
Store managers are handled by fix_store_managers.py.
"""
import sys

from app.db import SessionLocal
from app.models import Checklist, ChecklistItem, Question

FULL = "Full Store Audit"
COMPACT = "Compact Store Audit"
FULL_TYPES = ["Flagship", "Standard"]
COMPACT_TYPES = ["Compact", "Kiosk"]


def set_checklists(s):
    full = s.query(Checklist).filter_by(name=FULL, is_active=True).first()
    if full is None:
        sys.exit(f"No active checklist named '{FULL}'.")
    if (full.conditions or {}).get("type") != FULL_TYPES:
        full.conditions = {**(full.conditions or {}), "type": FULL_TYPES}
        print(f"'{FULL}' is now for {', '.join(FULL_TYPES)} stores.")

    if s.query(Checklist).filter_by(name=COMPACT).first():
        print(f"'{COMPACT}' already exists.")
        return
    items = s.query(ChecklistItem).filter_by(checklist_id=full.id).order_by(ChecklistItem.sort_order).all()
    high = [i for i in items if s.get(Question, i.question_id).criticality == "High"]
    compact = Checklist(name=COMPACT, version=1, is_active=True, conditions={"type": COMPACT_TYPES})
    s.add(compact)
    s.flush()
    for order, item in enumerate(high, 1):
        s.add(ChecklistItem(checklist_id=compact.id, question_id=item.question_id, sort_order=order))
    print(f"Added '{COMPACT}' with {len(high)} of the {len(items)} questions.")


def main(dry_run=False):
    s = SessionLocal()
    set_checklists(s)
    if dry_run:
        s.rollback()
        print("Dry run: nothing saved.")
    else:
        s.commit()


if __name__ == "__main__":
    main(dry_run="--dry-run" in sys.argv)
