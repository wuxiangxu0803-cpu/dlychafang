/* ============================================================
   查房系统 · 队长端（手机）
   只看自己队的孩子；点人记状态；整房一键；报房间问题；断网待上传
   ============================================================ */

/* 基础状态、备注提示词、房间问题类型都改成云端可配（后台「状态与提示词」），
   运行时从 STCFG 取：stActive() / stNotesFor(statusId) / stName(id) / rkActive() / rkName(id) */

var LD = {
  ready: false,
  bind: "", all: false, kids: [], byId: {}, rooms: [], checks: {}, issues: {},
  prev: {}, prevIssues: {}, prevDay: "", hist: {},
  rosterSig: "", rosterAt: 0,
  day: "", pending: [], timer: null, sel: null, selRoom: null, syncTxt: "正在读取…", busy: false,
  tab: "check", lastAct: 0, actBound: false
};
var LD_TAB_KEY = "fy_lead_tab";
var PEND_KEY = "fy_pend_" + (function(){ try{ return (location.pathname || "x").slice(-12); }catch(e){ return "x"; } })();

/* ---------- 状态名 ---------- */
function lstatName(s){ return stName(s); }
function rstatName(s){ return rkName(s); }
function hhmm(iso){
  if(!iso) return "";
  try{
    var d = new Date(iso);
    if(isNaN(d.getTime())) return "";
    return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }catch(e){ return ""; }
}

/* ---------- 待上传队列 ---------- */
function pendLoad(){
  try{
    var a = JSON.parse(localStorage.getItem(PEND_KEY) || "[]");
    LD.pending = Array.isArray(a) ? a : [];
  }catch(e){ LD.pending = []; }
}
function pendSave(){
  try{ localStorage.setItem(PEND_KEY, JSON.stringify(LD.pending)); }catch(e){}
}
function pendAdd(mid, status, note){
  LD.pending = LD.pending.filter(function(p){ return p.mid !== mid; });
  LD.pending.push({ mid: mid, status: status, note: note || "", at: new Date().toISOString() });
  pendSave();
}

/* ---------- 初始化 ---------- */
function leaderBoot(){
  if(!DB.ready) return renderLeaderEmpty();
  /* 迭代 95：用餐页签不依赖查房名单，队长账号这一期没孩子 / 名单为空也能用 */
  if(!DB.members.length && !(LD.tab === "meal" && can("meal.manage"))) return renderLeaderEmpty("这一期（" + PERIOD.label + "）的名单还没导进来，等管理员导完再打开这一页。");
  var acc = auth.me || {};
  /* 迭代 88：admin 账号切到「队长」视图 = 所有人的队长，不过滤 leader_name，看到本期全部孩子 */
  LD.all = !!(auth.role === "admin" && typeof adminLeaderMode === "function" && adminLeaderMode());
  LD.bind = LD.all ? "" : String(acc.bind_key || acc.name || "").trim();
  LD.day = ldDay();
  LD.tab = ldTabPick();
  ldBuild();
  LD.rosterSig = ldRosterSig(DB.members);

  pendLoad();
  if($("ldWho")) $("ldWho").textContent = acc.name || (LD.all ? "管理员" : "队长");
  if($("ldSub")) $("ldSub").textContent = (LD.all ? " · 全部营员" : "") + " · " + PERIOD.label;
  if($("ldLogout")) $("ldLogout").onclick = logout;
  /* 迭代 90：重叠期并存时，顶部显示进行中的期次切换条 */
  if(typeof paintPeriodBar === "function") paintPeriodBar("ldPbar");
  /* 迭代 88：admin 在队长视图时，顶部给一个「管理」按钮切回后台 */
  var ta = $("ldToAdmin");
  if(ta){
    ta.style.display = LD.all ? "" : "none";
    ta.onclick = LD.all ? function(){ setAdminMode("admin"); } : null;
  }
  /* 迭代 79：「查询」页签只给有 kid.search 权限的账号看（队长账号自动有） */
  var sb = ($("ldSeg") && $("ldSeg").querySelector) ? $("ldSeg").querySelector('[data-tab="search"]') : null;
  if(sb) sb.style.display = can("kid.search") ? "" : "none";
  /* 迭代 88：admin 的队长视图不显示「工资」页签（工资只按本人姓名查，管理员账号不参与结算） */
  var wb = ($("ldSeg") && $("ldSeg").querySelector) ? $("ldSeg").querySelector('[data-tab="wage"]') : null;
  if(wb) wb.style.display = LD.all ? "none" : "";
  /* 迭代 95：队长端「用餐」页签 —— 有「用餐管理」meal.manage 的账号才看得到（队长账号不进后台，用餐统计直接挂在手机端） */
  var mb = ($("ldSeg") && $("ldSeg").querySelector) ? $("ldSeg").querySelector('[data-tab="meal"]') : null;
  if(mb) mb.style.display = can("meal.manage") ? "" : "none";
  paintLdSeg();
  wireLdSeg();
  LD.ready = true;

  if(!LD.kids.length){
    /* 迭代 79：名下没孩子但能查询的队长，仍然可以用「查询」查全营
       迭代 81：名下没孩子的队长（如 27-3 名单里没有归许婷婷负责的孩子）也要能看「工资」——工资只按本人姓名查 fy_wages，与名下有没有孩子无关 */
    if(LD.tab === "search" && can("kid.search")){ renderLeader(); return; }
    if(LD.tab === "wage" && !LD.all){ renderLeader(); return; }
    if(LD.tab === "meal" && can("meal.manage")){ renderLeader(); return; }
    renderLeaderEmpty("名单里没有归你负责的孩子。可能管理员还没把你的账号绑上队，或者这一期名单还没导。");
    return;
  }
  ldRefresh(true);
  startPoll();
}

/* 顶部按钮（迭代 48：查房 / 来程 / 报到 / 返程 / 离营 / 工资；迭代 79：最前面加「查询」）。
   上次停在哪个，下次进来还是哪个 */
function ldTabPick(){
  var t = "";
  try{ t = sessionStorage.getItem(LD_TAB_KEY) || ""; }catch(e){}
  var mh = String(location.hash || "").match(/tab=(check|search|pickup|arrive|return|leave|wage|meal)/);
  if(mh) t = mh[1];
  if(t === "search" && !can("kid.search")) t = "";
  if(t === "wage" && LD.all) t = "";
  if(t === "meal" && !can("meal.manage")) t = "";
  return ["search", "pickup", "arrive", "return", "leave", "wage", "meal"].indexOf(t) >= 0 ? t : "check";
}
function paintLdSeg(){
  var seg = $("ldSeg");
  if(!seg || !seg.children) return;
  Array.prototype.forEach.call(seg.children, function(b){
    if(b && b.classList) b.classList.toggle("on", b.getAttribute("data-tab") === LD.tab);
  });
  var v = $("vLeader");
  if(v){
    v.classList.toggle("lw-mode", LD.tab === "wage");
    v.classList.toggle("ls-mode", LD.tab === "search");
    v.classList.toggle("lm-mode", LD.tab === "meal");
  }
}
function wireLdSeg(){
  var seg = $("ldSeg");
  if(!seg || seg.__w) return;
  seg.__w = 1;
  seg.onclick = function(e){
    var t = e.target;
    while(t && t !== seg && !(t.getAttribute && t.getAttribute("data-tab"))) t = t.parentNode;
    if(!t || t === seg) return;
    var k = t.getAttribute("data-tab");
    if(k === LD.tab) return;
    LD.tab = k;
    try{ sessionStorage.setItem(LD_TAB_KEY, k); }catch(e){}
    paintLdSeg();
    renderLeader();
    window.scrollTo(0, 0);
    if(k === "wage" && typeof lvLoadWages === "function") Promise.all([lvLoadWages(true), lvLoadStaff(true)]).then(function(){ if(LD.tab === "wage") renderLeader(); }).catch(function(){});
    else if(k === "pickup" && typeof lvLoadPicks === "function") lvLoadPicks(true).then(function(){ if(LD.tab === "pickup") renderLeader(); }).catch(function(){});
    else if((k === "return" || k === "leave") && typeof lvLoadDeps === "function") lvLoadDeps(true).then(function(){ if(LD.tab === k) renderLeader(); }).catch(function(){});
    else if(k === "arrive" && typeof loadArrivals === "function") loadArrivals().then(function(){ if(LD.tab === "arrive") renderLeader(); }).catch(function(){});
  };
}

/* 只看归自己队的孩子，按房间分组；不住宿的单独成「不住宿」一组，照常点选登记 */
function ldBuild(){
  LD.kids = DB.members.filter(function(m){
    /* 迭代 88：admin 的队长视图 = 所有人的队长，看到本期全部孩子 */
    if(LD.all) return true;
    return leaderHas(m, LD.bind);
  });
  LD.byId = {};
  LD.kids.forEach(function(m){ LD.byId[m.id] = m; });

  /* 迭代 53：按「楼阁 + 房号」分组（飞龙101 / 银龙101 / 玉龙101 是 3 间房，各点各的）
     迭代 73：不住宿（走读）不再并成一组，按生活老师拆开（键「不住宿#老师」，与报到 / 离营分组同口径） */
  var map = {}, order = [];
  LD.kids.forEach(function(m){
    var ns = isNoStay(m) || isNoStayRoom(String(m.room_no || ""));
    var k = ns ? nsRoomKey(m.teacher_name) : roomKeyOf(m);
    var p = roomKeyParts(k);
    if(!map[k]){
      map[k] = { key: k, no: ns ? NOSTAY : p.no, house: ns ? "" : p.house, floor: 0, kids: [],
        teacher: ns ? (String(m.teacher_name || "").trim() || "未分配") : "" };
      order.push(k);
    }
    map[k].kids.push(m);
  });
  /* 排序：先按楼阁（同一个格挨在一起），再按房号数值（803 在 8 楼，1003 在 10 楼）；
     不住宿各组排最后，组内按生活老师姓名排 */
  order.sort(function(a, b){
    var na = isNsRoomKey(a), nb = isNsRoomKey(b);
    if(na !== nb) return na ? 1 : -1;
    if(na) return String(map[a].teacher).localeCompare(String(map[b].teacher), "zh-Hans-CN");
    return cmpRoom(map[a], map[b]);
  });

  // 房号里补楼层（成员表没存 floor 时从房间表取）
  order.forEach(function(k){
    var rm = roomByKey(k);
    if(rm && rm.floor) map[k].floor = rm.floor;
    if(!map[k].floor && map[k].no && /^\d+$/.test(map[k].no)) map[k].floor = parseInt(map[k].no.charAt(0), 10) || 0;
  });
  LD.rooms = order.map(function(k){
    var r = map[k];
    r.kids.sort(function(a, b){ return (a.seq || 0) - (b.seq || 0); });
    return r;
  });
  LD.rosterSig = ldRosterSig(DB.members);
}

