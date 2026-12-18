#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""迭代 53 · 房间唯一键迁移脚本（fy_rooms / fy_members / fy_stays / fy_room_issues）

背景：
  营地同一栋楼每层都有 101：飞龙101 / 银龙101 / 玉龙101 是 3 间不同的房。
  旧数据把房间主键写成「期-房号」（27-3-101），同号的房全被并成 1 间：
    · fy_rooms 只有 25 行（实际 62 间），teacher_name / teacher_phone 被后写覆盖
    · fy_members.room_id 全指向同一间 27-3-101
    · 生活老师端 / 队长端 / 查房进度按 room_no 分组合并，王影只看到 2 张房卡
本脚本把房间主键改成「期-楼阁-房号」（27-3-飞龙-101）并同步所有引用：

  1. fy_members.house 归一（金龙阁 → 金龙）
  2. 按成员的 (house, room_no) 重建 fy_rooms 行；没有孩子的空房 / 临时房保留
  3. teacher_name 取房内多数；teacher_phone 优先沿用同老师旧房间的电话，
     其次 fy_staff 里该老师的电话，最后退回旧房间电话
  4. fy_members.room_id / fy_stays.room_id / fy_room_issues.room_id 全部换新
  5. fy_checks 存的是 member_id + room_no + house，不用动
  6. 写一条 room.migrate 审计

用法：
  python3 migrate_r53_roomkey.py /opt/chafang/data/chafang.db            # 正式执行
  python3 migrate_r53_roomkey.py /path/to/copy.db --dry-run              # 只演练不落库
  python3 migrate_r53_roomkey.py /path/to/copy.db --report               # 执行并打印核对结果
