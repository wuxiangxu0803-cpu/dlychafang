#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""本地开发服务器：一个端口同时提供前端页面 + 数据接口反代（线上 nginx + systemd 的本地等价物）。

用法（在 chafang/ 目录下执行）：
  python deploy/local_dev.py                        # 默认：data/chafang.db + index.html，页面端口 8080，API 8787
  python deploy/local_dev.py --db data/local.db     # 指定本地库（建议用线上库副本，见 技术架构文档.md）
  python deploy/local_dev.py --port 8080 --api-port 8787
  python deploy/local_dev.py --no-api               # 已有 API 在跑时，只起静态页 + 反代

行为：
  1. 用当前 Python 解释器启动 server/server.py（环境变量 CHAFANG_DB=--db、CHAFANG_PORT=--api-port、CHAFANG_HOST=127.0.0.1）；
  2. 本进程监听 127.0.0.1:--port：
       GET /            → --html（默认 index.html）
       /healthz         → 反代到 API
       /.cloud/...      → 反代到 API（GET/POST/PATCH/DELETE/OPTIONS）
       其余路径         → 回 index.html（对应线上 nginx 的 try_files $uri $uri/ /index.html）
  3. 仅依赖 Python 3 标准库；只监听 127.0.0.1，不对外暴露。
"""
import argparse
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
API = "http://127.0.0.1:%d" % 8787
HTML_PATH = os.path.join(ROOT, "index.html")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("[web] %s - %s\n" % (self.address_string(), fmt % args))

    def _send(self, code, body, ctype, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _proxy(self):
        ln = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(ln) if ln > 0 else None
        hdr = {}
        for k in ("x-wb-webapp-access-key", "Prefer", "Content-Type", "Accept", "apikey"):
            if self.headers.get(k):
                hdr[k] = self.headers.get(k)
        req = urllib.request.Request(API + self.path, data=body, headers=hdr, method=self.command)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                self._send(r.status, r.read(), r.headers.get("Content-Type", "application/json"))
        except urllib.error.HTTPError as e:
            self._send(e.code, e.read(), e.headers.get("Content-Type", "application/json"))
        except Exception as e:
            msg = ('{"message":"本地 API 未启动或不可达：%s","code":"api_unreachable"}' % str(e).replace('"', "'")).encode("utf-8")
            self._send(502, msg, "application/json; charset=utf-8")

    def _index(self):
        try:
            with open(HTML_PATH, "rb") as f:
                body = f.read()
        except OSError as e:
            body = ("<h1>找不到 index.html</h1><p>%s</p><p>先在 chafang/ 下运行 python src/build.py</p>" % e).encode("utf-8")
            return self._send(500, body, "text/html; charset=utf-8")
        self._send(200, body, "text/html; charset=utf-8")

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path.startswith("/.cloud/") or path == "/healthz":
            return self._proxy()
        return self._index()

    def do_HEAD(self):
        return self.do_GET()

    def do_POST(self):
        return self._proxy()

    def do_PATCH(self):
        return self._proxy()

    def do_DELETE(self):
        return self._proxy()

    def do_OPTIONS(self):
        return self._proxy()


class Server(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def wait_api(port, timeout=8.0):
    url = "http://127.0.0.1:%d/healthz" % port
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(url, timeout=1) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.2)
    return False


def main():
    global API, HTML_PATH
    ap = argparse.ArgumentParser(description="查房系统本地开发服务器（静态页 + API 反代）")
    ap.add_argument("--db", default=os.path.join(ROOT, "data", "chafang.db"), help="SQLite 库路径（默认 data/chafang.db）")
    ap.add_argument("--html", default=os.path.join(ROOT, "index.html"), help="前端页面路径（默认 index.html）")
    ap.add_argument("--port", type=int, default=8080, help="页面端口（默认 8080）")
    ap.add_argument("--api-port", type=int, default=8787, help="本地 API 端口（默认 8787）")
    ap.add_argument("--no-api", action="store_true", help="不启动 server.py（已有 API 在跑时用）")
    args = ap.parse_args()

    dbp = os.path.abspath(args.db)
    HTML_PATH = os.path.abspath(args.html)
    API = "http://127.0.0.1:%d" % args.api_port
    if not os.path.exists(dbp):
        sys.stderr.write("数据库不存在：%s\n先建库：python server/init_db.py --seed seed --db data/chafang.db --force\n" % dbp)
        sys.exit(1)
    if not os.path.exists(HTML_PATH):
        sys.stderr.write("找不到前端页面：%s\n先构建：python src/build.py\n" % HTML_PATH)
        sys.exit(1)

    proc = None
    if not args.no_api:
        env = dict(os.environ)
        env["CHAFANG_DB"] = dbp
        env["CHAFANG_PORT"] = str(args.api_port)
        env["CHAFANG_HOST"] = "127.0.0.1"
        env.setdefault("PYTHONIOENCODING", "utf-8")
        proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "server", "server.py")], env=env)
        if not wait_api(args.api_port):
            sys.stderr.write("本地 API 未在 127.0.0.1:%d 启动成功，请检查上面的报错\n" % args.api_port)
            proc.terminate()
            sys.exit(1)

    srv = Server(("127.0.0.1", args.port), Handler)

    def shutdown(*_):
        raise KeyboardInterrupt

    try:
        signal.signal(signal.SIGTERM, shutdown)
    except Exception:
        pass

    print("")
    print("查房系统本地开发服务已启动")
    print("  页面：http://127.0.0.1:%d/" % args.port)
    print("  接口：http://127.0.0.1:%d/.cloud/database/rest/  （API 端口 %d%s）" % (args.port, args.api_port, "" if proc else "，未由本脚本启动"))
    print("  数据库：%s" % dbp)
    print("  页面文件：%s" % HTML_PATH)
    print("  Ctrl+C 停止")
    print("")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n正在停止…")
    finally:
        try:
            srv.server_close()
        except Exception:
            pass
        if proc:
            try:
                proc.terminate()
                proc.wait(timeout=5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass


if __name__ == "__main__":
    main()