function ldRosterSig(list){
  return (list || []).length + "|" + (list || []).map(function(m){
    return m.id + ":" + roomKeyOf(m) + ":" + (m.teacher_name || "") + ":" + (m.leader_name || "");
  }).join(",");
}
/* 队长端房间标题：普通房「楼阁 房号」；不住宿按老师拆组后叫「不住宿（老师）」 */
function ldRoomTitle(r){
  if(!r) return "";
  if(isNoStayRoom(r.no) || isNsRoomKey(r.key)) return NOSTAY + "（" + (r.teacher || "未分配") + "）";
  return roomKeyLabel(r.key);
}

/* 换房会改归属：页面开着也要跟着换，不然新来的孩子今晚没人点 */
async function ldRosterPull(force){
  if(!force && LD.rosterAt && Date.now() - LD.rosterAt < 120000) return false;
  try{
    var rows = await sel("fy_members", "period_id", PERIOD.id);
    LD.rosterAt = Date.now();
    rows = rows.filter(function(m){ return !m.deleted; });
    var sig = ldRosterSig(rows);
    if(sig === LD.rosterSig) return false;
    DB.members = rows;
    ldBuild();
    return true;
  }catch(e){ return false; }
}

function ldDay(){
  var t = todayStr();
  if(t < PERIOD.start) return PERIOD.start;
  if(t > PERIOD.end) return PERIOD.end;
  return t;
}

function renderLeaderEmpty(msg){
  var box = $("ldBody");
  if(!box) return;
  box.innerHTML = '<div class="lpad"><div class="card"><h3>还没有可查的房间</h3><p class="sub">' +
    esc(msg || "正在读取名单…") + "</p>" +
    '<p class="hint">如果名单已导入，请让管理员在「账号与权限」里把你的账号绑定到队上。</p></div></div>';
}

/* ---------- 拉云端 ---------- */
async function ldPull(deep){
  try{
    var rows = await sel("fy_checks", "period_id", PERIOD.id);
    LD.checks = {};
    LD.prev = {};
    LD.hist = {};
    LD.prevDay = dayBefore(LD.day);
    rows.forEach(function(r){
      if(r.deleted) return;
      var d = String(r.day).slice(0, 10);
      (LD.hist[d] = LD.hist[d] || {})[r.member_id] = r;
      if(d === LD.day) LD.checks[r.member_id] = r;
      else if(LD.prevDay && d === LD.prevDay) LD.prev[r.member_id] = r;
    });
    // 房间问题是低频数据，不必每次都拉，省一半请求
    if(deep || !LD.issuesAt || Date.now() - LD.issuesAt > 120000){
      var iss = await sel("fy_room_issues", "period_id", PERIOD.id);
      LD.issues = {};
      LD.prevIssues = {};
      iss.forEach(function(r){
        if(r.deleted) return;
        var d = String(r.day).slice(0, 10);
        var rk = issueKey(r);   /* 迭代 53：按 楼阁|房号 归到具体那间房 */
        if(d === LD.day) (LD.issues[rk] = LD.issues[rk] || []).push(r);
        else if(LD.prevDay && d === LD.prevDay) (LD.prevIssues[rk] = LD.prevIssues[rk] || []).push(r);
      });
      LD.issuesAt = Date.now();
    }
    return true;
  }catch(e){
    LD.syncTxt = "连不上云端（" + (e.message || "网络异常") + "）· 记录会先存在手机里";
    return false;
  }
}

async function ldRefresh(first){
  var moved = await ldRosterPull(!!first);
  if(!LD.cfgAt || Date.now() - LD.cfgAt > 300000){
    try{ await loadStatusCfg(true); }catch(e){}
    LD.cfgAt = Date.now();
  }
  var ok = await ldPull(!!first);
  if(ok){
    LD.syncTxt = "已同步 " + hhmm(new Date().toISOString()) + (moved ? " · 名单有变" : "");
    if(LD.pending.length) await flushPending();
  }
  /* 报到状态（后台/老师改完要及时看到）；来程 / 返程 / 离营页签顺手刷新各自数据 */
  try{ await loadArrivals(); }catch(e){}
  if(LD.tab === "pickup" && typeof lvLoadPicks === "function"){ try{ await lvLoadPicks(true); }catch(e){} }
  if((LD.tab === "return" || LD.tab === "leave") && typeof lvLoadDeps === "function"){ try{ await lvLoadDeps(true); }catch(e){} }
  renderLeader();
}

/* 自动同步：默认 60 秒一次；页面 10 分钟没人碰（挂机）就不拉，碰一下/切回来立刻补一次。
   查房本来就是本人点完就落库，别的手机改了名单、撤销记录这类低频变化，晚一点看到没关系。 */
var LD_IDLE_MS = 600000;
function ldActBind(){
  if(LD.actBound) return;
  LD.actBound = true;
  LD.lastAct = Date.now();
  function bump(){
    var wasIdle = Date.now() - LD.lastAct > LD_IDLE_MS;
    LD.lastAct = Date.now();
    if(wasIdle && LD.ready && LD.kids.length && !LD.busy) ldTick();
  }
  ["pointerdown", "keydown", "touchstart"].forEach(function(ev){
    try{ window.addEventListener(ev, bump, true); }catch(e){}
  });
  try{
    document.addEventListener("visibilitychange", function(){ if(!document.hidden) bump(); });
  }catch(e){}
}
/* 每一轮先探一次全营开关（只查当前期一行）：
   开启 → 正常拉查房数据；未开启 → 什么都不拉，只等下一轮再探。 */
async function ldTick(){
  if(LD.busy) return;
  var on = await livePull(true, "check");
  if(!on){
    if($("ldSync")) $("ldSync").textContent = ldSyncText();
    return;
  }
  await ldRefresh(false);
}
function ldSyncText(){
  if(!liveOn("check")) return "查房完毕 · 暂停自动刷新（管理员点「查房开启」后自动恢复）" +
    (LD.pending.length ? " · 待上传 " + LD.pending.length + " 条" : "");
  var st = LD.syncTxt || "";
  if(LD.pending.length) st += " · 待上传 " + LD.pending.length + " 条";
  return st;
}
function startPoll(){
  if(LD.timer) clearTimeout(LD.timer);
  LD.timer = null;
  ldActBind();
  LD.lastAct = Date.now();
  pollNext();
}
/* 队长端刷新间隔：读「开关控制」里的队长端设置（秒），默认 60 秒。
   每轮先探一次开关（顺带把最新设置拉回来），跑完再按新值排下一轮。 */
function pollNext(){
  if(LD.timer) clearTimeout(LD.timer);
  LD.timer = setTimeout(function(){
    LD.timer = null;
    if(!auth.me || (auth.role !== "leader" && !(auth.role === "admin" && typeof adminLeaderMode === "function" && adminLeaderMode()))) return;
    if(document.hidden || LD.busy || Date.now() - LD.lastAct > LD_IDLE_MS){ pollNext(); return; }
    var p = ldTick();
    if(p && p.then) p.then(pollNext, pollNext); else pollNext();
  }, refreshSec("rt_leader") * 1000);
}

/* ---------- 存一条 ---------- */
async function ldSave(mid, status, note){
  var m = LD.byId[mid];
  if(!m) throw new Error("找不到这个孩子");
  var now = new Date().toISOString();
  var ex = LD.checks[mid];
  var prev = ex ? { status: ex.status, note: ex.note || null } : null;
  var wasEdit = !!ex;
  if(ex){
    await TB("fy_checks").update({
      status: status, note: note || null, by_id: auth.me.id, by_name: auth.me.name, at_time: now
    }).eq("id", ex.id);
    ex.status = status; ex.note = note || null; ex.by_name = auth.me.name; ex.at_time = now; ex.by_id = auth.me.id;
  }else{
    var row = {
      id: "ck-" + PERIOD.id + "-" + LD.day + "-" + mid,
      period_id: PERIOD.id, day: LD.day, member_id: mid, member_name: m.name,
      room_no: m.room_no || "", house: m.house || "", status: status, note: note || null,
      by_id: auth.me.id, by_name: auth.me.name, at_time: now, deleted: false
    };
    /* 用 upsert：撤销过的记录还在库里（deleted=true），同 id 再登记要能覆盖回来 */
    await TB("fy_checks").upsert([row], { onConflict: "id" });
    LD.checks[mid] = row;
  }
  /* 手机端动作也留痕（后台「操作日志」能看），写失败不影响上报 */
  audit(wasEdit ? "ld.check.edit" : "ld.check", m.name + " · " + (m.room_no || "未分房"), prev,
    { day: LD.day, status: status, statusName: lstatName(status), note: note || null, room: m.room_no || "" });
}

async function flushPending(){
  if(!LD.pending.length) return;
  var left = [], done = 0;
  for(var i = 0; i < LD.pending.length; i++){
    var p = LD.pending[i];
    try{
      // 云端可能已经有别人记过这一条，先判断再写
      if(!LD.checks[p.mid]){
        await ldPull();
      }
      await ldSave(p.mid, p.status, p.note);
      done++;
    }catch(e){
      left.push(p);
    }
  }
  LD.pending = left;
  pendSave();
  if(done){
    LD.syncTxt = "已补传 " + done + " 条 · " + hhmm(new Date().toISOString());
  }
}

