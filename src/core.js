/* ============================================================
   查房系统 · 核心层
   云端连接 / 账号登录 / 权限 / 期与名单数据
   ============================================================ */
/* 自托管版：数据接口走本站同源（nginx 把 /.cloud/ 反代到本机 SQLite 服务） */
var CFG = {
  endpoint: "",
  oauthRelayBaseUrl: "",
  publishableKey: "wbpk_local_chafang_2026"
};

var SESS_KEY = "fy_sess_v3";
var SESS_SECRET = "fy-camp-26-2-sess";

var PERMS = [
  ["period.manage",  "期管理",     "改期名称与起止日期"],
  ["roster.import",  "导入名单",   "上传 Excel 覆盖本期名单"],
  ["room.assign",    "房间与分房", "查看房态、调整孩子房间"],
  ["transfer.manage","登记换房",   "记录换房并同步名单"],
  ["account.manage", "账号与权限", "建账号、分配功能点"],
  ["perm.assign",    "分配权限",   "给账号勾选 / 修改功能点、改角色；不勾只能查看，不能分配权限"],
  ["export.data",    "导出表格",   "导出查房台账（五个维度，不含工资）"],
  ["board.view",     "全营进度",   "只读查看查房进度"],
  ["record.clear",   "清空重来",   "删除某一天的查房记录 / 删掉误报的房间问题"],
  ["record.edit",    "修改记录",   "修改异常记录和房间问题（状态 / 备注 / 房号 / 类型）"],
  ["record.del",     "删除记录",   "删除单条异常记录或房间问题（软删留痕）"],
  ["record.undo",    "撤销登记",   "队长可撤销本人当天登记的记录"],
  ["live.manage",    "开关控制",   "控制查房 / 报到等开关的开启与完毕"],
  ["status.manage",  "状态与提示词","管理查房状态和备注快捷提示词"],
  ["wage.manage",    "工资查询",   "后台填写与查看工资大表（按月；生活老师 / 队长 / 其他人员）"],
  ["wage.export",    "导出工资",   "在「导出表格」里导出工资表（按月，含金额）"],
  ["audit.view",     "操作日志",   "看谁改了什么"],
  ["check.own",      "本队查房",   "使用队长端记录"],
  ["arrive.view",    "报到总览",   "看全营报到进度与明细"],
  ["arrive.manage",  "登记报到",   "后台代生活老师登记到达"],
  ["leave.clear",    "清空离营",   "队长可把本队已离营的孩子清空回未离营"],
  ["status.clear",   "清除登记状态", "后台可清除来程 / 报到 / 返程 / 离营已填状态，让生活老师重填（需单独配给账号）"],
  ["member.edit",    "修改营员名单", "可修改营员名单里的信息（姓名 / 性别 / 年龄 / 楼阁 / 房号 / 生活老师 / 队长 / 全部上传档案），需单独配给账号"],
  ["mentor.lookup",  "报到处导师查询", "输入孩子姓名查生活老师是谁、电话是多少（只读查询，不改数据）"],
  ["mentor.rooms",   "导师房间查询", "设置生活老师手机端「房间查询」能看到哪些字段并预览；需单独配给账号"],
  ["mentor.pickup",  "来程登记",     "后台查看全营孩子来程方式与时间汇总、按方式看名单；需单独配给账号"],
  ["mentor.return",  "返程方式",     "后台查看全营孩子返程方式与离开时间汇总、按方式看名单；需单独配给账号"],
  ["mentor.leave",   "离营登记",     "后台查看全营孩子已离营 / 未离营情况与离营时间；需单独配给账号"],
  ["wage.own",       "我的工资",     "手机端 / 后台只读查看自己的工资（按月明细与合计，含系数）；生活老师账号默认带，其他账号需单独配给"],
  ["kid.search",     "营员查询",     "在队长端「查询」页或后台按营员姓名 / 马甲号 / 教练 / 生活老师 / 房间查本期所有营员（只读）；队长账号自动有，其他账号需单独配给"],
  ["meal.manage",    "用餐管理",     "上传本期用餐名单、按日期和餐次点选用餐人员与用餐地点（后台「用餐类 → 用餐统计」）；需单独配给账号"]
];
var PLABEL = {};
PERMS.forEach(function(p){ PLABEL[p[0]] = p[1]; });

var cloud = null;
var auth = { me: null, role: "", perms: [] };
var PERIOD = { id: "26-2", label: "26-2 期", start: "2026-12-13", end: "2026-12-18", arrive: "2026-12-13", status: "active", ro: false, sw: {}, swRows: [] };
var PERIODS = [];
var VIEW_KEY = "fy_view_period";
var VIEW_TAB = "fy_view_tab";
/* 迭代 90：手机端手动切过期（点顶部期次条）后，重载时不再被「自动落回有自己孩子的期」抢回去 */
var VIEW_MANUAL_KEY = "fy_view_manual";
/* 迭代 88：admin 账号的「管理 / 队长」两种视图，记住上次选的（只对 admin 生效） */
var ADMIN_MODE_KEY = "fy_admin_mode";
/* 往期存档只读时，这些功能点一律不给 —— 数据一条不删，只是不能再改 */
var RO_BLOCK = {
  "roster.import": 1, "room.assign": 1, "transfer.manage": 1,
  "account.manage": 1, "perm.assign": 1, "record.clear": 1, "record.edit": 1, "record.del": 1, "record.undo": 1, "check.own": 1, "arrive.manage": 1,
  "leave.clear": 1, "status.manage": 1, "live.manage": 1, "status.clear": 1, "member.edit": 1
};
/* 迭代 62：staff / staffMap 缓存 fy_staff（生活老师电话的最终兜底，见 tqAttr teacher_phone） */
var DB = { rooms: [], members: [], stays: [], transfers: [], checks: 0, ready: false, arrivals: {}, staff: [], staffMap: {} };

/* ---------- 小工具 ---------- */
function $(id){ return document.getElementById(id); }
function esc(s){
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function el(tag, cls, html){
  var e = document.createElement(tag);
  if(cls) e.className = cls;
  if(html != null) e.innerHTML = html;
  return e;
}
var toastTimer = null;
function toast(msg, kind){
  var t = $("toast");
  if(!t) return;
  t.className = (kind === "bad" ? "bad" : kind === "ok" ? "ok" : "");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ t.classList.remove("on"); }, 2600);
}
function pad3(n){ n = String(n); while(n.length < 3) n = "0" + n; return n; }
function todayStr(){
  var d = new Date(), m = d.getMonth() + 1, dd = d.getDate();
  return d.getFullYear() + "-" + (m < 10 ? "0" + m : m) + "-" + (dd < 10 ? "0" + dd : dd);
}
function dayList(a, b){
  var out = [], s = new Date(a + "T00:00:00"), e = new Date(b + "T00:00:00");
  while(s <= e){
    out.push(s.getFullYear() + "-" + ("0" + (s.getMonth() + 1)).slice(-2) + "-" + ("0" + s.getDate()).slice(-2));
    s.setDate(s.getDate() + 1);
  }
  return out;
}
/* 前一天（不跨出本期）；用于「昨晚有状况」的提醒 */
function dayBefore(d){
  try{
    var t = new Date(String(d).slice(0, 10) + "T00:00:00");
    t.setDate(t.getDate() - 1);
    var s = t.getFullYear() + "-" + ("0" + (t.getMonth() + 1)).slice(-2) + "-" + ("0" + t.getDate()).slice(-2);
    return s < PERIOD.start ? "" : s;
  }catch(e){ return ""; }
}
/* 日期加减 n 天（ISO 字符串进、出） */
function dShift(d, n){
  try{
    var t = new Date(String(d).slice(0, 10) + "T00:00:00");
    t.setDate(t.getDate() + n);
    return t.getFullYear() + "-" + ("0" + (t.getMonth() + 1)).slice(-2) + "-" + ("0" + t.getDate()).slice(-2);
  }catch(e){ return ""; }
}
function isBadCheck(c){ return !!(c && c.status && stBad(c.status)); }

/* ============================================================
   查房状态与备注提示词（全局配置，后台「状态与提示词」可改，存云端）
   - fy_statuses：队长点选的基础状态；id 会写进 fy_checks.status，改名/停用不动历史
   - fy_status_notes：备注快捷提示词，status_id 为空 = 通用（所有状态都显示）
   读不到（没网/还没建表）就让内置默认顶上，页面照常用
   ============================================================ */
