"""Writes tests/fixtures/legacy-state.json: core.get_state() of a small in-memory DB.

Used by tests/legacyApi.test.ts to check the TS adapter answers GET /api/state like server.py did.
In-memory only (never touches data/). Deterministic: core._now and uuid4 are frozen.
Run from the repo root: python3 scripts/make-legacy-fixture.py
"""
import json
import os
import sys
import uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from finance import core  # noqa: E402

_counter = [0]


def _fake_uuid4():
    _counter[0] += 1
    return uuid.UUID(hex=f"{_counter[0]:012x}".ljust(32, "0"))  # hex[:12] = 000000000001, …


core._now = lambda: "2026-11-30T00:00:00"
core.uuid.uuid4 = _fake_uuid4


def build(c):
    # AllocBase (tests/test_core.py): 7 accounts, roles, balances for 2026-10
    sal = core.create_account(c, "กสิกร พี่สัก เงินเดือน", "A")
    a1 = core.create_account(c, "กรุงเทพ พี่สัก", "A")
    a2 = core.create_account(c, "กสิกร พี่สัก ไว้ใช้", "A")
    a3 = core.create_account(c, "กสิกร แวร์ ไว้ใช้", "A")
    save = core.create_account(c, "เงินเก็บ", "B")
    gold = core.create_account(c, "gold now", "C")
    lh = core.create_account(c, "LH", "D")
    for aid, role in ((sal, "SAL"), (a1, "A1"), (a2, "A2"), (a3, "A3"), (lh, "LH")):
        core.update_account(c, aid, role=role)
    for aid, amt in ((sal, "1000"), (a1, "147000"), (a2, "36600"), (a3, "24000"),
                     (save, "114000"), (gold, "212500"), (lh, "317000")):
        core.set_balance(c, aid, "2026-10", amt)
    core.confirm_allocation(c, "2026-11", {"salary": "135000", "a2": "5600", "a3": "4000"})
    core.create_account(c, "บัญชีใหม่", "B", "ยังไม่มียอด")
    core.add_period(c, "2026-12", ["C"])


def main():
    conn = core.connect(":memory:")
    try:
        build(conn)
        out = json.dumps(core.get_state(conn), ensure_ascii=False, indent=1)
    finally:
        conn.close()
    path = os.path.join(ROOT, "tests", "fixtures", "legacy-state.json")
    with open(path, "w", encoding="utf-8") as f:
        f.write(out + "\n")
    print(path)


if __name__ == "__main__":
    main()
