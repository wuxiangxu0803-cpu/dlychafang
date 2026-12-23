/* ============================================================
   查房系统 · 查房进度（只读）
   按天看：谁查了多少、异常清单、还没查的房间
   ============================================================ */

var PROG = { day: "", checks: {}, issues: [], prev: {}, prevIssues: [], prevDay: "", hist: {},
  view: { kind: "", key: "" },
  loading: false, err: "", wires: false,
  live: true, timer: null, busy: false, lastAt: 0, delta: 0, deltaAt: 0,
  rosterAt: 0, rosterSig: "", issuesAt: 0, issuesDay: "" };

/* 后台端刷新间隔：读「开关控制」里的后台端设置（秒），默认 60 秒 */
function progLiveMs(){ return refreshSec("rt_admin") * 1000; }

/* 名单签名：换房 / 换生活老师会改归属，后台开着也要跟着变（迭代 74：加 teacher_name，不住宿按老师拆组） */
function rosterSigOf(list){
  return (list || []).length + "|" + (list || []).map(function(m){
    return m.id + ":" + progRoomKeyOf(m) + ":" + (m.teacher_name || "") + ":" + (m.leader_name || "");
  }).join(",");
}
async function progRoster(){
  if(PROG.rosterAt && Date.now() - PROG.rosterAt < 120000) return false;
  try{
    var rows = await sel("fy_members", "period_id", PERIOD.id);
    PROG.rosterAt = Date.now();
    rows = (rows || []).filter(function(m){ return !m.deleted; });
    var sig = rosterSigOf(rows);
    if(sig === PROG.rosterSig) return false;
    PROG.rosterSig = sig;
    DB.members = rows;
    return true;
  }catch(e){ return false; }
}

function progDays(){
  return dayList(PERIOD.start, PERIOD.end);
}
function progInit(){
  if(!PROG.day) PROG.day = todayStr();
  var ds = progDays();
  if(PROG.day < PERIOD.start) PROG.day = PERIOD.start;
  if(PROG.day > PERIOD.end) PROG.day = PERIOD.end;
  if(ds.indexOf(PROG.day) < 0) PROG.day = ds[ds.length - 1];
}

function viewProgress(){
  progInit();
  renderProgress();
  progStartLive();
  return '<div class="empty"><b>正在读取查房记录</b>稍等一下</div>';
}

/* ---------- 自动刷新 ---------- */
function progSig(){
  var ks = Object.keys(PROG.checks).sort().map(function(k){
    var c = PROG.checks[k];
    return k + ":" + c.status + ":" + (c.note || "") + ":" + (c.at_time || "");
  }).join("|");
  var is = PROG.issues.map(function(r){ return r.id + ":" + r.kind + ":" + (r.note || ""); }).join("|");
  return PROG.day + "#" + ks + "#" + is;
}
function progStartLive(){
  PROG.live = true;
  progStopLive();
  progLoop();
  progMark();
}
function progStopLive(){
  if(PROG.timer){ clearTimeout(PROG.timer); PROG.timer = null; }
}
/* 每轮跑完再按当前设置排下一轮：后台改了刷新时间，下一轮自动按新值走 */
function progLoop(){
  if(PROG.timer){ clearTimeout(PROG.timer); PROG.timer = null; }
  PROG.timer = setTimeout(function(){
    PROG.timer = null;
    if(!PROG.live || curTab !== "progress") return;
    var again = function(){ if(PROG.live && curTab === "progress") progLoop(); };
    var p = progTick();
    if(p && p.then) p.then(again, again); else again();
  }, progLiveMs());
}
function progMark(){
  var n = $("pgLive");
  if(!n) return;
  if(!liveOn("check")){
    n.className = "livedot off";
    n.textContent = "○ 查房完毕 · 暂停刷新";
    return;
  }
  var t = PROG.lastAt ? new Date(PROG.lastAt) : new Date();
  n.className = "livedot" + (PROG.live ? "" : " off");
  n.textContent = (PROG.live ? "● 自动刷新 " : "○ 已暂停 ") +
    ("0" + t.getHours()).slice(-2) + ":" + ("0" + t.getMinutes()).slice(-2) + ":" + ("0" + t.getSeconds()).slice(-2) +
    " · 每 " + refreshSec("rt_admin") + " 秒";
}
async function progTick(){
  if(!PROG.live || PROG.busy) return;
  try{ if(document.hidden) return; }catch(e){}
  if(curTab !== "progress"){ progStopLive(); return; }
  PROG.busy = true;
  try{
    /* 查房开关（switch key=check）：未开启/已完毕就只更新状态，不拉任何数据 */
    if(!(await livePull(true, "check"))){
      progMark();
      PROG.busy = false;
      return;
    }
    var before = progSig();
    var had = {};
    Object.keys(PROG.checks).forEach(function(k){ had[k] = 1; });
    var moved = await progRoster();
    await loadProgress();
    var added = Object.keys(PROG.checks).filter(function(k){ return !had[k]; }).length;
    PROG.lastAt = Date.now();
    if(moved || progSig() !== before){
      if(added){ PROG.delta = added; PROG.deltaAt = Date.now(); }
      await renderProgress(true);
    }
    progMark();
  }catch(e){ /* 网络抖一下不打断，下一轮再来 */ }
  PROG.busy = false;
}

/* forceIssues：立即重拉房间问题；平时房间问题 2 分钟才拉一次（它很少变） */
async function loadProgress(forceIssues){
  PROG.err = "";
  try{
    var rows = await sel("fy_checks", "period_id", PERIOD.id);
    var map = {}, pmap = {}, hist = {};
    PROG.prevDay = dayBefore(PROG.day);
    (rows || []).forEach(function(r){
      if(r.deleted) return;
      var d = String(r.day).slice(0, 10);
      (hist[d] = hist[d] || {})[r.member_id] = r;
      if(d === PROG.day) map[r.member_id] = r;
      else if(PROG.prevDay && d === PROG.prevDay) pmap[r.member_id] = r;
    });
    PROG.checks = map;
    PROG.prev = pmap;
    PROG.hist = hist;
    if(forceIssues || PROG.issuesDay !== PROG.day || !PROG.issuesAt || Date.now() - PROG.issuesAt > 120000){
      var iss = await sel("fy_room_issues", "period_id", PERIOD.id);
      PROG.issuesAt = Date.now();
      PROG.issuesDay = PROG.day;
      var cur = [], prev = [];
      (iss || []).forEach(function(r){
        if(r.deleted) return;
        var d = String(r.day).slice(0, 10);
        if(d === PROG.day) cur.push(r);
        else if(PROG.prevDay && d === PROG.prevDay) prev.push(r);
      });
      PROG.issues = cur;
      PROG.prevIssues = prev;
    }
  }catch(e){
    PROG.err = e.message || "网络异常";
    PROG.checks = {}; PROG.issues = [];
    PROG.prev = {}; PROG.prevIssues = [];
    PROG.hist = {};
    PROG.issuesAt = 0; PROG.issuesDay = "";
  }
}