/* ---------- 渲染 ---------- */
function ldProgress(){
  var total = LD.kids.length, done = 0, bad = 0;
  LD.kids.forEach(function(m){
    var c = LD.checks[m.id];
    if(c){ done++; if(stBad(c.status)) bad++; }
  });
  return { total: total, done: done, bad: bad };
}

function renderLeader(){
  // 第一次进来（或名单还没读到时）先做一次初始化，再画界面
  if(!LD.ready){ leaderBoot(); return; }
  if(LD.tab === "search"){
    if(can("kid.search")) return renderLeadSearch();
    LD.tab = "check";
    paintLdSeg();
  }
  /* 迭代 95：队长端「用餐」页签（迭代 93 的用餐统计，直接复用到手机端；不受名下有没有孩子影响） */
  if(LD.tab === "meal"){
    if(can("meal.manage")) return renderLeadMeal();
    LD.tab = "check";
    paintLdSeg();
  }
  /* 迭代 81：工资只看本人（fy_wages 按姓名），名下没有孩子 / 没有房间也要能看，放在 !LD.rooms.length 之前
     迭代 88：admin 的队长视图（LD.all）不显示工资页签，万一残留 wage 页签直接回查房 */
  if(LD.tab === "wage" && !LD.all) return renderLeadWage();
  if(LD.tab === "wage" && LD.all){ LD.tab = "check"; paintLdSeg(); }
  if(!LD.rooms.length) return renderLeaderEmpty();
  if(LD.tab === "arrive") return renderLeadArrive();
  if(LD.tab === "pickup") return renderLeadPickup();
  if(LD.tab === "return") return renderLeadReturn();
  if(LD.tab === "leave") return renderLeadLeave();

  var p = ldProgress();
  if($("ldCnt")) $("ldCnt").textContent = "已查 " + p.done + " / " + p.total + (p.bad ? " · 异常 " + p.bad : "");
  if($("ldBar")) $("ldBar").style.width = (p.total ? Math.round(p.done / p.total * 100) : 0) + "%";
  if($("ldBar")) $("ldBar").style.background = p.done === p.total ? "var(--ok)" : "var(--brand)";
  if($("ldSync")) $("ldSync").textContent = ldSyncText();

  var boxes = $("ldBody");
  if(!boxes) return;
  if(!LD.rooms.length) return renderLeaderEmpty();

  var pvN = 0, hot = [];
  LD.kids.forEach(function(m){
    var p = LD.prev[m.id];
    if(isBadCheck(p)) pvN++;
    var s = streakDays(m.id, LD.day, LD.hist);
    if(s >= 2) hot.push({ m: m, n: s });
  });
  hot.sort(function(a, b){ return b.n - a.n; });

  var head = '<p class="lday">' + esc(LD.day) + " · 今晚按房间查，点孩子选状态" + "</p>";
  /* 迭代 85：「昨晚 X 人有状况」标签可点，弹出昨天有状况的名单 + 状态 + 备注（不用再往下翻逐个找带「昨」的） */
  var blocks = "";
  if(hot.length){
    /* 迭代 87：「连续有状况 X 人」标签可点，弹出连续 2 天以上异常的孩子名单 + 每天状态/备注 */
    blocks += '<div class="lprev hot">' +
      '<span class="tag bad tap" data-hotbad="1" role="button" tabindex="0" title="点这里看连续有状况的是谁、每天什么情况">连续有状况 ' + hot.length + " 人 ›</span>" +
      '<span class="sub">' + hot.map(function(x){
        return esc(x.m.name) + " 已 " + x.n + " 天";
      }).join("、") + "，今晚重点看 · 点标签看每天情况</span></div>";
  }
  if(pvN){
    blocks += '<div class="lprev"><span class="tag warn tap" data-pvbad="1" role="button" tabindex="0" title="点这里看昨天哪些人有状况、什么情况">昨晚 ' + pvN + " 人有状况 ›</span>" +
      '<span class="sub">' + (hot.length ? "点左边标签看昨天谁有状况、什么情况" : "名字后面带「昨」的，今天先看这几个 · 点标签看昨天明细") + "</span></div>";
  }
  var html = blocks + head;
  LD.rooms.forEach(function(r){
    var isNS = isNoStayRoom(r.no) || isNsRoomKey(r.key);
    var done = 0, bad = 0;
    r.kids.forEach(function(k){ var c = LD.checks[k.id]; if(c){ done++; if(stBad(c.status)) bad++; } });
    var iss = isNS ? [] : (LD.issues[r.key] || []);
    var pIss = isNS ? [] : (LD.prevIssues[r.key] || []);
    var tch = isNS ? String(r.teacher || "").trim() : roomTeacherOf(r.key, r.kids);
    var tbrief = isNS ? tch : roomTeacherBrief(tch);
    var ttxt = isNS ? (tch && tch !== "未分配" ? "生活老师 " + tch : "生活老师 未分配")
                    : (tch ? "生活老师 " + tbrief : "生活老师 未指定");
    var hasT = !!(tch && tch !== "未分配");
    /* 迭代 99：生活老师姓名后面加电话，点一下直接拨号（fy_rooms.teacher_phone → fy_staff.phone） */
    var tphones = [];
    if(hasT){
      tch.split(" / ").forEach(function(nm){
        var ph = String(teacherPhoneByName(nm) || "").trim();
        if(ph) tphones.push({ name: nm, phone: ph });
      });
    }
    var tph = tphones.length ? tphones[0].phone : "";
    var tphHref = tph.replace(/[^0-9+]/g, "");
    var tphTitle = tphones.length > 1 ? tphones.map(function(x){ return x.name + " " + x.phone; }).join(" / ") : ("点一下拨打 " + tph);
    html += '<div class="lroom">' +
      '<div class="lrh"><b>' + esc(ldRoomTitle(r)) + "</b>" +
        '<span class="sub">' + (isNS ? "走读 · 不占房间" : (esc(r.house || "") + " " + (r.floor ? r.floor + "F" : "")).trim()) + "</span>" +
        '<span class="lrtch' + (hasT ? "" : " none") + '"' + (hasT && tbrief !== tch ? ' title="生活老师 ' + esc(tch) + '"' : "") + '>' +
          '<span class="lrtchnm">' + esc(ttxt) + "</span>" +
          (tph ? ' <a class="lrtel" href="tel:' + esc(tphHref) + '" title="' + esc(tphTitle) + '">' + esc(tph) + "</a>" : "") +
        "</span>" +
        '<span class="sub" style="margin-left:auto">' + done + "/" + r.kids.length + "</span>" +
        (iss.length ? ' <span class="tag warn tap" data-roomiss="' + esc(r.key) + '" data-isscope="today">房间问题 ' + iss.length + " ›</span>" : "") +
        (pIss.length ? ' <span class="tag b tap" data-roomiss="' + esc(r.key) + '" data-isscope="prev">昨有房间问题 ›</span>' : "") +
      "</div>";
    r.kids.forEach(function(k){
      var c = LD.checks[k.id];
      var tone = c ? stTone(c.status) : "";
      var other = c && String(c.by_id||"") !== String(auth.me.id);
      var pv = LD.prev[k.id];
      var pvBad = isBadCheck(pv);
      var sk = streakDays(k.id, LD.day, LD.hist);
      html += '<div class="lkid' + (other ? " byother" : "") + '" data-kid="' + esc(k.id) + '">' +
        '<span class="nm' + (c ? " t-" + tone : "") + '">' + esc(k.name) + "</span>" +
        '<span class="meta">' + esc(k.code || pad3(k.seq)) + (k.age ? " · " + esc(k.age) + "岁" : "") + "</span>" +
        (sk >= 2 ? '<span class="pv streak ' + streakLv(sk) + '" title="连续 ' + sk + ' 天有状况">连' + sk + '天</span>' : "") +
        (pvBad ? '<span class="pv t-' + stTone(pv.status) + '" title="昨晚' + esc(lstatName(pv.status)) +
          (pv.note ? "：" + esc(pv.note) : "") + '">昨·' + esc(lstatName(pv.status)) + "</span>" : "") +
        '<span class="st' + (c ? " t-" + tone : "") + '">' + (c ? esc(lstatName(c.status)) : "未查") + "</span>" +
        "</div>";
    });
    if(done < r.kids.length){
      html += '<div class="lra"><button class="lbtn" data-all="' + esc(r.key) + '">' + (isNS ? "剩下 " : "本房剩下 ") +
        (r.kids.length - done) + " 人 · 全部无状况</button>";
    }else{
      html += '<div class="lra">';
    }
    html += isNS ? "" : '<button class="lbtn ghost" data-issue="' + esc(r.key) + '">报房间问题</button>';
    html += "</div>";
    if(iss.length){
      html += '<div class="liss">' + iss.map(function(x){
        return "· " + esc(rstatName(x.kind)) + "：" + esc(x.note || "") + "（" + esc(x.by_name || "") + " " + esc(hhmm(x.at_time)) + "）";
      }).join("<br>") + "</div>";
    }
    html += "</div>";
  });
  html += '<p class="hint" style="text-align:center;margin:18px 12px 0">查完会自动存到云端，不用点保存。' +
    "同一个孩子重复点会覆盖上一次。</p>";
  boxes.innerHTML = html;
  wireLeaderBody();
}

/* ============================================================
   迭代 79：队长端「查询」页签（第一个，在查房前面）+ 后台「营员查询」
   查本期所有营员（不只本队），五个维度任意填一项就能查：
     营员姓名 / 营员马甲号 / 教练姓名 / 生活老师姓名 / 房间（楼阁 + 房间号 两格）
   全部模糊匹配（子串，忽略空格与大小写）；填多项要同时满足；只读，不改数据。
   权限点 kid.search：队长账号自动有，其他账号由管理员在「账号与权限」里单独勾。
   输入法安全（P89/P90）：边输边查只重画结果容器，不重建输入框；composition 期间不查。
   队长端 60 秒轮询重绘时，页面已在屏幕上就只刷新结果，不重建输入框。
   ============================================================ */
