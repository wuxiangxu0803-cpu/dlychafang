#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""查房系统 · 自托管数据接口

兼容原 WorkBuddy Cloud 数据库 REST 子集（前端 wb_sdk.js 不用改）：
  GET    /.cloud/database/rest/<table>?select=*&col=eq.val&order=col.asc&limit=n
  POST   /.cloud/database/rest/<table>?columns=...         （insert / upsert）
  PATCH  /.cloud/database/rest/<table>?col=eq.val          （update）
  DELETE /.cloud/database/rest/<table>?col=eq.val          （delete）

仅依赖 Python 3 标准库 + SQLite；监听 127.0.0.1:8787，由 nginx 反代 /.cloud/。
"""
import json
import os
import re
import sqlite3
import sys
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(BASE_DIR)
DB_PATH = os.environ.get("CHAFANG_DB", os.path.join(ROOT_DIR, "data", "chafang.db"))
API_KEY = os.environ.get("CHAFANG_KEY", "wbpk_local_chafang_2026")
HOST = os.environ.get("CHAFANG_HOST", "127.0.0.1")
PORT = int(os.environ.get("CHAFANG_PORT", "8787"))
PREFIX = "/.cloud/database/rest/"

# 每张表的布尔列（SQLite 存 0/1，出参还原成 true/false）
BOOL_COLS = {
    "fy_periods": {"check_live"},
    "fy_rooms": {"active", "temp"},
    "fy_members": {"deleted"},
    "fy_checks": {"deleted"},
    "fy_room_issues": {"deleted"},
    "fy_transfers": {"deleted"},
    "fy_accounts": {"pwd_set", "must_change", "active"},
    "fy_arrivals": {"deleted"},
    "fy_statuses": {"bad", "active"},
    "fy_status_notes": {"active"},
    "fy_switches": {"is_on"},
    "fy_room_kinds": {"active"},
}
# JSON 列（SQLite 存 TEXT，出参还原成对象）
JSON_COLS = {"fy_audit": {"before_val", "after_val"}, "fy_members": {"extra"}, "fy_meal_roster": {"extra"}}
TABLES = set(BOOL_COLS) | {"fy_stays", "fy_perms", "fy_audit", "fy_departures", "fy_pickups", "fy_wages", "fy_staff",
                           "fy_meal_roster", "fy_meal_records"}
IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class BadRequest(Exception):
    pass


def db_connect():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


def table_columns(conn, table):
    return {r["name"] for r in conn.execute('PRAGMA table_info("%s")' % table).fetchall()}


def check_table(table):
    if table not in TABLES:
        raise BadRequest("unknown table: %s" % table)


def check_ident(name):
    if not IDENT.match(name or ""):
        raise BadRequest("invalid identifier: %r" % (name,))
    return name


def ensure_columns(conn, table, keys):
    cols = table_columns(conn, table)
    for k in keys:
        check_ident(k)
        if k not in cols:
            conn.execute('ALTER TABLE "%s" ADD COLUMN "%s" TEXT' % (table, k))
            cols.add(k)
    return cols


def to_db(v):
    if isinstance(v, bool):
        return 1 if v else 0
    if isinstance(v, (dict, list)):
        return json.dumps(v, ensure_ascii=False)
    return v


def out_row(table, row):
    d = dict(row)
    for k in BOOL_COLS.get(table, ()):
        if k in d and d[k] is not None:
            d[k] = bool(d[k])
    for k in JSON_COLS.get(table, ()):
        if k in d and isinstance(d[k], str):
            try:
                d[k] = json.loads(d[k])
            except Exception:
                pass
    return d


def parse_filters(table, cols, pairs):
    where, args = [], []
    for k, v in pairs:
        if k in ("select", "order", "limit", "offset", "columns", "on_conflict", "apikey"):
            continue
        if "." not in v:
            raise BadRequest("bad filter: %s=%s" % (k, v))
        op, rest = v.split(".", 1)
        if k not in cols:
            raise BadRequest("unknown column in filter: %s" % k)
        q = '"%s"' % k
        if op == "eq":
            where.append(q + " = ?"); args.append(rest)
        elif op == "neq":
            where.append(q + " != ?"); args.append(rest)
        elif op == "gt":
            where.append(q + " > ?"); args.append(rest)
        elif op == "gte":
            where.append(q + " >= ?"); args.append(rest)
        elif op == "lt":
            where.append(q + " < ?"); args.append(rest)
        elif op == "lte":
            where.append(q + " <= ?"); args.append(rest)
        elif op == "is":
            low = rest.lower()
            if low == "null":
                where.append(q + " IS NULL")
            elif low == "true":
                where.append(q + " = 1")
            elif low == "false":
                where.append(q + " = 0")
            else:
                raise BadRequest("bad is filter: %s" % v)
        elif op == "in":
            inner = rest.strip()
            if inner.startswith("(") and inner.endswith(")"):
                inner = inner[1:-1]
            items = [x.strip().strip('"') for x in inner.split(",") if x.strip() != ""]
            if not items:
                where.append("0 = 1")
            else:
                where.append(q + " IN (%s)" % ",".join(["?"] * len(items)))
                args.extend(items)
        elif op in ("like", "ilike"):
            where.append(q + " LIKE ?"); args.append(rest)
        else:
            raise BadRequest("unsupported filter operator: %s" % op)
    return where, args


def parse_order(cols, order_params):
    parts = []
    for op in order_params:
        for seg in op.split(","):
            seg = seg.strip()
            if not seg:
                continue
            bits = seg.split(".")
            col = bits[0]
            if col not in cols:
                raise BadRequest("unknown column in order: %s" % col)
            direction = "ASC"
            if len(bits) > 1 and bits[1].lower() == "desc":
                direction = "DESC"
            parts.append('"%s" %s' % (col, direction))
    return (" ORDER BY " + ", ".join(parts)) if parts else ""


class Handler(BaseHTTPRequestHandler):
    server_version = "ChafangAPI/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    # ---------- 基础 ----------
    def _send(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _error(self, code, message, errcode="bad_request"):
        self._send(code, {"message": message, "code": errcode, "details": None, "hint": None})

    def _auth(self):
        key = self.headers.get("x-wb-webapp-access-key", "")
        if key != API_KEY:
            self._error(401, "invalid access key", "invalid_api_key")
            return False
        return True

    def _route(self):
        path = urllib.parse.urlsplit(self.path).path
        if path == "/healthz":
            return "health", None, None
        if not path.startswith(PREFIX):
            self._error(404, "not found", "not_found")
            return None, None, None
        table = path[len(PREFIX):].strip("/")
        try:
            check_table(table)
        except BadRequest as e:
            self._error(404, str(e), "unknown_table")
            return None, None, None
        query = urllib.parse.urlsplit(self.path).query
        pairs = urllib.parse.parse_qsl(query, keep_blank_values=True)
        return "table", table, pairs

    def _read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length > 0 else b""
        if not raw:
            return None
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception as e:
            raise BadRequest("invalid json body: %s" % e)

    # ---------- GET ----------
    def do_GET(self):
        kind, table, pairs = self._route()
        if kind is None:
            return
        if kind == "health":
            return self._send(200, {"ok": True})
        if not self._auth():
            return
        try:
            conn = db_connect()
            try:
                cols = table_columns(conn, table)
                select = "*"
                order_params, limit, offset = [], None, None
                for k, v in pairs:
                    if k == "select":
                        select = v
                    elif k == "order":
                        order_params.append(v)
                    elif k == "limit":
                        limit = int(v)
                    elif k == "offset":
                        offset = int(v)
                if select.strip() == "*":
                    sel_sql = "*"
                else:
                    names = [s.strip() for s in select.split(",") if s.strip()]
                    for n in names:
                        if n not in cols:
                            raise BadRequest("unknown column in select: %s" % n)
                    sel_sql = ", ".join('"%s"' % n for n in names)
                where, args = parse_filters(table, cols, pairs)
                sql = "SELECT %s FROM \"%s\"" % (sel_sql, table)
                if where:
                    sql += " WHERE " + " AND ".join(where)
                sql += parse_order(cols, order_params)
                if limit is not None:
                    sql += " LIMIT %d" % limit
                if offset is not None:
                    sql += " OFFSET %d" % offset
                rows = conn.execute(sql, args).fetchall()
                return self._send(200, [out_row(table, r) for r in rows])
            finally:
                conn.close()
        except BadRequest as e:
            return self._error(400, str(e))
        except Exception as e:
            traceback.print_exc()
            return self._error(500, str(e), "internal_error")

    # ---------- POST（insert / upsert） ----------
    def do_POST(self):
        kind, table, pairs = self._route()
        if kind != "table":
            return
        if not self._auth():
            return
        try:
            body = self._read_body()
            rows = body if isinstance(body, list) else ([body] if isinstance(body, dict) else None)
            if not rows:
                raise BadRequest("empty body")
            qs = dict(pairs)
            prefer = (self.headers.get("Prefer") or "").lower()
            is_upsert = "resolution=merge-duplicates" in prefer or "on_conflict" in qs
            conflict_cols = [c.strip() for c in (qs.get("on_conflict") or "id").split(",") if c.strip()]
            conn = db_connect()
            try:
                conn.execute("BEGIN IMMEDIATE")
                all_keys = set()
                for r in rows:
                    if not isinstance(r, dict):
                        raise BadRequest("row must be an object")
                    all_keys.update(r.keys())
                cols = ensure_columns(conn, table, all_keys)
                if is_upsert:
                    for c in conflict_cols:
                        if c not in cols:
                            raise BadRequest("unknown conflict column: %s" % c)
                returned_ids = []
                for r in rows:
                    keys = [k for k in r.keys()]
                    vals = [to_db(r[k]) for k in keys]
                    collist = ", ".join('"%s"' % k for k in keys)
                    ph = ", ".join(["?"] * len(keys))
                    if is_upsert:
                        updates = [k for k in keys if k not in conflict_cols]
                        sql = 'INSERT INTO "%s" (%s) VALUES (%s) ON CONFLICT(%s) DO ' % (
                            table, collist, ph, ", ".join('"%s"' % c for c in conflict_cols))
                        if updates:
                            sql += "UPDATE SET " + ", ".join('"%s" = excluded."%s"' % (k, k) for k in updates)
                        else:
                            sql += "NOTHING"
                    else:
                        sql = 'INSERT INTO "%s" (%s) VALUES (%s)' % (table, collist, ph)
                    conn.execute(sql, vals)
                    if all(c in r for c in conflict_cols):
                        returned_ids.append(tuple(r[c] for c in conflict_cols))
                conn.commit()
                out = []
                for tup in returned_ids:
                    cond = " AND ".join('"%s" = ?' % c for c in conflict_cols)
                    rr = conn.execute('SELECT * FROM "%s" WHERE %s' % (table, cond), list(tup)).fetchall()
                    out.extend(out_row(table, x) for x in rr)
                return self._send(201, out if out else [out_row(table, r) for r in rows])
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()
        except BadRequest as e:
            return self._error(400, str(e))
        except sqlite3.IntegrityError as e:
            return self._error(409, str(e), "integrity_error")
        except Exception as e:
            traceback.print_exc()
            return self._error(500, str(e), "internal_error")

    # ---------- PATCH（update） ----------
    def do_PATCH(self):
        kind, table, pairs = self._route()
        if kind != "table":
            return
        if not self._auth():
            return
        try:
            body = self._read_body()
            if not isinstance(body, dict) or not body:
                raise BadRequest("body must be a non-empty object")
            conn = db_connect()
            try:
                conn.execute("BEGIN IMMEDIATE")
                cols = ensure_columns(conn, table, body.keys())
                where, args = parse_filters(table, cols, pairs)
                if not where:
                    raise BadRequest("refusing to update without filter")
                wsql = " AND ".join(where)
                rids = [r[0] for r in conn.execute('SELECT rowid FROM "%s" WHERE %s' % (table, wsql), args).fetchall()]
                if rids:
                    sets = ", ".join('"%s" = ?' % k for k in body.keys())
                    vals = [to_db(v) for v in body.values()] + args
                    conn.execute('UPDATE "%s" SET %s WHERE %s' % (table, sets, wsql), vals)
                conn.commit()
                out = []
                if rids:
                    ph = ",".join(["?"] * len(rids))
                    rr = conn.execute('SELECT * FROM "%s" WHERE rowid IN (%s)' % (table, ph), rids).fetchall()
                    out = [out_row(table, x) for x in rr]
                return self._send(200, out)
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()
        except BadRequest as e:
            return self._error(400, str(e))
        except sqlite3.IntegrityError as e:
            return self._error(409, str(e), "integrity_error")
        except Exception as e:
            traceback.print_exc()
            return self._error(500, str(e), "internal_error")

    # ---------- DELETE ----------
    def do_DELETE(self):
        kind, table, pairs = self._route()
        if kind != "table":
            return
        if not self._auth():
            return
        try:
            conn = db_connect()
            try:
                conn.execute("BEGIN IMMEDIATE")
                cols = table_columns(conn, table)
                where, args = parse_filters(table, cols, pairs)
                if not where:
                    raise BadRequest("refusing to delete without filter")
                wsql = " AND ".join(where)
                rows = conn.execute('SELECT * FROM "%s" WHERE %s' % (table, wsql), args).fetchall()
                out = [out_row(table, r) for r in rows]
                conn.execute('DELETE FROM "%s" WHERE %s' % (table, wsql), args)
                conn.commit()
                return self._send(200, out)
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()
        except BadRequest as e:
            return self._error(400, str(e))
        except Exception as e:
            traceback.print_exc()
            return self._error(500, str(e), "internal_error")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Allow", "GET, POST, PATCH, DELETE, OPTIONS")
        self.end_headers()


class Server(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    if not os.path.exists(DB_PATH):
        sys.stderr.write("database not found: %s (run init_db.py first)\n" % DB_PATH)
        sys.exit(1)
    srv = Server((HOST, PORT), Handler)
    sys.stderr.write("chafang api listening on http://%s:%d (db=%s)\n" % (HOST, PORT, DB_PATH))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