async function renderProgress(skipLoad){
  var box = $("aMain");
  if(!box) return;
  var sy = 0;
  try{ sy = window.scrollY || 0; }catch(e){}
  if(!skipLoad) await loadProgress();
  PROG.lastAt = Date.now();
  if(!PROG.rosterSig) PROG.rosterSig = rosterSigOf(DB.members);
  if(PROG.view && PROG.view.kind){
    box.innerHTML = drillHtml();
    wireProgress();
    progMark();
    if(sy){ try{ window.scrollTo(0, sy); }catch(e){} }
    return;
  }
  var mem = DB.members;   // 不住宿也参与查房：当作「不住宿」这一组
  var total = mem.length;
  var done = 0, bad = [], un = [];
  mem.forEach(function(m){
    var c = PROG.checks[m.id];
    if(c){ done++; if(stBad(c.status)) bad.push({ m: m, c: c }); }
    else un.push(m);
  });

  // 按队长汇总
  var L = {}, Lorder = [];
  mem.forEach(function(m){
    var n = m.leader_name || "（未指定队长）";
    if(!L[n]){ L[n] = { total: 0, done: 0, bad: 0, pbad: 0, hot: 0, last: "" }; Lorder.push(n); }
    L[n].total++;
    var c = PROG.checks[m.id];
    if(c){
      L[n].done++;
      if(stBad(c.status)) L[n].bad++;
      if(String(c.at_time) > String(L[n].last)) L[n].last = c.at_time;
    }
    var p = PROG.prev[m.id];
    if(isBadCheck(p)) L[n].pbad++;
    if(streakDays(m.id, PROG.day, PROG.hist) >= 2) L[n].hot++;
  });
  Lorder.sort(function(a, b){ return L[b].total - L[a].total; });

  var html = '<div class="hd"><div><h2>查房进度</h2><p>' + esc(PERIOD.label) +
    " · 只读，队长记一次这里就动一次</p></div>" +
    '<div class="hdr">' +
    (can("record.clear") && !PERIOD.ro && done
      ? '<button class="btn sm" id="pgClear" data-clear-day="' + PROG.day + '">清空这一晚</button>' : "") +
    '<span class="livedot" id="pgLive">● 自动刷新</span></div></div>';

  if(PROG.delta && Date.now() - PROG.deltaAt < 6000){
    html += '<div class="note ok" id="pgDelta" style="margin:0 0 12px">刚刚进来 ' + PROG.delta + " 条新记录</div>";
  }

  html += '<div class="bar" style="margin:0 0 14px">' + progDays().map(function(d){
    return '<button class="lbtn' + (d === PROG.day ? "" : " ghost") + '" data-day="' + d + '" style="flex:0 0 auto;padding:0 12px">' +
      esc(d.slice(5)) + "</button>";
  }).join("") + "</div>";

  if(PROG.err) html += '<div class="note bad">记录读不出来：' + esc(PROG.err) + "</div>";

  html += '<div class="grid g4">' +
    kpi("应查", total, "名单人数") +
    kpi("已查", done, total ? Math.round(done / total * 100) + "% 完成" : "—") +
    kpi("异常", bad.length, bad.length ? "需要看" : "都没有") +
    kpi("房间问题", PROG.issues.length, PROG.issues.length ? "设施/卫生/安全" : "没有") +
    "</div>";

  // 连续多天有状况：最需要盯的一批，单独放最前面
  var streak = [];
  mem.forEach(function(m){
    var s = streakDays(m.id, PROG.day, PROG.hist);
    if(s >= 2) streak.push({ m: m, n: s });
  });
  streak.sort(function(a, b){
    return (b.n - a.n) || roomNoCmp(a.m.room_no || "", b.m.room_no || "");
  });
  if(streak.length){
    html += '<div class="card streakcard" style="margin-top:12px"><h3>连续多天有状况 ' + streak.length + ' 人</h3>' +
      '<p class="sub">连着几晚都不舒服的，最该重点盯 · 点一行看这个房间</p>' +
      '<div class="tblwrap" style="border:0"><table><thead><tr><th>连续</th><th>房号</th><th>姓名</th><th>性别</th><th>年龄</th><th>队长</th><th>最近几晚</th></tr></thead><tbody>';
    streak.forEach(function(x){
      var chain = [], dd = PROG.day;
      if(!(PROG.hist[dd] && PROG.hist[dd][x.m.id])) dd = dShift(dd, -1);
      for(var i = 0; i < x.n; i++){
        var r = PROG.hist[dd] && PROG.hist[dd][x.m.id];
        if(r) chain.push('<span class="sc">' + esc(String(dd).slice(5)) + " " + esc(lstatName(r.status)) + "</span>");
        dd = dShift(dd, -1);
      }
      chain.reverse();
      html += '<tr class="drow" data-drill-room="' + esc(progRoomKeyOf(x.m)) + '">' +
        '<td><span class="tag ' + (x.n >= 3 ? "bad" : "warn") + '">连 ' + x.n + " 天</span></td>" +
        "<td>" + esc(roomDisplay(x.m.room_no, x.m.house)) + "</td>" +
        "<td><b>" + esc(x.m.name) + "</b></td>" +
        "<td>" + esc(x.m.gender || "—") + "</td>" +
        "<td>" + (x.m.age != null && x.m.age !== "" ? esc(String(x.m.age)) + " 岁" : "—") + "</td>" +
        "<td>" + esc(x.m.leader_name || "—") + "</td>" +
        '<td class="wrap">' + chain.join("") + "</td></tr>";
    });
    html += "</tbody></table></div></div>";
  }

  // 按队长
  html += '<div class="card" style="margin-top:12px"><h3>按队长</h3><p class="sub">谁查得快、谁还空着 · 点一行看这位队长的房间明细</p>' +
    '<div class="tblwrap" style="border:0"><table><thead><tr><th>队长</th><th>应查</th><th>已查</th><th>进度</th><th>异常 / 昨晚</th><th>连续</th><th>最后上报</th><th></th></tr></thead><tbody>';
  Lorder.forEach(function(n){
    var o = L[n], pct = o.total ? Math.round(o.done / o.total * 100) : 0;
    html += '<tr class="drow" data-drill-leader="' + esc(n) + '"><td>' + esc(n) + "</td><td>" + o.total + "</td><td>" + o.done + "</td>" +
      '<td><div class="lbar" style="width:92px"><i style="width:' + pct + "%;background:" +
      (pct === 100 ? "var(--ok)" : "var(--brand)") + '"></i></div></td>' +
      "<td>" + (o.bad ? '<span class="tag bad">' + o.bad + "</span>" : "0") +
        (o.pbad ? ' <span class="tag warn">昨' + o.pbad + "</span>" : "") + "</td>" +
      "<td>" + (o.hot ? '<span class="tag bad">' + o.hot + "</span>" : "0") + "</td>" +
      "<td>" + esc(fmtTime(o.last)) + '</td><td class="rhit">›</td></tr>';
  });
  html += "</tbody></table></div></div>";

  // 异常清单
  var canEditRec = can("record.edit") && !PERIOD.ro;
  var canDelRec = can("record.del") && !PERIOD.ro;
  html += '<div class="card" style="margin-top:12px"><h3>异常清单</h3><p class="sub">只列有状况的，正常的不出现 · 点一行看这个房间' +
    ((canEditRec || canDelRec) ? " · 写错了可以改或删" : "") + "</p>";
  if(!bad.length){
    html += '<p class="tag ok">这一晚还没有异常</p>';
  }else{
    html += '<div class="tblwrap" style="border:0"><table><thead><tr><th>房号</th><th>姓名</th><th>性别</th><th>年龄</th><th>状态</th><th>查房备注</th><th>上报人</th><th>时间</th>' +
      ((canEditRec || canDelRec) ? "<th></th>" : "") + "</tr></thead><tbody>";
    bad.sort(function(a, b){ return stSev(b.c.status) - stSev(a.c.status); });
    bad.forEach(function(x){
      var no = String(x.m.room_no || "未分房");
      var mid = String(x.m.id);
      html += '<tr class="drow" data-drill-room="' + esc(progRoomKeyOf(x.m)) + '"><td>' + esc(roomDisplay(x.m.room_no, x.m.house || (x.c && x.c.house) || "")) + "</td><td>" + esc(x.m.name) + "</td><td>" +
        esc(x.m.gender || "—") + "</td><td>" +
        (x.m.age != null && x.m.age !== "" ? esc(String(x.m.age)) + " 岁" : "—") + '</td><td><span class="tag ' + (stBad(x.c.status) ? (stTone(x.c.status) === "danger" ? "bad" : "warn") : "ok") + '">' +
        esc(lstatName(x.c.status)) + "</span></td><td class='wrap'>" + esc(x.c.note || "—") + "</td><td>" +
        esc(x.c.by_name || "") + "</td><td>" + esc(fmtTime(x.c.at_time)) + "</td>" +
        ((canEditRec || canDelRec) ? '<td><div class="ops">' +
          (canEditRec ? '<button class="btn sm" data-edit-check="' + esc(mid) + '">修改</button>' : "") +
          (canDelRec ? '<button class="btn sm" data-del-check="' + esc(mid) + '">删除</button>' : "") +
          "</div></td>" : "") + "</tr>";
    });
    html += "</tbody></table></div>";
  }
  html += "</div>";

  // 房间问题
  if(PROG.issues.length){
    var canDelIssue = canDelRec;
    var canEditIssue = canEditRec;
    html += '<div class="card" style="margin-top:12px"><h3>房间问题</h3><p class="sub">记在房间上，不算到孩子头上 · 点一行看房间' +
      ((canEditIssue || canDelIssue) ? " · 写错了可以改或删" : "") + "</p>" +
      '<div class="tblwrap" style="border:0"><table><thead><tr><th>房号</th><th>类型</th><th>说明</th><th>报的人</th><th>时间</th>' +
      ((canEditIssue || canDelIssue) ? "<th></th>" : "") + "</tr></thead><tbody>" +
      PROG.issues.map(function(r){
        return '<tr class="drow" data-drill-room="' + esc(issueKey(r)) + '"><td>' + esc(roomDisplay(r.room_no, r.house)) + "</td><td>" + esc(rstatName(r.kind)) + "</td><td class='wrap'>" +
          esc(r.note || "") + "</td><td>" + esc(r.by_name || "") + "</td><td>" + esc(fmtTime(r.at_time)) + "</td>" +
          ((canEditIssue || canDelIssue) ? '<td><div class="ops">' +
            (canEditIssue ? '<button class="btn sm" data-edit-issue="' + esc(r.id) + '">修改</button>' : "") +
            (canDelIssue ? '<button class="btn sm" data-del-issue="' + esc(r.id) + '">删除</button>' : "") +
            "</div></td>" : "") + "</tr>";
      }).join("") + "</tbody></table></div></div>";
  }

  // 还没查（迭代 53：房间键 = 楼阁 + 房号，同号不同楼阁不再并成一张卡；按楼阁分组、组内房号数值排序）
  // 迭代 74：不住宿按生活老师拆组（键「不住宿#老师」），不再把几位老师的走读孩子并成一张卡
  if(un.length){
    var byRoom = {}, order = [];
    un.forEach(function(m){
      var k = progRoomKeyOf(m), p = roomKeyParts(k), ns = isNsRoomKey(k);
      if(!byRoom[k]){
        byRoom[k] = { key: k, no: ns ? NOSTAY : p.no, house: roomHouseLabel(ns ? NOSTAY : p.no, p.house), kids: [],
          teacher: ns ? progNsTeacher(k) : "" };
        order.push(k);
      }
      byRoom[k].kids.push(m);
    });
    var roomGroups = groupRoomCards(order.map(function(k){ return byRoom[k]; }));
    html += '<div class="card" style="margin-top:12px"><h3>还没查的 ' + un.length + ' 人</h3>' +
      '<p class="sub">按楼阁分组，组内按房号从小到大 · 不住宿按生活老师分组 · 点房间看明细</p>' +
      roomGroups.map(function(g){
        var gN = g.rooms.reduce(function(n, r){ return n + r.kids.length; }, 0);
        return '<div class="house"><h4>' + esc(g.house) + '<span class="cnt">' + g.rooms.length +
          (g.house === NOSTAY ? " 组 · " : " 间 · ") + gN + " 人</span></h4>" +
          '<div class="rooms">' +
          g.rooms.map(function(rm){
            var isNS = isNsRoomKey(rm.key);
            var pIss = isNS ? [] : issuesOfRoom(rm.key, PROG.prevIssues);
            var tch = progRoomTeacher(rm), tbrief = isNS ? tch : roomTeacherBrief(tch);
            return '<div class="room click" data-drill-room="' + esc(rm.key) + '"><div class="rh"><b>' + esc(progRoomTitle(rm)) + "</b>" +
              '<span class="cnt rtch' + (tch ? "" : " none") + '"' + (tch && tbrief !== tch ? ' title="生活老师 ' + esc(tch) + '"' : "") + '>' +
                esc(tch ? "生活老师 " + tbrief : (isNoStayRoom(rm.no) ? "走读 · 不占房间" : "生活老师 未指定")) + "</span>" +
              "<span>" + rm.kids.length + " 人</span></div>" +
              (pIss.length ? '<div class="warnline">昨晚报过房间问题</div>' : "") +
              rm.kids.map(function(m){
                var pv = PROG.prev[m.id];
                var pvBad = isBadCheck(pv);
                return '<div class="kid"><i>' + pad3(m.seq) + "</i>" + esc(m.name) +
                  (pvBad ? ' <span class="tag warn" style="margin-left:auto">昨·' + esc(lstatName(pv.status)) + "</span>" : "") + "</div>";
              }).join("") + "</div>";
          }).join("") + "</div></div>";
      }).join("") + "</div>";
  }

  box.innerHTML = html;
  wireProgress();
  progMark();
  if(sy){ try{ window.scrollTo(0, sy); }catch(e){} }
  setTimeout(function(){
    var n = $("pgDelta");
    if(n && n.parentNode && n.parentNode.removeChild){ try{ n.parentNode.removeChild(n); }catch(e){} }
  }, 6000);
}

