# Decisions: December 2026 review fixes

Source: `retail-sync-review-checks/CHECKLIST.md` (reviewer emails of 2 and 7 December).
Made on 14 December 2026.

Two sets of fixes were written for the same list on the same day. Where they overlapped,
the version on the `didar` branch was kept; the rows below marked "added" fill what it
did not cover.

| Ref | Decision | Why | Alternatives not taken |
|---|---|---|---|
| R1.1 | Replace Q4 data with `backend/seed_q4.py` | We told the reviewer the old demo data would go; the script backs up what it deletes | Edit the old rows by hand |
| R1.2 (added) | An audit scheduled without an end gets one 8 hours after its start; an end can be moved but not removed | Matches the form's usual 10:00 to 18:00; every audit can become overdue | Make the end a required field (would break other API callers) |
| R1.3 | "Awaiting approval" tile and a quarter filter on Pending Approval (`didar`) | The two pages show the same count for a quarter | A note under the Completed tile |
| R1.1b | Keep the Approved status | It records the manager's sign-off; Pending Approval, review time and edit locking use it | Remove it and add another sign-off field |
| R2.1 | Cluster Head sees their region's audits, read-only; one manager per store (`didar`) | Same region rule as issues and alerts; no manager runs two stores | Move only Pacific Hub to an existing manager, who would then run two |
| R2.1 (added) | The "To be scheduled" tile shows for every role except auditor | Without it the Cluster Head's tiles did not add up to the total | -- |
| R2.3 | Quarter filter on Action Taken Tracking (`didar`); the reseed creates one observation per tracking item (added) | Q4 counts match, and the observations register stays | Show tracking items as observations and stop using the register |
| R2.4 | Store charts are built from the audits in view (`didar`) | A store is counted only when an audit the tile counts scored it | Explain the difference in labels |
| R2.5 | Full Store Audit (34 questions) for Flagship and Standard; new Compact Store Audit (20 High-criticality questions) for Compact and Kiosk (added). Shown in the Audit Questions tab (`didar`) | "More for large stores, fewer for small", using criticality already on each question | Question sets written per store type (needs the business to supply them) |

## Open

- Q4 observations and tracking items match. Q1 to Q3 do not: that older data holds more
  observations than items.
- A new observation or issue added by hand is not mirrored into the other list, so the two
  can drift again.
- There are no Mega or Micro store types in the app; Flagship and Kiosk stand in for them.
- The test stores "dlf" and "mall1" are still in the data and on the dashboards.
- `fix_store_managers.py` creates managers with the default seed password. Change it on any
  server others can reach.

## Running this on another database

Back up the database first. From `backend/`:

```
python fix_store_managers.py            # shows what would change
python fix_store_managers.py --apply
python apply_review_fixes.py --dry-run
python apply_review_fixes.py
python seed_q4.py --dry-run
python seed_q4.py
```

`seed_q4.py` deletes and recreates every Q4 audit with its answers and issues. Do not run it
where Q4 holds real audit work.