var ST_TONES = [
  ["ok",     "绿色 · 正常"],
  ["danger", "红色 · 严重"],
  ["warn",   "黄色 · 留意"],
  ["info",   "蓝色"],
  ["muted",  "灰色 · 其他"]
];
var ST_TONE_KEYS = {};
ST_TONES.forEach(function(t){ ST_TONE_KEYS[t[0]] = 1; });
var ST_DEFAULT_STATUSES = [
  { id: "ok",   name: "无状况",   tone: "ok",     bad: false, sort: 10 },
  { id: "sick", name: "身体不适", tone: "danger", bad: true,  sort: 20 },
  { id: "mood", name: "情绪不佳", tone: "warn",   bad: true,  sort: 30 },
  { id: "away", name: "不在房间", tone: "muted",  bad: true,  sort: 40 },
  /* 迭代 89：离营（孩子已离开营地，不是异常，不算进「有状况 / 连续有状况」；用蓝色，和前面几个区分） */
  { id: "left", name: "离营",     tone: "info",   bad: false, sort: 60 }
];
var ST_DEFAULT_NOTES = [
  { id: "nt-fever", status_id: "sick", text: "发烧",     sort: 10 },
  { id: "nt-head",  status_id: "sick", text: "头疼",     sort: 20 },
  { id: "nt-belly", status_id: "sick", text: "肚子疼",   sort: 30 },
  { id: "nt-cough", status_id: "sick", text: "咳嗽",     sort: 40 },
  { id: "nt-loose", status_id: "sick", text: "拉肚子",   sort: 50 },
  { id: "nt-meds",  status_id: "sick", text: "已经吃药", sort: 60 },
  { id: "nt-home",  status_id: "mood", text: "想家",     sort: 10 },
  { id: "nt-cry",   status_id: "mood", text: "哭闹",     sort: 20 }
];
/* 报房间问题的类型（后台「状态与提示词」里也能改，存 fy_room_kinds） */
var ST_DEFAULT_RKINDS = [
  { id: "fix",   name: "设施坏了", tone: "warn",   sort: 10 },
  { id: "clean", name: "卫生问题", tone: "ok",     sort: 20 },
  { id: "safe",  name: "安全隐患", tone: "danger", sort: 30 }
];
var STCFG = { statuses: [], notes: [], rkinds: [], ready: false, err: "", at: 0 };
function stDefaults(){
  return {
    statuses: ST_DEFAULT_STATUSES.map(function(s){
      return { id: s.id, name: s.name, tone: s.tone, bad: s.bad, sort: s.sort, active: true };
    }),
    notes: ST_DEFAULT_NOTES.map(function(n){
      return { id: n.id, status_id: n.status_id, text: n.text, sort: n.sort, active: true };
    }),
    rkinds: ST_DEFAULT_RKINDS.map(function(k){
      return { id: k.id, name: k.name, tone: k.tone, sort: k.sort, active: true };
    })
  };
}
(function(){ var d = stDefaults(); STCFG.statuses = d.statuses; STCFG.notes = d.notes; STCFG.rkinds = d.rkinds; })();