function upAttr(t, box, name){
  while(t && t !== box && !(t.getAttribute && t.getAttribute(name) != null)) t = t.parentNode;
  if(!t || t === box) return null;
  return t.getAttribute(name);
}

/* 清空某一晚：软删，队长可重新登记，日志留痕 */
async function clearDayChecks(day){
  if(!can("record.clear")) return toast("没有清空记录的权限", "bad");
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var list = Object.keys(PROG.checks || {}).map(function(k){ return PROG.checks[k]; });
  if(!list.length) return toast(day + " 这一晚还没有查房记录", "");
  var names = list.slice(0, 5).map(function(r){ return r.member_name; }).join("、");
  var ok = window.confirm("清空 " + day + " 这晚的 " + list.length + " 条查房记录？\n\n" +
    names + (list.length > 5 ? " 等 " + list.length + " 人" : "") + " 会回到「未查」，队长可以重新登记。\n" +
    "不是真删，操作日志里能查到这次清空。");
  if(!ok) return;
  try{
    await TB("fy_checks").update({ deleted: true }).eq("period_id", PERIOD.id).eq("day", day);
    await audit("check.clear", day + " · " + list.length + " 条", { day: day, count: list.length },
      { day: day, count: list.length, mode: "整晚清空" });
    toast("已清空 " + list.length + " 条 · 让队长重新查", "ok");
  }catch(e){
    toast("清空失败：" + (e.message || "网络异常"), "bad");
  }
  PROG.delta = 0;
  await renderProgress();
}

