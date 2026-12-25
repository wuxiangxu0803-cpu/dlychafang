/* ============================================================
   查房系统 · 报到界面
     · 生活老师端：只看自己名下的房间，点孩子登记「到 / 没到」
     · 后台「报到登记」页：四个数 + 预计到达六档 + 未到清单 +
       按队长 / 按老师 / 按房间三个维度，全部能点开看明细
     · 队长端「报到」tab：只读，看自己房间的孩子到没到
   ============================================================ */

/* ---------- 房间与人员（口径和查房一致：房内众数归口） ----------
   迭代 53：按「楼阁 + 房号」分组（飞龙101 / 银龙101 / 玉龙101 是 3 间房） */
function roomsOfTeacher(name){
  var want = String(name || "").trim(), map = {}, order = [];
  DB.members.forEach(function(m){
    if(String(m.teacher_name || "").trim() !== want) return;
    var k = roomKeyOf(m), p = roomKeyParts(k);
    if(!map[k]){ map[k] = { key: k, no: p.no, house: p.house, floor: 0, kids: [] }; order.push(k); }
    map[k].kids.push(m);
  });
  order.sort(function(a, b){ return cmpRoom(map[a], map[b]); });
  return order.map(function(k){
    var r = map[k];
    r.kids.sort(function(a, b){ return (a.seq || 0) - (b.seq || 0); });
    r.teacher = want;
    r.leader = modeOf(r.kids, "leader_name") || "未挂队长";
    r.label = roomName(r.no, r.house);
    r.s = tally(r.kids);
    return r;
  });
}

/* 迭代 48：不住宿（走读）的孩子不再合并成一个虚拟房间，按生活老师拆开
   （例如 崔智博 / 郝小婷 / 兰雨河 各算各的人数和名单，不再只算到人数最多的那个老师头上）；
   内部键用「不住宿#老师」，显示名「不住宿（老师）」 */
function nsRoomKey(teacher){
  return NOSTAY + "#" + (String(teacher == null ? "" : teacher).trim() || "未分配");
}
function isNsRoomKey(no){ return String(no || "").indexOf(NOSTAY + "#") === 0; }
function roomsAll(){
  var map = {}, order = [];
  DB.members.forEach(function(m){
    var raw = String(m.room_no || "未分房");
    var ns = isNoStay(m) || isNoStayRoom(raw);
    /* 迭代 53：真实房间的键 = 楼阁|房号；不住宿仍按老师拆开 */
    var k = ns ? nsRoomKey(m.teacher_name) : roomKeyOf(m);
    var p = roomKeyParts(k);
    if(!map[k]){ map[k] = { key: k, no: ns ? k : p.no, house: ns ? "" : p.house, kids: [], ns: ns }; order.push(k); }
    map[k].kids.push(m);
  });
  order.sort(function(a, b){
    var na = isNsRoomKey(a), nb = isNsRoomKey(b);
    if(na !== nb) return na ? 1 : -1;
    if(na && nb) return String(a).localeCompare(String(b), "zh");
    return cmpRoom(map[a], map[b]);
  });
  return order.map(function(k){
    var r = map[k];
    r.kids.sort(function(a, b){ return (a.seq || 0) - (b.seq || 0); });
    r.teacher = modeOf(r.kids, "teacher_name") || "未分配";
    r.leader = modeOf(r.kids, "leader_name") || "未挂队长";
    r.label = r.ns ? (NOSTAY + "（" + r.teacher + "）") : roomName(r.no, r.house);
    r.s = tally(r.kids);
    r.left = r.s.pending + r.s.none;
    r.missing = r.kids.filter(function(k){
      var a = DB.arrivals[k.id];
      return !a || a.status !== "arrived";
    });
    r.state = r.s.arrived === r.s.total ? "done" : (r.s.over ? "over" : (r.s.pending ? "pending" : "none"));
    return r;
  });
}

/* 按房间键（楼阁|房号 / 不住宿#老师）取房间 */
function arRoomByKey(key){
  var want = String(key || "").trim(), list = roomsAll();
  for(var i = 0; i < list.length; i++) if(list[i].key === want) return list[i];
  return null;
}
function roomsUnder(key, val){
  var want = String(val == null ? "" : val).trim();
  var k = key === "teacher_name" ? "teacher" : (key === "leader_name" ? "leader" : key);
  return roomsAll().filter(function(r){ return String(r[k] || "").trim() === want; });
}

function allTeachers(){
  var map = {}, order = [];
  roomsAll().forEach(function(r){
    var t = String(r.teacher || "未分配").trim() || "未分配";
    if(!map[t]){ map[t] = { name: t, rooms: [], roomLabels: [], leaders: {}, kids: [] }; order.push(t); }
    map[t].rooms.push(r.no);
    map[t].roomLabels.push(r.ns ? NOSTAY : r.label);
    map[t].leaders[r.leader] = 1;
    map[t].kids = map[t].kids.concat(r.kids);
  });
  var out = order.map(function(t){
    var g = map[t];
    g.leaders = Object.keys(g.leaders).filter(function(x){ return !!x; }).sort(function(a, b){
      return String(a).localeCompare(String(b), "zh");
    });
    g.s = tally(g.kids);
    g.left = g.s.pending + g.s.none;
    return g;
  });
  out.sort(function(a, b){
    if(a.left !== b.left) return b.left - a.left;
    if(a.s.rate !== b.s.rate) return a.s.rate - b.s.rate;
    return a.name.localeCompare(b.name, "zh");
  });
  return out;
}

function allLeaders(){
  var map = {}, order = [];
  roomsAll().forEach(function(r){
    var L = String(r.leader || "未挂队长").trim() || "未挂队长";
    if(!map[L]){ map[L] = { name: L, roomList: [], kids: [] }; order.push(L); }
    map[L].roomList.push(r);
    map[L].kids = map[L].kids.concat(r.kids);
  });
  var out = order.map(function(L){
    var g = map[L];
    g.s = tally(g.kids);
    g.left = g.s.pending + g.s.none;
    g.state = g.s.arrived === g.s.total ? "done" : (g.s.over ? "over" : (g.s.pending ? "pending" : "none"));
    return g;
  });
  out.sort(function(a, b){
    if(a.left !== b.left) return b.left - a.left;
    return a.name.localeCompare(b.name, "zh");
  });
  return out;
}

/* 报到状态统一口径：还差几个人最重要，超时只作附注 */
function leadPill(s){
  if(s.arrived === s.total) return { cls: "ok", txt: "全到齐" };
  var left = s.pending + s.none;
  if(s.over) return { cls: "bad", txt: "还差 " + left + " 人 · 超时 " + s.over };
  if(s.pending) return { cls: "warn", txt: "还差 " + left + " 人" };
  return { cls: "none", txt: "还差 " + left + " 人（未登记）" };
}

function missingList(){
  var out = [];
  DB.members.forEach(function(m){
    var a = DB.arrivals[m.id];
    if(a && a.status === "arrived") return;
    out.push({ m: m, a: a });
  });
  out.sort(function(x, y){
    var ox = x.a && etaOverdue(x.a) ? 0 : 1;
    var oy = y.a && etaOverdue(y.a) ? 0 : 1;
    if(ox !== oy) return ox - oy;
    var tx = x.a && x.a.etaDate ? x.a.etaDate + (x.a.etaTime || "99:99") : "9999";
    var ty = y.a && y.a.etaDate ? y.a.etaDate + (y.a.etaTime || "99:99") : "9999";
    if(tx !== ty) return tx < ty ? -1 : 1;
    return roomNoCmp(x.m.room_no, y.m.room_no);
  });
  return out;
}

/* ============================================================
   生活老师端
   ============================================================ */
var T = { me: null, kids: [], rooms: [], sel: "", pick: "", note: "", etaDate: "", etaTime: "", tab: "arrive", bind: "" };

function teacherBoot(){
  T.me = auth.me;
  var bind = String(auth.me.bind_key || auth.me.name || "").trim();
  T.bind = bind;
  T.kids = DB.members.filter(function(m){ return String(m.teacher_name || "").trim() === bind; });
  T.rooms = roomsOfTeacher(bind);

  if($("tWho")) $("tWho").textContent = auth.me.name;
  if($("tSub")) $("tSub").textContent = "生活老师 · " + PERIOD.label + " · " + T.rooms.length + " 间房 · 报到日 " + dmd(arriveDay());
  if($("tLogout")) $("tLogout").onclick = logout;
  /* 迭代 90：重叠期并存时，顶部显示进行中的期次切换条 */
  if(typeof paintPeriodBar === "function") paintPeriodBar("tPbar");

  T.tab = tTabPick();
  wireTSeg();
  paintTSeg();
  renderTeacher();
  startTPoll();
}

