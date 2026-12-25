# -*- coding: utf-8 -*-
"""把 src/ 与 vendor/ 打成一个自包含 HTML。
部署环境要求子资源带分享码，外链会 403，所以最终产物不能引用外部文件。"""
import io, os, sys

SRC = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(SRC)
VENDOR = os.path.join(ROOT, "vendor")
OUT = os.path.join(ROOT, "index.html")

def read(p):
    with io.open(p, encoding="utf-8") as f:
        return f.read()

def js(p):
    s = read(p)
    # 防止内容里出现 </script 提前闭合
    return s.replace("</script", "<\\/script")

css = read(os.path.join(SRC, "style.css"))
shell = read(os.path.join(SRC, "shell.html"))
sdk = js(os.path.join(VENDOR, "wb_sdk.js"))
xlsx = js(os.path.join(VENDOR, "xlsx.mini.js"))
core = js(os.path.join(SRC, "core.js"))
arrivals = js(os.path.join(SRC, "arrivals.js"))
arrivalsview = js(os.path.join(SRC, "arrivals_view.js"))
views = js(os.path.join(SRC, "views.js"))
accounts = js(os.path.join(SRC, "accounts.js"))
leader = js(os.path.join(SRC, "leader.js"))
board = js(os.path.join(SRC, "board.js"))
transfer = js(os.path.join(SRC, "transfer.js"))
exportjs = js(os.path.join(SRC, "export.js"))
leavejs = js(os.path.join(SRC, "leave.js"))
mealjs = js(os.path.join(SRC, "meal.js"))

html = u"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="format-detection" content="telephone=no">
<title>查房系统</title>
<style>
%s
</style>
</head>
<body>
%s
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
</body>
</html>
""" % (css, shell, sdk, xlsx, core, arrivals, views, accounts, leader, arrivalsview, board, transfer, exportjs, leavejs, mealjs)

with io.open(OUT, "w", encoding="utf-8", newline="\n") as f:
    f.write(html)

print("built ->", OUT)
print("size %.1f KB" % (len(html.encode("utf-8")) / 1024.0))

# 发布目录只放成品：避免备份页、样例 xlsx（含真实名单）被静态发布
import shutil
PUB = os.path.join(ROOT, "publish")
if not os.path.isdir(PUB):
    os.makedirs(PUB)
shutil.copyfile(OUT, os.path.join(PUB, "index.html"))
print("publish ->", PUB)