var KS_FIELDS = ["name", "vest", "coach", "teacher", "house", "room"];
var KS = { q: {} };
function ksState(scope){
  scope = scope || "lead";
  if(!KS.q[scope]) KS.q[scope] = { name: "", vest: "", coach: "", teacher: "", house: "", room: "" };
  return KS.q[scope];
}
function ksNorm(v){ return String(v == null ? "" : v).replace(/[\s\u3000]+/g, "").toLowerCase(); }
function ksVal(m, key){
  if(key === "name") return m.name || "";
  if(key === "vest") return tqAttr(m, "vest");
  if(key === "coach") return tqAttr(m, "coach");
  if(key === "teacher") return m.teacher_name || "";
  if(key === "house") return m.house || "";
  if(key === "room") return m.room_no || "";
  return "";
}
function ksHasQuery(q){
  for(var i = 0; i < KS_FIELDS.length; i++) if(ksNorm(q[KS_FIELDS[i]])) return true;
  return false;
}
function ksMatch(m, q){
  for(var i = 0; i < KS_FIELDS.length; i++){
    var k = KS_FIELDS[i], kw = ksNorm(q[k]);
    if(!kw) continue;
    if(ksNorm(ksVal(m, k)).indexOf(kw) < 0) return false;
  }
  return true;
}
function ksKidsAll(){
  var list = (typeof DB !== "undefined" && DB.members) || [];
  return list.filter(function(m){ return m && !m.deleted; });
}
function ksResHtml(scope){
  var q = ksState(scope), kids = ksKidsAll();
  if(!ksHasQuery(q)){
    return '<div class="ksmsg">本期共 <b>' + kids.length + '</b> 人 · 输入上面任意一项就能查（支持模糊查找：姓名只打一个「张」也会列出所有名字带张的营员；填多项要同时满足）</div>';
  }
  var hit = [];
  for(var i = 0; i < kids.length; i++) if(ksMatch(kids[i], q)) hit.push(kids[i]);
  if(typeof ldSortKids === "function") hit = ldSortKids(hit);
  if(!hit.length){
    return '<div class="ksmsg">没有找到符合条件的孩子 · 试试少填几个条件，或只填其中一项；房间分「楼阁」「房间号」两格，楼阁可以只打一个字（如「飞」）</div>';
  }
  var html = '<div class="kshead">找到 <b>' + hit.length + '</b> 人（本期共 ' + kids.length + ' 人）· 只读，不会改动任何数据</div>';
  hit.forEach(function(m){
    var rm = roomDisplay(m.room_no, m.house);
    var roomTxt = (rm && rm !== "—") ? rm : "未分房";
    var vest = String(tqAttr(m, "vest") || "").trim();
    var coach = String(tqAttr(m, "coach") || "").trim();
    /* 迭代 83：查询结果卡片补教练电话（与生活老师电话同样可点拨号；数据取 extra.coach_phone） */
    var cp = String(tqAttr(m, "coach_phone") || "").trim();
    var ctel = cp.replace(/[^0-9+]/g, "");
    var tp = String(tqAttr(m, "teacher_phone") || "").trim();
    var tel = tp.replace(/[^0-9+]/g, "");
    /* 迭代 84：结果卡片补 证件号 / 营种 / 监护人姓名 / 营员手机号（手机号同样可点拨号） */
    var idNo = String(tqAttr(m, "id_no") || "").trim();
    var idType = String(tqAttr(m, "id_type") || "").trim();
    var campType = String(tqAttr(m, "camp_type") || "").trim();
    var guardian = String(tqAttr(m, "guardian") || "").trim();
    var kp = String(tqAttr(m, "kid_phone") || "").trim();
    var ktel = kp.replace(/[^0-9+]/g, "");
    var sa = [];
    if(m.gender) sa.push(String(m.gender));
    if(m.age != null && m.age !== "") sa.push(m.age + " 岁");
    html += '<div class="kscard">' +
      '<div class="ksc-h"><b>' + esc(m.name || "（未填姓名）") + '</b>' +
        '<span class="ksvest' + (vest ? "" : " none") + '">' + (vest ? "马甲 " + esc(vest) : "马甲未填") + '</span>' +
        (sa.length ? '<span class="ksmeta">' + esc(sa.join(" · ")) + '</span>' : "") +
      '</div>' +
      '<div class="ksc-g">' +
        '<div class="ksc-i"><em>房间</em><span>' + esc(roomTxt) + '</span></div>' +
        '<div class="ksc-i"><em>生活老师</em><span>' + (m.teacher_name ? esc(m.teacher_name) : "—") +
          (tp ? (tel ? ' <a class="kstel" href="tel:' + esc(tel) + '">' + esc(tp) + '</a>' : ' <span class="kstel">' + esc(tp) + '</span>') : "") +
        '</span></div>' +
        '<div class="ksc-i"><em>教练</em><span>' + (coach ? esc(coach) : "—") +
          (cp ? (ctel ? ' <a class="kstel" href="tel:' + esc(ctel) + '">' + esc(cp) + '</a>' : ' <span class="kstel">' + esc(cp) + '</span>') : "") +
        '</span></div>' +
        '<div class="ksc-i"><em>队长</em><span>' + (m.leader_name ? esc(m.leader_name) : "—") + '</span></div>' +
        '<div class="ksc-i ksc-w"><em>营种</em><span>' + (campType ? esc(campType) : "—") + '</span></div>' +
        '<div class="ksc-i"><em>监护人</em><span>' + (guardian ? esc(guardian) : "—") + '</span></div>' +
        '<div class="ksc-i"><em>营员手机</em><span>' + (kp ? (ktel ? '<a class="kstel" href="tel:' + esc(ktel) + '">' + esc(kp) + '</a>' : '<span class="kstel">' + esc(kp) + '</span>') : "—") + '</span></div>' +
        '<div class="ksc-i ksc-w"><em>证件号</em><span>' + (idNo ? (idType ? '<span class="ksc-tag">' + esc(idType) + '</span>' : "") + esc(idNo) : "—") + '</span></div>' +
      '</div>' +
    '</div>';
  });
  return html;
}
function ksRefresh(scope){
  if(typeof document === "undefined" || !document.querySelector) return;
  var res = document.querySelector('[data-ksres="' + (scope || "lead") + '"]');
  if(!res) return;
  res.innerHTML = ksResHtml(scope || "lead");
}
function ksWire(){
  if(typeof document === "undefined" || document.__ksBound) return;
  document.__ksBound = 1;
  var comp = null;   /* 输入法拼写中的输入框（拼写期间不查，上屏后再查，P89/P90） */
  function ksSync(t){
    var scope = t.getAttribute("data-ksscope") || "lead";
    var k = t.getAttribute("data-ksf");
    if(!k) return;
    ksState(scope)[k] = t.value;
    ksRefresh(scope);
  }
  document.addEventListener("compositionstart", function(e){
    var t = e.target;
    if(t && t.getAttribute && t.getAttribute("data-ksf")) comp = t;
  });
  document.addEventListener("compositionend", function(e){
    var t = e.target;
    if(t && t.getAttribute && t.getAttribute("data-ksf")){ comp = null; ksSync(t); }
  });
  document.addEventListener("input", function(e){
    var t = e.target;
    if(!t || !t.getAttribute || !t.getAttribute("data-ksf")) return;
    if(t === comp || (e && e.isComposing)) return;
    ksSync(t);
  });
  document.addEventListener("click", function(e){
    var t = e.target;
    while(t && t !== document && !(t.getAttribute && t.getAttribute("data-ksclear"))) t = t.parentNode;
    if(!t || t === document) return;
    var scope = t.getAttribute("data-ksclear") || "lead";
    var st = ksState(scope);
    KS_FIELDS.forEach(function(k){ st[k] = ""; });
    var box = document.querySelector('[data-kspage="' + scope + '"]');
    if(box){
      var ins = box.querySelectorAll("input[data-ksf]");
      for(var i = 0; i < ins.length; i++) ins[i].value = "";
      var first = box.querySelector('input[data-ksf="name"]');
      if(first){ try{ first.focus(); }catch(e2){} }
    }
    ksRefresh(scope);
  });
}
function ksPageHtml(scope){
  scope = scope || "lead";
  ksWire();
  var q = ksState(scope);
  var houses = [], seen = {};
  ksKidsAll().forEach(function(m){
    var h = String(m.house || "").trim();
    if(h && !seen[h]){ seen[h] = 1; houses.push(h); }
  });
  function inp(k, ph, aria){
    return '<input type="search" data-ksf="' + k + '" data-ksscope="' + esc(scope) + '" value="' + esc(q[k]) +
      '" placeholder="' + esc(ph) + '" autocomplete="off" aria-label="' + esc(aria || ph) + '">';
  }
  var html = '<div class="kspage" data-kspage="' + esc(scope) + '"><div class="ksbar" data-ksscope="' + esc(scope) + '">' +
    '<div class="ksgrid">' +
      '<label class="ksf"><span>营员姓名</span>' + inp("name", "如：张 / 张小明", "营员姓名") + '</label>' +
      '<label class="ksf"><span>营员马甲号</span>' + inp("vest", "如：蓝21 / 21", "营员马甲号") + '</label>' +
      '<label class="ksf"><span>教练姓名</span>' + inp("coach", "如：杜 / 杜鑫", "教练姓名") + '</label>' +
      '<label class="ksf"><span>生活老师姓名</span>' + inp("teacher", "如：王 / 王影", "生活老师姓名") + '</label>' +
      '<div class="ksf ksroom"><span>房间</span><div class="ksroom2">' +
        '<input type="search" data-ksf="house" data-ksscope="' + esc(scope) + '" value="' + esc(q.house) +
          '" placeholder="楼阁，如 飞" list="ksHouses" autocomplete="off" aria-label="楼阁">' +
        '<input type="search" data-ksf="room" data-ksscope="' + esc(scope) + '" value="' + esc(q.room) +
          '" placeholder="房间号，如 101" autocomplete="off" aria-label="房间号">' +
      '</div></div>' +
      '<div class="ksops"><button type="button" class="btn sm" data-ksclear="' + esc(scope) + '">清空条件</button></div>' +
    '</div>' +
    (houses.length ? '<datalist id="ksHouses">' + houses.map(function(h){ return '<option value="' + esc(h) + '"></option>'; }).join("") + '</datalist>' : "") +
    '<p class="kshint">任意填一项就能查；填多项要同时满足；全部支持模糊查找（只打一个字也行）</p>' +
    '<div class="ksres" data-ksres="' + esc(scope) + '">' + ksResHtml(scope) + '</div>' +
  '</div></div>';
  return html;
}
/* 队长端「用餐」页签（迭代 95）：复用后台的用餐统计（meal.js 的 viewMeal / wireMeal）
   轮询重绘时若 mealBox 已在，不重建（避免打断正在搜索/勾选的输入） */