/* 生活老师端六个页签（迭代 46）：房间 / 来程 / 报到 / 返程 / 离营 / 工资（按钮文字见 shell.html #tSeg） */
var T_TAB_KEY = "fy_teacher_tab";
var T_TABS = ["rooms", "pickup", "arrive", "return", "leave", "wage"];
function tTabPick(){
  var t = "";
  try{ t = sessionStorage.getItem(T_TAB_KEY) || ""; }catch(e){}
  return T_TABS.indexOf(t) >= 0 ? t : "arrive";
}
function paintTSeg(){
  var seg = $("tSeg");
  if(seg && seg.children){
    Array.prototype.forEach.call(seg.children, function(b){
      if(b && b.classList) b.classList.toggle("on", b.getAttribute("data-tab") === T.tab);
    });
  }
  var v = $("vTeacher");
  if(v) v.classList.toggle("tq-mode", T.tab !== "arrive");
}
function wireTSeg(){
  var seg = $("tSeg");
  if(!seg || seg.__w) return;
  seg.__w = 1;
  seg.onclick = function(e){
    var t = e.target;
    while(t && t !== seg && !(t.getAttribute && t.getAttribute("data-tab"))) t = t.parentNode;
    if(!t || t === seg) return;
    var k = t.getAttribute("data-tab");
    if(k === T.tab) return;
    if(T.sel && typeof closeTSheet === "function"){ try{ closeTSheet(); }catch(e){} }
    T.tab = k;
    try{ sessionStorage.setItem(T_TAB_KEY, k); }catch(e){}
    paintTSeg();
    renderTeacher();
    window.scrollTo(0, 0);
    if(k === "rooms") tRoomReload();
    else if(k === "pickup" || k === "return" || k === "leave" || k === "wage") tTabReload(k);
  };
}
/* 非「报到」页签：拉最新名单与当前页数据（换房后自动增减；管理员改完也能及时看到） */
function tTabReload(kind){
  return livePull(true).then(function(){ return loadData(); }).then(function(){
    var bind = T.bind || (auth.me ? String(auth.me.bind_key || auth.me.name || "").trim() : "");
    T.bind = bind;
    T.kids = DB.members.filter(function(m){ return String(m.teacher_name || "").trim() === bind; });
    T.rooms = roomsOfTeacher(bind);
    if(kind === "wage") return Promise.all([lvLoadWages(true), lvLoadStaff(true)]);
    if(kind === "pickup") return lvLoadPicks(true);
    if(kind === "rooms") return null;
    return lvLoadDeps(true);
  }).then(function(){
    if(T.tab === kind) renderTeacher();
    return true;
  }).catch(function(){ return false; });
}
/* 房间查询：重新拉名单与字段配置（换房后自动增减、后台改完字段也立刻可见） */
function tRoomReload(){
  return livePull(true).then(function(){ return loadData(); }).then(function(){
    var bind = T.bind || (auth.me ? String(auth.me.bind_key || auth.me.name || "").trim() : "");
    T.bind = bind;
    T.kids = DB.members.filter(function(m){ return String(m.teacher_name || "").trim() === bind; });
    T.rooms = roomsOfTeacher(bind);
    if(T.tab === "rooms") renderTeacher();
    return true;
  }).catch(function(){ return false; });
}
function tRoomRefresh(){
  var btn = $("tRoomRefreshBtn");
  if(btn){ btn.disabled = true; btn.textContent = "刷新中…"; }
  tRoomReload().then(function(ok){
    toast(ok ? "已刷新" : "刷新失败，检查网络后再试", ok ? "ok" : "bad");
  });
}

/* 报到日当天：别人也在登记，90 秒自己对一次，开着弹层时不打扰；
   其他日子（报到前 / 报到日后）不自动拉取，页面打开时读一次就够。
   报到日当天还要受「报到」开关控制：管理员点「开始报道」才拉，点「报道完毕」就停。 */
var tPollTimer = null;
/* 生活老师端刷新间隔：读「开关控制」里的生活老师端设置（秒），默认 90 秒；
   每轮探完开关（顺带拉回最新设置）再按新值排下一轮。 */
function startTPoll(){
  if(tPollTimer) clearTimeout(tPollTimer);
  tPollTimer = null;
  tPollNext();
}
function tPollNext(){
  if(tPollTimer) clearTimeout(tPollTimer);
  tPollTimer = setTimeout(function(){
    tPollTimer = null;
    if(!auth.me || auth.role !== "teacher") return;
    if(document.hidden || T.sel){ tPollNext(); return; }
    if(T.tab !== "arrive"){
      /* 非报到页签（房间查询 / 返程方式 / 离营登记 / 工资查询）：不受报到日与报到开关限制，按生活老师端刷新间隔同步 */
      tTabReload(T.tab).then(function(){ tPollNext(); });
      return;
    }
    if(arrivePhase() !== "day"){ tPollNext(); return; }
    livePull(true, "arrive").then(function(on){
      if(!on){
        if($("tNote")) $("tNote").textContent = "报到未开始或已完毕 · 暂停自动刷新（管理员点「开始报到」后自动恢复）";
        tPollNext();
        return;
      }
      loadArrivals().then(function(){ renderTeacher(); tPollNext(); }).catch(function(){ tPollNext(); });
    }).catch(function(){ tPollNext(); });
  }, refreshSec("rt_teacher") * 1000);
}

function teacherStats(){ return tally(T.kids); }

function paintTStats(){
  var s = teacherStats();
  if($("kArr")) $("kArr").textContent = s.arrived;
  if($("kPend")) $("kPend").textContent = s.pending;
  if($("kNone")) $("kNone").textContent = s.none;
  if($("tCnt")) $("tCnt").textContent = "已到 " + s.arrived + " / " + s.total + (s.over ? " · 超时 " + s.over : "");
  if($("tBar")){
    $("tBar").style.width = s.rate + "%";
    $("tBar").style.background = s.arrived === s.total ? "var(--ok)" : "var(--brand)";
  }
  if($("tSync")){
    var parts = ["共 " + s.total + " 人", "已到 " + s.arrived];
    if(s.arrived) parts.push("已录公安网 " + s.police);
    if(s.pending) parts.push("未到 " + s.pending + (s.over ? "（" + s.over + " 人已超时）" : ""));
    if(s.none) parts.push("没登记 " + s.none);
    $("tSync").textContent = parts.join(" · ");
  }
  if($("tNote")) $("tNote").textContent = ARR.err ? ("报到数据读不出来：" + ARR.err + "，刷新试试")
    : (!swOn("arrive") ? "报到未开始或已完毕 · 暂停自动刷新（管理员点「开始报到」后自动恢复）" : arrivePhaseText());
}

function tBadge(m){
  var a = DB.arrivals[m.id];
  if(!a) return '<span class="tst none">未登记</span>';
  if(a.status === "arrived"){
    var t = hhmm(a.firstAt || a.atTime);
    var upd = a.firstAt && a.atTime && String(a.atTime) !== String(a.firstAt);
    var pol = arrIsPolice(a);
    var tip = (pol ? "已到达并录公安网" : "已到达未录公安网") + " · " +
      (upd ? "最后修改 " + hhmm(a.atTime) : "首次登记 " + t);
    return '<span class="tst ' + (pol ? "arrived" : "nopol") + '" title="' + tip + '">' +
      (pol ? "已录公安网 " : "已到·未录 ") + t + (upd ? " ·改" : "") + "</span>";
  }
  return '<span class="tst pending' + (etaOverdue(a) ? " over" : "") + '">未到</span>';
}

function tKidRow(m){
  var a = DB.arrivals[m.id];
  var cls = "";
  if(a && a.status === "arrived") cls = " done";
  else if(a && a.status === "pending") cls = " late" + (etaOverdue(a) ? " over" : "");
  var eta = "";
  if(a && a.status === "pending" && a.etaDate){
    eta = '<span class="teta">预计 ' + etaText(a) + (etaOverdue(a) ? " · 已超时" : "") + "</span>";
  }else if(a && a.status === "pending"){
    eta = '<span class="teta">还没填预计到达时间</span>';
  }
  return '<div class="tkid' + cls + '" data-kid="' + esc(m.id) + '">' +
    '<div class="k1"><span class="nm">' + esc(m.name) + "</span>" +
      '<span class="cd">' + esc(m.code || "") + (m.gender ? " · " + esc(m.gender) : "") +
      (m.age ? " · " + esc(m.age) + " 岁" : "") + "</span>" + eta + "</div>" +
    tBadge(m) + "</div>";
}