/* ---------- 异常记录 / 房间问题的单条修改与删除 ----------
   权限拆成两个功能点，后台「账号与权限」里分配：
   record.edit 修改记录 / record.del 删除记录；存档期只读，一律拦。
   都是软删（deleted=true），写操作日志，只动这一条，不影响其它记录。 */

function boardFindIssue(id){
  var r = null;
  (PROG.issues || []).concat(PROG.prevIssues || []).forEach(function(x){
    if(!r && String(x.id) === String(id)) r = x;
  });
  return r;
}
function boardMember(id){
  for(var i = 0; i < DB.members.length; i++){
    if(String(DB.members[i].id) === String(id)) return DB.members[i];
  }
  return null;
}

/* 修改一条查房记录（异常清单里那条）：状态 + 备注 */
function openEditCheck(mid){
  if(!can("record.edit")) return toast("没有修改记录的权限", "bad");
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var c = PROG.checks[mid];
  if(!c) return toast("这条记录已经不在列表里了", "");
  var list = stSorted(stAll().filter(function(s){ return s.active !== false || s.id === c.status; }));
  var opts = list.map(function(s){
    return '<option value="' + esc(s.id) + '"' + (s.id === c.status ? " selected" : "") + ">" +
      esc(s.name) + (s.bad !== false ? "（异常）" : "") + "</option>";
  }).join("");
  var d = c.day ? String(c.day).slice(0, 10) : PROG.day;
  modal({
    title: "修改异常记录 · " + (c.member_name || ""),
    sub: esc(PERIOD.label) + " · " + esc(d) + (c.room_no ? " · " + esc(c.room_no) + " 房" : "") +
      " · 改状态或备注，进度页和导出表会跟着变，操作日志留痕。",
    body: '<label class="fld"><span>状态</span><select id="ecStatus">' + opts + "</select></label>" +
      '<label class="fld"><span>备注</span><textarea id="ecNote" rows="3" maxlength="200" placeholder="例如：有点感冒，已经在吃药">' +
      esc(c.note || "") + "</textarea></label>" +
      '<p class="err" id="mErr"></p>',
    okText: "保存修改",
    onOk: function(btn){ saveCheckEdit(mid, $("ecStatus").value, $("ecNote").value, btn); }
  });
}
async function saveCheckEdit(mid, status, note, btn){
  if(!can("record.edit")) return toast("没有修改记录的权限", "bad");
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var c = PROG.checks[mid];
  if(!c){ modalErr("这条记录已经不在列表里了"); return; }
  status = String(status == null ? "" : status).trim();
  note = String(note == null ? "" : note).trim();
  if(!status || (!stById(status) && status !== "ok")) return modalErr("请选一个状态");
  if(note.length > 200) return modalErr("备注最多 200 字");
  if(status === c.status && note === (c.note || "")){ modalClose(); return toast("没有改动", ""); }
  if(btn){ btn.disabled = true; btn.textContent = "保存中…"; }
  var d = c.day ? String(c.day).slice(0, 10) : PROG.day;
  var cBefore = {
    member_id: c.member_id, member_name: c.member_name, room: c.room_no || "",
    day: d, status: c.status, statusName: stName(c.status), note: c.note || ""
  };
  var cLabel = (c.member_name || mid) + " · " + d;
  var wasStatus = c.status;
  try{
    await TB("fy_checks").update({ status: status, note: note || null }).eq("id", c.id).eq("period_id", PERIOD.id);
    await audit("check.edit", cLabel, cBefore, { status: status, statusName: stName(status), note: note });
    modalClose();
    toast("已修改 · " + (c.member_name || "") + " " + stName(wasStatus) + " → " + stName(status), "ok");
  }catch(e){
    modalErr("保存失败：" + (e.message || "网络异常"));
    if(btn){ btn.disabled = false; btn.textContent = "保存修改"; }
    return;
  }
  try{ await loadProgress(true); }catch(e){}
  await renderProgress(true);
}