function renderLeadMeal(){
  var box = $("ldBody");
  if(!box) return;
  if($("ldCnt")) $("ldCnt").textContent = "用餐统计";
  if($("ldBar")) $("ldBar").style.width = "0";
  if($("ldSync")) $("ldSync").textContent = "本期 " + PERIOD.label + " 用餐名单与登记 · 登记后已选的人不会重复出现";
  if(box.querySelector && box.querySelector("#mealBox")){
    box.onclick = null;
    return;
  }
  box.onclick = null;
  box.innerHTML = '<div class="lpad lmeal">' + (typeof viewMeal === "function" ? viewMeal() : "") + "</div>";
  if(typeof wireMeal === "function") wireMeal();
}

/* 队长端「查询」页签（顶部第一个） */
function renderLeadSearch(){
  var box = $("ldBody");
  if(!box) return;
  var all = ksKidsAll();
  if($("ldCnt")) $("ldCnt").textContent = "营员查询";
  if($("ldBar")) $("ldBar").style.width = "0";
  if($("ldSync")) $("ldSync").textContent = "本期共 " + all.length + " 人 · 只读查询，不会改动任何数据 · 每 " + refreshSec("rt_leader") + " 秒自动刷新";
  /* 轮询重绘时页面已经在屏幕上：只刷新结果，不重建输入框，打字不被打断 */
  if(box.querySelector && box.querySelector('[data-kspage="lead"]')){
    box.onclick = null;
    ksRefresh("lead");
    return;
  }
  box.onclick = null;
  box.innerHTML = '<div class="lpad">' + ksPageHtml("lead") + "</div>";
}

/* ============================================================
   通用：队长端「点统计看名单」的弹层（迭代 48）
   名单固定三列：房号、营员姓名、生活老师姓名
   ============================================================ */
function ldSortKids(list){
  return (list || []).slice().sort(function(a, b){
    var c = cmpRoom({ no: String(a.room_no || "未分房"), house: a.house || "" },
                    { no: String(b.room_no || "未分房"), house: b.house || "" });
    if(c) return c;
    var ta = String(a.teacher_name || ""), tb = String(b.teacher_name || "");
    if(ta !== tb) return ta.localeCompare(tb, "zh-Hans-CN");
    return (a.seq || 0) - (b.seq || 0);
  });
}
function ldKidsSheet(title, sub, kids){
  var box = $("sheet");
  if(!box) return;
  var rows = (kids || []).map(function(m){
    return "<tr><td>" + esc(roomDisplay(m.room_no, m.house)) + "</td><td><b>" + esc(m.name) + "</b></td><td>" +
      esc(m.teacher_name || "—") + "</td></tr>";
  }).join("");
  var body = rows
    ? '<div class="tblwrap lksheet" style="border:0"><table><thead><tr><th>房号</th><th>营员姓名</th><th>生活老师姓名</th></tr></thead><tbody>' +
      rows + "</tbody></table></div>"
    : '<div class="empty" style="padding:22px 8px"><b>这一类现在 0 人</b></div>';
  box.innerHTML = '<div class="sheetbox"><div class="shhead"><div><b>' + esc(title) + "</b>" +
    (sub ? '<em class="shsub">' + esc(sub) + "</em>" : "") + "</div>" +
    '<button class="lk" id="shClose">关闭</button></div>' + body +
    '<div class="mfoot"><button class="btn" id="shCancel">关闭</button></div></div>';
  box.classList.remove("hidden");
  box.onclick = function(e){ if(e.target === box) closeSheet(); };
  if($("shClose")) $("shClose").onclick = closeSheet;
  if($("shCancel")) $("shCancel").onclick = closeSheet;
}
/* 队长端分组（报到 / 离营用）：普通房间沿用 LD.rooms 的顺序；
   不住宿的孩子按生活老师拆开（不合并成「走读 · 不住宿」一个组），标题「不住宿（生活老师）」 */
function ldKidGroups(){
  var out = [];
  LD.rooms.forEach(function(r){
    if(isNoStayRoom(r.no) || isNsRoomKey(r.no)) return;
    var t = modeOf(r.kids, "teacher_name") || "—";
    out.push({ title: roomName(r.no, r.house) || r.no, teacher: t, kids: r.kids });
  });
  var map = {}, order = [];
  LD.kids.forEach(function(m){
    if(!(isNoStay(m) || isNoStayRoom(String(m.room_no || "")))) return;
    var tn = String(m.teacher_name || "未分配").trim() || "未分配";
    if(!map[tn]){ map[tn] = { title: NOSTAY + "（" + tn + "）", teacher: tn, kids: [] }; order.push(tn); }
    map[tn].kids.push(m);
  });
  order.sort(function(a, b){ return String(a).localeCompare(String(b), "zh-Hans-CN"); });
  order.forEach(function(tn){
    map[tn].kids.sort(function(a, b){ return (a.seq || 0) - (b.seq || 0); });
    out.push(map[tn]);
  });
  return out;
}

/* ============================================================
   报到 tab —— 只看 + 可清空点错的（迭代 48：顶部三个统计分类，都能点开看名单；这一页不显示识别码）
   队长看自己负责的每间房：生活老师是谁、哪些孩子到了（已录 / 未录公安网）、没到的预计几点。
   登记是生活老师做的，队长不能改；但老师点错了，队长可以点「清空」退回「未登记」。
   ============================================================ */
function renderLeadArrive(){
  var box = $("ldBody");
  if(!box) return;

  var s = tally(LD.kids);
  var notArr = s.pending + s.none;
  if($("ldCnt")){
    $("ldCnt").textContent = "已到已登记 " + s.police + " · 已到未登记 " + s.nopolice + " · 未到 " + notArr;
  }
  if($("ldBar")){
    $("ldBar").style.width = s.rate + "%";
    $("ldBar").style.background = s.arrived === s.total ? "var(--ok)" : "var(--brand)";
  }
  if($("ldSync")){
    if(!liveOn("check")){
      $("ldSync").textContent = ldSyncText();
    }else{
      var parts = [];
      if(LD.syncTxt) parts.push(LD.syncTxt);
      if(s.over) parts.push("超时 " + s.over + " 人");
      if(ARR.err) parts.push("报到读不出来：" + ARR.err);
      $("ldSync").textContent = parts.join(" · ") || "正在读取…";
    }
  }

  var html = kqBar("lead") + '<p class="lday">' + esc(LD.day) + " · 报到状态：队长可清空点错的，不能修改；登记是生活老师做的</p>";
  if(ARR.err){
    html += '<div class="lprev"><span class="tag bad">报到数据读不出来</span>' +
      '<span class="sub">' + esc(ARR.err) + "，切到别处再切回来会重新读</span></div>";
  }else if(!s.total){
    html += '<div class="lprev"><span class="tag warn">还没有名单</span>' +
      '<span class="sub">这一期还没导名单，等管理员导完再看</span></div>';
  }else if(s.arrived === s.total){
    html += '<div class="lprev" style="background:var(--ok-soft);border-color:#CBE8DC">' +
      '<span class="tag ok">全到齐</span><span class="sub" style="color:var(--ok)">你这 ' +
      s.total + " 个孩子都登记到了（已到已登记 " + s.police + " 人）</span></div>";
  }else{
    html += '<div class="lprev"><span class="tag warn">还差 ' + notArr + " 人</span>" +
      '<span class="sub">已到 ' + s.arrived + (s.arrived ? "（已登记 " + s.police + " · 未登记 " + s.nopolice + "）" : "") +
      " · 未到 " + notArr + (s.over ? "（超时 " + s.over + "）" : "") +
      (s.none ? "（其中没登记 " + s.none + "）" : "") + "，催生活老师登记</span></div>";
  }
  html += lvStatHtml([
    { label: "已到已登记", value: s.police, tone: "ok", attr: 'data-ldak="police"' },
    { label: "已到未登记", value: s.nopolice, tone: (s.nopolice ? "warn" : ""), attr: 'data-ldak="nopolice"' },
    { label: "未到", value: notArr, tone: (notArr ? "warn" : ""), attr: 'data-ldak="notarrived"' }
  ]) + '<p class="ameta" style="margin:8px 0 2px;color:var(--sub);font-size:12px">点上面任一格看名单（房号、营员姓名、生活老师姓名）</p>';

  ldKidGroups().forEach(function(r){
    var t = tally(r.kids);
    html += '<div class="lroom">' +
      '<div class="lrh"><b>' + esc(r.title) + "</b>" +
        '<span class="sub">生活老师 ' + esc(r.teacher || "—") + "</span>" +
        '<span class="sub" style="margin-left:auto">' + t.arrived + "/" + t.total + "</span>" +
      "</div>";
    r.kids.forEach(function(m){ html += ldArriveRow(m); });
    html += "</div>";
  });
  html += '<p class="hint" style="text-align:center;margin:18px 12px 0">队长只看不改；生活老师点错了，点孩子右边的「清空」会回到「未登记」，再由生活老师重新登记。' +
    "已到达并录公安网的状态生活老师也不能再改。</p>";
  box.innerHTML = html;

  box.onclick = function(e){
    var t = e.target;
    while(t && t !== box && !(t.getAttribute && (t.getAttribute("data-clr") || t.getAttribute("data-kid") || t.getAttribute("data-ldak")))) t = t.parentNode;
    if(!t || t === box) return;
    var clr = t.getAttribute("data-clr");
    if(clr) return ldAskClear(clr, t);
    var ak = t.getAttribute("data-ldak");
    if(ak) return openLeadArriveList(ak);
    if(t.getAttribute("data-kid")) toast("报到状态只有生活老师能改；点错的可以点右边的「清空」", "");
  };
}
function openLeadArriveList(kind){
  var list = LD.kids.filter(function(m){
    var a = DB.arrivals[m.id] || null;
    if(kind === "police") return !!(a && a.status === "arrived" && arrIsPolice(a));
    if(kind === "nopolice") return !!(a && a.status === "arrived" && !arrIsPolice(a));
    return !a || a.status !== "arrived";
  });
  var title = kind === "police" ? "已到已登记" : (kind === "nopolice" ? "已到未登记" : "未到");
  ldKidsSheet(title, list.length + " 人", ldSortKids(list));
}
function ldArriveRow(m){
  var a = DB.arrivals[m.id] || null;
  var cls = "";
  if(a && a.status === "pending") cls = etaOverdue(a) ? " over" : " late";
  var bits = [];
  if(a && a.status === "pending"){
    bits.push(a.etaDate ? ("预计 " + etaText(a) + (etaOverdue(a) ? " · 已超时" : "")) : "没填预计到达时间");
  }
  if(a && a.status === "arrived" && !arrIsPolice(a)) bits.push("还没录公安网");
  if(a && a.note) bits.push(a.note);
  if(a && a.byName) bits.push(a.byName + " 登记 · " + relText(a.firstAt || a.atTime));

  var badge;
  if(!a){
    badge = '<span class="st">未登记</span>';
  }else if(a.status === "arrived"){
    badge = arrIsPolice(a)
      ? '<span class="st ok">已录公安网 ' + hhmm(a.firstAt || a.atTime) + "</span>"
      : '<span class="st mood">已到·未录 ' + hhmm(a.firstAt || a.atTime) + "</span>";
  }else{
    badge = '<span class="st ' + (etaOverdue(a) ? "sick" : "mood") + '">' +
      (etaOverdue(a) ? "超时未到" : "未到") + "</span>";
  }

  /* 迭代 48：队长端报到页不显示识别码（m.code），只留姓名 + 状态 / 说明 */
  return '<div class="lkid ro' + cls + '" data-kid="' + esc(m.id) + '">' +
    '<span class="nm">' + esc(m.name) + "</span>" +
    (bits.length ? '<span class="rsub">' + esc(bits.join(" · ")) + "</span>" : "") +
    badge +
    (a ? '<button type="button" class="ldclr" data-clr="' + esc(m.id) + '">清空</button>' : "") +
    "</div>";
}

