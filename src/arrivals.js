/* ============================================================
   查房系统 · 报到数据层
   生活老师登记「到 / 没到」，后台看总览，队长端只看 + 可清空点错的。
   口径：一期一个孩子只留一条（period_id + member_id 唯一），
   改状态是覆盖这一条，不按天留历史。
   迭代 46 起三种状态：已到达并录公安网（锁定）/ 已到达未录公安网 / 未到达（填预计时间）。
   云端表 fy_arrivals，字段和查房记录一样扁平，方便以后导出。
   ============================================================ */

/* 预计到达分档（只用于统计，不写回数据）
   口径固定按「报到日」切，不按 today，否则隔天回看数字会漂：
     · 报到日当天 → 18:00 前 / 18:00–19:00 / 19:00–20:30 / 20:30 以后
     · 报到日之后 → 次日（预计到达最多填到次日）
     · 没填预计 / 还没登记 → 单列一档，不让合计漏人
   已经过了预计时间还没到的（超时）不另开档，仍留在它自己的钟点档里，
   档里单独标「超时 N」——「几点到」和「到没到」是两件事。 */
var ETA_BUCKETS = [
  { k: "early", t: "18:00 前",    hint: "含上午提前到的" },
  { k: "e18",   t: "18:00–19:00", hint: "" },
  { k: "e19",   t: "19:00–20:30", hint: "" },
  { k: "e20",   t: "20:30 以后",  hint: "" },
  { k: "next",  t: "次日",        hint: "报到日第二天" },
  { k: "noeta", t: "没填预计",    hint: "含未登记" }
];

var ARR = { ready: false, err: "" };

function pad2(n){ return ("0" + n).slice(-2); }

/* 报到日：默认开营当天，期管理里可单独指定；
   预计到达最多填到次日（路上跨天） */
function arriveDay(){ return PERIOD.arrive || PERIOD.start; }
function arriveWindow(){ return { min: arriveDay(), max: dShift(arriveDay(), 1) }; }
function etaInWindow(d){ var w = arriveWindow(); return !!d && d >= w.min && d <= w.max; }

/* 日期小工具（不依赖换房模块的 md，报到单独用一份） */
function dmd(d){ return String(d || "").slice(5).replace("-", "/"); }

/* 日期 + 钟点一起显示，例如 12/13 18:30 */
function mt(d, t){ return dmd(d) + (t ? " " + t : ""); }

function arrivePhase(){
  var t = todayStr(), d = arriveDay();
  if(t < d) return "before";
  if(t === d) return "day";
  return "after";
}
function arrivePhaseText(){
  var p = arrivePhase();
  if(p === "before") return "离开营还有 " + Math.max(0, dayDiff(todayStr(), arriveDay())) + " 天 · 报到日 " + dmd(arriveDay());
  if(p === "day") return "今天是开营日 · 报到登记只在今天做一次";
  return "报到日 " + dmd(arriveDay()) + " 已过 " + dayDiff(arriveDay(), todayStr()) + " 天 · 现在改的还是同一期那条记录";
}
function dayDiff(from, to){
  var a = new Date(String(from || "") + "T12:00:00"), b = new Date(String(to || "") + "T12:00:00");
  if(isNaN(a.getTime()) || isNaN(b.getTime())) return 0;
  return Math.round((b - a) / 86400000);
}
function relText(iso){
  var t = new Date(iso);
  if(isNaN(t.getTime())) return "";
  var diff = Math.round((Date.now() - t.getTime()) / 60000);
  if(diff < 1) return "刚刚";
  if(diff < 60) return diff + " 分钟前";
  if(diff < 1440) return Math.floor(diff / 60) + " 小时前";
  return dmd(String(iso).slice(0, 10));
}

/* 房号统一带楼阁：金龙 103、银龙 201；没有楼阁就只显示房号 */
function roomName(no, house){
  var a = String(house || "").trim(), b = String(no == null ? "" : no).trim();
  return a ? a + " " + b : b;
}
/* 带「房」字的叫法：「金龙 103 房」；「不住宿」不是真房间，就叫「不住宿」 */
function roomNameF(no, house){
  if(typeof isNoStayRoom === "function" && isNoStayRoom(no)) return NOSTAY;
  return roomName(no, house) + " 房";
}

/* 一间房归给谁：房里人数最多的那个人（和查房系统「房内众数」同一口径），
   混挂的房间不会被拆到两个人名下，人数也不会少算 */
function modeOf(kids, key){
  var cnt = {}, best = "", n = 0;
  (kids || []).forEach(function(m){
    var v = String(m[key] || "").trim();
    if(!v) return;
    cnt[v] = (cnt[v] || 0) + 1;
    if(cnt[v] > n){ n = cnt[v]; best = v; }
  });
  return best;
}

/* ---------- 谁在什么范围能改 ---------- */
function canEditKid(actor, m){
  if(!m || !actor) return false;
  if(actor.role === "admin") return true;
  if(actor.role === "teacher"){
    return String(m.teacher_name || "").trim() === String(actor.bind_key || actor.name || "").trim();
  }
  if(actor.role === "staff") return can("arrive.manage");
  return false;   /* 队长只读 */
}
function canArriveEdit(){
  if(!auth.me || PERIOD.ro) return false;
  if(auth.me.role === "admin" || auth.me.role === "teacher") return true;
  if(auth.me.role === "staff") return can("arrive.manage");
  return false;
}