function stNormStatus(s){
  return {
    id: String(s.id),
    name: String(s.name || "").trim() || String(s.id),
    tone: ST_TONE_KEYS[s.tone] ? s.tone : "warn",
    bad: s.bad !== false,
    sort: parseInt(s.sort, 10) || 0,
    active: s.active !== false
  };
}
function stNormNote(n){
  return {
    id: String(n.id),
    status_id: n.status_id == null ? "" : String(n.status_id),
    text: String(n.text == null ? "" : n.text).trim(),
    sort: parseInt(n.sort, 10) || 0,
    active: n.active !== false
  };
}
function stNormRKind(k){
  return {
    id: String(k.id),
    name: String(k.name || "").trim() || String(k.id),
    tone: ST_TONE_KEYS[k.tone] ? k.tone : "warn",
    sort: parseInt(k.sort, 10) || 0,
    active: k.active !== false
  };
}
async function loadStatusCfg(force){
  if(STCFG.at && !force && Date.now() - STCFG.at < 30000) return !STCFG.err;
  try{
    var sts = await sel("fy_statuses");
    var nts = await sel("fy_status_notes");
    if(!sts || !sts.length){
      /* 云端还没配过（或测试里表为空）：用内置默认，不写库 */
      var d = stDefaults();
      STCFG.statuses = d.statuses;
      STCFG.notes = d.notes;
    }else{
      STCFG.statuses = sts.map(stNormStatus);
      STCFG.notes = (nts || []).map(stNormNote).filter(function(n){ return !!n.text; });
    }
    /* 房间问题类型单独读：表没建/读不到就先用内置三种，不连累状态配置 */
    var rks = null;
    try{ rks = await sel("fy_room_kinds"); }catch(e2){ rks = null; }
    if(rks && rks.length){
      STCFG.rkinds = rks.map(stNormRKind).filter(function(k){ return !!k.name; });
    }else{
      STCFG.rkinds = stDefaults().rkinds;
    }
    STCFG.err = "";
  }catch(e){
    STCFG.err = e && e.message ? e.message : "网络异常";
  }
  STCFG.ready = true;
  STCFG.at = Date.now();
  return !STCFG.err;
}
function stAll(){ return STCFG.statuses.slice(); }
function stSorted(list){
  return (list || STCFG.statuses).slice().sort(function(a, b){
    var d = (a.sort || 0) - (b.sort || 0);
    if(d) return d;
    try{ return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hans-CN"); }catch(e){ return 0; }
  });
}
function stActive(){ return stSorted(stAll().filter(function(s){ return s.active !== false; })); }
function stById(id){
  var k = String(id == null ? "" : id);
  for(var i = 0; i < STCFG.statuses.length; i++) if(STCFG.statuses[i].id === k) return STCFG.statuses[i];
  return null;
}
function stName(id){
  var s = stById(id);
  if(s) return s.name;
  if(String(id) === "ok") return "无状况";
  return id ? String(id) : "—";
}
function stTone(id){
  var s = stById(id);
  return s && ST_TONE_KEYS[s.tone] ? s.tone : "muted";
}
/* 这个状态算不算异常（决定异常数、连续 N 天提醒、红色标签） */
function stBad(id){
  if(id == null || String(id) === "") return false;
  var s = stById(id);
  if(s) return s.bad !== false;
  return String(id) !== "ok";
}
/* 异常严重程度：后台异常清单按它从重到轻排 */
function stSev(id){
  if(!stBad(id)) return 0;
  var t = stTone(id);
  return t === "danger" ? 3 : (t === "warn" || t === "info") ? 2 : 1;
}
/* 某个状态下队长能点的备注提示词：绑定该状态的 + 通用（status_id 为空） */
function stNotesFor(statusId){
  var sid = String(statusId == null ? "" : statusId);
  return STCFG.notes.filter(function(n){
    return n.active !== false && (!n.status_id || n.status_id === sid);
  }).sort(function(a, b){
    var d = (a.sort || 0) - (b.sort || 0);
    if(d) return d;
    try{ return String(a.text || "").localeCompare(String(b.text || ""), "zh-Hans-CN"); }catch(e){ return 0; }
  });
}

/* ---------- 报房间问题的类型（全局配置，后台「状态与提示词」可改） ---------- */
function rkAll(){ return (STCFG.rkinds || []).slice(); }
function rkSorted(list){
  return (list || STCFG.rkinds || []).slice().sort(function(a, b){
    var d = (a.sort || 0) - (b.sort || 0);
    if(d) return d;
    try{ return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hans-CN"); }catch(e){ return 0; }
  });
}
function rkActive(){ return rkSorted(rkAll().filter(function(k){ return k.active !== false; })); }
function rkById(id){
  var k = String(id == null ? "" : id);
  for(var i = 0; i < (STCFG.rkinds || []).length; i++) if(STCFG.rkinds[i].id === k) return STCFG.rkinds[i];
  return null;
}
function rkName(id){
  var k = rkById(id);
  if(k) return k.name;
  for(var i = 0; i < ST_DEFAULT_RKINDS.length; i++) if(ST_DEFAULT_RKINDS[i].id === String(id)) return ST_DEFAULT_RKINDS[i].name;
  return id ? String(id) : "—";
}
function rkTone(id){
  var k = rkById(id);
  if(k && ST_TONE_KEYS[k.tone]) return k.tone;
  for(var i = 0; i < ST_DEFAULT_RKINDS.length; i++) if(ST_DEFAULT_RKINDS[i].id === String(id)) return ST_DEFAULT_RKINDS[i].tone;
  return "warn";
}
/* tone → 标签样式类（ok/bad/warn/b；灰不给类） */
function stToneTag(tone){
  return tone === "ok" ? "ok" : tone === "danger" ? "bad" : tone === "warn" ? "warn" : tone === "info" ? "b" : "";
}

/* 不住宿（走读）：名单里「楼阁」和「房号」都写「不住宿」。
   这类孩子白天到营、晚上回家，不占真实房间；但「不住宿」当成一个虚拟房间，
   照常参与查房（队长端单列一组、要登记状态）与报到登记。 */
var NOSTAY = "不住宿";
function isNoStay(m){
  if(!m) return false;
  return String(m.room_no || "").trim() === NOSTAY || String(m.house || "").trim() === NOSTAY;
}
/* 「不住宿」不建真实房间：它当一个虚拟房间用，房号就是「不住宿」 */
function isNoStayRoom(no){ return String(no || "").trim() === NOSTAY; }
/* 房间的称呼：普通房叫「516 房」，「不住宿」不是真房间，就直接叫「不住宿」 */
function roomLabel(no){
  var s = String(no == null ? "" : no);
  if(!s) return "未分房";
  return isNoStayRoom(s) ? NOSTAY : s + " 房";
}
/* 带楼阁的房间显示：「银龙 516」；没传楼阁就去房间表里找，「不住宿」原样。
   迭代 53：同一房号在不同楼阁是不同房间，优先用传进来的楼阁；没传才按房号兜底查（可能不唯一） */
function roomDisplay(no, house){
  var n = String(no == null ? "" : no).trim();
  if(!n) return "—";
  if(isNoStayRoom(n)) return NOSTAY;
  var h = houseNorm(house);
  if(!h){
    try{
      var r = (DB && DB.roomByNo) ? DB.roomByNo[n] : null;
      if(r) h = houseNorm(r.house);
    }catch(e){}
  }
  return (h && h !== NOSTAY) ? h + " " + n : n;
}

/* ---------- 房间排序（队长端等按房间列出的页面统一用它） ----------
   第一维：楼阁，按营地约定的固定顺序（HOUSE_ORDER：龙宫→中华龙→金龙→银龙→玉龙→飞龙→双龙→盛龙→亲子），
           同一个楼阁挨在一起；名单外的楼阁排已知之后、按拼音；
   第二维：房号按数值比，不是按字符串比——「803」在 8 楼、「1003」在 10 楼，
           803 < 1003 才对（字符串比会把 "1003" 排到 "803" 前面）；
   「不住宿」「未分房」这种非数字房号排最后。 */
function roomNum(no){
  var s = String(no == null ? "" : no).trim();
  return /^\d+$/.test(s) ? parseInt(s, 10) : null;
}
/* 房号自然排序：按数值比，不按字符串比（101 < 1001，101 < 803 < 1003）；非数字房号排最后 */
function roomNoCmp(a, b){
  var sa = String(a == null ? "" : a).trim(), sb = String(b == null ? "" : b).trim();
  if(sa === sb) return 0;
  var da = /\d/.test(sa), db = /\d/.test(sb);
  if(da !== db) return da ? -1 : 1;
  if(!da){
    try{ var r0 = sa.localeCompare(sb, "zh-Hans-CN"); if(r0) return r0; }catch(e){}
    return sa < sb ? -1 : 1;
  }
  var pa = sa.match(/\d+|\D+/g) || [], pb = sb.match(/\d+|\D+/g) || [];
  var n = Math.max(pa.length, pb.length);
  for(var i = 0; i < n; i++){
    var xa = pa[i], xb = pb[i];
    if(xa == null) return -1;
    if(xb == null) return 1;
    var na = /^\d+$/.test(xa), nb = /^\d+$/.test(xb);
    if(na && nb){
      var va = parseInt(xa, 10), vb = parseInt(xb, 10);
      if(va !== vb) return va - vb;
      if(xa.length !== xb.length) return xa.length - xb.length;
    }else if(xa !== xb){
      try{ var r1 = xa.localeCompare(xb, "zh-Hans-CN"); if(r1) return r1; }catch(e){}
      return xa < xb ? -1 : 1;
    }
  }
  return 0;
}
function cmpHouse(a, b){
  var A = String(a || "").trim(), B = String(b || "").trim();
  if(A === B) return 0;
  if(!A) return 1;
  if(!B) return -1;
  try{ var r = A.localeCompare(B, "zh-Hans-CN"); if(r) return r; }catch(e){}
  return A < B ? -1 : 1;
}
var HOUSE_ORDER = ["龙宫", "中华龙", "金龙", "银龙", "玉龙", "飞龙", "双龙", "盛龙", "亲子"];
function houseRank(h){
  var s = String(h || "").trim();
  if(!s) return 9998;
  var i = HOUSE_ORDER.indexOf(s);
  return i >= 0 ? i : 500;   // 名单外的楼阁：排在已知楼阁之后，彼此按拼音
}
function cmpRoom(a, b){
  var x = a || {}, y = b || {};
  var nx = roomNum(x.no), ny = roomNum(y.no);
  if(nx === null || ny === null){
    if(nx === null && ny === null) return String(x.no || "").localeCompare(String(y.no || ""));
    return nx === null ? 1 : -1;
  }
  var hx = String(x.house || "").trim(), hy = String(y.house || "").trim();
  if(hx !== hy){
    var rx = houseRank(hx), ry = houseRank(hy);
    if(rx !== ry) return rx - ry;
    return cmpHouse(hx, hy);
  }
  if(nx !== ny) return nx - ny;
  return String(x.no).localeCompare(String(y.no));
}
/* ============================================================
   迭代 53 · 房间唯一键 =「楼阁 + 房号」
   营地同一栋楼里 101 每层都有：飞龙101 / 银龙101 / 玉龙101 是 3 间不同的房。
   之前全系统只拿 room_no 当房间标识，同号的房被并成一间（房间表只剩 1 行、
   生活老师端 3 个孩子并成 1 张卡、换房/报修张冠李戴）。
   统一口径：
     · roomKey(house, no)   → "飞龙|101"（前端分组、下钻、换房、报修都用它）
     · roomIdOf(house, no)  → "27-3-飞龙-101"（fy_rooms.id / fy_members.room_id / fy_stays.room_id）
     · 「不住宿」「未分房」不是真房间，键就是字面值
   ============================================================ */
/* 楼阁名归一：去空白，去掉「阁 / 楼 / 馆 / 苑」后缀（表里偶有「金龙阁」）；「不住宿」归空 */
function houseNorm(h){
  var s = String(h == null ? "" : h).replace(/[\s\u3000]/g, "");
  if(!s || s === NOSTAY || /不住宿|走读|通勤/.test(s)) return "";
  if(HOUSE_ORDER.indexOf(s) >= 0) return s;
  var b = s.replace(/(阁|楼|馆|苑)$/, "");
  if(b && HOUSE_ORDER.indexOf(b) >= 0) return b;
  return s;
}
function roomKey(house, no){
  var n = String(no == null ? "" : no).trim();
  if(!n) return "未分房";
  if(isNoStayRoom(n)) return NOSTAY;
  var h = houseNorm(house);
  return (h ? h + "|" : "") + n;
}
function roomKeyOf(m){ return m ? roomKey(m.house, m.room_no) : ""; }
function roomIdOf(house, no){
  var n = String(no == null ? "" : no).trim();
  var h = houseNorm(house);
  return PERIOD.id + "-" + (h ? h + "-" : "") + n;
}
/* 键拆回 { house, no }：没有楼阁的老数据（键形如 "|101" 或 "101"）house 为空 */
function roomKeyParts(key){
  var k = String(key == null ? "" : key).trim();
  if(!k || k === NOSTAY || k === "未分房") return { house: "", no: k || "未分房" };
  var i = k.indexOf("|");
  if(i < 0) return { house: "", no: k };
  return { house: k.slice(0, i), no: k.slice(i + 1) };
}
function roomKeyLabel(key){
  var p = roomKeyParts(key);
  if(!p.no || p.no === NOSTAY || p.no === "未分房") return p.no || "未分房";
  return (p.house ? p.house + " " : "") + p.no;
}
/* 按 (楼阁, 房号) 取房间记录：先查 loadData 建好的 DB.roomMap，再按房号兜底（老数据没写楼阁时） */
function roomByKey(key){
  var k = String(key == null ? "" : key).trim();
  if(!k) return null;
  try{
    if(DB && DB.roomMap && DB.roomMap[k]) return DB.roomMap[k];
    if(DB && DB.roomByNo){
      var p = roomKeyParts(k);
      if(p.no && p.no !== NOSTAY && DB.roomByNo[p.no]) return DB.roomByNo[p.no];
    }
  }catch(e){}
  return null;
}
/* 房间的生活老师姓名（迭代 72）：先取房间表 fy_rooms；房间表没有记录 / 没填老师（如还没分房）时
   按房内孩子的生活老师兜底；一房多位老师（走读组、混挂）去重后按「 / 」列出 */
function roomTeacherOf(key, kids){
  var k = String(key == null ? "" : key).trim();
  var t = "";
  try{
    var r = (DB && DB.roomMap && DB.roomMap[k]) || null;
    if(!r && k && k.indexOf("|") < 0) r = roomByKey(k);
    t = String((r && r.teacher_name) || "").trim();
  }catch(e){}
  if(t) return t;
  var ks = kids || (typeof membersOfRoom === "function" ? membersOfRoom(k) : []);
  var list = [];
  (ks || []).forEach(function(m){
    var n = String((m && m.teacher_name) || "").trim();
    if(n && list.indexOf(n) < 0) list.push(n);
  });
  return list.join(" / ");
}
/* 多位老师（走读组等）显示成「张悦 等 3 位」，完整名单放 title；单个老师原样返回 */
function roomTeacherBrief(t){
  var s = String(t || "");
  if(s.indexOf(" / ") < 0) return s;
  var a = s.split(" / ");
  return a[0] + " 等 " + a.length + " 位";
}
/* 迭代 99：按生活老师姓名取电话（队长端查房房间头显示，点一下直接拨号）
   先取 fy_rooms.teacher_phone（同一位老师多个房间取第一个有电话的），再兜底 fy_staff.phone */
function teacherPhoneByName(name){
  var tn = String(name == null ? "" : name).trim();
  if(!tn) return "";
  try{
    if(typeof DB !== "undefined" && DB && DB.rooms){
      for(var i = 0; i < DB.rooms.length; i++){
        var r = DB.rooms[i];
        if(r && String(r.teacher_name || "").trim() === tn && String(r.teacher_phone || "").trim()) return String(r.teacher_phone).trim();
      }
    }
    if(typeof DB !== "undefined" && DB){
      var st = DB.staffMap && DB.staffMap[tn];
      if(!st && DB.staff){
        for(var j = 0; j < DB.staff.length; j++){
          if(DB.staff[j] && String(DB.staff[j].name || "").trim() === tn){ st = DB.staff[j]; break; }
        }
      }
      if(st && String(st.phone || "").trim()) return String(st.phone).trim();
    }
  }catch(e){}
  return "";
}
/* 查房口径：所有孩子都要查，不住宿的按「不住宿」这一组算；函数名保留，调用处不用改 */
function stayMembers(list){ return (list || []).slice(); }

/* 连续有状况的天数：从 day 往前逐日数。
   当天还没查不算断，从昨天开始数；遇到「正常」或「没有记录」就停。
   hist 形如 { "2026-12-13": { memberId: check } } */
function streakDays(mid, day, hist){
  if(!hist) return 0;
  var d = String(day).slice(0, 10), n = 0, guard = 0;
  var cur = hist[d] && hist[d][mid];
  if(!cur) d = dShift(d, -1);
  while(d && d >= PERIOD.start && guard++ < 90){
    if(!isBadCheck(hist[d] && hist[d][mid])) break;
    n++;
    d = dShift(d, -1);
  }
  return n;
}
/* 连续天数对应的样式等级：3 天及以上最重 */
function streakLv(n){ return n >= 3 ? "hot" : n >= 2 ? "warn" : ""; }
/* 某天有状况的人数 / 房间问题数，后台和队长端共用 */
function badCountOf(map, ids){
  var n = 0;
  (ids || Object.keys(map || {})).forEach(function(k){
    if(isBadCheck(map[k])) n++;
  });
  return n;
}

/* ---------- 云端 ---------- */
function initCloud(){
  if(cloud) return cloud;
  try{
    if(window.WorkBuddyCloud && window.WorkBuddyCloud.createWorkBuddyCloud){
      cloud = window.WorkBuddyCloud.createWorkBuddyCloud({
        endpoint: CFG.endpoint,
        oauthRelayBaseUrl: CFG.oauthRelayBaseUrl,
        publishableKey: CFG.publishableKey
      });
    }
  }catch(e){ cloud = null; }
  return cloud;
}
function TB(name){
  var c = initCloud();
  if(!c) throw new Error("云端未连接");
  var q = c.database.from(name);
  /* 往期的存档页：写操作在数据层就拦死，避免哪个角落漏了按钮检查 */
  if(!PERIOD.ro) return q;
  if(name === "fy_periods" || name === "fy_audit" || name === "fy_wages" || name === "fy_staff") return q;
  ["insert", "update", "upsert", "delete"].forEach(function(m){
    if(typeof q[m] === "function"){
      q[m] = function(){ throw new Error("这是往期的存档（只读）：只能看不能改。要改数据请先切回进行中的那一期。"); };
    }
  });
  return q;
}
function rowsOf(res){
  if(!res) return [];
  if(Array.isArray(res)) return res;
  if(Array.isArray(res.data)) return res.data;
  if(res.data && Array.isArray(res.data.rows)) return res.data.rows;
  return [];
}
async function sel(table, col, val){
  var q = TB(table).select("*");
  if(col) q = q.eq(col, val);
  return rowsOf(await q);
}
async function insertRows(table, rows){
  if(!rows || !rows.length) return 0;
  var step = 40;
  for(var i = 0; i < rows.length; i += step){
    var res = await TB(table).insert(rows.slice(i, i + step));
    /* 迭代 49：SDK 遇到 409/400 不抛异常，只把错误放在返回值里；
       原写法不看返回值，插入失败被当成成功（导入 122 人实际只进 1 人）。 */
    if(res && res.error) throw new Error((res.error && res.error.message) || "数据写入失败");
    if(res && res.success === false) throw new Error((res.error && res.error.message) || "数据写入失败");
  }
  return rows.length;
}
async function delPeriod(table, pid){
  await TB(table).delete().eq("period_id", pid);
}
async function audit(action, target, beforeVal, afterVal){
  try{
    await TB("fy_audit").insert([{
      id: "au-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      account_id: auth.me ? auth.me.id : "system",
      account_name: auth.me ? auth.me.name : "系统",
      action: action,
      target: target || "",
      before_val: beforeVal == null ? null : beforeVal,
      after_val: afterVal == null ? null : afterVal,
      /* 迭代 46：自托管 SQLite 不会自动补时间，客户端自己写 at_time，否则操作日志的时间列显示「—」 */
      at_time: new Date().toISOString()
    }]);
  }catch(e){ /* 日志写失败不影响主流程 */ }
}

/* ---------- 密码 ---------- */
function hex(buf){
  return Array.prototype.map.call(new Uint8Array(buf), function(x){
    return ("0" + x.toString(16)).slice(-2);
  }).join("");
}
function rndSalt(){
  var b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return hex(b);
}
function weakHash(str, salt){
  var h1 = 0x811c9dc5, h2 = 0x01000193, s = salt + "|" + str, i, r;
  for(r = 0; r < 20000; r++){
    for(i = 0; i < s.length; i++){
      h1 ^= s.charCodeAt(i); h1 = (h1 * 16777619) >>> 0;
      h2 = (h2 ^ h1) >>> 0; h2 = (h2 * 2246822519) >>> 0;
    }
    s = h1.toString(16) + h2.toString(16) + s.slice(0, 16);
  }
  return ("00000000" + h1.toString(16)).slice(-8) + ("00000000" + h2.toString(16)).slice(-8);
}
/* ---------- 纯 JS PBKDF2-HMAC-SHA256（HTTP 非安全上下文回退） ----------
   crypto.subtle 只在 https / localhost 下可用；本系统用 http 部署，
   浏览器会隐藏 subtle，这里用纯 JS 算出同样的 PBKDF2 结果，
   让已有的 p1: 密码（PBKDF2-SHA256，10 万次）在 http 下照常校验。 */
var _SK = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
];
var _H0 = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
function _compress(H, m, off, w){
  var i, x, y, s0, s1;
  for(i = 0; i < 16; i++) w[i] = (m[off + i*4] << 24) | (m[off + i*4 + 1] << 16) | (m[off + i*4 + 2] << 8) | m[off + i*4 + 3];
  for(i = 16; i < 64; i++){
    x = w[i-15]; y = w[i-2];
    s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    w[i] = (w[i-16] + s0 + w[i-7] + s1) | 0;
  }
  var a=H[0], b=H[1], c=H[2], d=H[3], e=H[4], f=H[5], g=H[6], h=H[7];
  for(i = 0; i < 64; i++){
    var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    var ch = (e & f) ^ (~e & g);
    var t1 = (h + S1 + ch + _SK[i] + w[i]) | 0;
    var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    var maj = (a & b) ^ (a & c) ^ (b & c);
    var t2 = (S0 + maj) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0;
    d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
  H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
}
/* 预计算 HMAC 的 ipad / opad 状态与复用缓冲区，避免循环里反复分配 */
function _hmacCtx(keyBytes){
  var k = new Uint8Array(64);
  if(keyBytes.length > 64){
    var H = new Int32Array(_H0), w0 = new Int32Array(64);
    var total = ((keyBytes.length + 9 + 63) >> 6) << 6;
    var buf = new Uint8Array(total); buf.set(keyBytes); buf[keyBytes.length] = 0x80;
    var bits = keyBytes.length * 8;
    buf[total-4] = (bits >>> 24) & 255; buf[total-3] = (bits >>> 16) & 255; buf[total-2] = (bits >>> 8) & 255; buf[total-1] = bits & 255;
    for(var off = 0; off < total; off += 64) _compress(H, buf, off, w0);
    for(var i = 0; i < 8; i++){ k[i*4]=(H[i]>>>24)&255; k[i*4+1]=(H[i]>>>16)&255; k[i*4+2]=(H[i]>>>8)&255; k[i*4+3]=H[i]&255; }
  } else k.set(keyBytes);
  var ip = new Uint8Array(64), op = new Uint8Array(64);
  for(var j = 0; j < 64; j++){ ip[j] = k[j] ^ 0x36; op[j] = k[j] ^ 0x5c; }
  var w2 = new Int32Array(64);
  var ipadState = new Int32Array(_H0); _compress(ipadState, ip, 0, w2);
  var opadState = new Int32Array(_H0); _compress(opadState, op, 0, w2);
  return { ipadState: ipadState, opadState: opadState, w: w2, st: new Int32Array(8), blk: new Uint8Array(64), inner: new Uint8Array(32) };
}
/* msg 长度 ≤ 47 字节（本场景 32 或 36）；结果写入 out（32 字节），out 可与 msg 是同一个数组 */
function _hmac32(ctx, msg, msgLen, out){
  var blk = ctx.blk, st = ctx.st, w = ctx.w, i, v;
  for(i = 0; i < 64; i++) blk[i] = 0;
  for(i = 0; i < msgLen; i++) blk[i] = msg[i];
  blk[msgLen] = 0x80;
  var bits = (64 + msgLen) * 8;
  blk[60] = (bits >>> 24) & 255; blk[61] = (bits >>> 16) & 255; blk[62] = (bits >>> 8) & 255; blk[63] = bits & 255;
  for(i = 0; i < 8; i++) st[i] = ctx.ipadState[i];
  _compress(st, blk, 0, w);
  for(i = 0; i < 8; i++){ v = st[i]; ctx.inner[i*4] = (v >>> 24) & 255; ctx.inner[i*4+1] = (v >>> 16) & 255; ctx.inner[i*4+2] = (v >>> 8) & 255; ctx.inner[i*4+3] = v & 255; }
  for(i = 0; i < 64; i++) blk[i] = 0;
  for(i = 0; i < 32; i++) blk[i] = ctx.inner[i];
  blk[32] = 0x80;
  blk[62] = 0x03; blk[63] = 0x00; /* (64 + 32) * 8 = 768 */
  for(i = 0; i < 8; i++) st[i] = ctx.opadState[i];
  _compress(st, blk, 0, w);
  for(i = 0; i < 8; i++){ v = st[i]; out[i*4] = (v >>> 24) & 255; out[i*4+1] = (v >>> 16) & 255; out[i*4+2] = (v >>> 8) & 255; out[i*4+3] = v & 255; }
}
function _pbkdf2Sha256(pwdBytes, saltBytes, iters){
  var ctx = _hmacCtx(pwdBytes);
  var first = new Uint8Array(saltBytes.length + 4);
  first.set(saltBytes);
  first[first.length - 1] = 1;
  var u = new Uint8Array(32), t = new Uint8Array(32);
  _hmac32(ctx, first, first.length, u);
  t.set(u);
  for(var n = 1; n < iters; n++){
    _hmac32(ctx, u, 32, u);
    for(var j = 0; j < 32; j++) t[j] ^= u[j];
  }
  return t;
}
async function hashPwd(pwd, salt){
  try{
    var sub = window.crypto && window.crypto.subtle;
    if(sub){
      var key = await sub.importKey("raw", new TextEncoder().encode(pwd), { name: "PBKDF2" }, false, ["deriveBits"]);
      var bits = await sub.deriveBits({ name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: 100000, hash: "SHA-256" }, key, 256);
      return "p1:" + hex(bits);
    }
  }catch(e){ /* 落到下面的纯 JS 实现 */ }
  return "p1:" + hex(_pbkdf2Sha256(new TextEncoder().encode(pwd), new TextEncoder().encode(salt), 100000));
}
async function checkPwd(pwd, salt, hash){
  if(!hash) return false;
  if(hash.indexOf("w1:") === 0) return ("w1:" + weakHash(pwd, salt)) === hash;
  var got = await hashPwd(pwd, salt);
  if(got.indexOf("p1:") !== 0) throw new Error("NOSUBTLE");
  return got === hash;
}

/* ---------- 会话 ---------- */
function sessSign(o, secret){
  return weakHash(o.n + "|" + o.r + "|" + o.e, secret || SESS_SECRET).slice(0, 16);
}
function saveSess(me){
  var o = { n: me.id, r: me.role, e: Date.now() + 86400000 * 30, d: me.name };
  o.s = sessSign(o);
  try{ localStorage.setItem(SESS_KEY, JSON.stringify(o)); }catch(e){}
}
function readSess(){
  try{
    var o = JSON.parse(localStorage.getItem(SESS_KEY) || "null");
    if(!o || !o.n || !o.e) return null;
    if(o.e < Date.now()) return null;
    if(o.s !== sessSign(o)) return null;
    return o;
  }catch(e){ return null; }
}
function clearSess(){
  try{ localStorage.removeItem(SESS_KEY); }catch(e){}
}

/* ---------- 账号 ---------- */
async function fetchAccount(id){
  var rows = await sel("fy_accounts", "id", id);
  return rows[0] || null;
}
async function fetchPerms(id){
  var rows = await sel("fy_perms", "account_id", id);
  return rows.map(function(r){ return r.perm_key; });
}
function allPerms(){ return PERMS.map(function(p){ return p[0]; }); }
function can(key){
  if(!auth.me) return false;
  if(PERIOD.ro && RO_BLOCK[key]) return false;
  if(auth.role === "admin") return true;
  return auth.perms.indexOf(key) >= 0;
}
function periodRo(){ return !!PERIOD.ro; }
function roleLabel(){
  if(auth.role === "admin") return "超级管理员";
  if(auth.role === "staff") return "工作人员";
  if(auth.role === "teacher") return "生活老师";
  if(auth.role === "leader") return "队长";
  return "账号";
}
/* 迭代 91：共同队长 —— leader_name 可用「、/,，;/／」分隔多人（如「李波、董伟佳」），
   队长端按本人绑定名匹配任一即算自己的队；单队长老数据结果不变 */
var LEADER_SPLIT_RE = /[、,，\/／;；|]+/;
function leaderNameList(m){
  var raw = (m && typeof m === "object") ? m.leader_name : m;
  var out = [];
  String(raw == null ? "" : raw).split(LEADER_SPLIT_RE).forEach(function(s){
    s = String(s).replace(/^[\s\u3000]+|[\s\u3000]+$/g, "");
    if(s && out.indexOf(s) < 0) out.push(s);
  });
  return out;
}
function leaderHas(m, name){
  var n = String(name == null ? "" : name).replace(/^[\s\u3000]+|[\s\u3000]+$/g, "");
  if(!n) return false;
  return leaderNameList(m).indexOf(n) >= 0;
}
/* 迭代 90：重叠期并存 —— 手机端（队长 / 生活老师）只能进「进行中」的期；
   多期同时进行时，优先落到本人（名下孩子）所在的那期，并可在顶部期次条切换 */
async function periodHasMine(pid, role, bind){
  try{
    var rows = await sel("fy_members", "period_id", pid);
    for(var i = 0; i < rows.length; i++){
      if(rows[i].deleted) continue;
      if(role === "teacher"){
        if(String(rows[i].teacher_name || "").trim() === bind) return true;
      }else if(leaderHas(rows[i], bind)) return true;
    }
  }catch(e){}
  return false;
}
async function ensureOpenPeriod(acc){
  if(auth.role !== "leader" && auth.role !== "teacher") return false;
  var open = openPeriods();
  if(!open.length) return false;
  var curOpen = false;
  for(var i = 0; i < open.length; i++) if(open[i].id === PERIOD.id) curOpen = true;
  var manual = false;
  try{ manual = sessionStorage.getItem(VIEW_MANUAL_KEY) === "1"; }catch(e){}
  if(curOpen && manual) return false;
  var bind = String(acc.bind_key || acc.name || "").trim();
  if(curOpen && (open.length === 1 || await periodHasMine(PERIOD.id, auth.role, bind))) return false;
  for(var j = open.length - 1; j >= 0; j--){
    if(open[j].id === PERIOD.id) continue;
    if(await periodHasMine(open[j].id, auth.role, bind)){ switchPeriod(open[j].id); return true; }
  }
  if(!curOpen){ switchPeriod(open[open.length - 1].id); return true; }
  return false;
}

async function enter(acc, perms, fresh){
  auth.me = acc;
  auth.role = acc.role || "leader";
  auth.perms = auth.role === "admin" ? allPerms() : (perms || await fetchPerms(acc.id));
  /* 迭代 90：输密码重新登录时清掉上次「手动切期」标记，按孩子所在期自动落位 */
  if(fresh){ try{ sessionStorage.removeItem(VIEW_MANUAL_KEY); }catch(e){} }
  // 换了人就把队长端状态清空，避免沿用上一个人的名单和缓存
  try{
    if(typeof LD !== "undefined"){
      if(LD.timer) clearTimeout(LD.timer);
      LD.ready = false; LD.timer = null; LD.all = false;
      LD.kids = []; LD.rooms = []; LD.checks = {}; LD.byId = {}; LD.issues = {};
      LD.sel = null; LD.selRoom = null; LD.syncTxt = "正在读取…";
    }
    if(typeof T !== "undefined"){
      T.me = null; T.kids = []; T.rooms = []; T.sel = ""; T.pick = ""; T.note = "";
      T.tab = "arrive"; T.bind = "";
    }
  }catch(e){}
  saveSess(acc);
  try{
    await TB("fy_accounts").update({ last_login: new Date().toISOString() }).eq("id", acc.id);
  }catch(e){}
  if(fresh){
    /* 只有真的输密码进来才记，刷新页面恢复会话不重复 */
    audit("login", acc.name, null, {
      role: auth.role,
      roleName: auth.role === "admin" ? "超级管理员" : (auth.role === "staff" ? "工作人员" : "队长"),
      where: auth.role === "leader" ? "手机端" : "后台"
    });
  }
  /* 迭代 90：先存好会话再决定要不要切期（切期会整页重载，否则重载后没登录态） */
  if(await ensureOpenPeriod(acc)) return;
  try{ if(typeof syncSnapshot === "function") await syncSnapshot(); }catch(e){}
  route();
}
function logout(){
  clearSess();
  try{
    localStorage.removeItem(ADMIN_MODE_KEY);
    sessionStorage.removeItem(VIEW_KEY);
    sessionStorage.removeItem(VIEW_TAB);
    sessionStorage.removeItem(VIEW_MANUAL_KEY);
  }catch(e){}
  auth.me = null; auth.role = ""; auth.perms = [];
  location.reload();
}

/* ---------- 迭代 88：admin 的「管理 / 队长」视图切换 ----------
   admin 点「队长」→ 进队长端（手机页面），但不过滤队长：看到本期全部孩子，相当于「所有人的队长」；
   点「管理」/队长页顶部的「管理」→ 回到后台。只有 role=admin 才认这个开关，其他账号不受影响。 */
function adminLeaderMode(){
  if(!auth.me || auth.role !== "admin") return false;
  try{ return localStorage.getItem(ADMIN_MODE_KEY) === "leader"; }catch(e){ return false; }
}
function setAdminMode(m){
  try{
    if(m === "leader") localStorage.setItem(ADMIN_MODE_KEY, "leader");
    else localStorage.removeItem(ADMIN_MODE_KEY);
  }catch(e){}
  /* 切视图时清掉队长端临时状态（名单 / 轮询 / 弹层），避免沿用上一轮 */
  try{
    if(typeof LD !== "undefined"){
      if(LD.timer) clearTimeout(LD.timer);
      LD.ready = false; LD.timer = null; LD.all = false;
      LD.kids = []; LD.rooms = []; LD.checks = {}; LD.byId = {}; LD.issues = {};
      LD.sel = null; LD.selRoom = null; LD.syncTxt = "正在读取…";
    }
  }catch(e){}
  /* 迭代 90：重叠期并存后，后台停在哪一期（只要是进行中）就按哪一期进队长视图；
     只有停在存档期时才切回最近的进行中期 */
  if(m === "leader" && typeof activePeriod === "function" && PERIOD && PERIOD.ro){
    var a = activePeriod();
    if(a && PERIOD.id !== a.id){ switchPeriod(a.id); return; }
  }
  route();
}

/* ---------- 视图切换 ---------- */
function show(id){
  ["vLogin", "vSetPwd", "vAdmin", "vLeader", "vTeacher"].forEach(function(k){
    var n = $(k);
    if(n) n.classList.toggle("hidden", k !== id);
  });
  window.scrollTo(0, 0);
}
function route(){
  if(!auth.me){ show("vLogin"); return; }
  if(auth.role === "admin" && adminLeaderMode()){
    /* 迭代 90：进行中的期（含重叠并存的多期）都能进队长视图；停在存档期时切回最近的进行中期 */
    if(PERIOD && PERIOD.ro){
      var ap = activePeriod();
      if(ap && ap.id !== PERIOD.id){ switchPeriod(ap.id); return; }
    }
    show("vLeader");
    if(typeof renderLeader === "function") renderLeader();
    return;
  }
  if(auth.role === "leader"){
    show("vLeader");
    if(typeof renderLeader === "function") renderLeader();
    return;
  }
  if(auth.role === "teacher"){
    show("vTeacher");
    if(typeof teacherBoot === "function") teacherBoot();
    return;
  }
  show("vAdmin");
  renderShell();
}

/* ---------- 数据加载 ---------- */
/* 期列表：一期一份数据，按 period_id 隔离；只有一条是「进行中」，其余存档只读 */
function normPeriod(p){
  var nm = String(p.name || p.id || "");
  var st = String(p.start_date || "").slice(0, 10);
  /* 报到日：默认开营当天，可在期管理里单独改（营地提前一天到、或第二天才开营都用得上） */
  var ar = String(p.arrive_date || "").slice(0, 10) || st;
  return {
    id: String(p.id),
    name: nm,
    label: nm + (nm.indexOf("期") >= 0 ? "" : " 期"),
    start: st,
    end: String(p.end_date || "").slice(0, 10),
    arrive: ar,
    status: String(p.status || "active") === "archived" ? "archived" : "active"
  };
}
function periodById(id){
  for(var i = 0; i < PERIODS.length; i++) if(PERIODS[i].id === String(id)) return PERIODS[i];
  return null;
}
/* 迭代 90：允许重叠期并存 —— 「进行中」可以有多期（按开始日排序） */
function openPeriods(){
  return PERIODS.filter(function(p){ return p.status === "active"; })
    .sort(function(a, b){
      return String(a.start).localeCompare(String(b.start)) || String(a.id).localeCompare(String(b.id));
    });
}
function activePeriod(){
  var list = openPeriods();
  return list[list.length - 1] || null;
}
function applyPeriod(p, keepView){
  PERIOD = {
    id: p.id, label: p.label, start: p.start, end: p.end,
    arrive: p.arrive || p.start,
    status: p.status, ro: p.status === "archived", sw: {}, swRows: []
  };
}

/* ---------- 全营开关（多项目，存 fy_switches：每期每个项目一行） ----------
   每个项目两个选项：「开启 / 开始…」（on=true）与「完毕」（on=false）。
   目前项目：check 查房 → 队长端 + 后台查房进度；arrive 报到 → 生活老师报到页。
   后续加开关：在 SWITCH_DEFS 加一项，在对应端轮询里用 livePull(true, key) / liveOn(key) 判断。
   关闭时只保留一个很轻的「开关探测」（按当前期查 fy_switches 几行），不再拉业务数据。
   swOn(key) 给渲染用：存档只读时一律算关闭（完毕）。 */
var SWITCH_DEFS = [
  { key: "check", name: "查房", onText: "查房开启", offText: "查房完毕",
    desc: "控制队长端和后台「查房进度」的自动刷新" },
  { key: "arrive", name: "报到", onText: "开始报到", offText: "报到完毕",
    desc: "控制生活老师「报到登记」页的自动刷新（仅报到日当天生效）" }
];
/* ---------- 各端刷新时间（存 fy_switches 同表：key=rt_*，秒数放 val 列，按当前期保存） ----------
   后台端一个；前台端两个：队长端 / 生活老师端。没保存过就用默认值。 */
var REFRESH_DEFS = [
  { key: "rt_admin",   name: "后台端",     desc: "后台「查房进度」自动刷新间隔",     def: 60, min: 5, max: 3600 },
  { key: "rt_leader",  name: "队长端",     desc: "队长手机端自动同步间隔",           def: 60, min: 5, max: 3600 },
  { key: "rt_teacher", name: "生活老师端", desc: "生活老师「报到登记」自动刷新间隔", def: 90, min: 5, max: 3600 }
];
function refreshDef(key){
  for(var i = 0; i < REFRESH_DEFS.length; i++) if(REFRESH_DEFS[i].key === key) return REFRESH_DEFS[i];
  return null;
}
function refreshSec(key){
  var d = refreshDef(key);
  var def = d ? d.def : 60;
  var lo = d ? d.min : 5, hi = d ? d.max : 3600;
  var rows = (PERIOD && PERIOD.swRows) || [];
  for(var i = 0; i < rows.length; i++){
    if(rows[i] && String(rows[i].key) === key){
      var n = parseInt(rows[i].val, 10);
      return (!isNaN(n) && n >= lo && n <= hi) ? n : def;
    }
  }
  return def;
}
var LIVE = { at: 0, err: "" };
function swDef(key){
  for(var i = 0; i < SWITCH_DEFS.length; i++) if(SWITCH_DEFS[i].key === key) return SWITCH_DEFS[i];
  return null;
}
function swOn(key){
  if(!PERIOD || PERIOD.ro || !PERIOD.sw) return false;
  return !!PERIOD.sw[key || "check"];
}
function liveOn(key){ return swOn(key || "check"); }
async function livePull(force, key){
  key = key || "check";
  if(!PERIOD || !PERIOD.id) return false;
  if(!force && LIVE.at && Date.now() - LIVE.at < 15000) return swOn(key);
  try{
    var rows = await sel("fy_switches", "period_id", PERIOD.id);
    var map = {};
    SWITCH_DEFS.forEach(function(d){ map[d.key] = false; });
    (rows || []).forEach(function(r){ if(r && r.key) map[String(r.key)] = !!r.is_on; });
    PERIOD.sw = map;
    PERIOD.swRows = rows || [];
    LIVE.at = Date.now(); LIVE.err = "";
  }catch(e){ LIVE.err = e && e.message ? e.message : "网络异常"; }
  return swOn(key);
}
/* 切到某一期（会整页重载，避免残留上一期的全局状态）；可顺带指定落地页 */
function switchPeriod(id, tab){
  try{
    sessionStorage.setItem(VIEW_KEY, String(id));
    if(tab) sessionStorage.setItem(VIEW_TAB, tab);
  }catch(e){}
  location.reload();
}
function backToActive(){
  var a = activePeriod();
  if(!a) return toast("现在没有进行中的一期，去「期管理」新建一期", "bad");
  switchPeriod(a.id);
}
/* 迭代 90：手机端顶部期次切换条 —— 只在同时有多期进行中时显示；点一下整页切到那一期 */
function paintPeriodBar(elId){
  var el = $(elId);
  if(!el) return;
  var open = openPeriods();
  if(open.length < 2){ el.style.display = "none"; el.innerHTML = ""; el.onclick = null; return; }
  var h = '<span class="pbl">进行中</span>';
  open.forEach(function(p){
    h += '<button type="button" class="pbtn' + (p.id === PERIOD.id ? " on" : "") + '" data-pid="' + esc(p.id) + '">' +
      esc(p.name) + " 期" + (p.id === PERIOD.id ? "<i>当前</i>" : "") + "</button>";
  });
  el.innerHTML = h;
  el.style.display = "";
  el.onclick = function(e){
    var t = e.target;
    while(t && t !== el && !(t.getAttribute && t.getAttribute("data-pid"))) t = t.parentNode;
    if(!t || t === el) return;
    var pid = t.getAttribute("data-pid");
    if(pid && pid !== PERIOD.id){
      try{ sessionStorage.setItem(VIEW_MANUAL_KEY, "1"); }catch(e){}
      switchPeriod(pid);
    }
  };
}
async function loadPeriods(){
  var rows = await sel("fy_periods");
  if(!rows.length) return;
  PERIODS = rows.map(normPeriod);
  PERIODS.sort(function(a, b){ return String(a.start).localeCompare(String(b.start)); });
  var act = activePeriod();
  var wantId = "";
  try{ wantId = sessionStorage.getItem(VIEW_KEY) || ""; }catch(e){}
  var pick = (wantId && periodById(wantId)) || act || PERIODS[PERIODS.length - 1];
  applyPeriod(pick);
  /* 开关状态跟着当前期一起读回来；失败也不挡登录（各端会按「完毕」处理） */
  try{ await livePull(true); }catch(e){}
}
async function loadData(){
  var rooms = await sel("fy_rooms", "period_id", PERIOD.id);
  var mems = await sel("fy_members", "period_id", PERIOD.id);
  var stays = await sel("fy_stays", "period_id", PERIOD.id);
  var trans = await sel("fy_transfers", "period_id", PERIOD.id);
  /* 迭代 62：fy_staff 是全局老师档案（无 period_id），纯走读老师没有房间行时靠它兜底生活老师联系方式 */
  var staff = [];
  try{ staff = (await sel("fy_staff")) || []; }catch(e){ staff = []; }
  mems = mems.filter(function(m){ return !m.deleted; });
  trans = (trans || []).filter(function(t){ return !t.deleted; });
  rooms = (rooms || []).map(function(r){
    /* 迭代 53：楼阁名归一（「金龙阁」→「金龙」），并给每间房挂上唯一键 */
    r.house = houseNorm(r.house) || (r.house ? String(r.house).trim() : "");
    r.key = roomKey(r.house, r.room_no);
    return r;
  });
  rooms.sort(function(a, b){
    var ha = houseRank(a.house), hb = houseRank(b.house);
    if(ha !== hb) return ha - hb;
    var rc = roomNoCmp(a.room_no, b.room_no);
    if(rc) return rc;
    return cmpHouse(a.house, b.house);
  });
  mems.sort(function(a, b){ return (a.seq || 0) - (b.seq || 0); });
  trans.sort(function(a, b){ return String(b.at_time || "").localeCompare(String(a.at_time || "")); });
  DB.rooms = rooms;
  DB.roomMap = {};
  DB.roomByNo = {};
  rooms.forEach(function(r){
    DB.roomMap[r.key] = r;
    var no = String(r.room_no == null ? "" : r.room_no);
    if(!DB.roomByNo[no]) DB.roomByNo[no] = r;   /* 老接口按房号兜底用 */
  });
  DB.members = mems;
  DB.stays = stays;
  DB.transfers = trans;
  DB.staff = staff;
  DB.staffMap = {};
  staff.forEach(function(s){ if(s && String(s.name || "").trim()) DB.staffMap[String(s.name).trim()] = s; });
  DB.ready = true;
  return DB;
}
/* 迭代 53：membersOfRoom / leadersOfRoom 收「房间键」（如 "飞龙|101"），不再只收房号；
   传纯房号也能用：先按键查，查不到再按房号匹配（兼容老调用） */
function membersOfRoom(keyOrNo){
  var k = String(keyOrNo == null ? "" : keyOrNo);
  var hit = DB.members.filter(function(m){ return roomKeyOf(m) === k; });
  if(hit.length || k.indexOf("|") >= 0 || k === NOSTAY || k === "未分房") return hit;
  return DB.members.filter(function(m){ return String(m.room_no || "") === k; });
}
function leadersOfRoom(keyOrNo){
  var s = [];
  membersOfRoom(keyOrNo).forEach(function(m){
    leaderNameList(m).forEach(function(n){ if(s.indexOf(n) < 0) s.push(n); });
  });
  return s;
}

/* ============================================================
   导师房间查询（生活老师只读查看自己负责的孩子）
   · 字段配置存 fy_switches（key=tq_fields，val=JSON 数组，按期）
   · 分房表宽表的额外列存 fy_members.extra（JSON 对象），不改现有列
   ============================================================ */
var TQ_KEY = "tq_fields";
var TQ_FIELDS = [
  { key: "name",          label: "姓名",             grp: "基础信息" },
  { key: "gender",        label: "性别",             grp: "基础信息" },
  { key: "age",           label: "年龄",             grp: "基础信息" },
  { key: "house",         label: "楼阁",             grp: "基础信息" },
  { key: "room_no",       label: "房号",             grp: "基础信息" },
  { key: "teacher_name",  label: "生活老师",         grp: "基础信息" },
  { key: "teacher_phone", label: "生活老师联系方式", grp: "基础信息" },
  { key: "code",          label: "识别码",           grp: "基础信息" },
  { key: "leader_name",   label: "队长",             grp: "基础信息" },
  { key: "camp_type",     label: "营种",             grp: "营期信息" },
  { key: "stay_flag",     label: "是否住宿",         grp: "营期信息" },
  { key: "vest",          label: "营员马甲",         grp: "营期信息" },
  { key: "room_type",     label: "房间",             grp: "营期信息" },
  { key: "birth",         label: "出生日期",         grp: "营员档案" },
  { key: "id_type",       label: "证件类型",         grp: "营员档案" },
  { key: "id_no",         label: "证件号",           grp: "营员档案", sens: 1 },
  { key: "height",        label: "身高",             grp: "营员档案" },
  { key: "shoe",          label: "鞋码",             grp: "营员档案" },
  { key: "ski_type",      label: "滑雪类型",         grp: "营员档案" },
  { key: "ski_level",     label: "滑雪等级",         grp: "营员档案" },
  { key: "experience",    label: "孩子的参营经历",   grp: "营员档案" },
  { key: "personality",   label: "营员性格",         grp: "营员档案" },
  { key: "guardian",      label: "监护人姓名",       grp: "联系与照护" },
  { key: "kid_phone",     label: "营员手机号",       grp: "联系与照护", sens: 1 },
  { key: "guardian_id",   label: "监护人有效证件号", grp: "联系与照护", sens: 1 },
  { key: "diet",          label: "饮食禁忌",         grp: "联系与照护" },
  { key: "allergy",       label: "药物过敏",         grp: "联系与照护" },
  { key: "coach",         label: "教练",             grp: "联系与照护" },
  { key: "coach_phone",   label: "教练联系方式",     grp: "联系与照护", sens: 1 },
  { key: "room_note",     label: "营员同屋备注",     grp: "备注（原表）" },
  { key: "ski_note",      label: "营员滑雪同组备注", grp: "备注（原表）" },
  { key: "other_note",    label: "营员其它备注",     grp: "备注（原表）" },
  { key: "order_note",    label: "订单备注",         grp: "备注（原表）" },
  { key: "order_no",      label: "订单号",           grp: "备注（原表）", sens: 1 }
];
var TQ_DEFAULT = ["name", "gender", "age", "house", "room_no"];
var TQ_ORDER = {};
TQ_FIELDS.forEach(function(f, i){ TQ_ORDER[f.key] = i; });
function tqFieldDef(k){
  for(var i = 0; i < TQ_FIELDS.length; i++) if(TQ_FIELDS[i].key === k) return TQ_FIELDS[i];
  return null;
}
function tqSelected(){
  var raw = null, rows = (PERIOD && PERIOD.swRows) || [];
  for(var i = 0; i < rows.length; i++){
    if(rows[i] && String(rows[i].key) === TQ_KEY){ raw = rows[i].val; break; }
  }
  var arr = null;
  if(raw){ try{ arr = JSON.parse(raw); }catch(e){ arr = null; } }
  if(!Array.isArray(arr)) arr = TQ_DEFAULT.slice();
  var out = [];
  arr.forEach(function(k){ if(tqFieldDef(k) && out.indexOf(k) < 0) out.push(k); });
  out.sort(function(a, b){ return (TQ_ORDER[a] || 0) - (TQ_ORDER[b] || 0); });
  return out;
}
function tqAttr(m, key){
  if(key === "teacher_phone"){
    /* 迭代 53：按 (楼阁, 房号) 取这间房的生活老师电话；同房号不同楼阁不会串号 */
    var r = roomByKey(roomKeyOf(m));
    if(r && String(r.teacher_phone || "").trim()) return String(r.teacher_phone).trim();
    var tn = String(m.teacher_name || "").trim();
    if(tn && typeof DB !== "undefined" && DB){
      /* 迭代 59：不住宿（走读）孩子没有房间行，按生活老师姓名兜底取该老师名下任一房间的电话 */
      if(DB.rooms){
        for(var i = 0; i < DB.rooms.length; i++){
          var x = DB.rooms[i];
          if(x && String(x.teacher_name || "").trim() === tn && String(x.teacher_phone || "").trim()) return String(x.teacher_phone).trim();
        }
      }
      /* 迭代 62：纯走读老师（崔智博 / 兰雨河 / 郝小婷）名下一个房间都没有 → 再兜底 fy_staff.phone（老师档案，工资/请假模块同一份） */
      var st = DB.staffMap && DB.staffMap[tn];
      if(!st && DB.staff){
        for(var j = 0; j < DB.staff.length; j++){
          if(DB.staff[j] && String(DB.staff[j].name || "").trim() === tn){ st = DB.staff[j]; break; }
        }
      }
      if(st && String(st.phone || "").trim()) return String(st.phone).trim();
    }
    return r ? (r.teacher_phone || "") : "";
  }
  if(key === "stay_flag") return isNoStay(m) ? "不住宿" : "住宿";
  if(key === "age") return (m.age != null && m.age !== "") ? m.age + " 岁" : "";
  if(key === "name" || key === "gender" || key === "house" || key === "room_no" ||
     key === "teacher_name" || key === "code" || key === "leader_name"){
    var v = m[key];
    return v == null ? "" : String(v);
  }
  var ex = m.extra || {};
  var x = ex[key];
  return x == null ? "" : String(x);
}
/* 空白 / 无 视为没填：导师房间查询里整项不显示 */
var TQ_BLANKS = ["", "无", "暂无", "没有", "—", "-", "－", "/", "n/a", "na", "none", "null", "无。", "无,"];
function tqBlank(v){
  var s = String(v == null ? "" : v).replace(/[\s\u3000]+/g, "").toLowerCase();
  return TQ_BLANKS.indexOf(s) >= 0;
}
function tqTeachers(){
  var out = [];
  DB.members.forEach(function(m){
    var n = String(m.teacher_name || "").trim();
    if(n && out.indexOf(n) < 0) out.push(n);
  });
  out.sort(function(a, b){ return String(a).localeCompare(String(b), "zh-Hans-CN"); });
  return out;
}
/* 迭代 53：生活老师名下的房间按「楼阁 + 房号」分组——王影带 飞龙501 / 银龙101 / 玉龙101 / 飞龙101
   要看到 4 张房卡，不能把 3 个 101 并成一张（之前按房号分组合并，只剩 2 张卡） */
function tqRoomsOf(teacherName){
  var want = String(teacherName || "").trim(), map = {}, order = [];
  DB.members.forEach(function(m){
    if(String(m.teacher_name || "").trim() !== want) return;
    var k = roomKeyOf(m), p = roomKeyParts(k);
    if(!map[k]){ map[k] = { key: k, no: p.no, house: p.house, kids: [] }; order.push(k); }
    map[k].kids.push(m);
  });
  order.sort(function(a, b){
    return cmpRoom(map[a], map[b]);
  });
  return order.map(function(k){
    var r = map[k];
    r.kids.sort(function(a, b){ return (a.seq || 0) - (b.seq || 0); });
    r.label = (isNoStayRoom(r.no) || r.no === "未分房") ? r.no : roomDisplay(r.no, r.house);
    return r;
  });
}
/* 生活老师端 + 后台预览共用的只读卡片渲染
   迭代 46：营员手机号、教练联系方式可点击直接拨号（tel: 链接）
   迭代 47：教练、教练电话固定放在每个孩子最底部一整横排（姓名在左、电话在右），
            不管上面有多少条信息、后台字段怎么排，都在最后一行，不再散落在信息网格里 */
var TQ_LAST_FIELDS = { coach: 1, coach_phone: 1 };
var TQ_TEL_FIELDS = { kid_phone: 1, coach_phone: 1 };
function tqRoomCardsHtml(teacherName, fields, opt){
  opt = opt || {};
  fields = fields || [];
  var allDefs = fields.map(tqFieldDef).filter(function(x){ return !!x; });
  var showCoach = false, showCoachPhone = false;
  allDefs.forEach(function(d){
    if(d.key === "coach") showCoach = true;
    if(d.key === "coach_phone") showCoachPhone = true;
  });
  var defs = allDefs.filter(function(d){ return !TQ_LAST_FIELDS[d.key]; });
  var hasName = fields.indexOf("name") >= 0;
  if(!allDefs.length){
    return '<div class="tqempty"><b>管理员还没有勾选可查看的信息</b><span>请到后台「导师类 → 导师房间查询」勾选字段并保存，这里才会显示内容。</span></div>';
  }
  var rooms = tqRoomsOf(teacherName), total = 0;
  if(!rooms.length){
    return '<div class="tqempty"><b>名单里没有你名下的孩子</b><span>可能本期还没有分给你学生，或者刚换房了。稍后刷新再看，或找管理员确认生活老师归属。</span></div>';
  }
  var html = "";
  rooms.forEach(function(r){
    total += r.kids.length;
    html += '<div class="troom tqroom"><div class="trh"><b>' + esc(r.label) + '</b><span class="tcnt">' + r.kids.length + " 人</span></div>";
    r.kids.forEach(function(m){
      html += '<div class="tqkid">';
      if(hasName) html += '<div class="tqnm">' + esc(m.name || "（未填姓名）") + "</div>";
      var items = "";
      defs.forEach(function(d){
        if(d.key === "name") return;
        var v = tqAttr(m, d.key);
        if(tqBlank(v)) return;
        var vh = esc(v);
        if(TQ_TEL_FIELDS[d.key]){
          var tel = String(v).replace(/[^0-9+]/g, "");
          if(tel) vh = '<a class="tqtel" href="tel:' + esc(tel) + '" title="点击拨号">' + esc(v) + "</a>";
        }
        items += '<div class="tqitem"><span class="tql">' + esc(d.label) + '</span><span class="tqv">' + vh + "</span></div>";
      });
      if(items) html += '<div class="tqitems' + (hasName ? "" : " noname") + '">' + items + "</div>";
      if(showCoach || showCoachPhone){
        var cn = showCoach && !tqBlank(tqAttr(m, "coach")) ? String(tqAttr(m, "coach")) : "";
        var cp = showCoachPhone && !tqBlank(tqAttr(m, "coach_phone")) ? String(tqAttr(m, "coach_phone")) : "";
        var cph = '<span class="tqv off">—</span>';
        if(cp){
          var ctel = cp.replace(/[^0-9+]/g, "");
          cph = ctel ? '<a class="tqtel" href="tel:' + esc(ctel) + '" title="点击拨号">' + esc(cp) + "</a>" : '<span class="tqv">' + esc(cp) + "</span>";
        }
        html += '<div class="tqcoach"><span class="tqcn"><em class="tql">教练</em><b>' + esc(cn || "—") + '</b></span><span class="tqcp">' + cph + "</span></div>";
      }
      html += "</div>";
    });
    html += "</div>";
  });
  html += '<p class="hint tqfoot">共 ' + rooms.length + " 间房 · " + total + " 人 · 只读，不能修改或删除" +
    (opt.extraHint ? " · " + esc(opt.extraHint) : "") + "</p>";
  return html;
}

/* ---------- 启动 ---------- */
async function boot(){
  var txt = $("bootTxt");
  initCloud();
  if(!cloud){
    txt.className = "fail";
    txt.textContent = "云端组件没加载成功，请刷新页面。如果反复如此，把截图发给管理员。";
    return;
  }
  try{
    await loadPeriods();
    await loadData();
    /* 报到数据单独一张表：读不到也让他进得去，页面上会写「报到读不出来」 */
    try{ await loadArrivals(); }catch(e){ ARR.err = e && e.message ? e.message : "网络异常"; }
    /* 查房状态与备注提示词：读不到就沿用内置默认，不挡登录 */
    try{ await loadStatusCfg(true); }catch(e){}
  }catch(e){
    txt.className = "fail";
    txt.textContent = "读不到云端数据（" + (e && e.message ? e.message : "网络异常") + "）。检查网络后刷新。";
    return;
  }
  if($("lgSub")) $("lgSub").textContent = PERIOD.label + " · " + PERIOD.start + " 至 " + PERIOD.end;
  if($("lgVer")) $("lgVer").textContent = "云端已连接 · " + PERIOD.label;

  var s = readSess();
  if(s){
    try{
      var acc = await fetchAccount(s.n);
      if(acc && acc.active && !acc.must_change){
        auth.me = acc; auth.role = acc.role || "leader";
        auth.perms = auth.role === "admin" ? allPerms() : await fetchPerms(acc.id);
        $("boot").classList.add("hidden");
        if(await ensureOpenPeriod(acc)) return;
        try{ if(typeof syncSnapshot === "function") await syncSnapshot(); }catch(e){}
        route();
        return;
      }
    }catch(e){ /* 会话失效，回登录 */ }
    clearSess();
  }
  $("boot").classList.add("hidden");
  show("vLogin");
  var n = $("lName");
  if(n) setTimeout(function(){ n.focus(); }, 120);
}
document.addEventListener("DOMContentLoaded", boot);