function renderTeacher(){
  var box = $("tBody");
  if(!box) return;
  if(T.tab === "rooms") return renderTeacherRooms();
  if(T.tab === "pickup") return renderTeacherPickup();
  if(T.tab === "return") return renderTeacherReturn();
  if(T.tab === "leave") return renderTeacherLeave();
  if(T.tab === "wage") return renderTeacherWage();
  paintTStats();
  if(!T.kids.length){
    box.innerHTML = '<div class="lpad"><div class="card"><h3>名单里没有你名下的孩子</h3>' +
      '<p class="sub">可能管理员还没把「生活老师」一列写成你的名字，或者这一期名单还没导。找管理员确认一下名字写法。</p></div></div>';
    if($("tSync")) $("tSync").textContent = "共 0 人";
    if($("tNote")) $("tNote").textContent = "";
    return;
  }

  var html = kqBar("teacher");
  T.rooms.forEach(function(r){
    var s = r.s;
    var dot = s.arrived === s.total ? " ok" : (s.pending || s.over ? " warn" : "");
    html += '<div class="troom">' +
      '<div class="trh"><i class="tdot' + dot + '"></i><b>' + esc(r.label) + "</b>" +
        '<span class="tmeta">队长 ' + esc(r.leader || "—") + "</span>" +
        '<span class="tcnt' + (s.arrived === s.total ? " full" : "") + '">' + s.arrived + " / " + s.total + "</span>" +
      "</div>";
    r.kids.forEach(function(m){ html += tKidRow(m); });

    var left = r.kids.filter(function(m){
      var a = DB.arrivals[m.id];
      return !a || a.status !== "arrived";
    });
    if(left.length){
      html += '<button class="tall" data-room="' + esc(r.key) + '">本房还剩 ' + left.length +
        " 人 · 全部标记已到达</button>";
    }else{
      html += '<button class="tall done" data-room="' + esc(r.key) + '">' + esc(r.label) + " 全部到齐</button>";
    }
    html += "</div>";
  });
  html += '<p class="hint" style="text-align:center;margin:16px 12px 0">点孩子可以改状态；' +
    "整房都到了用下面的按钮更快。一期只登记一次，改状态是改这一条。</p>";
  box.innerHTML = html;

  if(!box.__w){
    box.__w = 1;
    box.onclick = function(e){
      var t = e.target;
      while(t && t !== box && !(t.getAttribute && (t.getAttribute("data-kid") || t.getAttribute("data-room")))) t = t.parentNode;
      if(!t || t === box) return;
      var kid = t.getAttribute("data-kid");
      if(kid) return tOpenKid(kid);
      var room = t.getAttribute("data-room");
      if(room) return tMarkRoom(room);
    };
  }
}

/* 房间查询页：只读卡片，按房间分组，字段由后台点选决定 */
function renderTeacherRooms(){
  var box = $("tBody");
  if(!box) return;
  var bind = T.bind || (auth.me ? String(auth.me.bind_key || auth.me.name || "").trim() : "");
  var fields = tqSelected();
  var rooms = tqRoomsOf(bind);
  var total = 0;
  rooms.forEach(function(r){ total += r.kids.length; });
  if($("tSync")) $("tSync").textContent = "共 " + rooms.length + " 间房 · " + total + " 人 · 每 " + refreshSec("rt_teacher") + " 秒自动刷新";
  if($("tNote")) $("tNote").textContent = "只读：只能看，不能修改或删除；换房后名单会自动增减";
  box.innerHTML = '<div class="tqtop"><span class="tqttl">我负责的孩子</span>' +
    '<button class="btn sm" id="tRoomRefreshBtn" onclick="tRoomRefresh()">刷新</button></div>' +
    tqRoomCardsHtml(bind, fields, { extraHint: "换房后自动更新" });
}

/* ---------- 整房一键：也要过「是不是自己名下」 ---------- */
async function tMarkRoom(key){
  var room = null;
  T.rooms.forEach(function(r){ if(String(r.key) === String(key)) room = r; });
  if(!room) return;
  var left = room.kids.filter(function(m){
    var a = DB.arrivals[m.id];
    return !a || a.status !== "arrived";
  });
  if(!left.length) return toast("这间房都到齐了", "ok");
  if(!window.confirm("把 " + room.label + " 剩下 " + left.length + " 人（" +
      left.map(function(m){ return m.name; }).join("、") + "）都标为「已到达未录公安网」？\n（录完公安网后再单独点孩子改成「已到达并录公安网」）")) return;
  var done = 0, fails = [];
  for(var i = 0; i < left.length; i++){
    try{
      await setArrival(left[i].id, { status: "arrived", police: "0", etaDate: "", etaTime: "", note: "" }, auth.me);
      done++;
    }catch(e){ fails.push(left[i].name); }
  }
  renderTeacher();
  if(fails.length) toast("登记了 " + done + " 人，" + fails.length + " 人失败（" + fails.join("、") + "）", "bad");
  else toast(done + " 人已标记到达（未录公安网）", "ok");
}

/* ---------- 单个孩子 ---------- */
function tOpenKid(mid){
  var m = null;
  for(var i = 0; i < T.kids.length; i++) if(T.kids[i].id === mid){ m = T.kids[i]; break; }
  if(!m || !canEditKid(auth.me, m)) return toast("这个孩子不在你名下，改不了", "bad");
  var a = DB.arrivals[mid] || null;
  T.sel = mid;
  T.pick = a ? arrStateKey(a) : "";
  T.note = a ? (a.note || "") : "";
  T.etaDate = a && a.etaDate ? a.etaDate : arriveDay();
  T.etaTime = a && a.etaTime ? a.etaTime : "";
  paintTSheet(m);
}

function paintTSheet(m){
  var sh = $("sheet");
  if(!sh) return;
  var a = DB.arrivals[m.id] || null;
  var curKey = arrStateKey(a);
  var locked = curKey === "arrived_police";
  var showEta = T.pick === "pending";
  var w = arriveWindow();
  var once = "";
  if(a && a.firstAt){
    once = '<p class="hint" style="margin:6px 0 0">首次登记 ' + esc(mt(String(a.firstAt).slice(0, 10), hhmm(a.firstAt))) +
      (a.byName ? " · " + esc(a.byName) : "") +
      (a.atTime && String(a.atTime) !== String(a.firstAt) ? " · 最后修改 " + hhmm(a.atTime) : "") + "</p>";
  }
  function can(k){ return arrCanPick(a, k); }

  sh.innerHTML = '<div class="sheetbox">' +
    '<div class="shhead"><div><b>' + esc(m.name) + "</b>" +
      '<em class="shsub">' + esc(m.code || "") + " · " + esc(roomNameF(m.room_no, m.house)) +
      (m.age ? " · " + esc(m.age) + " 岁" : "") + "</em></div>" +
      '<button class="lk" id="shClose">关闭</button></div>' + once +
    '<div class="stpicks">' +
      '<button class="stpick' + (T.pick === "arrived_police" ? " on ok" : "") + '" data-pick="arrived_police"' + (can("arrived_police") ? "" : " disabled") + '>' +
        "<b>已到达并录公安网</b><small>" + (locked ? "已锁定，不能再改" : "到了，也录了公安网") + "</small></button>" +
      '<button class="stpick' + (T.pick === "arrived_nopolice" ? " on ok" : "") + '" data-pick="arrived_nopolice"' + (can("arrived_nopolice") ? "" : " disabled") + '>' +
        "<b>已到达未录公安网</b><small>到了，还没录公安网</small></button>" +
      '<button class="stpick wide' + (T.pick === "pending" ? " on warn" : "") + '" data-pick="pending"' + (can("pending") ? "" : " disabled") + '>' +
        "<b>未到达</b><small>" + (can("pending") ? "要填预计到达时间" : "已到达，不能改成未到达") + "</small></button>" +
    "</div>" +
    (locked ? '<p class="hint" style="margin:12px 0 0;color:var(--ok)">已到达并录公安网：状态已锁定，不能再改成其他选项。</p>' : "") +
    (curKey === "arrived_nopolice" ? '<p class="hint" style="margin:12px 0 0">已到达未录公安网：只能改成「已到达并录公安网」，不能改成「未到达」。</p>' : "") +
    '<div class="steta' + (showEta ? "" : " hidden") + '" id="tEtaBox">' +
      '<div class="strow">' +
        '<label class="fld"><span>预计到达日期</span><input type="date" id="tEtaDate" min="' + w.min + '" max="' + w.max + '" value="' + esc(T.etaDate) + '"></label>' +
        '<label class="fld"><span>时间</span><input type="time" id="tEtaTime" value="' + esc(T.etaTime) + '"></label>' +
      "</div>" +
      '<div class="stquick" id="tQuick">' +
        '<button data-q="30">+30 分钟</button><button data-q="60">+1 小时</button>' +
        '<button data-q="tonight">今晚 20:00</button><button data-q="tomorrow">明天 12:00</button>' +
      "</div>" +
      '<label class="fld"><span>备注（车次 / 航班 / 家长电话，可不填）</span>' +
        '<input id="tEtaNote" maxlength="40" value="' + esc(T.note) + '" placeholder="例如 G1234 17:20 到站"></label>' +
      '<p class="hint">报到一期只登记一次，就在开营当天。预计到达最多填到次日，过了点还没到后台会标红。</p>' +
    "</div>" +
    '<p class="err" id="tErr"></p>' +
    '<div class="mfoot">' + (locked
      ? '<button class="btn" id="shCancel">关闭</button>'
      : '<button class="btn" id="shCancel">取消</button><button class="btn primary" id="tSave">保存</button>') + "</div>" +
    "</div>";
  sh.classList.remove("hidden");

  if($("shClose")) $("shClose").onclick = closeTSheet;
  if($("shCancel")) $("shCancel").onclick = closeTSheet;
  sh.onclick = function(e){
    var t = e.target;
    while(t && t !== sh && !(t.getAttribute && (t.getAttribute("data-pick") || t.getAttribute("data-q")))) t = t.parentNode;
    if(!t || t === sh) return;
    var pick = t.getAttribute("data-pick");
    if(pick){
      if(!arrCanPick(a, pick)) return;
      T.pick = pick;
      if(pick !== "pending") T.etaTime = "";
      return paintTSheet(m);
    }
    var q = t.getAttribute("data-q");
    if(q) return tQuick(q);
  };
  if($("tSave")) $("tSave").onclick = function(){ tSaveKid(m); };
}