/* ---------- 读云端 ---------- */
async function loadArrivals(){
  if(!DB.members.length){ DB.arrivals = {}; ARR.ready = true; return DB.arrivals; }
  try{
    var rows = await sel("fy_arrivals", "period_id", PERIOD.id);
    var map = {};
    rows.forEach(function(r){
      if(r.deleted) return;
      map[r.member_id] = normArr(r);
    });
    DB.arrivals = map;
    ARR.ready = true;
    ARR.err = "";
  }catch(e){
    ARR.err = e && e.message ? e.message : "网络异常";
    if(!DB.arrivals) DB.arrivals = {};
    ARR.ready = true;
    throw e;
  }
  return DB.arrivals;
}
function normArr(r){
  return {
    id: r.id,
    status: r.status || "pending",
    police: r.police == null ? "" : String(r.police),
    etaDate: String(r.eta_date || "").slice(0, 10),
    etaTime: r.eta_time || "",
    note: r.note || "",
    byId: r.by_id || "",
    byName: r.by_name || "",
    atTime: r.at_time || "",
    firstAt: r.first_at || r.at_time || ""
  };
}
function arrOf(mid){ return DB.arrivals[mid] || null; }

function arrMember(mid){
  for(var i = 0; i < DB.members.length; i++){ if(DB.members[i].id === mid) return DB.members[i]; }
  return null;
}

/* ---------- 报到状态口径（迭代 46 起三选一） ----------
   数据仍是 status = "arrived" / "pending"，到达时多一列 police：
     police = "1" → 已到达并录公安网（锁定，不能再改成其他状态）
     police = "0" → 已到达未录公安网（只能改成「已到达并录公安网」，不能改成未到达）
     status = "pending" → 未到达（要填预计时间；营员来了之后可以改成上面任意一种）
   老数据 arrived 但没有 police 值的，按「已到达未录公安网」处理 */
function arrIsArrived(a){ return !!(a && a.status === "arrived"); }
function arrIsPolice(a){ return !!(a && a.status === "arrived" && String(a.police || "") === "1"); }
function arrStateKey(a){
  if(!a) return "";
  if(a.status === "pending") return "pending";
  if(a.status === "arrived") return arrIsPolice(a) ? "arrived_police" : "arrived_nopolice";
  return "";
}
var ARR_STATE_NAMES = {
  "": "未登记",
  pending: "未到达",
  arrived_nopolice: "已到达未录公安网",
  arrived_police: "已到达并录公安网"
};
function arrStateName(a){
  if(typeof a === "string") return ARR_STATE_NAMES[a] || a;
  return ARR_STATE_NAMES[arrStateKey(a)] || "未登记";
}
function arrStateShort(a){
  var k = arrStateKey(a);
  return k === "arrived_police" ? "已录公安网" : k === "arrived_nopolice" ? "已到·未录" : (k === "pending" ? "未到" : "未登记");
}
/* 当前状态 cur 能不能改成 pick（arrived_police / arrived_nopolice / pending） */
function arrCanPick(cur, pick){
  var k = arrStateKey(cur);
  if(!k || k === "pending") return true;
  if(k === "arrived_nopolice") return pick === "arrived_nopolice" || pick === "arrived_police";
  return pick === "arrived_police";   /* 已录公安网：锁定，绝对不能再改 */
}

/* ---------- 写一条（一期一人一条，有就覆盖；状态流转在这里强制校验） ---------- */
async function setArrival(mid, patch, actor){
  var m = arrMember(mid);
  if(!m) throw new Error("找不到这个孩子");
  if(PERIOD.ro) throw new Error("这是往期存档，只能看不能改");
  if(actor && !canEditKid(actor, m)) throw new Error("这个孩子不在你名下，改不了");
  var cur = DB.arrivals[mid] || null;
  var arrived = patch.status === "arrived";
  var police = arrived ? ((patch.police === "1" || patch.police === true || patch.police === "true") ? "1" : "0") : "";
  var nextKey = !arrived ? "pending" : (police === "1" ? "arrived_police" : "arrived_nopolice");
  var curKey = arrStateKey(cur);
  if(curKey && !arrCanPick(cur, nextKey)){
    if(curKey === "arrived_police") throw new Error("已到达并录公安网，不能再改成其他状态");
    throw new Error("已到达未录公安网，不能改成未到达（只能改成已到达并录公安网）");
  }
  var nowIso = new Date().toISOString();

  var row = {
    id: "ar-" + PERIOD.id + "-" + mid,
    period_id: PERIOD.id,
    member_id: mid,
    member_name: m.name,
    room_no: m.room_no || "",
    house: m.house || "",
    status: patch.status,
    police: police,
    eta_date: arrived ? null : (patch.etaDate || null),
    eta_time: arrived ? "" : (patch.etaTime || ""),
    note: patch.note || "",
    by_id: (actor && actor.id) || "",
    by_name: (actor && actor.name) || patch.byName || "",
    at_time: nowIso,
    first_at: (cur && cur.firstAt) || nowIso,
    deleted: false
  };
  await TB("fy_arrivals").upsert([row], { onConflict: "id" });
  DB.arrivals[mid] = normArr(row);
  audit("arrive.set", m.name + " · " + (m.room_no || "未分房"),
    cur ? { status: cur.status, police: cur.police || "", stateName: arrStateName(cur), eta: cur.etaDate ? cur.etaDate + " " + cur.etaTime : "", note: cur.note } : null,
    { status: row.status, police: police, stateName: arrStateName(row), eta: row.eta_date ? row.eta_date + " " + row.eta_time : "", note: row.note });
  return DB.arrivals[mid];
}