/* 队长清空某个孩子的报到状态（老师点错时用）：二次确认 → 软删该条 → 回到「未登记」 */
async function ldAskClear(mid, btn){
  var m = LD.byId[mid];
  if(!m) return;
  var a = DB.arrivals[mid];
  if(!a) return toast("这个孩子现在没有报到记录", "");
  var ok = window.confirm("清空「" + m.name + "」的报到状态？\n\n当前状态：" + arrStateName(a) +
    "\n清空后回到「未登记」，由生活老师重新登记。");
  if(!ok) return;
  if(btn){ btn.disabled = true; btn.textContent = "清空中…"; }
  LD.busy = true;
  try{
    await clearArrival(mid, auth.me);
    LD.syncTxt = "已清空报到状态 · " + hhmm(new Date().toISOString());
    toast("已清空 · " + m.name + " 回到未登记", "ok");
  }catch(e){
    toast("清空失败：" + (e.message || "网络异常"), "bad");
    if(btn){ btn.disabled = false; btn.textContent = "清空"; }
  }
  LD.busy = false;
  renderLeader();
}

function wireLeaderBody(){
  var box = $("ldBody");
  if(!box) return;
  /* 两个 tab 共用一个容器，每次渲染都重绑，不能只绑一次 */
  box.onclick = function(e){
    var t = e.target;
    while(t && t !== box && !(t.getAttribute && (t.getAttribute("data-kid") || t.getAttribute("data-all") || t.getAttribute("data-issue") || t.getAttribute("data-roomiss") || t.getAttribute("data-pvbad") || t.getAttribute("data-hotbad")))){
      t = t.parentNode;
    }
    if(!t || t === box) return;
    if(t.getAttribute("data-hotbad")) return openHotSheet();
    if(t.getAttribute("data-pvbad")) return openPrevBadSheet();
    var ri = t.getAttribute("data-roomiss");
    if(ri) return openRoomIssues(ri, t.getAttribute("data-isscope") || "today");
    var kid = t.getAttribute("data-kid");
    if(kid) return openKid(kid);
    var all = t.getAttribute("data-all");
    if(all) return markRoom(all);
    var iss = t.getAttribute("data-issue");
    if(iss) return openIssue(iss);
  };
}

/* ---------- 单个孩子 ---------- */
function openKid(mid){
  var m = LD.byId[mid];
  if(!m) return;
  var c = LD.checks[mid];
  LD.sel = { mid: mid, status: c ? c.status : "ok", note: c ? (c.note || "") : "" };
  renderKidSheet();
}

function renderKidSheet(){
  var s = LD.sel, m = LD.byId[s.mid];
  if(!m) return;
  var c = LD.checks[s.mid];
  var box = $("sheet");
  if(!box) return;
  /* 迭代 97：队长端查房点开孩子，头上补「营种」（数据取 extra.camp_type，取不到就不显示） */
  var campType = String(tqAttr(m, "camp_type") || "").trim();
  var head = esc(m.name) + (m.code ? ' <span class="tag">' + esc(m.code) + "</span>" : "") +
    (m.age ? ' <span class="tag">' + esc(m.age) + "岁</span>" : "") +
    (m.gender ? ' <span class="tag">' + esc(m.gender) + "</span>" : "") +
    (campType ? ' <span class="tag b">营种 ' + esc(campType) + "</span>" : "");
  var extra = "";
  /* 换过房：旧房间那几晚的记录没删，还在他身上 */
  var oldRooms = [];
  var curKey = roomKeyOf(m);
  Object.keys(LD.hist || {}).forEach(function(d){
    var rr = LD.hist[d] && LD.hist[d][s.mid];
    if(!rr || !rr.room_no) return;
    var rk = (houseNorm(rr.house) ? roomKey(rr.house, rr.room_no) : roomKey(m.house, rr.room_no));
    if(rk !== curKey){
      var lb = roomDisplay(rr.room_no, rr.house || m.house);
      if(oldRooms.indexOf(lb) < 0) oldRooms.push(lb);
    }
  });
  if(oldRooms.length){
    extra += '<p class="hint" style="margin:4px 0 0">换房前的记录都还在，那几晚记在 ' + esc(oldRooms.join(" / ")) + "。</p>";
  }
  if(c) extra = '<p class="hint" style="margin:4px 0 0">上次：' + esc(lstatName(c.status)) +
    (c.note ? " · " + esc(c.note) : "") + "（" + esc(c.by_name || "") + " " + esc(hhmm(c.at_time)) + "）</p>";
  var pv = LD.prev[s.mid];
  if(pv && stBad(pv.status)){
    extra += '<p class="hint prevhint">昨晚：' + esc(lstatName(pv.status)) +
      (pv.note ? " · " + esc(pv.note) : "") + "（" + esc(pv.by_name || "") + " " + esc(hhmm(pv.at_time)) + "）</p>";
  }
  // 连续多天有状况：把整条链摊开，让人一眼看到是第几天了
  var sk = streakDays(s.mid, LD.day, LD.hist);
  if(sk >= 2){
    var chain = [], dd = LD.day;
    if(!(LD.hist[dd] && LD.hist[dd][s.mid])) dd = dShift(dd, -1);
    for(var i = 0; i < sk; i++){
      var rr = LD.hist[dd] && LD.hist[dd][s.mid];
      if(rr) chain.push(String(dd).slice(5) + " " + lstatName(rr.status));
      dd = dShift(dd, -1);
    }
    extra += '<p class="hint streakhint">已连续 <b>' + sk + " 天</b>有状况：" + esc(chain.join(" → ")) +
      "，今晚重点跟</p>";
  }
  box.innerHTML = '<div class="sheetbox">' +
    '<div class="shhead"><div><b>' + head + "</b></div>" +
    '<button class="lk" id="shClose">关闭</button></div>' + extra +
    '<div class="sts sts-kid">' + stActive().map(function(x){
      return '<button data-st="' + esc(x.id) + '"' + (s.status === x.id ? ' class="on t-' + esc(x.tone) + '"' : "") + ">" + esc(x.name) + "</button>";
    }).join("") + "</div>" +
    '<label class="fld"><span>备注（可空）</span><input id="shNote" value="' + esc(s.note) + '" placeholder="例如：38.2 度，已通知家长"></label>' +
    (function(){
      var chips = stNotesFor(s.status);
      if(!chips.length) return '<p class="hint" style="margin:8px 0 0">这个状态没有预设提示词，备注可以直接手打。</p>';
      return '<p class="hint" style="margin:8px 0 0">点一下加进备注（还能继续改）</p>' +
        '<div class="chips">' + chips.map(function(n){ return '<button data-note="' + esc(n.text) + '">' + esc(n.text) + "</button>"; }).join("") + "</div>";
    })() +
    (ldCanUndo(c) ? '<div class="undorow"><button class="lk" id="shUndo">撤销这次登记</button>' +
      '<span>只有登记人能撤 · 撤销后回到「未查」</span></div>' : "") +
    '<div class="mfoot"><button class="btn" id="shCancel">取消</button>' +
    '<button class="btn primary" id="shSave">保存</button></div>' +
    "</div>";
  box.classList.remove("hidden");
  if(box.querySelector){ var f = box.querySelector("#shNote"); }
  if($("shClose")) $("shClose").onclick = closeSheet;
  if($("shCancel")) $("shCancel").onclick = closeSheet;
  box.onclick = function(e){ if(e.target === box) closeSheet(); };
  Array.prototype.forEach.call(box.querySelectorAll("[data-st]"), function(b){
    b.onclick = function(){
      var el2 = $("shNote");
      if(el2) s.note = el2.value;
      s.status = b.getAttribute("data-st");
      renderKidSheet();
    };
  });
  Array.prototype.forEach.call(box.querySelectorAll("[data-note]"), function(b){
    b.onclick = function(){
      var el2 = $("shNote");
      var v = b.getAttribute("data-note");
      if(el2){
        var cur = (el2.value || "").trim();
        el2.value = cur ? (cur.indexOf(v) >= 0 ? cur : cur + "、" + v) : v;
      }
      s.note = el2 ? el2.value : v;
    };
  });
  if($("shUndo")) $("shUndo").onclick = function(){ ldUndo(s.mid); };
  if($("shSave")) $("shSave").onclick = function(){
    var n = $("shNote") ? $("shNote").value : "";
    saveKid(s.mid, s.status, (n || "").trim());
  };
}