/* 删除异常清单里的一条记录：软删；这个孩子当晚回到「未查」，队长可重登 */
async function deleteCheckRecord(mid){
  if(!can("record.del")) return toast("没有删除记录的权限", "bad");
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var c = PROG.checks[mid];
  if(!c) return toast("这条记录已经不在列表里了", "");
  var d = c.day ? String(c.day).slice(0, 10) : PROG.day;
  var ok = window.confirm("删除这条记录？\n\n" +
    (d ? d + " · " : "") + (c.room_no || "") + " 房 · " + (c.member_name || "") + " · " +
    stName(c.status) + (c.note ? "：" + c.note : "") + "\n\n" +
    "删除后这个孩子当晚回到「未查」，队长可以重新登记；不是真删，操作日志能查到。");
  if(!ok) return;
  var cSnap = {
    id: c.id, member_id: c.member_id, member_name: c.member_name, room: c.room_no || "",
    day: d, status: c.status, statusName: stName(c.status), note: c.note || "", by: c.by_name || ""
  };
  var cTarget = (c.member_name || mid) + " · " + d;
  var cId = c.id;
  try{
    await TB("fy_checks").update({ deleted: true }).eq("id", cId).eq("period_id", PERIOD.id);
    await audit("check.del", cTarget, cSnap, { deleted: true });
    toast("已删除这条记录 · 该孩子回到未查", "ok");
  }catch(e){
    toast("删除失败：" + (e.message || "网络异常"), "bad");
  }
  try{ await loadProgress(true); }catch(e){}
  await renderProgress(true);
}

/* 修改一条房间问题：房号 / 类型 / 说明 */
function openEditIssue(id){
  if(!can("record.edit")) return toast("没有修改记录的权限", "bad");
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var r = boardFindIssue(id);
  if(!r) return toast("这条记录已经不在列表里了", "");
  var kopt = rkSorted(rkAll().filter(function(k){ return k.active !== false || k.id === r.kind; })).map(function(k){
    return '<option value="' + esc(k.id) + '"' + (k.id === r.kind ? " selected" : "") + ">" + esc(k.name) + (k.active === false ? "（已停用）" : "") + "</option>";
  }).join("");
  modal({
    title: "修改房间问题 · " + (r.room_no || "") + " 房",
    sub: "改房号 / 类型 / 说明，进度页和导出表会跟着变，操作日志留痕。",
    body: '<label class="fld"><span>房号</span><input id="eiRoom" value="' + esc(r.room_no || "") + '" placeholder="例如：516"></label>' +
      '<label class="fld"><span>问题类型</span><select id="eiKind">' + kopt + "</select></label>" +
      '<label class="fld"><span>说明</span><textarea id="eiNote" rows="3" maxlength="200" placeholder="例如：房间冷，要电暖器两个">' +
      esc(r.note || "") + "</textarea></label>" +
      '<p class="err" id="mErr"></p>',
    okText: "保存修改",
    onOk: function(btn){ saveIssueEdit(id, $("eiRoom").value, $("eiKind").value, $("eiNote").value, btn); }
  });
}
async function saveIssueEdit(id, roomNo, kind, note, btn){
  if(!can("record.edit")) return toast("没有修改记录的权限", "bad");
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var r = boardFindIssue(id);
  if(!r){ modalErr("这条记录已经不在列表里了"); return; }
  roomNo = String(roomNo == null ? "" : roomNo).trim();
  note = String(note == null ? "" : note).trim();
  kind = String(kind == null ? "" : kind).trim();
  var kk = rkById(kind);
  var kindOk = !!kk && (kk.active !== false || kind === r.kind);
  if(!roomNo) return modalErr("房号不能空");
  if(isNoStayRoom(roomNo)) return modalErr("「不住宿」不占房间，不能报房间问题");
  if(!kindOk) return modalErr("请选问题类型");
  if(!note) return modalErr("写一句哪里坏了");
  if(note.length > 200) return modalErr("说明最多 200 字");
  if(roomNo === String(r.room_no || "") && kind === r.kind && note === (r.note || "")){
    modalClose(); return toast("没有改动", "");
  }
  /* 改房号时：楼阁没填就按「同楼阁优先、再按房号」找这间房，找不到沿用原楼阁 */
  var sameRoom = roomNo === String(r.room_no || "");
  var house = sameRoom ? (houseNorm(r.house) || String(r.house || "")) : "";
  if(!house){
    for(var bi = 0; bi < DB.rooms.length; bi++){
      var br = DB.rooms[bi];
      if(String(br.room_no) !== roomNo) continue;
      if(String(br.house || "") === String(r.house || "")){ house = houseNorm(br.house) || ""; break; }
      if(!house) house = houseNorm(br.house) || "";
    }
    if(!house) house = houseNorm(r.house) || "";
  }
  if(btn){ btn.disabled = true; btn.textContent = "保存中…"; }
  var day = r.day ? String(r.day).slice(0, 10) : "";
  var rSnap = {
    room: r.room_no, day: day, kind: r.kind, kindName: rstatName(r.kind), note: r.note || "", house: r.house || ""
  };
  var rId = r.id;
  try{
    await TB("fy_room_issues").update({
      room_no: roomNo, room_id: roomIdOf(house, roomNo), house: house, kind: kind, note: note
    }).eq("id", rId).eq("period_id", PERIOD.id);
    await audit("issue.edit", roomNo + " 房", rSnap, { room: roomNo, kind: kind, kindName: rstatName(kind), note: note, house: house });
    modalClose();
    toast("已修改房间问题", "ok");
  }catch(e){
    modalErr("保存失败：" + (e.message || "网络异常"));
    if(btn){ btn.disabled = false; btn.textContent = "保存修改"; }
    return;
  }
  PROG.issuesAt = 0;
  try{ await loadProgress(true); }catch(e){}
  await renderProgress(true);
}

/* 删除一条误报的房间问题：软删（deleted=true），写操作日志，不影响查房记录 */
async function deleteRoomIssue(id){
  if(!can("record.del")) return toast("没有删除记录的权限", "bad");
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var r = boardFindIssue(id);
  if(!r) return toast("这条记录已经不在列表里了", "");
  var day = r.day ? String(r.day).slice(0, 10) : "";
  var ok = window.confirm("删除这条房间问题？\n\n" +
    (day ? day + " · " : "") + r.room_no + " 房 · " + rstatName(r.kind) + "：" + (r.note || "") + "\n\n" +
    "删除后进度页和导出里都不再出现，操作日志能查到；查房记录不受影响。");
  if(!ok) return;
  var rSnap = {
    room: r.room_no, day: day, kind: r.kind, kindName: rstatName(r.kind), note: r.note, by: r.by_name
  };
  var rId = r.id;
  try{
    await TB("fy_room_issues").update({ deleted: true }).eq("id", rId).eq("period_id", PERIOD.id);
    await audit("issue.del", (r.room_no || "") + " 房", rSnap, { deleted: true, id: rId });
    toast("已删除这条房间问题", "ok");
  }catch(e){
    toast("删除失败：" + (e.message || "网络异常"), "bad");
  }
  PROG.issuesAt = 0;
  try{ await loadProgress(true); }catch(e){}
  await renderProgress(true);
}

