/* ============================================================
   查房系统 · 返程方式 / 离营登记 / 工资查询
   - 生活老师端：返程方式（填离开时间 + 方式）、离营登记（点已离营，不可撤回）
   - 队长端：工资查询（只看到自己的明细与合计）
   - 后台：管理类 · 工资查询（大表录入，可改）；导师类 · 离营登记 / 返程方式（汇总）
   数据表：
     fy_departures：每个孩子一条（member_id），返程计划 plan_* + 实际离营 left_*
     fy_wages：每个员工每天一条（staff_key + day），白天 / 夜间金额
   ============================================================ */

var LV_MODES = [
  ["bus", "营地大巴"],
  ["parent", "家长来接"],
  ["rail", "高铁摆渡车"],
  ["air", "机场摆渡车"],
  ["other", "其他"]
];

var LV = {
  deps: {}, depReady: false, depLoad: null, depAt: 0,
  wages: [], wageReady: false, wageLoad: null, wageAt: 0,
  sub: "detail"
};

/* ---------- 小工具 ---------- */
function lvDate(ymd){
  var p = String(ymd || "").slice(0, 10).split("-");
  if(p.length !== 3) return String(ymd || "");
  return Number(p[1]) + "月" + Number(p[2]) + "日";
}
function lvMDHM(iso){
  if(!iso) return "";
  var d = new Date(iso);
  if(isNaN(d.getTime())) return String(iso).replace("T", " ").slice(0, 16);
  return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
}
function lvModeName(code){
  for(var i = 0; i < LV_MODES.length; i++) if(LV_MODES[i][0] === code) return LV_MODES[i][1];
  return code || "";
}
function lvId(pid, mid){ return "dep-" + pid + "-" + mid; }
function lvAmt(n){
  if(n == null) return "—";
  var v = Math.round(Number(n) * 100) / 100;
  return v.toLocaleString("zh-CN");
}
function lvNum(v){
  if(v === "" || v == null) return null;
  var n = Number(v);
  return isNaN(n) ? null : n;
}
function lvLoadingHtml(txt){
  return '<div class="lpad"><div class="card"><h3>' + esc(txt || "正在读取…") + "</h3></div></div>";
}
function lvNoKidsHtml(){
  return '<div class="lpad"><div class="card"><h3>名单里没有你名下的孩子</h3>' +
    '<p class="sub">可能管理员还没把「生活老师」一列写成你的名字，或者这一期名单还没导。找管理员确认一下名字写法。</p></div></div>';
}
function lvDep(mid){ return (LV.deps || {})[mid] || null; }
function lvPlanFilled(d){
  if(!d || !d.plan_time || !d.plan_mode) return false;
  if(d.plan_mode === "other" && !d.plan_other) return false;
  return true;
}

/* ---------- 数据加载 ---------- */
function lvLoadDeps(force){
  if(!force && LV.depReady) return Promise.resolve(LV.deps);
  if(LV.depLoad) return LV.depLoad;
  LV.depLoad = sel("fy_departures", "period_id", PERIOD.id).then(function(rows){
    var map = {};
    (rows || []).forEach(function(r){ if(r && r.member_id) map[String(r.member_id)] = r; });
    LV.deps = map; LV.depReady = true; LV.depAt = Date.now(); LV.depLoad = null;
    return map;
  }).catch(function(e){ LV.depLoad = null; throw e; });
  return LV.depLoad;
}
function lvLoadWages(force){
  if(!force && LV.wageReady) return Promise.resolve(LV.wages);
  if(LV.wageLoad) return LV.wageLoad;
  LV.wageLoad = sel("fy_wages", "period_id", PERIOD.id).then(function(rows){
    LV.wages = rows || []; LV.wageReady = true; LV.wageAt = Date.now(); LV.wageLoad = null;
    return LV.wages;
  }).catch(function(e){ LV.wageLoad = null; throw e; });
  return LV.wageLoad;
}

/* ============================================================
   生活老师端 · 返程方式
   ============================================================ */