/* 撤销：能撤自己当天登记的那一条（软删，能重新登记）；还要求有 record.undo 权限 */
function ldCanUndo(c){
  return !!(c && auth.me && c.by_id && c.by_id === auth.me.id && can("record.undo"));
}
async function ldUndo(mid){
  var m = LD.byId[mid], c = LD.checks[mid];
  if(!m || !c) return;
  if(!can("record.undo")){ toast("没有撤销登记的权限，找管理员在账号与权限里勾上", "bad"); return; }
  if(!ldCanUndo(c)){ toast("这条不是你登记的，只有登记的人能撤销", "bad"); return; }
  var ok = window.confirm("撤销对「" + m.name + "」的登记？\n\n撤销后他回到「未查」，可以重新登记。这次撤销会记进日志。");
  if(!ok) return;
  LD.busy = true;
  try{
    await TB("fy_checks").update({ deleted: true }).eq("id", c.id);
    delete LD.checks[mid];
    if(LD.hist[LD.day]) delete LD.hist[LD.day][mid];
    var before = LD.pending.length;
    LD.pending = LD.pending.filter(function(p){ return p.mid !== mid; });
    if(LD.pending.length !== before) pendSave();
    await audit("ld.check.undo", m.name + " · " + (m.room_no || "未分房"),
      { day: LD.day, status: c.status, statusName: lstatName(c.status), note: c.note || null }, null);
    closeSheet();
    LD.syncTxt = "已撤销 · " + hhmm(new Date().toISOString());
    toast("已撤销 · " + m.name + " 回到未查", "ok");
  }catch(e){
    toast("撤销失败：" + (e.message || "网络异常"), "bad");
  }
  LD.busy = false;
  renderLeader();
}

function closeSheet(){
  var box = $("sheet");
  if(box){ box.classList.add("hidden"); box.innerHTML = ""; }
  LD.sel = null;
}

async function saveKid(mid, status, note){
  var btn = $("shSave");
  if(btn){ btn.disabled = true; btn.textContent = "保存中…"; }
  LD.busy = true;
  try{
    await ldSave(mid, status, note);
    LD.syncTxt = "已上报 " + hhmm(new Date().toISOString());
    LD.pending = LD.pending.filter(function(p){ return p.mid !== mid; });
    pendSave();
    closeSheet();
    toast(lstatName(status) + " · 已记录", "ok");
  }catch(e){
    // 存不上就先放本机，别让队长白点
    pendAdd(mid, status, note);
    closeSheet();
    toast("网络不通，先存在手机里，联网后自动补传", "bad");
  }
  LD.busy = false;
  renderLeader();
}

/* ---------- 整房一键（key = 楼阁|房号，或 不住宿#老师） ---------- */
async function markRoom(roomKeyId){
  var room = LD.rooms.filter(function(r){ return r.key === roomKeyId; })[0];
  if(!room) return;
  var isNS = isNoStayRoom(room.no) || isNsRoomKey(room.key);
  var rl = isNS ? "「" + ldRoomTitle(room) + "」" : roomKeyLabel(room.key) + " 房";
  var todo = room.kids.filter(function(k){ return !LD.checks[k.id]; });
  if(!todo.length) return toast(isNS ? "不住宿的孩子都查过了" : "这间房都查过了", "ok");
  var ok = window.confirm("把 " + rl + " 剩下 " + todo.length + " 人（" +
    todo.map(function(k){ return k.name; }).join("、") + "）都记为「" + stName("ok") + "」？");
  if(!ok) return;
  LD.busy = true;
  var now = new Date().toISOString();
  var rows = todo.map(function(m){
    return {
      id: "ck-" + PERIOD.id + "-" + LD.day + "-" + m.id,
      period_id: PERIOD.id, day: LD.day, member_id: m.id, member_name: m.name,
      room_no: m.room_no || "", house: m.house || "", status: "ok", note: null,
      by_id: auth.me.id, by_name: auth.me.name, at_time: now, deleted: false
    };
  });
  try{
    await insertRows("fy_checks", rows);
    rows.forEach(function(r){ LD.checks[r.member_id] = r; });
    LD.syncTxt = "已上报 " + hhmm(now);
    audit("ld.bulk", rl, null,
      { room: ldRoomTitle(room), count: rows.length, status: "ok", day: LD.day, names: rows.map(function(r){ return r.member_name; }) });
    toast(rl + " 全部记为" + stName("ok"), "ok");
  }catch(e){
    rows.forEach(function(r){ pendAdd(r.member_id, "ok", ""); });
    toast("网络不通，先存在手机里，联网后自动补传", "bad");
  }
  LD.busy = false;
  renderLeader();
}

/* ---------- 房间问题（key = 楼阁|房号，同号不同楼阁各报各的） ---------- */
function openIssue(key){
  var p = roomKeyParts(key);
  if(isNoStayRoom(p.no) || isNsRoomKey(key)){ toast("「不住宿」不占房间，不能报房间问题", "bad"); return; }
  var r = roomByKey(key);
  var house = houseNorm(p.house) || houseNorm(r && r.house);
  var ks = rkActive();
  LD.selRoom = { key: key, no: p.no, house: house, kind: ks.length ? ks[0].id : "fix", note: "" };
  renderIssueSheet();
}
function renderIssueSheet(){
  var s = LD.selRoom;
  var box = $("sheet");
  if(!box) return;
  var kinds = rkActive();
  if(!kinds.some(function(k){ return k.id === s.kind; })) s.kind = kinds.length ? kinds[0].id : "";
  box.innerHTML = '<div class="sheetbox">' +
    '<div class="shhead"><div><b>报房间问题 · ' + esc(roomKeyLabel(s.key || s.no)) + "</b></div>" +
    '<button class="lk" id="shClose">关闭</button></div>' +
    '<p class="hint" style="margin:4px 0 0">房间本身的事记在房间上，不记到孩子头上（漏水、停电、空调坏了）。</p>' +
    (kinds.length ? '<div class="sts">' + kinds.map(function(x){
      return '<button data-kind="' + esc(x.id) + '"' + (s.kind === x.id ? ' class="on t-' + esc(x.tone) + '"' : "") + ">" + esc(x.name) + "</button>";
    }).join("") + "</div>" : '<p class="hint" style="margin:8px 0">当前没有可用的问题类型，先让管理员在后台加一个。</p>') +
    '<label class="fld"><span>说清楚哪里坏了</span><input id="issNote" value="' + esc(s.note) + '" placeholder="例如：卫生间淋浴不出热水"></label>' +
    '<div class="mfoot"><button class="btn" id="shCancel">取消</button>' +
    '<button class="btn primary" id="issSave">报上去</button></div>' +
    "</div>";
  box.classList.remove("hidden");
  box.onclick = function(e){ if(e.target === box) closeSheet(); };
  if($("shClose")) $("shClose").onclick = closeSheet;
  if($("shCancel")) $("shCancel").onclick = closeSheet;
  Array.prototype.forEach.call(box.querySelectorAll("[data-kind]"), function(b){
    b.onclick = function(){ s.kind = b.getAttribute("data-kind"); renderIssueSheet(); };
  });
  if($("issSave")) $("issSave").onclick = saveIssue;
}

/* 迭代 87：连续有状况名单弹层——点顶部「连续有状况 X 人」标签弹出。
   与顶部标签同一口径（streakDays(m.id, LD.day, LD.hist) >= 2，含今晚已登记）；
   按连续天数从多到少排，每人列出这条连续链上每一天的 日期 / 状态 / 备注 / 登记人与时间；
   点一行直接打开这个孩子的登记弹层（接着登记今晚）。 */