function wireProgress(){
  var box = $("aMain");
  if(!box || box.__pw) return;
  box.__pw = 1;
  box.onclick = function(e){
    var t = e.target;
    if(t && (t.id === "pgLive" || (t.parentNode && t.parentNode.id === "pgLive"))){
      if(!liveOn("check")) return;
      PROG.live = !PROG.live;
      if(PROG.live) progStartLive(); else progStopLive();
      progMark();
      return;
    }
    if(upAttr(t, box, "data-drill-back") != null){
      PROG.view = { kind: "", key: "" };
      renderProgress();
      return;
    }
    var cday = upAttr(t, box, "data-clear-day");
    if(cday != null){
      clearDayChecks(cday);
      return;
    }
    /* 表格行自带 data-drill-room，修改/删除按钮要在这之前拦下来，不然点按钮会钻进房间 */
    var editCheck = upAttr(t, box, "data-edit-check");
    if(editCheck != null){
      openEditCheck(editCheck);
      return;
    }
    var delCheck = upAttr(t, box, "data-del-check");
    if(delCheck != null){
      deleteCheckRecord(delCheck);
      return;
    }
    var editIssue = upAttr(t, box, "data-edit-issue");
    if(editIssue != null){
      openEditIssue(editIssue);
      return;
    }
    var delIssue = upAttr(t, box, "data-del-issue");
    if(delIssue != null){
      deleteRoomIssue(delIssue);
      return;
    }
    var ldr = upAttr(t, box, "data-drill-leader");
    if(ldr != null){
      PROG.view = { kind: "leader", key: ldr };
      renderProgress();
      return;
    }
    var rm = upAttr(t, box, "data-drill-room");
    if(rm != null){
      PROG.view = { kind: "room", key: rm };
      renderProgress();
      return;
    }
    var day = upAttr(t, box, "data-day");
    if(day == null) return;
    PROG.day = day;
    PROG.delta = 0;
    PROG.view = { kind: "", key: "" };
    renderProgress();
  };
}

/* ============================================================
   钻取明细：队长 → 房间 → 孩子
   ============================================================ */

function drillHtml(){
  var v = PROG.view || {};
  if(v.kind === "leader") return drillLeader(v.key);
  if(v.kind === "room") return drillRoom(v.key);
  return "";
}

/* 迭代 53：房间问题挂的房间键：新数据带楼阁 → "飞龙|101"；老数据没楼阁 → "|101" */
function issueKey(r){
  var h = houseNorm(r && r.house);
  var no = String((r && r.room_no) || "").trim();
  if(!h) return "|" + no;
  return roomKey(h, no);
}
/* 按房间键取房间记录（同房号不同楼阁各取各的）；键里没楼阁时按房号兜底 */
function boardRoom(key){
  var k = String(key == null ? "" : key).trim();
  if(!k) return null;
  if(DB.roomMap && DB.roomMap[k]) return DB.roomMap[k];
  var p = roomKeyParts(k);
  if(p.no && p.no !== NOSTAY && DB.roomByNo && DB.roomByNo[p.no]) return DB.roomByNo[p.no];
  return null;
}
/* 房间所属楼阁：不住宿单独一组；没带楼阁时按键查房间表；仍没有归「未标楼阁」 */
function roomHouseLabel(no, house){
  var n = String(no == null ? "" : no).trim();
  if(isNoStayRoom(n)) return NOSTAY;
  var h = houseNorm(house);
  if(!h){
    var r = (DB.roomByNo && DB.roomByNo[n]) || null;
    if(r && r.house) h = houseNorm(r.house);
  }
  return (h && h !== NOSTAY) ? h : "未标楼阁";
}
/* 迭代 74：后台查房进度里的房间键——不住宿（走读）按生活老师拆组，键「不住宿#老师」
   （与队长端查房 / 报到 / 离营分组同口径，nsRoomKey / isNsRoomKey 在 arrivals_view.js） */
function progRoomKeyOf(m){
  var ns = isNoStay(m) || isNoStayRoom(String((m && m.room_no) || ""));
  return ns ? nsRoomKey(m && m.teacher_name) : roomKeyOf(m);
}
function progNsTeacher(key){
  var k = String(key || "");
  if(!isNsRoomKey(k)) return "";
  return k.slice((NOSTAY + "#").length).trim() || "未分配";
}
/* 房间卡标题：普通房「楼阁 房号」；不住宿按老师拆组后叫「不住宿（老师）」 */
function progRoomTitle(rm){
  if(!rm) return "";
  if(isNsRoomKey(rm.key)) return NOSTAY + "（" + (rm.teacher || progNsTeacher(rm.key) || "未分配") + "）";
  if(isNoStayRoom(rm.no)) return NOSTAY;
  return roomDisplay(rm.no, rm.house);
}
/* 房间卡上的生活老师：不住宿组就是该组老师；普通房沿用统一取数（房间表优先、孩子老师兜底） */
function progRoomTeacher(rm){
  if(!rm) return "";
  if(isNsRoomKey(rm.key)) return rm.teacher || progNsTeacher(rm.key) || "未分配";
  return roomTeacherOf(rm.key, rm.kids);
}
/* 查房进度页房间卡片统一分组：先按楼阁固定顺序，同楼阁内按房号数值排（101 < 803 < 1001）；
   不住宿各组排最后，组内按生活老师姓名排 */
function groupRoomCards(list){
  var arr = (list || []).slice();
  arr.sort(function(a, b){
    var ha = roomHouseLabel(a.no, a.house), hb = roomHouseLabel(b.no, b.house);
    if(ha !== hb){
      var ra = ha === NOSTAY ? 9999 : (ha === "未标楼阁" ? 9998 : houseRank(ha));
      var rb = hb === NOSTAY ? 9999 : (hb === "未标楼阁" ? 9998 : houseRank(hb));
      if(ra !== rb) return ra - rb;
      return cmpHouse(ha, hb);
    }
    if(ha === NOSTAY){
      var ta = String(a.teacher || ""), tb = String(b.teacher || "");
      if(ta !== tb){
        try{ var rt = ta.localeCompare(tb, "zh-Hans-CN"); if(rt) return rt; }catch(e){}
        return ta < tb ? -1 : 1;
      }
    }
    return roomNoCmp(a.no, b.no);
  });
  var groups = [], cur = null;
  arr.forEach(function(x){
    var h = roomHouseLabel(x.no, x.house);
    if(!cur || cur.house !== h){ cur = { house: h, rooms: [] }; groups.push(cur); }
    cur.rooms.push(x);
  });
  return groups;
}
/* 某个房间（键）里的孩子：键 = 楼阁 + 房号，同房号不同楼阁各算各的；
   迭代 74：键「不住宿#老师」= 该老师名下的走读孩子 */