function lvModeOptions(sel){
  var h = '<option value="">请选择</option>';
  LV_MODES.forEach(function(m){
    h += '<option value="' + m[0] + '"' + (sel === m[0] ? " selected" : "") + ">" + esc(m[1]) + "</option>";
  });
  return h;
}
function renderTeacherReturn(){
  var box = $("tBody");
  if(!box) return;
  if(!T.kids.length){ box.innerHTML = lvNoKidsHtml(); if($("tSync")) $("tSync").textContent = "共 0 人"; if($("tNote")) $("tNote").textContent = ""; return; }
  if(!LV.depReady){
    box.innerHTML = lvLoadingHtml("正在读取返程信息…");
    lvLoadDeps(true).then(function(){ if(T.tab === "return") renderTeacher(); })
      .catch(function(e){ if(T.tab === "return") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  var done = 0;
  T.kids.forEach(function(m){ if(lvPlanFilled(lvDep(m.id))) done++; });
  if($("tSync")) $("tSync").textContent = "共 " + T.kids.length + " 人 · 已填 " + done + " · 未填 " + (T.kids.length - done);
  if($("tNote")) $("tNote").textContent = "离开日期为每期最后一天 " + lvDate(PERIOD.end) + "，具体时间自己填；填完点保存";

  var html = '<div class="lvhead"><b>离开日期</b><span>' + esc(lvDate(PERIOD.end)) + '（本期最后一天）</span></div>';
  T.kids.forEach(function(m){
    var d = lvDep(m.id) || {};
    var mode = d.plan_mode || "";
    var filled = lvPlanFilled(d);
    html += '<div class="lvcard" data-lvcard="' + esc(m.id) + '">' +
      '<div class="lvtop"><b>' + esc(m.name) + '</b><span class="lvsub">' + esc(roomDisplay(m.room_no, m.house)) + '</span>' +
        '<span class="tag ' + (filled ? "ok" : "") + '">' + (filled ? "已填" : "未填") + "</span></div>" +
      '<div class="lvrow">' +
        '<label>离开时间<input type="time" data-lvtime="' + esc(m.id) + '" value="' + esc(d.plan_time || "") + '"></label>' +
        '<label>离开方式<select data-lvmode="' + esc(m.id) + '">' + lvModeOptions(mode) + "</select></label>" +
      "</div>" +
      '<div class="lvother' + (mode === "other" ? "" : " hidden") + '" data-lvotherwrap="' + esc(m.id) + '">' +
        '<input type="text" data-lvother="' + esc(m.id) + '" maxlength="40" placeholder="请填具体方式（例如：亲戚来接、打车）" value="' + esc(d.plan_other || "") + '"></div>' +
      '<div class="lvact"><button class="btn primary lvbtn" type="button" data-lvsave="' + esc(m.id) + '">保存</button>' +
        '<span class="lvmsg" data-lvmsg="' + esc(m.id) + '"></span></div></div>';
  });
  html += '<p class="hint" style="text-align:center;margin:14px 12px 0">离开日期已按每期最后一天固定；选「其他」时请把具体方式填在下面。改完再点保存即可覆盖。</p>';
  box.innerHTML = html;

  if(!box.__lvr){
    box.__lvr = 1;
    box.addEventListener("change", function(e){
      var t = e.target;
      if(t && t.getAttribute && t.getAttribute("data-lvmode")){
        var mid = t.getAttribute("data-lvmode");
        var w = box.querySelector('[data-lvotherwrap="' + mid + '"]');
        if(w) w.classList.toggle("hidden", t.value !== "other");
      }
    });
  }
  if(!box.__lvrc){
    box.__lvrc = 1;
    box.addEventListener("click", function(e){
      var t = e.target;
      while(t && t !== box && !(t.getAttribute && t.getAttribute("data-lvsave"))) t = t.parentNode;
      if(!t || t === box) return;
      lvSavePlan(t.getAttribute("data-lvsave"), t);
    });
  }
}
async function lvSavePlan(mid, btn){
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var m = null;
  T.kids.forEach(function(k){ if(String(k.id) === String(mid)) m = k; });
  if(!m) return;
  var box = $("tBody");
  var timeEl = box.querySelector('[data-lvtime="' + mid + '"]');
  var modeEl = box.querySelector('[data-lvmode="' + mid + '"]');
  var otherEl = box.querySelector('[data-lvother="' + mid + '"]');
  var msg = box.querySelector('[data-lvmsg="' + mid + '"]');
  var tv = (timeEl && timeEl.value || "").trim();
  var mv = (modeEl && modeEl.value || "").trim();
  var ov = (otherEl && otherEl.value || "").trim();
  function err(s){ if(msg) msg.textContent = s; }
  err("");
  if(!tv){ err("请选择离开时间（几点几分）"); return; }
  if(!/^\d{2}:\d{2}$/.test(tv)){ err("时间格式不对，例如 14:30"); return; }
  if(!mv){ err("请选择离开方式"); return; }
  if(mv === "other" && !ov){ err("选了「其他」，请把具体方式填上"); return; }
  if(mv !== "other") ov = "";
  if(btn){ btn.disabled = true; btn.textContent = "保存中…"; }
  try{
    var old = lvDep(mid) || {};
    var now = new Date().toISOString();
    var row = {
      id: lvId(PERIOD.id, mid), period_id: PERIOD.id, member_id: String(mid), member_name: m.name,
      room_no: m.room_no || "", teacher_name: m.teacher_name || "",
      plan_date: PERIOD.end, plan_time: tv, plan_mode: mv, plan_other: ov,
      plan_by: (auth.me && auth.me.name) || "", plan_at: now,
      left_at: old.left_at || null, left_by: old.left_by || null,
      updated_at: now
    };
    await TB("fy_departures").upsert([row], { onConflict: "id" });
    LV.deps[mid] = row;
    await audit("leave.plan", m.name + " 返程方式",
      { plan_time: old.plan_time || "", plan_mode: old.plan_mode || "", plan_other: old.plan_other || "" },
      { plan_time: tv, plan_mode: mv, plan_modeName: lvModeName(mv), plan_other: ov });
    renderTeacher();
    toast(m.name + " 返程方式已保存", "ok");
  }catch(e){
    err("保存失败：" + (e.message || "网络异常"));
    if(btn){ btn.disabled = false; btn.textContent = "保存"; }
  }
}

/* ============================================================
   生活老师端 · 离营登记（默认未离营；点了已离营自动记录时间，不可改回）
   ============================================================ */
function renderTeacherLeave(){
  var box = $("tBody");
  if(!box) return;
  if(!T.kids.length){ box.innerHTML = lvNoKidsHtml(); if($("tSync")) $("tSync").textContent = "共 0 人"; if($("tNote")) $("tNote").textContent = ""; return; }
  if(!LV.depReady){
    box.innerHTML = lvLoadingHtml("正在读取离营情况…");
    lvLoadDeps(true).then(function(){ if(T.tab === "leave") renderTeacher(); })
      .catch(function(e){ if(T.tab === "leave") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  var leftN = 0;
  T.kids.forEach(function(m){ if(lvDep(m.id) && lvDep(m.id).left_at) leftN++; });
  if($("tSync")) $("tSync").textContent = "共 " + T.kids.length + " 人 · 已离营 " + leftN + " · 未离营 " + (T.kids.length - leftN);
  if($("tNote")) $("tNote").textContent = "孩子走了点「已离营」，系统自动记录离营时间；点了不能改回";

  var html = "";
  T.kids.forEach(function(m){
    var d = lvDep(m.id) || {};
    var left = !!d.left_at;
    html += '<div class="lvcard lvleave' + (left ? " done" : "") + '">' +
      '<div class="lvtop"><b>' + esc(m.name) + '</b><span class="lvsub">' + esc(roomDisplay(m.room_no, m.house)) + '</span>' +
        (left ? '<span class="tag ok">已离营</span>' : '<span class="tag">未离营</span>') + "</div>";
    if(left){
      html += '<div class="lvtime">离营时间：<b>' + esc(lvMDHM(d.left_at)) + "</b>" +
        (d.left_by ? '<span class="lvby">登记人 ' + esc(d.left_by) + "</span>" : "") + "</div>";
    }else{
      html += '<div class="lvops"><button class="lvpill on" type="button" disabled>未离营</button>' +
        '<button class="lvpill go" type="button" data-lvleft="' + esc(m.id) + '">已离营</button></div>';
    }
    html += "</div>";
  });
  html += '<p class="hint" style="text-align:center;margin:14px 12px 0">点了「已离营」后按钮会消失，变成离营时间，不能再改回；点错了找管理员。</p>';
  box.innerHTML = html;

  if(!box.__lvlg){
    box.__lvlg = 1;
    box.addEventListener("click", function(e){
      var t = e.target;
      while(t && t !== box && !(t.getAttribute && t.getAttribute("data-lvleft"))) t = t.parentNode;
      if(!t || t === box) return;
      lvAskLeft(t.getAttribute("data-lvleft"), t);
    });
  }
}
async function lvAskLeft(mid, btn){
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var m = null;
  T.kids.forEach(function(k){ if(String(k.id) === String(mid)) m = k; });
  if(!m) return;
  var cur = lvDep(mid);
  if(cur && cur.left_at) return;
  var ok = window.confirm("确认「" + m.name + "」已离营？\n确认后系统记录当前时间，并且不能改回。");
  if(!ok) return;
  if(btn){ btn.disabled = true; btn.textContent = "提交中…"; }
  try{
    var old = cur || {};
    var now = new Date().toISOString();
    var row = {
      id: lvId(PERIOD.id, mid), period_id: PERIOD.id, member_id: String(mid), member_name: m.name,
      room_no: m.room_no || "", teacher_name: m.teacher_name || "",
      plan_date: old.plan_date || PERIOD.end, plan_time: old.plan_time || "", plan_mode: old.plan_mode || "",
      plan_other: old.plan_other || "", plan_by: old.plan_by || "", plan_at: old.plan_at || null,
      left_at: now, left_by: (auth.me && auth.me.name) || "", updated_at: now
    };
    await TB("fy_departures").upsert([row], { onConflict: "id" });
    LV.deps[mid] = row;
    await audit("leave.mark", m.name + " 离营", { left_at: null }, { left_at: now, by: row.left_by, member_id: String(mid) });
    renderTeacher();
    toast(m.name + " 已记为离营 · " + lvMDHM(now), "ok");
  }catch(e){
    if(btn){ btn.disabled = false; btn.textContent = "已离营"; }
    toast("提交失败：" + (e.message || "网络异常"), "bad");
  }
}

/* ============================================================
   工资查询（公共：人员、日历明细、按月合计）
   ============================================================ */
function lvStaffList(){
  var out = [], seen = {};
  DB.members.forEach(function(m){
    var t = String(m.teacher_name || "").trim();
    if(t && t !== "未分配" && !seen[t]){ seen[t] = 1; out.push({ key: t, name: t, role: "teacher", roleName: "生活老师", phone: "" }); }
  });
  out.forEach(function(s){
    for(var i = 0; i < DB.rooms.length; i++){
      if(String(DB.rooms[i].teacher_name || "").trim() === s.name && DB.rooms[i].teacher_phone){ s.phone = String(DB.rooms[i].teacher_phone); break; }
    }
  });
  DB.members.forEach(function(m){
    var l = String(m.leader_name || "").trim();
    if(l && l !== "未挂队长" && !seen[l]){ seen[l] = 1; out.push({ key: l, name: l, role: "leader", roleName: "队长", phone: "" }); }
  });
  return out;
}
function lvWageDays(){ return dayList(PERIOD.start, PERIOD.end); }
function lvWageMap(list){
  var map = {};
  (list || LV.wages || []).forEach(function(r){
    if(!r || !r.staff_key || !r.day) return;
    map[String(r.staff_key) + "|" + String(r.day).slice(0, 10)] = r;
  });
  return map;
}
function lvWageSummary(name){
  var map = lvWageMap(), days = lvWageDays(), months = {}, order = [];
  days.forEach(function(d){
    var r = map[name + "|" + d];
    if(!r) return;
    var a = lvNum(r.day_amt), b = lvNum(r.night_amt);
    if(a == null && b == null) return;
    var mk = d.slice(0, 7);
    if(!months[mk]){ months[mk] = { ym: mk, day: 0, night: 0 }; order.push(mk); }
    months[mk].day += (a || 0);
    months[mk].night += (b || 0);
  });
  order.sort();
  var out = order.map(function(mk){
    var x = months[mk];
    return { ym: mk, day: x.day, night: x.night, total: x.day + x.night };
  });
  var tot = { day: 0, night: 0, total: 0 };
  out.forEach(function(x){ tot.day += x.day; tot.night += x.night; tot.total += x.total; });
  return { months: out, total: tot };
}
function lvCalHtml(name){
  var map = lvWageMap(), days = lvWageDays();
  var months = [], mmap = {};
  days.forEach(function(d){
    var mk = d.slice(0, 7);
    if(!mmap[mk]){ mmap[mk] = []; months.push(mk); }
    mmap[mk].push(d);
  });
  var html = "";
  months.forEach(function(mk){
    var first = new Date(mk + "-01T00:00:00");
    var y = first.getFullYear(), mo = first.getMonth();
    var firstDow = (first.getDay() + 6) % 7;
    var cells = [];
    for(var i = 0; i < firstDow; i++) cells.push(null);
    mmap[mk].forEach(function(d){
      var idx = firstDow + Number(d.slice(8, 10)) - 1;
      while(cells.length <= idx) cells.push(null);
      cells[idx] = d;
    });
    while(cells.length % 7) cells.push(null);
    var grid = '<div class="wcal">';
    ["一", "二", "三", "四", "五", "六", "日"].forEach(function(w){ grid += '<div class="wcalh">周' + w + "</div>"; });
    cells.forEach(function(d){
      if(!d){ grid += '<div class="wcalc off"></div>'; return; }
      var r = map[name + "|" + d];
      var a = r ? lvNum(r.day_amt) : null, b = r ? lvNum(r.night_amt) : null;
      var has = a != null || b != null;
      grid += '<div class="wcalc' + (has ? " has" : "") + '"><b>' + (mo + 1) + "/" + Number(d.slice(8, 10)) + "</b>" +
        '<span class="wcd">白 ' + (a == null ? "—" : esc(lvAmt(a))) + "</span>" +
        '<span class="wcn">夜 ' + (b == null ? "—" : esc(lvAmt(b))) + "</span></div>";
    });
    grid += "</div>";
    html += '<div class="wmonth"><h4>' + y + " 年 " + (mo + 1) + " 月</h4>" + grid + "</div>";
  });
  return html;
}
function lvWageViewHtml(name){
  var sum = lvWageSummary(name);
  var any = sum.months.length > 0;
  var html = '<div class="lvseg" id="lvWageSeg">' +
    '<button type="button" data-lvsub="detail"' + (LV.sub === "detail" ? ' class="on"' : "") + ">明细</button>" +
    '<button type="button" data-lvsub="total"' + (LV.sub === "total" ? ' class="on"' : "") + ">合计</button></div>";
  if(LV.sub === "total"){
    html += '<div class="lvcard"><div class="lvtop"><b>按月合计</b><span class="lvsub">白天 + 夜间</span></div>';
    if(!any){
      html += '<p class="sub" style="margin:8px 0 0">还没有工资记录（' + esc(name) + "）</p>";
    }else{
      html += '<div class="tblwrap" style="border:0"><table><thead><tr><th>月份</th><th>白天合计</th><th>夜间合计</th><th>总计</th></tr></thead><tbody>';
      sum.months.forEach(function(x){
        html += "<tr><td>" + Number(x.ym.slice(5, 7)) + " 月</td><td>¥" + lvAmt(x.day) + "</td><td>¥" + lvAmt(x.night) +
          "</td><td><b>¥" + lvAmt(x.total) + "</b></td></tr>";
      });
      html += "</tbody><tfoot><tr><td><b>总计</b></td><td><b>¥" + lvAmt(sum.total.day) + "</b></td><td><b>¥" + lvAmt(sum.total.night) +
        "</b></td><td><b>¥" + lvAmt(sum.total.total) + "</b></td></tr></tfoot></table></div>";
    }
    html += "</div>";
  }else{
    html += '<div class="lvcard"><div class="lvtop"><b>每天明细</b><span class="lvsub">' + esc(lvDate(PERIOD.start)) + " 至 " + esc(lvDate(PERIOD.end)) + " · 白天 / 夜间</span></div>" +
      (any ? lvCalHtml(name) : '<p class="sub" style="margin:8px 0 0">还没有工资记录（' + esc(name) + "）</p>") + "</div>";
  }
  html += '<p class="hint" style="text-align:center;margin:12px 12px 0">只显示你自己的工资；明细由管理员在后台填写。</p>';
  return html;
}
function lvWageSegBind(container, rerender){
  var seg = container.querySelector("#lvWageSeg");
  if(!seg) return;
  seg.onclick = function(e){
    var t = e.target;
    while(t && t !== seg && !(t.getAttribute && t.getAttribute("data-lvsub"))) t = t.parentNode;
    if(!t || t === seg) return;
    var k = t.getAttribute("data-lvsub");
    if(k === LV.sub) return;
    LV.sub = k;
    rerender();
  };
}
function renderTeacherWage(){
  var box = $("tBody");
  if(!box) return;
  var name = String(T.bind || (auth.me && (auth.me.bind_key || auth.me.name)) || "").trim();
  if(!LV.wageReady){
    box.innerHTML = lvLoadingHtml("正在读取工资…");
    lvLoadWages(true).then(function(){ if(T.tab === "wage") renderTeacher(); })
      .catch(function(e){ if(T.tab === "wage") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  if($("tSync")) $("tSync").textContent = "工资查询 · 只显示你自己的";
  if($("tNote")) $("tNote").textContent = "明细 / 合计 · 数字由管理员在后台填写";
  box.innerHTML = '<div class="lpad">' + lvWageViewHtml(name) + "</div>";
  lvWageSegBind(box, renderTeacher);
}
function renderLeadWage(){
  var box = $("ldBody");
  if(!box) return;
  var name = String(LD.bind || (auth.me && (auth.me.name || auth.me.bind_key)) || "").trim();
  if($("ldCnt")) $("ldCnt").textContent = "工资查询";
  if($("ldBar")) $("ldBar").style.width = "0";
  if($("ldSync")) $("ldSync").textContent = "只显示你自己的工资";
  if(!LV.wageReady){
    box.innerHTML = lvLoadingHtml("正在读取工资…");
    lvLoadWages(true).then(function(){ if(LD.tab === "wage") renderLeader(); })
      .catch(function(e){ if(LD.tab === "wage") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  box.innerHTML = '<div class="lpad">' + lvWageViewHtml(name) + "</div>";
  lvWageSegBind(box, renderLeader);
}

/* ============================================================
   后台 · 导师类 · 离营登记（汇总只读）
   ============================================================ */
function lvSortedKids(){
  return DB.members.slice().sort(function(a, b){
    var ta = String(a.teacher_name || "未分配"), tb = String(b.teacher_name || "未分配");
    if(ta !== tb) return ta.localeCompare(tb, "zh");
    var c = cmpRoom(a, b);
    if(c) return c;
    return (a.seq || 0) - (b.seq || 0);
  });
}
function lvStatHtml(items){
  return '<div class="lvstats">' + items.map(function(x){
    return '<div class="lvstat' + (x.tone ? " " + x.tone : "") + '"><span>' + esc(x.label) + "</span><b>" + esc(x.value) + "</b></div>";
  }).join("") + "</div>";
}
function viewLeaveAdmin(){
  renderLeaveAdmin();
  return '<div class="empty"><b>正在读取离营情况</b>稍等一下</div>';
}
async function renderLeaveAdmin(){
  try{
    await lvLoadDeps(true);
    if(curTab !== "mentor_leave") return;
    var box = $("aMain"); if(!box) return;
    var kids = lvSortedKids(), leftN = 0;
    kids.forEach(function(m){ if(lvDep(m.id) && lvDep(m.id).left_at) leftN++; });
    var html = '<div class="hd"><div><h2>离营登记</h2><p>生活老师在手机上点「已离营」后这里实时显示；点了不能改回（只读汇总）。</p></div></div>' +
      lvStatHtml([
        { label: "营员总数", value: kids.length },
        { label: "已离营", value: leftN, tone: "ok" },
        { label: "未离营", value: kids.length - leftN }
      ]) +
      '<div class="tblwrap" style="margin-top:12px"><table><thead><tr><th>生活老师</th><th>营员</th><th>房号</th><th>状态</th><th>离营时间</th><th>登记人</th></tr></thead><tbody>';
    kids.forEach(function(m){
      var d = lvDep(m.id) || {};
      var left = !!d.left_at;
      html += "<tr><td>" + esc(m.teacher_name || "—") + "</td><td>" + esc(m.name) + "</td><td>" + esc(roomDisplay(m.room_no, m.house)) +
        '</td><td><span class="tag ' + (left ? "ok" : "") + '">' + (left ? "已离营" : "未离营") + "</span></td><td>" +
        (left ? esc(lvMDHM(d.left_at)) : "—") + "</td><td>" + esc(left ? (d.left_by || "—") : "—") + "</td></tr>";
    });
    html += "</tbody></table></div>";
    box.innerHTML = html;
  }catch(e){
    if(curTab === "mentor_leave"){
      var b = $("aMain");
      if(b) b.innerHTML = '<div class="hd"><div><h2>离营登记</h2></div></div><div class="note bad">读取失败：' + esc(e.message || "网络异常") + "</div>";
    }
  }
}

/* ============================================================
   后台 · 导师类 · 返程方式（汇总只读）
   ============================================================ */
function viewReturnAdmin(){
  renderReturnAdmin();
  return '<div class="empty"><b>正在读取返程方式</b>稍等一下</div>';
}
async function renderReturnAdmin(){
  try{
    await lvLoadDeps(true);
    if(curTab !== "mentor_return") return;
    var box = $("aMain"); if(!box) return;
    var kids = lvSortedKids(), done = 0;
    kids.forEach(function(m){ if(lvPlanFilled(lvDep(m.id))) done++; });
    var html = '<div class="hd"><div><h2>返程方式</h2><p>生活老师在手机上填写的孩子返程信息汇总；离开日期统一为每期最后一天 ' + esc(lvDate(PERIOD.end)) + "。</p></div></div>" +
      lvStatHtml([
        { label: "营员总数", value: kids.length },
        { label: "已填写", value: done, tone: "ok" },
        { label: "未填写", value: kids.length - done, tone: done < kids.length ? "warn" : "" }
      ]) +
      '<div class="tblwrap" style="margin-top:12px"><table><thead><tr><th>生活老师</th><th>营员</th><th>房号</th><th>离开时间</th><th>离开方式</th><th>其他说明</th><th>状态</th></tr></thead><tbody>';
    kids.forEach(function(m){
      var d = lvDep(m.id) || {};
      var filled = lvPlanFilled(d);
      var when = d.plan_time ? lvDate(d.plan_date || PERIOD.end) + " " + d.plan_time : "—";
      var mode = d.plan_mode ? lvModeName(d.plan_mode) : "—";
      html += "<tr><td>" + esc(m.teacher_name || "—") + "</td><td>" + esc(m.name) + "</td><td>" + esc(roomDisplay(m.room_no, m.house)) +
        "</td><td>" + esc(when) + "</td><td>" + esc(mode) + '</td><td class="wrap">' + esc(d.plan_other || "") +
        '</td><td><span class="tag ' + (filled ? "ok" : "") + '">' + (filled ? "已填" : "未填") + "</span></td></tr>";
    });
    html += "</tbody></table></div>";
    box.innerHTML = html;
  }catch(e){
    if(curTab === "mentor_return"){
      var b = $("aMain");
      if(b) b.innerHTML = '<div class="hd"><div><h2>返程方式</h2></div></div><div class="note bad">读取失败：' + esc(e.message || "网络异常") + "</div>";
    }
  }
}

/* ============================================================
   后台 · 管理类 · 工资查询（大表填写；生活老师 + 队长）
   ============================================================ */
function viewWageAdmin(){
  renderWageAdmin();
  return '<div class="empty"><b>正在读取工资表</b>稍等一下</div>';
}
async function renderWageAdmin(){
  try{
    await lvLoadWages(true);
    if(curTab !== "wages") return;
    var box = $("aMain"); if(!box) return;
    var staff = lvStaffList(), days = lvWageDays(), map = lvWageMap();
    var ro = !!PERIOD.ro;
    var html = '<div class="hd"><div><h2>工资查询</h2><p>' + esc(PERIOD.label) + " · 左侧是生活老师与队长的姓名、联系方式（系统读取）；后面按天填白天 / 夜间工资（元），填完点「确定保存」，以后可随时再改。后勤人员后续加入。</p></div>" +
      '<button class="btn primary sm2" id="wgSaveTop"' + (ro ? " disabled" : "") + ">确定保存</button></div>";
    if(ro) html += '<div class="note" style="margin-bottom:12px">正在看往期存档：工资表只能看，不能改。</div>';
    if(!staff.length){
      html += '<div class="note">名单里还没有生活老师或队长，无法填写工资。</div>';
      box.innerHTML = html; wireWageAdmin(); return;
    }
    html += '<div class="tblwrap wgtblwrap"><table class="wgtbl"><thead><tr>' +
      '<th class="wgnm" rowspan="2">姓名</th><th rowspan="2">身份</th><th class="wgph" rowspan="2">联系方式</th>';
    days.forEach(function(d){
      var dt = new Date(d + "T00:00:00");
      var wk = "日一二三四五六".charAt(dt.getDay());
      html += '<th colspan="2" class="wgday">' + (dt.getMonth() + 1) + "/" + dt.getDate() + " 周" + wk + "</th>";
    });
    html += '<th colspan="3" class="wgsum">合计</th></tr><tr>';
    days.forEach(function(){ html += '<th class="wgsub">白天</th><th class="wgsub">夜间</th>'; });
    html += '<th class="wgsub">白天</th><th class="wgsub">夜间</th><th class="wgsub">总计</th></tr></thead><tbody>';
    staff.forEach(function(s){
      html += '<tr><td class="wgnm"><b>' + esc(s.name) + '</b></td><td><span class="tag ' + (s.role === "leader" ? "b" : "") + '">' + esc(s.roleName) + '</span></td><td class="wgph">' + esc(s.phone || "—") + "</td>";
      days.forEach(function(d){
        var r = map[s.key + "|" + d] || {};
        html += '<td><input class="wgin" type="number" min="0" step="0.01" inputmode="decimal" placeholder="—" data-wg="' + esc(s.key + "|" + d + "|d") + '" value="' + esc(r.day_amt == null ? "" : r.day_amt) + '"' + (ro ? " disabled" : "") + "></td>" +
          '<td><input class="wgin" type="number" min="0" step="0.01" inputmode="decimal" placeholder="—" data-wg="' + esc(s.key + "|" + d + "|n") + '" value="' + esc(r.night_amt == null ? "" : r.night_amt) + '"' + (ro ? " disabled" : "") + "></td>";
      });
      html += '<td class="wgsumc" data-wgsum="' + esc(s.key + "|d") + '">¥0</td><td class="wgsumc" data-wgsum="' + esc(s.key + "|n") + '">¥0</td><td class="wgsumc" data-wgsum="' + esc(s.key + "|t") + '">¥0</td></tr>';
    });
    html += "</tbody></table></div>" +
      '<div class="wgfw"><div class="tqops"><button class="btn primary" style="width:auto;margin:0" id="wgSave"' + (ro ? " disabled" : "") + ">确定保存</button>" +
      '<span class="tqstat" id="wgStat">共 ' + staff.length + " 人 × " + days.length + " 天；只填有工资的格子，空着按没填算</span></div></div>";
    box.innerHTML = html;
    wireWageAdmin();
    wgRecalc();
  }catch(e){
    if(curTab === "wages"){
      var b = $("aMain");
      if(b) b.innerHTML = '<div class="hd"><div><h2>工资查询</h2></div></div><div class="note bad">读取失败：' + esc(e.message || "网络异常") + "</div>";
    }
  }
}
function wireWageAdmin(){
  var box = $("aMain");
  if(!box || box.__wgBound) return;
  box.__wgBound = 1;
  box.addEventListener("input", function(e){
    if(e.target && e.target.getAttribute && e.target.getAttribute("data-wg")) wgRecalc();
  });
  box.addEventListener("click", function(e){
    var t = e.target;
    if(t && (t.id === "wgSave" || t.id === "wgSaveTop")) saveWageTable();
  });
}
function wgRecalc(){
  var box = $("aMain");
  if(!box) return;
  var sum = {};
  var ins = box.querySelectorAll("input[data-wg]");
  for(var i = 0; i < ins.length; i++){
    var parts = String(ins[i].getAttribute("data-wg")).split("|");
    var v = ins[i].value === "" ? 0 : Number(ins[i].value);
    if(isNaN(v) || v < 0) v = 0;
    var k = parts[0];
    if(!sum[k]) sum[k] = { d: 0, n: 0 };
    if(parts[2] === "d") sum[k].d += v; else sum[k].n += v;
  }
  var outs = box.querySelectorAll("[data-wgsum]");
  for(var j = 0; j < outs.length; j++){
    var sp = String(outs[j].getAttribute("data-wgsum")).split("|");
    var s = sum[sp[0]] || { d: 0, n: 0 };
    var val = sp[1] === "d" ? s.d : (sp[1] === "n" ? s.n : s.d + s.n);
    outs[j].textContent = "¥" + lvAmt(val);
  }
}
async function saveWageTable(){
  if(PERIOD.ro){ toast("往期存档不能改", "bad"); return; }
  var box = $("aMain");
  if(!box) return;
  var staff = lvStaffList(), days = lvWageDays();
  var inputs = box.querySelectorAll("input[data-wg]");
  var vals = {};
  for(var i = 0; i < inputs.length; i++){
    var k = inputs[i].getAttribute("data-wg");
    var v = String(inputs[i].value == null ? "" : inputs[i].value).trim();
    if(v !== "" && (isNaN(Number(v)) || Number(v) < 0)){
      toast("金额只能填不小于 0 的数字", "bad");
      try{ inputs[i].focus(); }catch(e){}
      return;
    }
    vals[k] = v;
  }
  var now = new Date().toISOString();
  var by = (auth.me && auth.me.name) || "管理员";
  var rows = [];
  staff.forEach(function(s){
    days.forEach(function(d){
      var id = "wg-" + PERIOD.id + "-" + s.key + "-" + d;
      rows.push({
        id: id, period_id: PERIOD.id, staff_key: s.key, staff_name: s.name, role: s.role,
        phone: s.phone || "", day: d,
        day_amt: vals[s.key + "|" + d + "|d"] || "",
        night_amt: vals[s.key + "|" + d + "|n"] || "",
        updated_at: now, updated_by: by
      });
    });
  });
  var btns = [$("wgSave"), $("wgSaveTop")];
  btns.forEach(function(b){ if(b){ b.disabled = true; b.textContent = "保存中…"; } });
  var beforeN = (LV.wages || []).length;
  try{
    await TB("fy_wages").upsert(rows, { onConflict: "id" });
    await lvLoadWages(true);
    await audit("wage.save", "工资表 " + PERIOD.label, { rows: beforeN }, { rows: rows.length, people: staff.length, days: days.length, updatedBy: by });
    if(curTab === "wages") await renderWageAdmin();
    toast("工资表已保存（" + staff.length + " 人 × " + days.length + " 天）", "ok");
  }catch(e){
    toast("保存失败：" + (e.message || "网络异常"), "bad");
    btns.forEach(function(b){ if(b){ b.disabled = false; b.textContent = "确定保存"; } });
  }
}