function tQuick(q){
  var d = new Date();
  if(q === "tonight"){
    d.setHours(20, 0, 0, 0);
    if(d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
  }else if(q === "tomorrow"){
    d.setDate(d.getDate() + 1);
    d.setHours(12, 0, 0, 0);
  }else{
    d.setMinutes(d.getMinutes() + Number(q));
  }
  T.etaDate = d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  T.etaTime = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  if($("tEtaDate")) $("tEtaDate").value = T.etaDate;
  if($("tEtaTime")) $("tEtaTime").value = T.etaTime;
  if($("tErr")) $("tErr").textContent = "";
}

function closeTSheet(){
  var sh = $("sheet");
  if(!sh) return;
  sh.classList.add("hidden");
  sh.innerHTML = "";
  T.sel = ""; T.pick = "";
}

async function tSaveKid(m){
  var err = $("tErr");
  if(err) err.textContent = "";
  if(!T.pick){ if(err) err.textContent = "先选一个状态"; return; }

  var date = $("tEtaDate") ? $("tEtaDate").value : T.etaDate;
  var time = $("tEtaTime") ? $("tEtaTime").value : T.etaTime;
  var note = $("tEtaNote") ? $("tEtaNote").value.trim() : T.note;
  var isPending = T.pick === "pending";

  if(isPending){
    if(!date){ if(err) err.textContent = "请填预计到达日期"; return; }
    if(!time){ if(err) err.textContent = "请填预计到达时间（几点到）"; return; }
    if(!etaInWindow(date)){
      if(err) err.textContent = "预计到达最多填到次日（" + dmd(arriveWindow().max) + "）";
      return;
    }
    if(isNaN(new Date(date + "T" + time + ":00").getTime())){
      if(err) err.textContent = "时间格式不对，重新选一下";
      return;
    }
  }

  var status = isPending ? "pending" : "arrived";
  var police = T.pick === "arrived_police" ? "1" : (T.pick === "arrived_nopolice" ? "0" : "");
  var btn = $("tSave");
  if(btn){ btn.disabled = true; btn.textContent = "保存中…"; }
  try{
    await setArrival(m.id, { status: status, police: police, etaDate: date, etaTime: time, note: note }, auth.me);
    closeTSheet();
    renderTeacher();
    toast(isPending ? (m.name + " 记为未到，预计 " + mt(date, time))
      : (m.name + (police === "1" ? " 已到达并录公安网" : " 已到达未录公安网")), isPending ? "" : "ok");
  }catch(e){
    if(err) err.textContent = "保存失败：" + (e.message || "网络异常");
    if(btn){ btn.disabled = false; btn.textContent = "保存"; }
  }
}

/* ============================================================
   后台 · 报到登记
   ============================================================ */
var A = { q: "", filter: "all" };

/* 迭代 54：后台清除报到状态需要「清除登记状态」权限（status.clear） */
function arCanClear(){ return can("status.clear"); }

function viewArrivals(){
  if(!DB.ready) return '<div class="empty"><b>正在读取名单</b>稍等一下</div>';
  if(!DB.members.length){
    return '<div class="hd"><div><h2>报到登记</h2><p>' + esc(PERIOD.label) + " · 还没有名单</p></div></div>" +
      '<div class="card"><h3>先把名单导进来</h3><p class="sub">名单导进来之后，报到页才会出现房间和生活老师。</p>' +
      '<button class="btn primary" style="width:auto;margin:0" onclick="goTab(\'import\')">去导入名单</button></div>';
  }

  var html = '<div class="hd"><div style="flex:1 1 300px;min-width:0"><h2>报到登记</h2><p id="arSub">' + esc(PERIOD.label) + " · 报到日 " +
      esc(dmd(arriveDay())) + " · " + DB.members.length + " 人 / " + roomCount() + " 间房" + nsSummary() + "</p></div>" +
    '<div class="bar"><span class="hint" id="arNote" style="margin:0"></span>' +
      '<button class="btn sm" id="arReload">刷新</button>' +
      '<button class="btn primary lvbtn" id="arExport">导出 Excel</button></div></div>' +
    kqBar("admin");

  /* 迭代 48：上方统计只分三类 —— 已到达并录公安网 / 已到达未录公安网 / 未到（未到 = 未到达 + 还没登记） */
  html += '<div class="agrid three" id="aGrid">' +
    '<div class="acard2 ok" data-stat="arrived_police" title="点开看已到达并录公安网的是谁"><b id="sPol">0</b><span>已到达并录公安网</span></div>' +
    '<div class="acard2 b" data-stat="arrived_nopolice" title="点开看已到达还没录公安网的是谁"><b id="sNoPol">0</b><span>已到达未录公安网</span></div>' +
    '<div class="acard2 warn" data-stat="notarrived" title="点开看还没到的是谁"><b id="sNot">0</b><span>未到</span></div>' +
    "</div>";

  html += '<div class="panel">' +
    '<div class="ph"><h3>还没到的 · 预计几点到</h3><span class="sub" id="pEtaSub"></span>' +
      '<div class="sp"></div><span class="sub">点任一格看明细</span></div>' +
    '<div class="etabar" id="pEtaBar"></div>' +
    '<div class="etagrid" id="pEtaGrid"></div></div>';

  html += '<div class="panel">' +
    '<div class="ph"><h3>还没到的孩子</h3><span class="sub" id="pMissSub"></span>' +
      '<div class="sp"></div><input class="searchq" id="aQ" placeholder="搜姓名 / 房号 / 老师 / 队长"></div>' +
    '<div id="pMiss"></div></div>';

  html += '<div class="panel">' +
    '<div class="ph"><h3>按队长看</h3><span class="sub" id="pLeadSub"></span>' +
      '<span class="sub">点一行看详情</span></div>' +
    '<div id="pLead"></div></div>';

  html += '<div class="panel">' +
    '<div class="ph"><h3>按老师看（打电话催用）</h3><span class="sub" id="pTeachSub"></span>' +
      '<span class="sub">点老师看房间</span></div>' +
    '<div id="pTeach"></div></div>';

  html += '<div class="panel">' +
    '<div class="ph"><h3>按房间看</h3><span class="sub">点房间看孩子</span>' +
      '<div class="sp"></div><div class="chiplist" id="aFilter">' +
        '<button class="chip on" data-f="all">全部</button>' +
        '<button class="chip" data-f="pending">有未到</button>' +
        '<button class="chip" data-f="done">全到齐</button></div></div>' +
    '<div id="pRooms"></div></div>';

  html += '<p class="hint" style="text-align:center">报到只在开营当天登记一次，一期每人一条记录；' +
    "这里看到的都是最新状态。登记人是生活老师，队长只读。</p>";

  html += '<div id="adetail" class="hidden"></div>';
  return html;
}

/* 迭代 71：报到登记导出 Excel（全量营员，和页面同排序：生活老师 → 楼阁房号 → 序号） */
function expArrivals(){
  var kids = (typeof lvSortedKids === "function") ? lvSortedKids() : DB.members.slice();
  var head = ["队长", "生活老师", "营员姓名", "房号", "报到状态", "预计到达日期", "预计到达时间", "备注", "登记人", "登记时间"];
  var rows = kids.map(function(m){
    var a = DB.arrivals[m.id] || null;
    var pending = !!(a && a.status === "pending");
    return [
      m.leader_name || "", m.teacher_name || "", m.name, roomDisplay(m.room_no, m.house),
      arrStateName(a),
      pending && a.etaDate ? a.etaDate : "",
      pending && a.etaTime ? a.etaTime : "",
      a && a.note ? a.note : "",
      a && a.byName ? a.byName : "",
      a ? expDT(a.atTime || a.firstAt) : ""
    ];
  });
  return expQuickXlsx("报到登记", "报到登记", [head].concat(rows), [10, 10, 10, 12, 16, 13, 13, 24, 10, 17]);
}

function roomCount(){
  /* 迭代 53：按「楼阁|房号」去重——同房号不同楼阁是不同房间 */
  var s = {};
  DB.members.forEach(function(m){
    var no = String(m.room_no || "");
    if(isNoStay(m) || isNoStayRoom(no)) return;   /* 不住宿不是真房间，不算进「几间房」 */
    s[roomKeyOf(m)] = 1;
  });
  return Object.keys(s).length;
}
/* 不住宿的孩子按生活老师拆开算：标题里写清楚 N 人 / M 位老师，不再笼统叫「走读 / 不住宿」 */
function nsSummary(){
  var kids = DB.members.filter(isNoStay);
  if(!kids.length) return "";
  var ts = {};
  kids.forEach(function(m){ ts[String(m.teacher_name || "未分配").trim() || "未分配"] = 1; });
  return " · 不住宿 " + kids.length + " 人（" + Object.keys(ts).length + " 位生活老师，分开统计）";
}

function paintArrivals(){
  var all = tally(DB.members);
  if($("sPol")) $("sPol").textContent = all.police;
  if($("sNoPol")) $("sNoPol").textContent = all.nopolice;
  if($("sNot")) $("sNot").textContent = all.pending + all.none;
  if($("arNote")) $("arNote").textContent = ARR.err ? ("报到数据读不出来：" + ARR.err) : arrivePhaseText();

  paintEta();
  paintMissing();
  paintLeaders();
  paintTeachers();
  paintRooms();
}

/* ---------- 预计到达六档 ---------- */
function etaGroups(){
  var map = {};
  ETA_BUCKETS.forEach(function(b){ map[b.k] = { k: b.k, t: b.t, hint: b.hint, list: [] }; });
  DB.members.forEach(function(m){
    var a = DB.arrivals[m.id] || null;
    if(a && a.status === "arrived") return;
    map[etaBucket(a)].list.push({ m: m, a: a });
  });
  return ETA_BUCKETS.map(function(b){
    var g = map[b.k];
    g.over = g.list.filter(function(x){ return x.a && etaOverdue(x.a); }).length;
    g.sorted = g.list.slice().sort(function(x, y){
      var tx = x.a && x.a.etaDate ? x.a.etaDate + (x.a.etaTime || "99:99") : "9999";
      var ty = y.a && y.a.etaDate ? y.a.etaDate + (y.a.etaTime || "99:99") : "9999";
      if(tx !== ty) return tx < ty ? -1 : 1;
      return roomNoCmp(x.m.room_no, y.m.room_no);
    });
    return g;
  });
}
function bucketByKey(k){
  var list = etaGroups();
  for(var i = 0; i < list.length; i++) if(list[i].k === k) return list[i];
  return null;
}

function paintEta(){
  var box = $("pEtaGrid");
  if(!box) return;
  var list = etaGroups();
  var total = list.reduce(function(n, g){ return n + g.list.length; }, 0);
  var all = tally(DB.members);

  if($("pEtaSub")){
    $("pEtaSub").textContent = "还没到 " + total + " 人（未到 " + all.pending + " + 未登记 " + all.none + "）· 按预计到达时间分";
  }
  var bar = $("pEtaBar");
  if(!total){
    if(bar) bar.innerHTML = "";
    box.innerHTML = '<div class="empty">全员到齐，没有待到的孩子</div>';
    return;
  }
  if(bar){
    bar.innerHTML = list.map(function(g){
      if(!g.list.length) return "";
      var pct = g.list.length / total * 100;
      return '<i class="b-' + g.k + '" style="width:' + pct.toFixed(2) + '%" title="' +
        esc(g.t + " " + g.list.length + " 人") + '"></i>';
    }).join("");
  }
  box.innerHTML = list.map(function(g){
    var n = g.list.length;
    var extra = [];
    if(g.hint) extra.push(g.hint);
    if(g.over) extra.push("超时 " + g.over);
    if(!extra.length) extra.push("点开看明细");
    return '<div class="etatile b-' + g.k + (n ? "" : " zero") + '" data-eta="' + g.k + '"' +
      ' title="' + esc(g.t + "：" + n + " 人，点开看都是谁") + '">' +
      '<span class="etn"><b>' + n + "</b> 人</span>" +
      '<span class="ett"><i class="etd b-' + g.k + '"></i>' + esc(g.t) + "</span>" +
      '<span class="etx">' + esc(extra.join(" · ")) + "</span></div>";
  }).join("");
}

/* ---------- 按队长 ---------- */
function paintLeaders(){
  var box = $("pLead");
  if(!box) return;
  var list = allLeaders();
  var notDone = list.filter(function(g){ return g.left > 0; }).length;
  var roomTotal = list.reduce(function(n, g){ return n + g.roomList.filter(function(r){ return !r.ns; }).length; }, 0);

  if($("pLeadSub")){
    $("pLeadSub").textContent = list.length + " 位队长 / " + roomTotal + " 间房" +
      (notDone ? " · " + notDone + " 位还没交齐，从上往下看" : " · 全部交齐");
  }
  if(!list.length){ box.innerHTML = '<div class="empty">名单里没有队长</div>'; return; }

  var html = '<div class="tblwrap" style="border:0"><table><thead><tr><th>队长 / 房间</th><th>生活老师</th>' +
    "<th>人数</th><th>已到</th><th>状态</th><th>还差谁</th></tr></thead><tbody>";
  list.forEach(function(g){
    var pct = g.s.total ? Math.round(g.s.arrived / g.s.total * 100) : 0;
    var gp = leadPill(g.s);
    var gRooms = g.roomList.map(function(r){ return r.label; }).join("、");

    html += '<tr class="grp" data-lead="' + esc(g.name) + '"><td colspan="3">' +
      '<span class="gname">' + esc(g.name) + "</span>" +
      '<span class="lmeta">' + gRoomMeta(g.roomList) + " · " + esc(gRooms) + "</span></td>" +
      '<td class="num">' + g.s.arrived + " / " + g.s.total + "</td>" +
      '<td><span class="pill ' + gp.cls + '">' + gp.txt + "</span></td>" +
      '<td><span class="mini' + (pct === 100 ? " full" : "") + '"><i style="width:' + pct + '%"></i></span>' +
      '<span style="font-size:11.5px;color:var(--sub)">' + pct + "%</span></td></tr>";

    g.roomList.forEach(function(r){
      var rp = leadPill(r.s);
      var names = r.missing.slice(0, 3).map(function(k){ return k.name; }).join("、");
      if(r.missing.length > 3) names += " 等 " + r.missing.length + " 人";
      html += '<tr class="rrow" data-room="' + esc(r.key) + '"><td>' + esc(r.label) + "</td>" +
        "<td>" + esc(r.teacher || "—") + "</td>" +
        '<td class="num">' + r.s.total + "</td>" +
        '<td class="num"' + (r.s.arrived === r.s.total ? ' style="color:var(--ok)"' : "") + ">" +
          r.s.arrived + " / " + r.s.total + "</td>" +
        '<td><span class="pill ' + rp.cls + '">' + rp.txt + "</span></td>" +
        '<td style="color:' + (r.missing.length ? "var(--sub)" : "var(--faint)") + '">' +
          (r.missing.length ? esc(names) : "—") + "</td></tr>";
    });
  });
  box.innerHTML = html + "</tbody></table></div>";
}

/* 队长名下房间数：真房间按「间房」数，不住宿按「组」数（每组对应一位生活老师） */
function gRoomMeta(roomList){
  var realN = 0, nsN = 0;
  (roomList || []).forEach(function(r){ if(r.ns) nsN++; else realN++; });
  return (realN ? realN + " 间房" : "") + (nsN ? (realN ? " + " : "") + nsN + " 组不住宿" : "") || "0 间房";
}

/* ---------- 按老师 ---------- */
function paintTeachers(){
  var box = $("pTeach");
  if(!box) return;
  var list = allTeachers();
  var left = list.filter(function(t){ return t.left > 0; }).length;
  if($("pTeachSub")){
    $("pTeachSub").textContent = left ? left + " 位老师还有孩子没登记 / 没到，从上往下打" : "全部老师都交齐了";
  }
  var html = '<div class="tblwrap" style="border:0"><table><thead><tr><th>生活老师</th><th>负责房间</th>' +
    "<th>队长</th><th>人数</th><th>已到</th><th>未到</th><th>未登记</th><th>进度</th></tr></thead><tbody>";
  list.forEach(function(t){
    var s = t.s;
    var pct = s.total ? Math.round(s.arrived / s.total * 100) : 0;
    var nameCell = "<b>" + esc(t.name) + "</b>" +
      (t.left ? '<div style="font-size:11px;color:var(--warn)">还差 ' + t.left + " 人</div>"
              : '<div style="font-size:11px;color:var(--ok)">已交齐</div>');
    html += '<tr data-teach="' + esc(t.name) + '"><td>' + nameCell + "</td>" +
      '<td style="color:var(--sub)">' + esc(t.roomLabels.join("、")) + "</td>" +
      '<td style="color:var(--sub)">' + esc(t.leaders.join("、") || "—") + "</td>" +
      '<td class="num">' + s.total + "</td>" +
      '<td class="num" style="color:var(--ok)">' + s.arrived + "</td>" +
      '<td class="num"' + (s.pending ? ' style="color:var(--warn)"' : "") + ">" + s.pending + "</td>" +
      '<td class="num"' + (s.none ? ' style="color:var(--faint)"' : "") + ">" + s.none + "</td>" +
      '<td><span class="mini' + (pct === 100 ? " full" : "") + '"><i style="width:' + pct + '%"></i></span>' +
      '<span style="font-size:11.5px;color:var(--sub)">' + pct + "%</span></td></tr>";
  });
  box.innerHTML = html + "</tbody></table></div>";
}

/* ---------- 未到清单 ---------- */
function paintMissing(){
  var box = $("pMiss");
  if(!box) return;
  var list = missingList();
  var q = A.q.trim();
  if(q){
    list = list.filter(function(x){
      return (x.m.name + " " + roomName(x.m.room_no, x.m.house) + " " + (x.m.teacher_name || "") + " " +
        (x.m.leader_name || "") + " " + (x.m.code || "") + " " +
        (x.a && x.a.note ? x.a.note : "")).indexOf(q) >= 0;
    });
  }
  if($("pMissSub")) $("pMissSub").textContent = list.length ? "共 " + list.length + " 人" : "";

  if(!list.length){
    box.innerHTML = '<div class="empty">' + (q ? "没搜到" : "全员到齐，可以开营了") + "</div>";
    return;
  }
  var canClr = arCanClear();
  var html = '<div class="tblwrap" style="border:0"><table><thead><tr><th>孩子</th><th>房间</th>' +
    "<th>生活老师</th><th>队长</th><th>状态</th><th>备注</th>" + (canClr ? "<th>操作</th>" : "") + "</tr></thead><tbody>";
  list.forEach(function(x){
    var a = x.a, pill, sub = "";
    if(!a){
      pill = '<span class="pill none">未登记</span>';
    }else if(etaOverdue(a)){
      pill = '<span class="pill bad">超时未到</span>';
      sub = '<div style="font-size:11px;color:var(--danger)">预计 ' + etaText(a) + "</div>";
    }else{
      pill = '<span class="pill warn">未到</span>';
      sub = a.etaDate ? '<div style="font-size:11px;color:var(--warn)">预计 ' + etaText(a) + "</div>" : "";
    }
    html += '<tr data-room="' + esc(roomKeyOf(x.m)) + '" style="cursor:pointer"><td><b>' + esc(x.m.name) + "</b>" +
      '<div style="font-size:11px;color:var(--faint)">' + esc(x.m.code || "") + "</div></td>" +
      "<td>" + esc(roomName(x.m.room_no, x.m.house)) + "</td>" +
      "<td>" + esc(x.m.teacher_name || "—") + "</td>" +
      '<td style="color:var(--sub)">' + esc(x.m.leader_name || "—") + "</td>" +
      "<td>" + pill + sub + "</td>" +
      '<td style="color:var(--sub)">' + esc(a && a.note ? a.note : "—") +
      (a && a.byName ? '<div style="font-size:11px;color:var(--faint)">' + esc(a.byName) + " 登记 · " +
        relText(a.firstAt || a.atTime) +
        (a.firstAt && a.atTime && String(a.atTime) !== String(a.firstAt) ? " · 改于 " + relText(a.atTime) : "") +
        "</div>" : "") +
      "</td>" +
      (canClr ? "<td>" + (a ? '<button type="button" class="ldclr" data-arclr="' + esc(x.m.id) + '">清除</button>' : "—") + "</td>" : "") +
      "</tr>";
  });
  box.innerHTML = html + "</tbody></table></div>";
}

/* ---------- 按房间 ---------- */
function paintRooms(){
  var box = $("pRooms");
  if(!box) return;
  var rows = roomsAll();
  if(A.filter === "pending") rows = rows.filter(function(r){ return r.s.arrived < r.s.total; });
  if(A.filter === "done") rows = rows.filter(function(r){ return r.s.arrived === r.s.total; });
  if(!rows.length){ box.innerHTML = '<div class="empty">没有符合条件的房间</div>'; return; }

  var html = '<div class="tblwrap" style="border:0"><table><thead><tr><th>房间</th><th>生活老师</th><th>队长</th>' +
    "<th>人数</th><th>已到</th><th>未到</th><th>未登记</th><th>进度</th></tr></thead><tbody>";
  rows.forEach(function(r){
    var s = r.s;
    var pct = s.total ? Math.round(s.arrived / s.total * 100) : 0;
    html += '<tr data-room="' + esc(r.key) + '"><td><b>' + esc(r.label) + "</b></td>" +
      "<td>" + esc(r.teacher || "—") + "</td>" +
      '<td style="color:var(--sub)">' + esc(r.leader || "—") + "</td>" +
      '<td class="num">' + s.total + "</td>" +
      '<td class="num" style="color:var(--ok)">' + s.arrived + "</td>" +
      '<td class="num"' + (s.pending ? ' style="color:var(--warn)"' : "") + ">" + s.pending + "</td>" +
      '<td class="num"' + (s.none ? ' style="color:var(--faint)"' : "") + ">" + s.none + "</td>" +
      '<td><span class="mini' + (pct === 100 ? " full" : "") + '"><i style="width:' + pct + '%"></i></span>' +
      '<span style="font-size:11.5px;color:var(--sub)">' + pct + "%</span></td></tr>";
  });
  box.innerHTML = html + "</tbody></table></div>";
}

/* ============================================================
   下钻明细：房间 / 老师 / 队长 / 预计档 / 顶部四个数
   ============================================================ */
var AD = { hist: [] };

function adPill(m){
  var a = DB.arrivals[m.id];
  if(!a) return '<span class="pill none">未登记</span>';
  if(a.status === "arrived"){
    if(arrIsPolice(a)) return '<span class="pill ok">已录公安网 ' + hhmm(a.firstAt || a.atTime) + "</span>";
    return '<span class="pill b">已到·未录公安网</span>';
  }
  if(etaOverdue(a)) return '<span class="pill bad">超时未到</span>';
  return '<span class="pill warn">未到</span>';
}

function adKidLine(m){
  var a = DB.arrivals[m.id];
  var bits = [];
  if(a){
    if(a.status === "pending" && a.etaDate) bits.push("预计 " + etaText(a));
    if(a.note) bits.push(a.note);
    if(a.byName) bits.push(a.byName + " 登记" + (relText(a.firstAt || a.atTime) ? " · " + relText(a.firstAt || a.atTime) : ""));
  }
  return '<div class="ardk">' +
    '<div class="ardk1"><b>' + esc(m.name) + "</b><span>" + esc(m.code || "") +
      (m.gender ? " · " + esc(m.gender) : "") + (m.age ? " · " + esc(m.age) + " 岁" : "") + "</span></div>" +
    adPill(m) +
    (arCanClear() && DB.arrivals[m.id] ? '<button type="button" class="ldclr" data-arclr="' + esc(m.id) + '">清除</button>' : "") +
    (bits.length ? '<div class="ardk3">' + esc(bits.join(" · ")) + "</div>" : "") +
    "</div>";
}

function adKidWide(m){
  var a = DB.arrivals[m.id] || null;
  var meta = roomName(m.room_no, m.house);
  if(m.teacher_name) meta += " · " + m.teacher_name;
  if(m.leader_name) meta += " · 队长 " + m.leader_name;

  var bits = [];
  if(a && a.status === "arrived"){
    if(!arrIsPolice(a)) bits.push("还没录公安网");
    if(a.note) bits.push(a.note);
  }else if(a){
    if(a.etaDate) bits.push("预计 " + etaText(a));
    if(etaOverdue(a)) bits.push(lateText(a));
    if(a.note) bits.push(a.note);
  }
  if(a && a.byName) bits.push(a.byName + " 登记 · " + relText(a.firstAt || a.atTime));

  return '<div class="ardk dkc" data-room="' + esc(roomKeyOf(m)) + '" title="点一行看这间房">' +
    '<div class="ardk1"><b>' + esc(m.name) + "</b><span>" + esc(m.code || "") +
      (m.gender ? " · " + esc(m.gender) : "") + (m.age ? " · " + esc(m.age) + " 岁" : "") + "</span></div>" +
    adPill(m) +
    (arCanClear() && a ? '<button type="button" class="ldclr" data-arclr="' + esc(m.id) + '">清除</button>' : "") +
    '<div class="ardk3">' + esc(meta) + "</div>" +
    (bits.length ? '<div class="ardk3">' + esc(bits.join(" · ")) + "</div>" : "") +
    "</div>";
}

function adStatHtml(s){
  return '<div class="astat three">' +
    '<div class="ac ok"><b>' + s.police + "</b><i>已到达并录公安网</i></div>" +
    '<div class="ac b"><b>' + s.nopolice + "</b><i>已到达未录公安网</i></div>" +
    '<div class="ac warn"><b>' + (s.pending + s.none) + "</b><i>未到</i></div>" +
    "</div>";
}

function adListHtml(list, note){
  var head = note ? '<p class="ameta">' + esc(note) + "</p>" : "";
  if(!list.length) return head + '<div class="empty">这一类现在是 0 人</div>';
  return head + '<div class="ardks">' + list.map(function(x){ return adKidWide(x.m); }).join("") + "</div>";
}

function adEtaHtml(g){
  var note = "共 " + g.list.length + " 人" +
    (g.over === g.list.length && g.list.length ? "，都已经过了预计时间还没到" :
      (g.over ? "，其中 " + g.over + " 人已过预计时间还没到" : "")) +
    " · 点一行可以进到这间房";
  return adListHtml(g.sorted, note);
}

function adStatKids(which){
  var out = [];
  DB.members.forEach(function(m){
    var a = DB.arrivals[m.id] || null;
    if(which === "arrived"){ if(a && a.status === "arrived") out.push({ m: m, a: a }); }
    else if(which === "pending"){ if(a && a.status === "pending") out.push({ m: m, a: a }); }
    else if(which === "over"){ if(a && etaOverdue(a)) out.push({ m: m, a: a }); }
    else if(which === "none"){ if(!a) out.push({ m: m, a: a }); }
    else if(which === "arrived_police"){ if(a && a.status === "arrived" && arrIsPolice(a)) out.push({ m: m, a: a }); }
    else if(which === "arrived_nopolice"){ if(a && a.status === "arrived" && !arrIsPolice(a)) out.push({ m: m, a: a }); }
    else if(which === "notarrived"){ if(!a || a.status !== "arrived") out.push({ m: m, a: a }); }
  });
  out.sort(function(x, y){
    var tx = x.a && x.a.etaDate ? x.a.etaDate + (x.a.etaTime || "99:99") : "9999";
    var ty = y.a && y.a.etaDate ? y.a.etaDate + (y.a.etaTime || "99:99") : "9999";
    if(tx !== ty) return tx < ty ? -1 : 1;
    return roomNoCmp(x.m.room_no, y.m.room_no) || (x.m.seq || 0) - (y.m.seq || 0);
  });
  return out;
}

function adRateHtml(){
  var all = tally(DB.members);
  var rows = roomsAll().slice().sort(function(a, b){
    if(a.s.rate !== b.s.rate) return a.s.rate - b.s.rate;
    if(a.ns !== b.ns) return a.ns ? 1 : -1;
    return cmpRoom(a, b);
  });
  var html = adStatHtml(all) +
    '<p class="ameta">' + all.arrived + " / " + all.total + " 已到 · 报到率 " + all.rate +
      "% · 按房间从低到高排，点一行看这间房的孩子</p>";
  html += '<table><thead><tr><th>房间</th><th>生活老师</th><th>已到</th><th>进度</th></tr></thead><tbody>';
  rows.forEach(function(r){
    var pct = r.s.rate;
    html += '<tr data-room="' + esc(r.key) + '"><td><b>' + esc(r.label) + "</b></td>" +
      "<td>" + esc(r.teacher || "—") + "</td>" +
      '<td class="num">' + r.s.arrived + " / " + r.s.total + "</td>" +
      '<td><span class="mini' + (pct === 100 ? " full" : "") + '"><i style="width:' + pct + '%"></i></span>' +
      '<span style="font-size:11.5px;color:var(--sub)">' + pct + "%</span></td></tr>";
  });
  return html + "</tbody></table>";
}

var STAT_META = {
  arrived: { t: "已到达", s: "这些人已经到了（含已录公安网与未录公安网），时间是首次登记的钟点" },
  arrived_police: { t: "已到达并录公安网", s: "已经到达并且已经录入公安网的孩子（状态已锁定，不能再改）" },
  arrived_nopolice: { t: "已到达未录公安网", s: "已经到达但还没录公安网的孩子（之后还可以改成「已到达并录公安网」）" },
  notarrived: { t: "未到", s: "还没到达的孩子：已登记预计时间还没到的 + 生活老师还没登记的" },
  pending: { t: "未到达", s: "已登记预计到达时间、还没到的人（含超时的）" },
  over:    { t: "过了预计时间还没到", s: "按自己填的预计时间算，过了点还没点「已到」" },
  none:    { t: "还没人登记", s: "老师还没给这些孩子登记到达情况" },
  rate:    { t: "报到率", s: "已到的人 ÷ 本期全部人" }
};

function adRoomHtml(no){
  var r = arRoomByKey(no);
  if(!r) return '<div class="empty">没找到 ' + esc(isNsRoomKey(no) ? NOSTAY : roomLabel(no)) + "</div>";
  var cnt = {};
  r.kids.forEach(function(m){
    var L = String(m.leader_name || "").trim();
    if(L) cnt[L] = (cnt[L] || 0) + 1;
  });
  var mode = modeOf(r.kids, "leader_name") || "未挂队长";
  var others = Object.keys(cnt).filter(function(x){ return x !== mode; }).map(function(x){
    return x + " " + cnt[x] + " 人";
  });
  return adStatHtml(r.s) +
    '<p class="ameta">生活老师 ' + esc(r.teacher || "—") +
      " · 队长 " + esc(mode) + (others.length ? "（另挂 " + esc(others.join("、")) + "）" : "") +
      " · 共 " + r.s.total + " 人 · 点孩子能看这间房" + "</p>" +
    '<div class="ardks">' + r.kids.map(adKidLine).join("") + "</div>";
}

function adGroupHtml(kind, name){
  var key = kind === "teacher" ? "teacher_name" : "leader_name";
  var rooms = roomsUnder(key, name);
  if(!rooms.length) return '<div class="empty">名单里没有挂在这个名字下的孩子</div>';
  var all = [];
  rooms.forEach(function(r){ all = all.concat(r.kids); });
  var s = tally(all);
  var metaRooms = gRoomMeta(rooms);

  var html = adStatHtml(s) +
    '<p class="ameta">' + metaRooms + " · " + s.total + " 人 · 已到 " + s.arrived +
      " · 还差 " + (s.pending + s.none) + " 人" +
      (kind === "teacher" ? " · 队长 " + esc(rooms.map(function(r){ return r.leader; })
        .filter(function(v, i, a){ return a.indexOf(v) === i; }).join("、") || "—") : "") +
    "</p>";

  rooms.forEach(function(r){
    var rp = leadPill(r.s);
    /* 生活老师自己的明细里，「不住宿（我自己）」就直接写「不住宿」；队长 / 房间明细里带上老师名区分 */
    var rlbl = (r.ns && kind === "teacher") ? NOSTAY : r.label;
    html += '<div class="aroom">' +
      '<div class="arh" data-room="' + esc(r.key) + '"><b>' + esc(rlbl) + "</b>" +
        (kind === "leader" && !r.ns ? '<span class="lmeta">生活老师 ' + esc(r.teacher || "—") + "</span>" : "") +
        '<span class="sp"></span>' +
        '<span class="pill ' + rp.cls + '">' + rp.txt + "</span>" +
        '<span class="acnt">' + r.s.arrived + " / " + r.s.total + "</span></div>" +
      r.kids.map(adKidLine).join("") +
    "</div>";
  });
  return html;
}

function paintADetail(){
  var n = $("adetail");
  if(!n) return;
  var top = AD.hist[AD.hist.length - 1];
  if(!top){ n.className = "hidden"; n.innerHTML = ""; return; }

  var title = "", sub = "", body = "";
  if(top.kind === "room"){
    var r = arRoomByKey(top.no);
    title = r ? (r.ns ? r.label : roomNameF(r.no, r.house)) : roomKeyLabel(top.no);
    sub = r ? r.kids.length + " 人" : "";
    body = adRoomHtml(top.no);
  }else if(top.kind === "teacher"){
    title = top.name; sub = "生活老师 · 负责的房间和每间房的情况";
    body = adGroupHtml("teacher", top.name);
  }else if(top.kind === "leader"){
    title = top.name; sub = "队长 · 负责的房间和每间房的情况";
    body = adGroupHtml("leader", top.name);
  }else if(top.kind === "eta"){
    var g = bucketByKey(top.key);
    title = g ? (g.k === "noeta" ? "没填预计到达时间" : "预计 " + g.t + " 到") : "预计到达";
    if(g){
      var parts = [g.list.length + " 人 · 只算还没到的"];
      if(g.k === "next") parts.push("次日 " + esc(dmd(arriveWindow().max)));
      else if(g.k !== "noeta") parts.push("报到日 " + esc(dmd(arriveDay())));
      sub = parts.join(" · ");
    }
    body = g ? adEtaHtml(g) : "";
  }else if(top.kind === "stat"){
    var meta = STAT_META[top.which] || { t: "明细", s: "" };
    title = meta.t; sub = meta.s;
    if(top.which === "rate"){
      body = adRateHtml();
    }else{
      var list = adStatKids(top.which);
      var note = "共 " + list.length + " 人 · 点一行可以进到这间房";
      if(top.which === "arrived"){
        var pn = list.filter(function(x){ return arrIsPolice(x.a); }).length;
        note = "共 " + list.length + " 人 · 已录公安网 " + pn + " · 未录公安网 " + (list.length - pn) + " · 点一行可以进到这间房";
      }
      if(top.which === "notarrived"){
        var nn = list.filter(function(x){ return !x.a; }).length;
        note = "共 " + list.length + " 人 · 未登记 " + nn + " · 已登记未到 " + (list.length - nn) + " · 点一行可以进到这间房";
      }
      body = adListHtml(list, note);
    }
  }

  var back = AD.hist.length > 1 ? '<button class="lk" data-back="1">‹ 返回</button>' : "";
  n.className = "";
  n.innerHTML = '<div class="amask" data-close="1"></div>' +
    '<div class="abox"><div class="abh">' + back +
      '<div class="abt"><b>' + esc(title) + "</b><span>" + esc(sub) + "</span></div>" +
      '<button class="lk" data-close="1">关闭</button></div>' +
      '<div class="abb">' + body + "</div></div>";

  if(!n.__w){
    n.__w = 1;
    n.onclick = function(e){
      var t = e.target;
      while(t && t !== n){
        if(t.getAttribute){
          if(t.getAttribute("data-close")) return closeADetail();
          if(t.getAttribute("data-back")) return backDetail();
          var arclr = t.getAttribute("data-arclr");
          if(arclr) return arAskClear(arclr, t);
          var no = t.getAttribute("data-room");
          if(no) return pushDetail({ kind: "room", no: String(no) });
        }
        t = t.parentNode;
      }
    };
    document.addEventListener("keydown", function(e){
      if(e.key === "Escape" && AD.hist.length) closeADetail();
    });
  }
}

function openRoom(no){ AD.hist = [{ kind: "room", no: String(no) }]; paintADetail(); }
function openTeacher(name){ AD.hist = [{ kind: "teacher", name: String(name) }]; paintADetail(); }
function openLeader(name){ AD.hist = [{ kind: "leader", name: String(name) }]; paintADetail(); }
function openEta(key){ AD.hist = [{ kind: "eta", key: String(key) }]; paintADetail(); }
function openStat(which){ AD.hist = [{ kind: "stat", which: String(which) }]; paintADetail(); }
function pushDetail(v){ AD.hist.push(v); paintADetail(); }
function backDetail(){ AD.hist.pop(); paintADetail(); }
function closeADetail(){ AD.hist = []; paintADetail(); }

/* ---------- 后台清除报到状态（迭代 54） ----------
   需要「清除登记状态」权限 status.clear；软删这条记录，回到「未登记」，生活老师端可重新登记 */
async function arAskClear(mid, btn){
  if(!can("status.clear")) return toast("没有「清除登记状态」权限，找管理员在「账号与权限」里勾上", "bad");
  var m = arrMember(mid);
  if(!m) return toast("找不到这个孩子", "bad");
  var a = DB.arrivals[mid];
  if(!a) return toast("这个孩子现在没有报到记录", "");
  var ok = window.confirm("清除「" + m.name + "」的报到状态？\n\n当前状态：" + arrStateName(a) +
    "\n清空后回到「未登记」，生活老师可以重新登记。");
  if(!ok) return;
  if(btn){ btn.disabled = true; btn.textContent = "清除中…"; }
  try{
    await clearArrival(mid, auth.me);
    toast("已清除 · " + m.name + " 回到未登记", "ok");
    paintArrivals();
    paintADetail();
  }catch(e){
    toast("清除失败：" + (e.message || "网络异常"), "bad");
    if(btn){ btn.disabled = false; btn.textContent = "清除"; }
  }
}

/* ---------- 绑定 ---------- */
function wireArrivals(){
  paintArrivals();

  if($("arReload")){
    $("arReload").onclick = async function(){
      try{ await loadArrivals(); toast("已刷新", "ok"); }
      catch(e){ toast("刷新失败：" + (e.message || "网络异常"), "bad"); }
      paintArrivals();
    };
  }
  if($("arExport")){
    $("arExport").onclick = function(){ expArrivals(); };
  }
  if($("aQ")){
    $("aQ").oninput = function(){ A.q = $("aQ").value; paintMissing(); };
  }
  var f = $("aFilter");
  if(f){
    f.onclick = function(e){
      var t = e.target;
      if(!t.getAttribute || !t.getAttribute("data-f")) return;
      A.filter = t.getAttribute("data-f");
      Array.prototype.forEach.call(f.children, function(b){ b.classList.toggle("on", b === t); });
      paintRooms();
    };
  }

  /* 三张表 + 未到清单都能点进去 */
  [[$("pRooms"), "room"], [$("pTeach"), "teach"], [$("pLead"), "lead"], [$("pMiss"), "room"]].forEach(function(p){
    var box = p[0];
    if(!box || box.__pick) return;
    box.__pick = 1;
    box.onclick = function(e){
      var t = e.target;
      while(t && t !== box){
        if(t.getAttribute){
          var arclr = t.getAttribute("data-arclr");
          if(arclr) return arAskClear(arclr, t);
          var rm = t.getAttribute("data-room");
          if(rm) return openRoom(rm);
          var tc = t.getAttribute("data-teach");
          if(tc) return openTeacher(tc);
          var ld = t.getAttribute("data-lead");
          if(ld) return openLeader(ld);
        }
        t = t.parentNode;
      }
    };
  });

  var g = $("aGrid");
  if(g && !g.__stat){
    g.__stat = 1;
    g.onclick = function(e){
      var t = e.target;
      while(t && t !== g){
        var s = t.getAttribute && t.getAttribute("data-stat");
        if(s) return openStat(s);
        t = t.parentNode;
      }
    };
  }
  var eg = $("pEtaGrid");
  if(eg && !eg.__eta){
    eg.__eta = 1;
    eg.onclick = function(e){
      var t = e.target;
      while(t && t !== eg){
        var k = t.getAttribute && t.getAttribute("data-eta");
        if(k) return openEta(k);
        t = t.parentNode;
      }
    };
  }
}