function boardKids(key){
  var k = String(key == null ? "" : key).trim();
  if(!k) return [];
  if(isNsRoomKey(k)){
    var tn = progNsTeacher(k);
    return DB.members.filter(function(m){
      return (isNoStay(m) || isNoStayRoom(String(m.room_no || ""))) &&
        ((String(m.teacher_name || "").trim() || "未分配") === tn);
    });
  }
  if(k === NOSTAY || k === "未分房" || k.indexOf("|") >= 0) return DB.members.filter(function(m){ return roomKeyOf(m) === k; });
  /* 兼容老调用（只传房号）：按房号匹配 */
  return DB.members.filter(function(m){ return String(m.room_no || "未分房") === k; });
}
function boardLeaders(key){
  var out = [];
  boardKids(key).forEach(function(m){
    var n = m.leader_name || "（未指定队长）";
    if(out.indexOf(n) < 0) out.push(n);
  });
  return out;
}
function issuesOfRoom(key, list){
  var k = String(key == null ? "" : key).trim(), p = roomKeyParts(k);
  return (list || []).filter(function(x){
    if(issueKey(x) === k) return true;
    /* 老数据（没记楼阁）按房号兜底；新数据带楼阁的只认同一间 */
    return !houseNorm(x.house) && String(x.room_no) === p.no;
  });
}
function dBack(){
  return '<div class="dbar"><button class="dback" data-drill-back="1">‹ 返回查房进度</button>' +
    '<span class="dsub">' + esc(PERIOD.label) + " · " + esc(PROG.day) + "</span></div>";
}
function dStat(n, label, warn){
  return '<div><b' + (warn ? ' class="warn"' : "") + ">" + n + "</b>" + esc(label) + "</div>";
}
function dStTag(statusId, st){
  if(!statusId) return '<span class="tag">' + st + "</span>";
  /* 迭代 89：不算异常的状态（如「离营」）按自己的 tone 配色，不再一律当绿色「正常」 */
  var tone = stTone(statusId), k;
  if(!stBad(statusId)) k = tone === "ok" ? "ok" : (stToneTag(tone) || "ok");
  else k = tone === "danger" ? "bad" : "warn";
  return '<span class="tag' + (k ? " " + k : "") + '">' + st + "</span>";
}
function kidLine(m){
  var c = PROG.checks[m.id];
  var pv = PROG.prev[m.id];
  var pvBad = isBadCheck(pv);
  var cls = c && c.status ? c.status : "";
  var tone = cls ? stTone(cls) : "";
  var sk = streakDays(m.id, PROG.day, PROG.hist);

  // 第二行：识别码 / 备注 / 查房人与时间，一行放不下就自然换行，不做省略
  var meta = [];
  if(m.code) meta.push('<span class="cd">' + esc(m.code) + "</span>");
  if(c && c.note) meta.push('<span class="mk">' + esc(c.note) + "</span>");
  /* 换过房：当晚记录是在旧房间记的，标出来，别让人以为记录丢了（同房号不同楼阁也算换房） */
  if(c && c.room_no && (String(c.room_no) !== String(m.room_no || "") ||
      (houseNorm(c.house) && houseNorm(c.house) !== houseNorm(m.house)))){
    meta.push('<span class="wt">记于 ' + esc(roomDisplay(c.room_no, c.house || m.house)) + "</span>");
  }
  if(c && c.by_name) meta.push('<span class="wt">' + esc(c.by_name) + " " + esc(fmtTime(c.at_time)) + "</span>");
  if(sk >= 2) meta.push('<span class="sk">已连续 ' + sk + " 天有状况</span>");

  return '<div class="dk">' +
    '<div class="dk1"><i>' + pad3(m.seq) + "</i>" +
      '<span class="nm' + (tone ? " t-" + tone : "") + '">' + esc(m.name) + "</span>" +
      '<span class="right">' +
        (sk >= 2 ? '<span class="tag ' + (sk >= 3 ? "bad" : "warn") + '" title="连续 ' + sk + ' 天有状况">连' + sk + "天</span>" : "") +
        (pvBad ? '<span class="tag warn" title="昨晚 ' + esc(lstatName(pv.status)) +
          (pv.note ? "：" + esc(pv.note) : "") + '">昨·' + esc(lstatName(pv.status)) + "</span>" : "") +
        dStTag(cls, c ? esc(lstatName(c.status)) : "未查") +
      "</span></div>" +
    (meta.length ? '<div class="dk2">' + meta.join('<b class="sep">·</b>') + "</div>" : "") +
    "</div>";
}
function issueTable(list, act){
  act = act || {};
  var any = act.edit || act.del;
  return '<div class="tblwrap" style="border:0"><table><thead><tr><th>类型</th><th>说明</th><th>报的人</th><th>时间</th>' +
    (any ? "<th></th>" : "") + "</tr></thead><tbody>" +
    list.map(function(x){
      return "<tr><td>" + esc(rstatName(x.kind)) + "</td><td class='wrap'>" + esc(x.note || "") +
        "</td><td>" + esc(x.by_name || "") + "</td><td>" + esc(fmtTime(x.at_time)) + "</td>" +
        (any ? '<td><div class="ops">' +
          (act.edit ? '<button class="btn sm" data-edit-issue="' + esc(x.id) + '">修改</button>' : "") +
          (act.del ? '<button class="btn sm" data-del-issue="' + esc(x.id) + '">删除</button>' : "") +
          "</div></td>" : "") + "</tr>";
    }).join("") + "</tbody></table></div>";
}

