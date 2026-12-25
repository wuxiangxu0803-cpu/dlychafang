#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""初始化查房系统 SQLite 数据库，并从云端备份 JSON 导入全部业务表。

用法：
  python3 init_db.py --seed ../seed --db ../data/chafang.db [--force]
"""
import argparse
import json
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import server as api  # noqa: E402

SCHEMA = """
CREATE TABLE IF NOT EXISTS fy_periods (
  id TEXT PRIMARY KEY, name TEXT, start_date TEXT, end_date TEXT, status TEXT,
  created_at TEXT, arrive_date TEXT, check_live INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS fy_rooms (
  id TEXT PRIMARY KEY, period_id TEXT, house TEXT, floor INTEGER, room_no TEXT,
  teacher_name TEXT, teacher_phone TEXT, active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS fy_members (
  id TEXT PRIMARY KEY, period_id TEXT, seq INTEGER, name TEXT, gender TEXT, age INTEGER,
  room_id TEXT, room_no TEXT, house TEXT, teacher_name TEXT, leader_name TEXT,
  deleted INTEGER DEFAULT 0, created_at TEXT, code TEXT
);
CREATE TABLE IF NOT EXISTS fy_stays (
  id TEXT PRIMARY KEY, period_id TEXT, member_id TEXT, room_id TEXT,
  from_date TEXT, to_date TEXT, reason TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS fy_checks (
  id TEXT PRIMARY KEY, period_id TEXT, day TEXT, member_id TEXT, member_name TEXT,
  room_no TEXT, house TEXT, status TEXT, note TEXT, by_id TEXT, by_name TEXT,
  at_time TEXT, deleted INTEGER DEFAULT 0, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS fy_room_issues (
  id TEXT PRIMARY KEY, period_id TEXT, day TEXT, room_id TEXT, room_no TEXT, house TEXT,
  kind TEXT, note TEXT, by_id TEXT, by_name TEXT, at_time TEXT, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS fy_transfers (
  id TEXT PRIMARY KEY, period_id TEXT, member_id TEXT, member_name TEXT,
  from_room TEXT, to_room TEXT, from_teacher TEXT, to_teacher TEXT,
  from_leaders TEXT, to_leaders TEXT, effective_date TEXT, reason TEXT,
  by_id TEXT, by_name TEXT, at_time TEXT, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS fy_accounts (
  id TEXT PRIMARY KEY, name TEXT, role TEXT, salt TEXT, hash TEXT,
  pwd_set INTEGER, must_change INTEGER, active INTEGER, fail_count INTEGER,
  last_login TEXT, created_at TEXT, bind_key TEXT, note TEXT
);
CREATE TABLE IF NOT EXISTS fy_perms (
  account_id TEXT, perm_key TEXT, PRIMARY KEY (account_id, perm_key)
);
CREATE TABLE IF NOT EXISTS fy_audit (
  id TEXT PRIMARY KEY, account_id TEXT, account_name TEXT, action TEXT, target TEXT,
  before_val TEXT, after_val TEXT, at_time TEXT
);
CREATE TABLE IF NOT EXISTS fy_arrivals (
  id TEXT PRIMARY KEY, period_id TEXT, member_id TEXT, member_name TEXT,
  room_no TEXT, house TEXT, status TEXT, police TEXT, eta_date TEXT, eta_time TEXT, note TEXT,
  by_id TEXT, by_name TEXT, at_time TEXT, first_at TEXT, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS fy_statuses (
  id TEXT PRIMARY KEY, name TEXT, tone TEXT, bad INTEGER, sort INTEGER, active INTEGER, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS fy_status_notes (
  id TEXT PRIMARY KEY, status_id TEXT, text TEXT, sort INTEGER, active INTEGER, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS fy_switches (
  id TEXT PRIMARY KEY, period_id TEXT, key TEXT, is_on INTEGER, updated_at TEXT, updated_by TEXT
);
CREATE TABLE IF NOT EXISTS fy_room_kinds (
  id TEXT PRIMARY KEY, name TEXT, tone TEXT, sort INTEGER, active INTEGER, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS fy_departures (
  id TEXT PRIMARY KEY, period_id TEXT, member_id TEXT, member_name TEXT,
  room_no TEXT, teacher_name TEXT,
  plan_date TEXT, plan_time TEXT, plan_mode TEXT, plan_other TEXT,
  plan_by TEXT, plan_at TEXT,
  left_at TEXT, left_by TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS fy_pickups (
  id TEXT PRIMARY KEY, period_id TEXT, member_id TEXT, member_name TEXT,
  room_no TEXT, teacher_name TEXT,
  plan_time TEXT, plan_mode TEXT, plan_other TEXT,
  plan_by TEXT, plan_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS fy_wages (
  id TEXT PRIMARY KEY, period_id TEXT, month TEXT, staff_key TEXT, staff_name TEXT,
  role TEXT, phone TEXT, day TEXT, day_amt TEXT, night_amt TEXT,
  updated_at TEXT, updated_by TEXT
);
CREATE TABLE IF NOT EXISTS fy_staff (
  id TEXT PRIMARY KEY, name TEXT, role TEXT, phone TEXT,
  updated_at TEXT, updated_by TEXT
);
CREATE TABLE IF NOT EXISTS fy_meal_roster (
  id TEXT PRIMARY KEY, period_id TEXT, seq INTEGER, name TEXT,
  room_no TEXT, house TEXT, teacher_name TEXT, note TEXT,
  extra TEXT, created_at TEXT, created_by TEXT
);
CREATE TABLE IF NOT EXISTS fy_meal_records (
  id TEXT PRIMARY KEY, period_id TEXT, day TEXT, meal TEXT,
  roster_id TEXT, name TEXT, place TEXT,
  by_id TEXT, by_name TEXT, at_time TEXT
);
CREATE INDEX IF NOT EXISTS idx_meal_roster_period ON fy_meal_roster(period_id);
CREATE INDEX IF NOT EXISTS idx_meal_records_period ON fy_meal_records(period_id);
CREATE INDEX IF NOT EXISTS idx_meal_records_day ON fy_meal_records(period_id, day, meal);
CREATE UNIQUE INDEX IF NOT EXISTS uq_meal_records ON fy_meal_records(period_id, day, meal, roster_id);
CREATE INDEX IF NOT EXISTS idx_departures_period ON fy_departures(period_id);
CREATE INDEX IF NOT EXISTS idx_departures_member ON fy_departures(member_id);
CREATE INDEX IF NOT EXISTS idx_pickups_period ON fy_pickups(period_id);
CREATE INDEX IF NOT EXISTS idx_pickups_member ON fy_pickups(member_id);
CREATE INDEX IF NOT EXISTS idx_wages_period ON fy_wages(period_id);
CREATE INDEX IF NOT EXISTS idx_rooms_period ON fy_rooms(period_id);
CREATE INDEX IF NOT EXISTS idx_members_period ON fy_members(period_id);
CREATE INDEX IF NOT EXISTS idx_stays_period ON fy_stays(period_id);
CREATE INDEX IF NOT EXISTS idx_stays_member ON fy_stays(member_id);
CREATE INDEX IF NOT EXISTS idx_checks_period_day ON fy_checks(period_id, day);
CREATE INDEX IF NOT EXISTS idx_checks_member ON fy_checks(member_id);
CREATE INDEX IF NOT EXISTS idx_issues_period ON fy_room_issues(period_id);
CREATE INDEX IF NOT EXISTS idx_transfers_period ON fy_transfers(period_id);
CREATE INDEX IF NOT EXISTS idx_audit_at ON fy_audit(at_time);
CREATE INDEX IF NOT EXISTS idx_arrivals_period ON fy_arrivals(period_id);
CREATE INDEX IF NOT EXISTS idx_perms_account ON fy_perms(account_id);
"""

# 导入顺序：被依赖的在前
ORDER = [
    "fy_periods", "fy_rooms", "fy_members", "fy_stays", "fy_checks",
    "fy_room_issues", "fy_transfers", "fy_accounts", "fy_perms", "fy_audit",
    "fy_arrivals", "fy_statuses", "fy_status_notes", "fy_switches", "fy_room_kinds",
    "fy_departures", "fy_pickups", "fy_wages", "fy_staff",
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", default=os.path.join(HERE, "..", "seed"))
    ap.add_argument("--db", default=os.path.join(HERE, "..", "data", "chafang.db"))
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()

    seed = os.path.abspath(args.seed)
    dbp = os.path.abspath(args.db)
    if not os.path.isdir(seed):
        sys.stderr.write("seed dir not found: %s\n" % seed)
        sys.exit(1)
    if os.path.exists(dbp):
        if args.force:
            os.remove(dbp)
        else:
            sys.stderr.write("db already exists: %s (use --force to recreate)\n" % dbp)
            sys.exit(1)
    os.makedirs(os.path.dirname(dbp), exist_ok=True)

    conn = sqlite3.connect(dbp)
    conn.executescript(SCHEMA)
    total = 0
    for table in ORDER:
        fp = os.path.join(seed, table + ".json")
        if not os.path.exists(fp):
            print("%-18s seed missing, skip" % table)
            continue
        with open(fp, "r", encoding="utf-8") as f:
            rows = json.load(f)
        if not isinstance(rows, list) or not rows:
            print("%-18s 0 rows" % table)
            continue
        cols = {r[1] for r in conn.execute('PRAGMA table_info("%s")' % table).fetchall()}
        for r in rows:
            for k in r.keys():
                if k not in cols:
                    conn.execute('ALTER TABLE "%s" ADD COLUMN "%s" TEXT' % (table, k))
                    cols.add(k)
            keys = list(r.keys())
            vals = [api.to_db(r[k]) for k in keys]
            sql = 'INSERT INTO "%s" (%s) VALUES (%s)' % (
                table, ", ".join('"%s"' % k for k in keys), ", ".join(["?"] * len(keys)))
            conn.execute(sql, vals)
        total += len(rows)
        print("%-18s %d rows" % (table, len(rows)))
    conn.commit()
    conn.execute("PRAGMA journal_mode=WAL")
    conn.commit()
    conn.close()
    print("done: %s  total_rows=%d" % (dbp, total))


if __name__ == "__main__":
    main()