幂等：重复执行结果一致（先删本期 fy_rooms 再按成员重建，引用按新键重算）。
"""
import datetime
import json
import sqlite3
import sys

HOUSES = ["龙宫", "中华龙", "金龙", "银龙", "玉龙", "飞龙", "双龙", "盛龙", "亲子"]
NOSTAY = "不住宿"


def house_norm(h):
    s = str(h or "").strip().replace(" ", "").replace("\u3000", "")
    if not s or s == NOSTAY:
        return ""
    if s in HOUSES:
        return s
    b = s.rstrip("阁楼馆苑")
    if b in HOUSES:
        return b
    return s


def house_rank(h):
    return HOUSES.index(h) if h in HOUSES else 500


def migrate(db_path, apply=True):
    conn = sqlite3.connect(db_path, timeout=15)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    tables = {r[0] for r in cur.execute("select name from sqlite_master where type='table'")}
    staff_phone = {}
    if "fy_staff" in tables:
        for r in cur.execute("select id, phone from fy_staff"):
            if r["phone"]:
                staff_phone[str(r["id"]).strip()] = str(r["phone"]).strip()
    periods = [r["id"] for r in cur.execute("select id from fy_periods order by id")]
    report = {}
    for pid in periods:
        members = [dict(r) for r in cur.execute("select * from fy_members where period_id=?", (pid,))]
        rooms = [dict(r) for r in cur.execute("select * from fy_rooms where period_id=?", (pid,))]
        old_by_id = {r["id"]: r for r in rooms}
        old_by_no = {}
        for r in rooms:
            old_by_no.setdefault(str(r.get("room_no") or "").strip(), []).append(r)

        # 1) 成员楼阁归一
        for m in members:
            nh = house_norm(m.get("house"))
            if (m.get("house") or None) != (nh or None):
                cur.execute("update fy_members set house=? where id=?", (nh or None, m["id"]))
                m["house"] = nh

        # 2) 汇总 (楼阁, 房号)
        pairs = {}
        for m in members:
            no = str(m.get("room_no") or "").strip()
            if not no or no == NOSTAY:
                continue
            h = house_norm(m.get("house"))
            info = pairs.setdefault((h, no), {"teachers": {}, "kids": 0})
            info["kids"] += 1
            tn = str(m.get("teacher_name") or "").strip()
            if tn:
                info["teachers"][tn] = info["teachers"].get(tn, 0) + 1
        # 没有孩子的房间（空房 / 临时房）也保留
        for r in rooms:
            no = str(r.get("room_no") or "").strip()
            if not no or no == NOSTAY:
                continue
            h = house_norm(r.get("house"))
            pairs.setdefault((h, no), {"teachers": {}, "kids": 0})

        # 3) 新房间行
        new_rooms = []
        for (h, no), info in sorted(pairs.items(), key=lambda kv: (house_rank(kv[0][0]), kv[0][1])):
            rid = "%s-%s%s" % (pid, (h + "-") if h else "", no)
            old = None
            for cand in old_by_no.get(no, []):
                if house_norm(cand.get("house")) == h:
                    old = cand
                    break
            if old is None and old_by_no.get(no):
                old = old_by_no[no][0]
            teacher = ""
            if info["teachers"]:
                teacher = sorted(info["teachers"].items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
            if not teacher and old:
                teacher = str(old.get("teacher_name") or "").strip()
            phone = ""
            if old and str(old.get("teacher_name") or "").strip() == teacher and old.get("teacher_phone"):
                phone = str(old["teacher_phone"]).strip()
            if not phone and teacher:
                phone = staff_phone.get(teacher, "")
            if not phone and old:
                phone = str(old.get("teacher_phone") or "").strip()
            floor = old.get("floor") if old and old.get("floor") else (int(no[0]) if no[:1].isdigit() else None)
            same_house_old = old is not None and house_norm(old.get("house")) == h
            temp = old.get("temp") if same_house_old else None
            active = old.get("active") if old is not None else 1
            new_rooms.append({
                "id": rid, "period_id": pid, "house": h, "floor": floor, "room_no": no,
                "teacher_name": teacher or None, "teacher_phone": phone or None,
                "active": 1 if active is None else active, "temp": temp,
            })

        new_id_by_pair = {(r["house"], r["room_no"]): r["id"] for r in new_rooms}

        # 4) 成员 room_id
        mem_fixed = 0
        for m in members:
            no = str(m.get("room_no") or "").strip()
            nid = None if (not no or no == NOSTAY) else new_id_by_pair.get((house_norm(m.get("house")), no))
            if (m.get("room_id") or None) != nid:
                cur.execute("update fy_members set room_id=? where id=?", (nid, m["id"]))
                mem_fixed += 1

        # 5) fy_stays.room_id
        stay_fixed = 0
        if "fy_stays" in tables:
            mem_by_id = {m["id"]: m for m in members}
            for st in [dict(r) for r in cur.execute("select * from fy_stays where period_id=?", (pid,))]:
                old_r = old_by_id.get(st.get("room_id"))
                m = mem_by_id.get(st.get("member_id"))
                nid = None
                if old_r is not None:
                    old_no = str(old_r.get("room_no") or "").strip()
                    h = house_norm(old_r.get("house"))
                    if m is not None and str(m.get("room_no") or "").strip() == old_no:
                        h = house_norm(m.get("house"))
                    nid = new_id_by_pair.get((h, old_no))
                elif m is not None:
                    mno = str(m.get("room_no") or "").strip()
                    if mno and mno != NOSTAY:
                        nid = new_id_by_pair.get((house_norm(m.get("house")), mno))
                if nid and (st.get("room_id") or None) != nid:
                    cur.execute("update fy_stays set room_id=? where id=?", (nid, st["id"]))
                    stay_fixed += 1

        # 6) fy_room_issues.room_id
        issue_fixed = 0
        if "fy_room_issues" in tables:
            for r in [dict(x) for x in cur.execute("select * from fy_room_issues where period_id=?", (pid,))]:
                old_r = old_by_id.get(r.get("room_id")) or {}
                no = str(r.get("room_no") or old_r.get("room_no") or "").strip()
                if not no or no == NOSTAY:
                    continue
                h = house_norm(r.get("house") or old_r.get("house"))
                nid = new_id_by_pair.get((h, no)) or ("%s-%s%s" % (pid, (h + "-") if h else "", no))
                if (r.get("room_id") or None) != nid or house_norm(r.get("house")) != (r.get("house") or ""):
                    cur.execute("update fy_room_issues set room_id=?, house=? where id=?", (nid, h, r["id"]))
                    issue_fixed += 1

        # 7) 重建 fy_rooms
        cur.execute("delete from fy_rooms where period_id=?", (pid,))
        for r in new_rooms:
            cur.execute(
                "insert into fy_rooms (id,period_id,house,floor,room_no,teacher_name,teacher_phone,active,temp) "
                "values (?,?,?,?,?,?,?,?,?)",
                (r["id"], r["period_id"], r["house"], r["floor"], r["room_no"],
                 r["teacher_name"], r["teacher_phone"], r["active"], r["temp"]))

        report[pid] = {
            "members": len(members), "rooms_old": len(rooms), "rooms_new": len(new_rooms),
            "member_room_id_fixed": mem_fixed, "stays_fixed": stay_fixed, "issues_fixed": issue_fixed,
        }

    # 8) 审计
    if apply and "fy_audit" in tables:
        aid = "migrate-r53-%s" % datetime.datetime.now().strftime("%Y%m%d%H%M%S")
        cur.execute(
            "insert into fy_audit (id,account_id,account_name,action,target,before_val,after_val,at_time) values (?,?,?,?,?,?,?,?)",
            (aid, "system", "系统", "room.migrate", "房间唯一键迁移",
             json.dumps({"key": "room_no"}, ensure_ascii=False),
             json.dumps({"key": "house+room_no", "report": report}, ensure_ascii=False),
             datetime.datetime.now().isoformat(timespec="seconds")))
    if apply:
        conn.commit()
    conn.close()
    return report


def verify(db_path):
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    out = {}
    for pid in [r["id"] for r in cur.execute("select id from fy_periods order by id")]:
        rooms = [dict(r) for r in cur.execute("select * from fy_rooms where period_id=? order by house, room_no", (pid,))]
        mems = [dict(r) for r in cur.execute("select id,name,house,room_no,room_id,teacher_name from fy_members where period_id=?", (pid,))]
        bad_ref = [m["name"] for m in mems if m["room_no"] and m["room_no"] != NOSTAY and m["room_id"] not in {r["id"] for r in rooms}]
        dup_ids = {}
        for r in rooms:
            dup_ids.setdefault((r["house"], r["room_no"]), []).append(r["id"])
        dups = {k: v for k, v in dup_ids.items() if len(v) > 1}
        out[pid] = {
            "rooms": len(rooms), "members": len(mems), "bad_room_ref": bad_ref, "dup_house_room": dups,
            "checks": cur.execute("select count(*) from fy_checks where period_id=?", (pid,)).fetchone()[0],
            "stays": cur.execute("select count(*) from fy_stays where period_id=?", (pid,)).fetchone()[0],
            "issues": cur.execute("select count(*) from fy_room_issues where period_id=?", (pid,)).fetchone()[0],
        }
    conn.close()
    return out


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    db = sys.argv[1]
    dry = "--dry-run" in sys.argv
    rep = migrate(db, apply=not dry)
    print(json.dumps(rep, ensure_ascii=False, indent=1))
    if "--report" in sys.argv:
        print(json.dumps(verify(db), ensure_ascii=False, indent=1))