/* ---------- 某位队长：他负责的房间 ---------- */
function drillLeader(name){
  var kids = DB.members.filter(function(m){ return (m.leader_name || "（未指定队长）") === name; });
  var order = [], map = {};
  kids.forEach(function(m){
    var k = progRoomKeyOf(m), p = roomKeyParts(k), ns = isNsRoomKey(k);
    if(!map[k]){
      map[k] = { key: k, no: ns ? NOSTAY : p.no, house: roomHouseLabel(ns ? NOSTAY : p.no, p.house), kids: [],
        teacher: ns ? progNsTeacher(k) : "" };
      order.push(k);
    }
    map[k].kids.push(m);
  });
  var roomGroups = groupRoomCards(order.map(function(k){ return map[k]; }));
  var nRooms = order.filter(function(k){ return !isNsRoomKey(k); }).length;
  var nNs = order.length - nRooms;

  var done = 0, bad = 0, pbad = 0, hot = 0;
  kids.forEach(function(m){
    var c = PROG.checks[m.id];
    if(c){ done++; if(stBad(c.status)) bad++; }
    if(isBadCheck(PROG.prev[m.id])) pbad++;
    if(streakDays(m.id, PROG.day, PROG.hist) >= 2) hot++;
  });

  var html = dBack() +
    '<div class="hd"><div><h2>' + esc(name) + "</h2><p>" + esc(PERIOD.label) + " · " + esc(PROG.day) +
    " · 负责 " + nRooms + " 个房间" + (nNs ? " + " + nNs + " 个走读组" : "") + " / " + kids.length + " 人</p></div></div>" +
    '<div class="dstat">' + dStat(kids.length, "应查") + dStat(done, "已查") +
    dStat(kids.length - done, "还没查") + dStat(bad, "当晚异常", bad > 0) +
    dStat(pbad, "昨晚有状况", pbad > 0) + dStat(hot, "连续2天+", hot > 0) + "</div>";

  if(!kids.length) return html + '<div class="card"><p class="tag">这位队长名下没有孩子</p></div>';

  html += roomGroups.map(function(g){
    return '<div class="house"><h4>' + esc(g.house) + '<span class="cnt">' + g.rooms.length +
      (g.house === NOSTAY ? " 组" : " 间") + "</span></h4>" +
      '<div class="rooms wide">' + g.rooms.map(function(rm){
        var isNS = isNsRoomKey(rm.key);
        var r = isNS ? {} : (boardRoom(rm.key) || {});
        var ks = rm.kids, d = 0, b = 0, p = 0;
        ks.forEach(function(m){
          var c = PROG.checks[m.id];
          if(c){ d++; if(stBad(c.status)) b++; }
          if(isBadCheck(PROG.prev[m.id])) p++;
        });
        var iss = isNS ? [] : issuesOfRoom(rm.key, PROG.issues);
        var pIss = isNS ? [] : issuesOfRoom(rm.key, PROG.prevIssues);
        var tch = progRoomTeacher(rm), tbrief = isNS ? tch : roomTeacherBrief(tch);
        return '<div class="room click" data-drill-room="' + esc(rm.key) + '">' +
          '<div class="rh"><b>' + esc(progRoomTitle(rm)) + "</b>" +
            '<span class="cnt rtch' + (tch ? "" : " none") + '"' + (tch && tbrief !== tch ? ' title="生活老师 ' + esc(tch) + '"' : "") + '>' +
              esc(tch ? "生活老师 " + tbrief : (isNS || isNoStayRoom(rm.no) ? "走读 · 不占房间" : "生活老师 未指定")) + "</span>" +
            '<span class="cnt">' + d + "/" + ks.length + "</span></div>" +
          (iss.length ? '<div class="warnline">房间问题 ' + iss.length + " 条</div>" : "") +
          (!iss.length && pIss.length ? '<div class="warnline">昨晚报过房间问题</div>' : "") +
          ks.map(kidLine).join("") + "</div>";
      }).join("") + "</div></div>";
  }).join("");
  return html;
}

/* ---------- 某个房间：孩子 + 房间问题（key = 楼阁|房号 或 不住宿 / 不住宿#老师 / 未分房） ---------- */
function drillRoom(key){
  var p = roomKeyParts(key);
  var no = p.no;
  var isNS = isNoStayRoom(no) || isNsRoomKey(key);
  var nsT = isNsRoomKey(key) ? progNsTeacher(key) : "";
  var r = isNsRoomKey(key) ? {} : (boardRoom(key) || {});
  var ks = boardKids(key);
  var leaders = boardLeaders(key);
  var iss = isNS ? [] : issuesOfRoom(key, PROG.issues);
  var pIss = isNS ? [] : issuesOfRoom(key, PROG.prevIssues);

  var done = 0, bad = 0, pbad = 0, hot = 0;
  ks.forEach(function(m){
    var c = PROG.checks[m.id];
    if(c){ done++; if(stBad(c.status)) bad++; }
    if(isBadCheck(PROG.prev[m.id])) pbad++;
    if(streakDays(m.id, PROG.day, PROG.hist) >= 2) hot++;
  });

  var houseTxt = houseNorm(r.house) || houseNorm(p.house) || "";
  var tch = roomTeacherOf(key, ks), tbrief = roomTeacherBrief(tch);
  var html = dBack() +
    '<div class="hd"><div><h2>' + (isNS ? esc(nsT ? NOSTAY + "（" + nsT + "）" : NOSTAY) : esc(roomDisplay(no, houseTxt))) + "</h2><p>" +
    (isNS ? (nsT ? "走读 · 不占真实房间，按生活老师分组照常查房" : "走读 · 不占真实房间，当作一组照常查房" + (tch ? " · 生活老师 " + esc(tch) : "")) :
      esc(houseTxt) + (r.floor ? " · " + r.floor + "F" : "") +
      " · 生活老师 " + esc(tbrief || "未指定")) +
    " · 队长 " + esc(leaders.length ? leaders.join(" / ") : "未指定") +
    "</p></div></div>" +
    '<div class="dstat">' + dStat(ks.length, isNS ? "本组人数" : "本房人数") + dStat(done, "已查") +
    dStat(ks.length - done, "还没查") + dStat(bad, "当晚异常", bad > 0) +
    dStat(pbad, "昨晚有状况", pbad > 0) + dStat(hot, "连续2天+", hot > 0) +
    (isNS ? "" : dStat(iss.length, "今晚房间问题", iss.length > 0)) + "</div>";

  html += '<div class="card"><h3>' + (isNS ? "不住宿的孩子" : "本房孩子") + '</h3><p class="sub">' +
    (ks.length ? "状态取自队长当晚的记录，带「昨」的是昨晚有状况的" : (isNS ? "这一组还没有孩子" : "这间房还没有孩子")) + "</p>" +
    (ks.length ? ks.map(kidLine).join("") : '<p class="tag">空房</p>') + "</div>";

  if(isNS) return html + '<p class="hint" style="margin-top:12px">「不住宿」不占房间，不涉及房间问题；孩子本人的状态照常登记、照常看。</p>';

  html += '<div class="card" style="margin-top:12px"><h3>房间问题</h3><p class="sub">记在房间上，不算到孩子头上</p>';
  var canDelIssue = can("record.del") && !PERIOD.ro;
  var canEditIssue = can("record.edit") && !PERIOD.ro;
  var issueAct = { edit: canEditIssue, del: canDelIssue };
  if(!iss.length && !pIss.length){
    html += '<p class="tag ok">今晚和昨晚都没有报过</p>';
  }else{
    html += iss.length ? issueTable(iss, issueAct) : '<p class="tag ok">今晚没有</p>';
    if(pIss.length){
      html += '<p class="sub" style="margin:12px 0 6px">昨晚（' + esc(PROG.prevDay || "—") + "）报过：" + "</p>" + issueTable(pIss, issueAct);
    }
  }
  html += "</div>";
  return html;
}