function openHotSheet(){
  var box = $("sheet");
  if(!box) return;
  var list = [];
  LD.kids.forEach(function(m){
    var sk = streakDays(m.id, LD.day, LD.hist);
    if(sk >= 2) list.push({ m: m, n: sk });
  });
  list.sort(function(a, b){
    return b.n - a.n || String(roomDisplay(a.m.room_no, a.m.house)).localeCompare(String(roomDisplay(b.m.room_no, b.m.house)));
  });
  var rows = list.map(function(x){
    var m = x.m, sk = x.n;
    var dd = LD.day;
    if(!(LD.hist[dd] && LD.hist[dd][m.id])) dd = dShift(dd, -1);
    var days = [];
    for(var i = 0; i < sk; i++){
      var r = LD.hist[dd] && LD.hist[dd][m.id];
      if(r){
        var tc = stToneTag(stTone(r.status));
        days.push('<div class="pvr-day"><em>' + esc(String(dd).slice(5).replace("-", "/")) + "</em>" +
          '<span class="tag' + (tc ? " " + tc : "") + '">' + esc(lstatName(r.status)) + "</span>" +
          '<span class="pvr-note' + (r.note ? "" : " none") + '">' + (r.note ? esc(r.note) : "没写备注") + "</span>" +
          '<span class="pvr-who">' + esc(r.by_name || "—") + (r.at_time ? " " + esc(hhmm(r.at_time)) : "") + "</span></div>");
      }
      dd = dShift(dd, -1);
    }
    return '<div class="pvrow tap" data-pvkid="' + esc(m.id) + '" role="button" tabindex="0">' +
      '<div class="pvr-h"><b>' + esc(m.name) + "</b>" +
        '<span class="pv streak ' + streakLv(sk) + '" title="连续 ' + sk + " 天有状况（到" + (LD.hist[LD.day] && LD.hist[LD.day][m.id] ? "今晚" : "昨晚") + '为止）">连' + sk + "天</span>" +
        '<span class="pvr-room">' + esc(roomDisplay(m.room_no, m.house)) + "</span></div>" +
      '<div class="pvr-days">' + days.join("") + "</div>" +
      "</div>";
  }).join("");
  if(!rows) rows = '<p class="hint" style="margin:8px 0">目前没有连续有状况的孩子。</p>';
  box.innerHTML = '<div class="sheetbox"><div class="shhead"><div><b>连续有状况 · ' + list.length + " 人</b>" +
    '<em class="shsub">截至 ' + esc(String(LD.day).slice(5).replace("-", "/")) + " · 连续 2 天及以上 · 点一行可登记今晚情况</em></div>" +
    '<button class="lk" id="shClose">关闭</button></div>' +
    '<div class="pvlist">' + rows + "</div>" +
    '<p class="hint" style="margin:10px 0 0">这里只列连续 2 天及以上有状况的孩子（按连续天数从多到少排）；' +
      "点一行打开这个孩子，可直接登记今晚状态；不点关闭就行。</p>" +
    '<div class="mfoot"><button class="btn" id="shCancel">关闭</button></div></div>';
  box.classList.remove("hidden");
  box.onclick = function(e){
    if(e.target === box) return closeSheet();
    var t = e.target;
    while(t && t !== box && !(t.getAttribute && t.getAttribute("data-pvkid"))) t = t.parentNode;
    if(t && t !== box){
      var mid = t.getAttribute("data-pvkid");
      if(mid && LD.byId[mid]) openKid(mid);
    }
  };
  if($("shClose")) $("shClose").onclick = closeSheet;
  if($("shCancel")) $("shCancel").onclick = closeSheet;
}

/* 迭代 85：昨晚有状况名单弹层——点顶部「昨晚 X 人有状况」标签弹出。
   列出昨天（LD.prevDay）所有异常孩子：姓名 / 状态 / 连续天数 / 房间 / 备注 / 登记人与时间；
   按房间顺序排；点一行直接打开这个孩子的登记弹层（接着登记今晚）。 */
function openPrevBadSheet(){
  var box = $("sheet");
  if(!box) return;
  var list = [];
  LD.kids.forEach(function(m){ if(isBadCheck(LD.prev[m.id])) list.push(m); });
  list = ldSortKids(list);
  var dayTxt = LD.prevDay ? String(LD.prevDay).slice(5).replace("-", "/") : "昨晚";
  var rows = list.map(function(m){
    var p = LD.prev[m.id];
    /* 迭代 86：连续天数以「昨晚」为基准往前数（不跟着今晚登记变），今晚已登记正常也照样显示「连N天」 */
    var sk = streakDays(m.id, LD.prevDay || LD.day, LD.hist);
    var tc = stToneTag(stTone(p.status));
    return '<div class="pvrow tap" data-pvkid="' + esc(m.id) + '" role="button" tabindex="0">' +
      '<div class="pvr-h"><b>' + esc(m.name) + "</b>" +
        '<span class="tag' + (tc ? " " + tc : "") + '">' + esc(lstatName(p.status)) + "</span>" +
        (sk >= 2 ? '<span class="pv streak ' + streakLv(sk) + '" title="连续 ' + sk + ' 天有状况（到昨晚为止）">连' + sk + "天</span>" : "") +
        '<span class="pvr-room">' + esc(roomDisplay(m.room_no, m.house)) + "</span></div>" +
      '<div class="pvr-n' + (p.note ? "" : " none") + '">' + (p.note ? esc(p.note) : "没写备注") + "</div>" +
      '<div class="pvr-by">' + esc(p.by_name || "—") + " 登记" + (p.at_time ? " · " + esc(hhmm(p.at_time)) : "") + "</div>" +
      "</div>";
  }).join("");
  if(!rows) rows = '<p class="hint" style="margin:8px 0">昨天没有异常记录。</p>';
  box.innerHTML = '<div class="sheetbox"><div class="shhead"><div><b>昨晚有状况 · ' + list.length + " 人</b>" +
    '<em class="shsub">' + esc(dayTxt) + " 晚 · 点一行可登记这个孩子今晚的情况</em></div>" +
    '<button class="lk" id="shClose">关闭</button></div>' +
    '<div class="pvlist">' + rows + "</div>" +
    '<p class="hint" style="margin:10px 0 0">这里只列昨天报过异常的孩子（无状况的不列）。' +
      "点一行打开这个孩子，可直接登记今晚状态；不点关闭就行。</p>" +
    '<div class="mfoot"><button class="btn" id="shCancel">关闭</button></div></div>';
  box.classList.remove("hidden");
  box.onclick = function(e){
    if(e.target === box) return closeSheet();
    var t = e.target;
    while(t && t !== box && !(t.getAttribute && t.getAttribute("data-pvkid"))) t = t.parentNode;
    if(t && t !== box){
      var mid = t.getAttribute("data-pvkid");
      if(mid && LD.byId[mid]) openKid(mid);
    }
  };
  if($("shClose")) $("shClose").onclick = closeSheet;
  if($("shCancel")) $("shCancel").onclick = closeSheet;
}

/* 查看某房间的问题明细：key = 楼阁|房号；scope = today / prev */
function openRoomIssues(roomKeyId, scope){
  var list = scope === "prev" ? (LD.prevIssues[roomKeyId] || []) : (LD.issues[roomKeyId] || []);
  var day = scope === "prev" ? (LD.prevDay || "") : (LD.day || "");
  var box = $("sheet");
  if(!box) return;
  var sub = day ? (String(day).slice(5).replace("-", "/") + " 晚 · " +
    (scope === "prev" ? "昨晚" : "今晚")) : (scope === "prev" ? "昨晚" : "今晚");
  var rows = list.map(function(x){
    var kc = stToneTag(rkTone(x.kind));
    return '<div class="issrow">' +
      '<span class="tag' + (kc ? " " + kc : "") + '">' + esc(rstatName(x.kind)) + "</span>" +
      '<span class="tx">' + esc(x.note || "（没写具体说明）") + "</span>" +
      '<span class="by">' + esc(x.by_name || "—") + " " + esc(hhmm(x.at_time)) + "</span>" +
      "</div>";
  }).join("");
  if(!rows) rows = '<p class="hint" style="margin:8px 0">这一晚没有房间问题记录。</p>';
  box.innerHTML = '<div class="sheetbox">' +
    '<div class="shhead"><div><b>' + esc(roomKeyLabel(roomKeyId)) + " 房 · 房间问题</b>" +
      '<em class="shsub">' + esc(sub) + " · 共 " + list.length + " 条</em></div>" +
    '<button class="lk" id="shClose">关闭</button></div>' +
    '<div class="isslist">' + rows + "</div>" +
    '<p class="hint" style="margin:10px 0 0">房间问题记在房间上，不算到孩子头上。' +
      (scope === "prev" ? "昨晚这条如果已经修好，今晚就不用再报。" : "") + "</p>" +
    '<div class="mfoot"><button class="btn" id="shCancel">关闭</button>' +
    '<button class="btn primary" id="shNew">再报一条</button></div>' +
    "</div>";
  box.classList.remove("hidden");
  box.onclick = function(e){ if(e.target === box) closeSheet(); };
  if($("shClose")) $("shClose").onclick = closeSheet;
  if($("shCancel")) $("shCancel").onclick = closeSheet;
  if($("shNew")) $("shNew").onclick = function(){ openIssue(roomKeyId); };
}

async function saveIssue(){
  var s = LD.selRoom;
  var note = ($("issNote") ? $("issNote").value : "").trim();
  if(!s.kind || !rkById(s.kind) || rkById(s.kind).active === false) return toast("先选一个问题类型", "bad");
  if(!note) return toast("写一句哪里坏了", "bad");
  var btn = $("issSave");
  if(btn){ btn.disabled = true; btn.textContent = "上报中…"; }
  var rNo = String(s.no || "");
  var rHouse = houseNorm(s.house) || "";
  try{
    await TB("fy_room_issues").insert([{
      id: "ri-" + PERIOD.id + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      period_id: PERIOD.id, day: LD.day, room_id: roomIdOf(rHouse, rNo), room_no: rNo,
      house: rHouse,
      kind: s.kind, note: note, by_id: auth.me.id, by_name: auth.me.name,
      at_time: new Date().toISOString(), deleted: false
    }]);
    audit("ld.issue", roomKeyLabel(s.key || rNo) + " 房", null,
      { room: roomKeyLabel(s.key || rNo), kind: s.kind, kindName: rstatName(s.kind), note: note, day: LD.day });
    closeSheet();
    toast("已报给管理员", "ok");
    await ldRefresh(false);
  }catch(e){
    toast("网络不通，稍后再试", "bad");
    if(btn){ btn.disabled = false; btn.textContent = "报上去"; }
  }
}