/* ---------- 清空报到状态（迭代 46：队长端点错时可清空，回到「未登记」由生活老师重新登记） ---------- */
async function clearArrival(mid, actor){
  var m = arrMember(mid);
  if(!m) throw new Error("找不到这个孩子");
  if(PERIOD.ro) throw new Error("这是往期存档，只能看不能改");
  if(actor){
    if(actor.role === "leader"){
      if(String(m.leader_name || "").trim() !== String(actor.bind_key || actor.name || "").trim())
        throw new Error("这个孩子不在你队里，清空不了");
    }else if(actor.role !== "admin" && actor.role !== "teacher" &&
      !(actor.role === "staff" && (can("arrive.manage") || can("status.clear")))){
      /* 迭代 54：后台清除报到状态走「清除登记状态」权限 status.clear */
      throw new Error("没有清除报到状态的权限（找管理员在「账号与权限」里勾上「清除登记状态」）");
    }
  }
  var cur = DB.arrivals[mid] || null;
  if(!cur) throw new Error("这个孩子还没有报到记录");
  await TB("fy_arrivals").update({ deleted: true }).eq("id", cur.id);
  delete DB.arrivals[mid];
  audit("arrive.clear", m.name + " · " + (m.room_no || "未分房"),
    { status: cur.status, police: cur.police || "", stateName: arrStateName(cur), eta: cur.etaDate ? cur.etaDate + " " + cur.etaTime : "", note: cur.note }, null);
  return true;
}

/* ---------- 统计 ---------- */
function tally(list){
  var r = { total: 0, arrived: 0, police: 0, nopolice: 0, pending: 0, none: 0, over: 0, rate: 0 };
  (list || []).forEach(function(m){
    r.total++;
    var a = DB.arrivals[m.id];
    if(!a) r.none++;
    else if(a.status === "arrived"){
      r.arrived++;
      if(arrIsPolice(a)) r.police++; else r.nopolice++;
    }
    else {
      r.pending++;
      if(etaOverdue(a)) r.over++;
    }
  });
  r.rate = r.total ? Math.round(r.arrived / r.total * 100) : 0;
  return r;
}

/* ---------- 预计时间 ---------- */
function etaMinutes(t){
  var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || "").trim());
  if(!m) return null;
  return (+m[1]) * 60 + (+m[2]);
}
function etaOverdue(a){
  if(!a || a.status !== "pending" || !a.etaDate) return false;
  var t = new Date(a.etaDate + "T" + (a.etaTime || "23:59") + ":00");
  if(isNaN(t.getTime())) return false;
  return Date.now() > t.getTime();
}
function etaText(a){
  if(!a || !a.etaDate) return "";
  var today = todayStr();
  var day = a.etaDate === today ? "今天" : dmd(a.etaDate);
  return day + (a.etaTime ? " " + a.etaTime : "");
}
function etaBucket(a){
  if(!a || a.status !== "pending") return "noeta";
  if(!a.etaDate) return "noeta";
  if(a.etaDate > arriveDay()) return "next";
  if(a.etaDate < arriveDay()) return "early";        /* 早于报到日（老数据）按最早一档 */
  var min = etaMinutes(a.etaTime);
  if(min == null) return "noeta";                      /* 只填了日期没填钟点，归到「没填预计」 */
  if(min < 18 * 60) return "early";
  if(min < 19 * 60) return "e18";
  if(min <= 20 * 60 + 30) return "e19";
  return "e20";
}
function etaBucketOf(key, list){
  var src = list || DB.members, out = [];
  src.forEach(function(m){
    var a = DB.arrivals[m.id] || null;
    if(a && a.status === "arrived") return;
    if(etaBucket(a) !== key) return;
    out.push({ m: m, a: a });
  });
  return out;
}

/* 超时多久，写成「晚了 2 小时」这样 */
function lateText(a){
  if(!a || !a.etaDate) return "";
  var t = new Date(a.etaDate + "T" + (a.etaTime || "23:59") + ":00");
  if(isNaN(t.getTime())) return "";
  var d = Math.round((Date.now() - t.getTime()) / 60000);
  if(d < 1) return "刚到点";
  if(d < 60) return "晚了 " + d + " 分钟";
  if(d < 1440) return "晚了 " + Math.floor(d / 60) + " 小时";
  return "晚了 " + Math.floor(d / 1440) + " 天";
}
