/* ============================================================
   查房系统 · 来程登记 / 返程方式 / 离营登记 / 工资查询
   - 生活老师端：来程登记（迭代 46，选来程方式；家长自行送 / 高铁太子城接驳车要填时间；其它必填具体方式，迭代 54 加强校验）、
                 返程方式（填离开时间 + 方式；其它必填）、离营登记（迭代 54：只留一个「已离营」按钮，点完显示离营时间，不可撤回）
   - 队长端：来程 / 返程（只读看本队孩子的填写内容 + 按方式统计 + 未填人数）、离营（有 leave.clear 可清空）、工资查询
   - 后台：管理类 · 工资查询（大表录入，可改）；导师类 · 来程登记 / 返程方式 / 离营登记（汇总 + 按方式统计；
           迭代 54 起有「清除登记状态」权限 status.clear 的账号可清除已填状态，供生活老师重填）
   工资按「月」为单位（month=YYYY-MM）：明细是整月日历，后台大表整月填写，导出也按月
   数据表：
     fy_departures：每个孩子一条（member_id），返程计划 plan_* + 实际离营 left_*
     fy_pickups：每个孩子一条（member_id），来程 plan_*；id = pk-<期>-<member_id>
     fy_wages：每个员工每天一条（month + staff_key + day），白天 / 夜间金额；id = wg-<月>-<姓名>-<日期>
     fy_staff：人员联系方式补充（姓名 → 电话 / 身份），系统抓不到电话的人（如走读生老师、后勤）在后台大表里手填后存这里
   ============================================================ */

/* 返程方式（迭代 46 改预设）：营员离开营地怎么走 */
var LV_MODES = [
  ["bus", "营地大巴车"],
  ["parent", "家长自行接"],
  ["rail", "高铁太子城接驳车"],
  ["bjs", "北京南站接驳车（11:20）"],
  ["air1", "首都机场接驳车（12:15）"],
  ["dax", "大兴机场接驳车（13:15）"],
  ["air2", "首都机场接驳车（13:45）"],
  ["other", "其它"]
];
/* 迭代 46 之前的旧选项编码，仅用于历史数据显示（air = 机场摆渡车） */
var LV_OLD_MODES = { air: "机场摆渡车" };
/* 来程方式（迭代 46 新增）：营员怎么来营；家长自行送 / 高铁太子城接驳车 要填具体时间，其它要自填内容 */
var LV_PICK_MODES = [
  ["bus", "营地大巴车"],
  ["parent", "家长自行送"],
  ["rail", "高铁太子城接驳车"],
  ["air2045", "首都机场接驳车（20:45）"],
  ["bjs2100", "北京南站接驳车（21:00）"],
  ["air2215", "首都机场接驳车（22:15）"],
  ["dax2230", "大兴机场接驳车（22:30）"],
  ["other", "其它"]
];
var LV_PICK_TIME = { parent: 1, rail: 1 };

var LV = {
  deps: {}, depReady: false, depLoad: null, depAt: 0,
  picks: {}, pickReady: false, pickLoad: null, pickAt: 0,
  wages: [], wageReady: false, wageLoad: null, wageAt: 0,
  staff: [], staffReady: false, staffLoad: null,
  sub: "detail", wm: ""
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
  if(LV_OLD_MODES[code]) return LV_OLD_MODES[code];
  return code || "";
}
function lvPickModeName(code){
  for(var i = 0; i < LV_PICK_MODES.length; i++) if(LV_PICK_MODES[i][0] === code) return LV_PICK_MODES[i][1];
  return code || "";
}
function lvPickNeedTime(code){ return !!LV_PICK_TIME[code]; }
function lvId(pid, mid){ return "dep-" + pid + "-" + mid; }
function lvPickId(pid, mid){ return "pk-" + pid + "-" + mid; }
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
function lvPick(mid){ return (LV.picks || {})[mid] || null; }
function lvPickFilled(d){
  if(!d || !d.plan_mode) return false;
  if(d.plan_mode === "other" && !d.plan_other) return false;
  if(lvPickNeedTime(d.plan_mode) && !d.plan_time) return false;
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
function lvLoadPicks(force){
  if(!force && LV.pickReady) return Promise.resolve(LV.picks);
  if(LV.pickLoad) return LV.pickLoad;
  LV.pickLoad = sel("fy_pickups", "period_id", PERIOD.id).then(function(rows){
    var map = {};
    (rows || []).forEach(function(r){ if(r && r.member_id) map[String(r.member_id)] = r; });
    LV.picks = map; LV.pickReady = true; LV.pickAt = Date.now(); LV.pickLoad = null;
    return map;
  }).catch(function(e){ LV.pickLoad = null; throw e; });
  return LV.pickLoad;
}
function lvLoadWages(force){
  if(!force && LV.wageReady) return Promise.resolve(LV.wages);
  if(LV.wageLoad) return LV.wageLoad;
  /* 工资按月存，不按期过滤：一次取回全部（每人每天一行，几个月也就几百行），按 month 在前端分组 */
  LV.wageLoad = sel("fy_wages").then(function(rows){
    LV.wages = rows || []; LV.wageReady = true; LV.wageAt = Date.now(); LV.wageLoad = null;
    return LV.wages;
  }).catch(function(e){ LV.wageLoad = null; throw e; });
  return LV.wageLoad;
}
function lvLoadStaff(force){
  if(!force && LV.staffReady) return Promise.resolve(LV.staff);
  if(LV.staffLoad) return LV.staffLoad;
  LV.staffLoad = sel("fy_staff").then(function(rows){
    LV.staff = rows || []; LV.staffReady = true; LV.staffLoad = null;
    return LV.staff;
  }).catch(function(e){ LV.staffLoad = null; LV.staff = []; LV.staffReady = true; return LV.staff; });
  return LV.staffLoad;
}

/* ============================================================
   生活老师端 · 返程方式
   ============================================================ */
function lvModeOptions(sel){
  var h = '<option value="">请选择</option>';
  var known = false;
  LV_MODES.forEach(function(m){
    if(sel === m[0]) known = true;
    h += '<option value="' + m[0] + '"' + (sel === m[0] ? " selected" : "") + ">" + esc(m[1]) + "</option>";
  });
  /* 历史数据里旧选项（如 机场摆渡车）：保留原值并标「旧选项」，不悄悄丢掉 */
  if(sel && !known) h += '<option value="' + esc(sel) + '" selected>' + esc(lvModeName(sel)) + "（旧选项）</option>";
  return h;
}
function lvPickModeOptions(sel){
  var h = '<option value="">请选择</option>';
  LV_PICK_MODES.forEach(function(m){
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

  var html = kqBar("teacher") + '<div class="lvhead"><b>离开日期</b><span>' + esc(lvDate(PERIOD.end)) + '（本期最后一天）</span></div>';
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
  html += '<p class="hint" style="text-align:center;margin:14px 12px 0">离开日期已按每期最后一天固定；选「其它」时请把具体方式填在下面。改完再点保存即可覆盖。</p>';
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
  if(mv === "other" && !ov){ err("选了「其它」，请把具体方式填上"); return; }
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
   生活老师端 · 来程登记（迭代 46）
   每个孩子选来程方式；选「家长自行送 / 高铁太子城接驳车」要填具体时间；「其它」自填内容
   ============================================================ */
function renderTeacherPickup(){
  var box = $("tBody");
  if(!box) return;
  if(!T.kids.length){ box.innerHTML = lvNoKidsHtml(); if($("tSync")) $("tSync").textContent = "共 0 人"; if($("tNote")) $("tNote").textContent = ""; return; }
  if(!LV.pickReady){
    box.innerHTML = lvLoadingHtml("正在读取来程信息…");
    lvLoadPicks(true).then(function(){ if(T.tab === "pickup") renderTeacher(); })
      .catch(function(e){ if(T.tab === "pickup") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  var done = 0;
  T.kids.forEach(function(m){ if(lvPickFilled(lvPick(m.id))) done++; });
  if($("tSync")) $("tSync").textContent = "共 " + T.kids.length + " 人 · 已填 " + done + " · 未填 " + (T.kids.length - done);
  if($("tNote")) $("tNote").textContent = "选孩子的来程方式；选「家长自行送 / 高铁太子城接驳车」要填具体时间；选「其它」自己填内容";

  var html = kqBar("teacher");
  T.kids.forEach(function(m){
    var d = lvPick(m.id) || {};
    var mode = d.plan_mode || "";
    var filled = lvPickFilled(d);
    var needT = lvPickNeedTime(mode);
    html += '<div class="lvcard" data-lvpcard="' + esc(m.id) + '">' +
      '<div class="lvtop"><b>' + esc(m.name) + '</b><span class="lvsub">' + esc(roomDisplay(m.room_no, m.house)) + '</span>' +
        '<span class="tag ' + (filled ? "ok" : "") + '">' + (filled ? "已填" : "未填") + "</span></div>" +
      '<div class="lvrow lvprow">' +
        '<label>来程方式<select data-lvpmode="' + esc(m.id) + '">' + lvPickModeOptions(mode) + "</select></label>" +
        '<label class="lvptime' + (needT ? "" : " hidden") + '" data-lvptimewrap="' + esc(m.id) + '">具体时间（几点）<input type="time" data-lvptime="' + esc(m.id) + '" value="' + esc(d.plan_time || "") + '"></label>' +
      "</div>" +
      '<div class="lvother' + (mode === "other" ? "" : " hidden") + '" data-lvpotherwrap="' + esc(m.id) + '">' +
        '<input type="text" data-lvpother="' + esc(m.id) + '" maxlength="40" required aria-required="true" placeholder="必填：请填具体方式（例如：亲戚送来、打车）" value="' + esc(d.plan_other || "") + '">' +
        '<div class="lvreq">选了「其它」必须填写具体方式，不填不能保存</div></div>' +
      '<div class="lvact"><button class="btn primary lvbtn" type="button" data-lvpsave="' + esc(m.id) + '">保存</button>' +
        '<span class="lvmsg" data-lvpmsg="' + esc(m.id) + '"></span></div></div>';
  });
  html += '<p class="hint" style="text-align:center;margin:14px 12px 0">来程方式里带时间的班次不用再填时间；「家长自行送」「高铁太子城接驳车」要填几点到；选「其它」必须把具体方式填上（不填保存不了）。改完再点保存即可覆盖。</p>';
  box.innerHTML = html;

  if(!box.__lvp){
    box.__lvp = 1;
    box.addEventListener("change", function(e){
      var t = e.target;
      if(t && t.getAttribute && t.getAttribute("data-lvpmode")){
        var mid = t.getAttribute("data-lvpmode");
        var w = box.querySelector('[data-lvptimewrap="' + mid + '"]');
        if(w) w.classList.toggle("hidden", !lvPickNeedTime(t.value));
        var w2 = box.querySelector('[data-lvpotherwrap="' + mid + '"]');
        if(w2) w2.classList.toggle("hidden", t.value !== "other");
        var oi = box.querySelector('[data-lvpother="' + mid + '"]');
        if(oi) oi.classList.remove("bad");
      }
    });
  }
  if(!box.__lvpi){
    box.__lvpi = 1;
    box.addEventListener("input", function(e){
      var t = e.target;
      if(t && t.getAttribute && t.getAttribute("data-lvpother")) t.classList.remove("bad");
    });
  }
  if(!box.__lvpc){
    box.__lvpc = 1;
    box.addEventListener("click", function(e){
      var t = e.target;
      while(t && t !== box && !(t.getAttribute && t.getAttribute("data-lvpsave"))) t = t.parentNode;
      if(!t || t === box) return;
      lvSavePick(t.getAttribute("data-lvpsave"), t);
    });
  }
}
async function lvSavePick(mid, btn){
  if(PERIOD.ro) return toast("往期存档只能看，不能改", "bad");
  var m = null;
  T.kids.forEach(function(k){ if(String(k.id) === String(mid)) m = k; });
  if(!m) return;
  var box = $("tBody");
  var modeEl = box.querySelector('[data-lvpmode="' + mid + '"]');
  var timeEl = box.querySelector('[data-lvptime="' + mid + '"]');
  var otherEl = box.querySelector('[data-lvpother="' + mid + '"]');
  var msg = box.querySelector('[data-lvpmsg="' + mid + '"]');
  var mv = (modeEl && modeEl.value || "").trim();
  var tv = lvPickNeedTime(mv) ? (timeEl && timeEl.value || "").trim() : "";
  var ov = (otherEl && otherEl.value || "").trim();
  function err(s){ if(msg) msg.textContent = s; }
  err("");
  if(otherEl) otherEl.classList.remove("bad");
  if(!mv){ err("请选择来程方式"); return; }
  if(lvPickNeedTime(mv)){
    if(!tv){ err("选了「" + lvPickModeName(mv) + "」，请填具体时间（几点）"); return; }
    if(!/^\d{2}:\d{2}$/.test(tv)){ err("时间格式不对，例如 14:30"); return; }
  }
  if(mv === "other"){
    if(!ov){
      err("选了「其它」，必须填写具体方式才能保存");
      if(otherEl){
        otherEl.classList.add("bad");
        try{ otherEl.focus(); }catch(e){}
      }
      return;
    }
  }
  if(mv !== "other") ov = "";
  if(btn){ btn.disabled = true; btn.textContent = "保存中…"; }
  try{
    var old = lvPick(mid) || {};
    var now = new Date().toISOString();
    var row = {
      id: lvPickId(PERIOD.id, mid), period_id: PERIOD.id, member_id: String(mid), member_name: m.name,
      room_no: m.room_no || "", teacher_name: m.teacher_name || "",
      plan_time: tv, plan_mode: mv, plan_other: ov,
      plan_by: (auth.me && auth.me.name) || "", plan_at: now, updated_at: now
    };
    await TB("fy_pickups").upsert([row], { onConflict: "id" });
    LV.picks[mid] = row;
    await audit("pickup.save", m.name + " 来程方式",
      { plan_time: old.plan_time || "", plan_mode: old.plan_mode || "", plan_other: old.plan_other || "" },
      { plan_time: tv, plan_mode: mv, plan_modeName: lvPickModeName(mv), plan_other: ov });
    renderTeacher();
    toast(m.name + " 来程方式已保存", "ok");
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

  var html = kqBar("teacher");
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
      /* 迭代 54：只保留一个「已离营」按钮；点完变成上面的离营时间，不再显示「未离营」按钮 */
      html += '<div class="lvops"><button class="lvpill go" type="button" data-lvleft="' + esc(m.id) + '">已离营</button></div>';
    }
    html += "</div>";
  });
  html += '<p class="hint" style="text-align:center;margin:14px 12px 0">点「已离营」后按钮变成孩子离开的时间，不能再改回；点错了找管理员（有「清除登记状态」权限的）清除。</p>';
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
  var ok = window.confirm("确认「" + m.name + "」已离营？\n确认后系统记录当前时间为离营时间，并且不能改回（点错了找管理员清除）。");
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
   工资查询（公共：按月；人员 / 日历明细 / 按月合计）
   ============================================================ */
function lvThisMonth(){
  var d = new Date();
  return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2);
}
function lvMonthOk(ym){ return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || "")); }
function lvCurMonth(){
  if(!lvMonthOk(LV.wm)) LV.wm = lvThisMonth();
  return LV.wm;
}
function lvMonthShift(ym, n){
  var p = String(ym || lvThisMonth()).split("-");
  var d = new Date(Number(p[0]), Number(p[1]) - 1 + n, 1);
  return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2);
}
function lvMonthLabel(ym){
  var p = String(ym || "").split("-");
  return p[0] + " 年 " + Number(p[1]) + " 月";
}
function lvMonthDays(ym){
  if(!lvMonthOk(ym)) return [];
  var p = String(ym).split("-"), y = Number(p[0]), m = Number(p[1]);
  var last = new Date(y, m, 0).getDate(), out = [];
  for(var d = 1; d <= last; d++) out.push(ym + "-" + ("0" + d).slice(-2));
  return out;
}
function lvRowMonth(r){ return String((r && (r.month || String(r.day || "").slice(0, 7))) || "").slice(0, 7); }
function lvBadStaff(n){
  n = String(n || "").trim();
  return !n || n === "未分配" || n === "未挂队长" || n === "无" || n === "暂无" || n === "—" || n === "-" || n === "／" || n === "/";
}
function lvRoleName(r){
  if(r === "teacher") return "生活老师";
  if(r === "leader") return "队长";
  return r || "其他";
}
/* 人员名单 = 生活老师（teacher_name 去重）+ 队长（leader_name 去重）+ fy_staff 里补充的人（如后勤）；
   联系方式：fy_staff 有手动填过的优先；否则生活老师取 fy_rooms.teacher_phone；取不到留空，后台大表可手填 */
function lvStaffList(){
  var out = [], seen = {}, ov = {};
  (LV.staff || []).forEach(function(r){ if(r && r.name) ov[String(r.name).trim()] = r; });
  function add(name, role, roleName){
    name = String(name || "").trim();
    if(lvBadStaff(name) || seen[name]) return;
    seen[name] = 1;
    var o = ov[name];
    var manual = !!(o && o.phone != null && String(o.phone) !== "");
    out.push({ key: name, name: name, role: role, roleName: roleName,
      phone: manual ? String(o.phone) : "", manual: manual,
      /* 迭代 75：系数（后台工资表「系数」列手填，存 fy_staff.coef，手机端查工资也显示） */
      coef: (o && o.coef != null) ? String(o.coef) : "" });
  }
  DB.members.forEach(function(m){ add(m.teacher_name, "teacher", "生活老师"); });
  DB.members.forEach(function(m){ add(m.leader_name, "leader", "队长"); });
  (LV.staff || []).forEach(function(r){
    var n = r && r.name ? String(r.name).trim() : "";
    if(!lvBadStaff(n) && !seen[n]){
      seen[n] = 1;
      out.push({ key: n, name: n, role: r.role || "other", roleName: lvRoleName(r.role),
        phone: r.phone == null ? "" : String(r.phone), manual: true,
        coef: r.coef == null ? "" : String(r.coef) });
    }
  });
  out.forEach(function(s){
    if(s.manual || s.role !== "teacher") return;
    for(var i = 0; i < DB.rooms.length; i++){
      var rm = DB.rooms[i];
      if(String(rm.teacher_name || "").trim() === s.name && rm.teacher_phone){ s.phone = String(rm.teacher_phone); break; }
    }
  });
  return out;
}
/* 迭代 75：某人的系数（fy_staff.coef；没填返回空串） */
function lvCoefOf(name){
  var n = String(name || "").trim();
  if(!n) return "";
  var list = LV.staff || [];
  for(var i = 0; i < list.length; i++){
    if(String((list[i] && list[i].name) || "").trim() === n){
      return list[i].coef == null ? "" : String(list[i].coef);
    }
  }
  return "";
}
function lvWageMap(ym, list){
  var map = {};
  (list || LV.wages || []).forEach(function(r){
    if(!r || !r.staff_key || !r.day) return;
    if(ym && lvRowMonth(r) !== ym) return;
    map[String(r.staff_key) + "|" + String(r.day).slice(0, 10)] = r;
  });
  return map;
}
/* 某人的全部月份汇总（以月为单位：每月白天合计 / 夜间合计 / 月总计 + 总计） */
function lvWageSummary(name){
  var months = {}, order = [];
  (LV.wages || []).forEach(function(r){
    if(!r || String(r.staff_key || "") !== name || !r.day) return;
    var a = lvNum(r.day_amt), b = lvNum(r.night_amt);
    if(a == null && b == null) return;
    var mk = lvRowMonth(r);
    if(!lvMonthOk(mk)) return;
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
/* 某月整月日历（周一到周日；每天白天 / 夜间两格） */
function lvCalHtml(name, ym){
  ym = ym || lvCurMonth();
  var map = lvWageMap(ym);
  var days = lvMonthDays(ym);
  var y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7)) - 1;
  var first = new Date(y, mo, 1);
  var firstDow = (first.getDay() + 6) % 7;
  var cells = [];
  for(var i = 0; i < firstDow; i++) cells.push(null);
  days.forEach(function(d){ cells.push(d); });
  while(cells.length % 7) cells.push(null);
  var grid = '<div class="wcal">';
  ["一", "二", "三", "四", "五", "六", "日"].forEach(function(w){ grid += '<div class="wcalh">周' + w + "</div>"; });
  /* 迭代 46 显示规则：有白天就显示「白 X」，有夜间就显示「夜 Y」；两样都没有就只留日期、下面空白；
     日历本身整月都在，没有工资的日期照样显示日期，只是下面不写「白 / 夜」 */
  cells.forEach(function(d){
    if(!d){ grid += '<div class="wcalc off"></div>'; return; }
    var r = map[name + "|" + d];
    var a = r ? lvNum(r.day_amt) : null, b = r ? lvNum(r.night_amt) : null;
    var has = a != null || b != null;
    var inner = "";
    if(a != null) inner += '<span class="wcd">白 ' + esc(lvAmt(a)) + "</span>";
    if(b != null) inner += '<span class="wcn">夜 ' + esc(lvAmt(b)) + "</span>";
    grid += '<div class="wcalc' + (has ? " has" : "") + '"><b>' + (mo + 1) + "/" + Number(d.slice(8, 10)) + "</b>" + inner + "</div>";
  });
  grid += "</div>";
  return '<div class="wmonth"><h4>' + y + " 年 " + (mo + 1) + " 月</h4>" + grid + "</div>";
}
function lvWageViewHtml(name){
  var ym = lvCurMonth();
  var sum = lvWageSummary(name);
  var any = sum.months.length > 0;
  var mhas = sum.months.some(function(x){ return x.ym === ym; });
  var html = '<div class="lvmon">' +
    '<button type="button" data-lvmon="-1">‹ 上月</button>' +
    '<b>' + esc(lvMonthLabel(ym)) + '</b>' +
    '<button type="button" data-lvmon="1">下月 ›</button></div>';
  /* 迭代 75：系数（管理员在后台工资表「系数」列填的，空着不显示） */
  var coef = lvCoefOf(name);
  if(coef !== ""){
    html += '<div class="lvcoef"><span>系数</span><b>' + esc(coef) + "</b></div>";
  }
  html += '<div class="lvseg" id="lvWageSeg">' +
    '<button type="button" data-lvsub="detail"' + (LV.sub === "detail" ? ' class="on"' : "") + ">明细</button>" +
    '<button type="button" data-lvsub="total"' + (LV.sub === "total" ? ' class="on"' : "") + ">合计</button></div>";
  if(LV.sub === "total"){
    html += '<div class="lvcard"><div class="lvtop"><b>按月合计</b><span class="lvsub">白天 + 夜间</span></div>';
    if(!any){
      html += '<p class="sub" style="margin:8px 0 0">还没有工资记录（' + esc(name) + "）</p>";
    }else{
      html += '<div class="tblwrap" style="border:0"><table><thead><tr><th>月份</th><th>白天合计</th><th>夜间合计</th><th>月总计</th></tr></thead><tbody>';
      sum.months.forEach(function(x){
        html += "<tr><td>" + Number(x.ym.slice(0, 4)) + " 年 " + Number(x.ym.slice(5, 7)) + " 月</td><td>¥" + lvAmt(x.day) +
          "</td><td>¥" + lvAmt(x.night) + "</td><td><b>¥" + lvAmt(x.total) + "</b></td></tr>";
      });
      html += "</tbody><tfoot><tr><td><b>总计</b></td><td><b>¥" + lvAmt(sum.total.day) + "</b></td><td><b>¥" + lvAmt(sum.total.night) +
        "</b></td><td><b>¥" + lvAmt(sum.total.total) + "</b></td></tr></tfoot></table></div>";
    }
    html += "</div>";
  }else{
    html += '<div class="lvcard"><div class="lvtop"><b>每天明细</b><span class="lvsub">' + esc(lvMonthLabel(ym)) + " · 白天 / 夜间</span></div>" +
      (mhas ? "" : '<p class="sub" style="margin:8px 0 0">' + esc(lvMonthLabel(ym)) + " 还没有工资记录（" + esc(name) + "）</p>") +
      lvCalHtml(name, ym) + "</div>";
  }
  html += '<p class="hint" style="text-align:center;margin:12px 12px 0">只显示你自己的工资；工资以月为单位，明细由管理员在后台填写。</p>';
  return html;
}
function lvWageBind(container, rerender){
  var seg = container.querySelector("#lvWageSeg");
  if(seg){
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
  var ms = container.querySelectorAll("[data-lvmon]");
  for(var i = 0; i < ms.length; i++){
    ms[i].onclick = function(){
      var dir = Number(this.getAttribute("data-lvmon")) || 0;
      if(!dir) return;
      LV.wm = lvMonthShift(lvCurMonth(), dir);
      rerender();
    };
  }
}
var lvWageSegBind = lvWageBind;
function renderTeacherWage(){
  var box = $("tBody");
  if(!box) return;
  var name = String(T.bind || (auth.me && (auth.me.bind_key || auth.me.name)) || "").trim();
  if(!LV.wageReady || !LV.staffReady){
    box.innerHTML = lvLoadingHtml("正在读取工资…");
    Promise.all([lvLoadWages(true), lvLoadStaff(true)]).then(function(){ if(T.tab === "wage") renderTeacher(); })
      .catch(function(e){ if(T.tab === "wage") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  if($("tSync")) $("tSync").textContent = "工资查询 · 只显示你自己的";
  if($("tNote")) $("tNote").textContent = "按月查看 · 明细 / 合计 · 数字由管理员在后台填写";
  box.innerHTML = '<div class="lpad">' + lvWageViewHtml(name) + "</div>";
  lvWageBind(box, renderTeacher);
}
function renderLeadWage(){
  var box = $("ldBody");
  if(!box) return;
  var name = String(LD.bind || (auth.me && (auth.me.name || auth.me.bind_key)) || "").trim();
  if($("ldCnt")) $("ldCnt").textContent = "工资查询";
  if($("ldBar")) $("ldBar").style.width = "0";
  if($("ldSync")) $("ldSync").textContent = "只显示你自己的工资";
  if(!LV.wageReady || !LV.staffReady){
    box.innerHTML = lvLoadingHtml("正在读取工资…");
    Promise.all([lvLoadWages(true), lvLoadStaff(true)]).then(function(){ if(LD.tab === "wage") renderLeader(); })
      .catch(function(e){ if(LD.tab === "wage") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  box.innerHTML = '<div class="lpad">' + lvWageViewHtml(name) + "</div>";
  lvWageBind(box, renderLeader);
}

/* ============================================================
   队长端 · 来程 / 返程 / 离营（只读 + 离营可清空）
   迭代 48：来程、返程页面上所有统计（本队营员 / 已填 / 未填 / 每种方式）都能点开看明细
   （明细统一为：房号、营员姓名、生活老师姓名）；离营页只读 + 有「清空离营」权限的人可清空
   ============================================================ */
function renderLeadPickup(){
  var box = $("ldBody");
  if(!box) return;
  if(!LV.pickReady){
    box.innerHTML = lvLoadingHtml("正在读取来程信息…");
    lvLoadPicks(true).then(function(){ if(LD.tab === "pickup") renderLeader(); })
      .catch(function(e){ if(LD.tab === "pickup") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  var kids = LD.kids, done = 0, cnt = {};
  kids.forEach(function(m){ var d = lvPick(m.id) || {}; if(lvPickFilled(d)){ done++; cnt[d.plan_mode] = (cnt[d.plan_mode] || 0) + 1; } });
  if($("ldCnt")) $("ldCnt").textContent = "来程 · 已填 " + done + " / " + kids.length + " · 未填 " + (kids.length - done);
  if($("ldBar")){
    $("ldBar").style.width = (kids.length ? Math.round(done / kids.length * 100) : 0) + "%";
    $("ldBar").style.background = done === kids.length ? "var(--ok)" : "var(--brand)";
  }
  if($("ldSync")) $("ldSync").textContent = "本队 " + kids.length + " 人 · 未填写 " + (kids.length - done) + " 人 · 每 " + refreshSec("rt_leader") + " 秒自动刷新";
  var html = kqBar("lead") + '<p class="lday">' + esc(LD.day) + " · 来程登记（只读）· 你队的孩子怎么来营</p>" +
    lvStatHtml([
      { label: "本队营员", value: kids.length, attr: 'data-lpk="all"' },
      { label: "已填写", value: done, tone: "ok", attr: 'data-lpk="done"' },
      { label: "未填写", value: kids.length - done, tone: done < kids.length ? "warn" : "", attr: 'data-lpk="none"' }
    ]) +
    '<p class="ameta" style="margin:12px 0 6px;color:var(--sub);font-size:12.5px">按来程方式统计（只算已填写的 ' + done + " 人）· 点任一格看名单</p>" +
    lvModeStatsHtml(LV_PICK_MODES, cnt, lvPickModeName, "data-lpm");
  kids.forEach(function(m){
    var d = lvPick(m.id) || {};
    var filled = lvPickFilled(d);
    var line = "";
    if(d.plan_mode){
      line = esc(lvPickModeName(d.plan_mode)) + (d.plan_time ? " · " + esc(d.plan_time) : "") + (d.plan_other ? " · " + esc(d.plan_other) : "");
    }
    html += '<div class="lvcard"><div class="lvtop"><b>' + esc(m.name) + '</b><span class="lvsub">' + esc(roomDisplay(m.room_no, m.house)) + '</span>' +
      '<span class="tag ' + (filled ? "ok" : "") + '">' + (filled ? "已填" : "未填") + "</span></div>" +
      (line ? '<div class="lvtime">来程：' + line + "</div>" : '<div class="lvtime" style="color:var(--faint)">生活老师还没填来程方式</div>') +
      "</div>";
  });
  html += '<p class="hint" style="text-align:center;margin:14px 12px 0">队长只看不改；来程由生活老师在手机上填写。</p>';
  box.innerHTML = html;
  box.onclick = function(e){
    var t = e.target;
    while(t && t !== box && !(t.getAttribute && (t.getAttribute("data-lpk") || t.getAttribute("data-lpm")))) t = t.parentNode;
    if(!t || t === box) return;
    var k = t.getAttribute("data-lpk");
    if(k){
      var list = kids.filter(function(m){
        var filled = lvPickFilled(lvPick(m.id) || {});
        if(k === "done") return filled;
        if(k === "none") return !filled;
        return true;
      });
      return ldKidsSheet(k === "done" ? "来程 · 已填写" : (k === "none" ? "来程 · 未填写" : "来程 · 本队营员"),
        list.length + " 人", ldSortKids(list));
    }
    var mv = t.getAttribute("data-lpm");
    if(mv != null){
      var list2 = kids.filter(function(m){
        var d = lvPick(m.id) || {};
        return lvPickFilled(d) && d.plan_mode === mv;
      });
      return ldKidsSheet("来程方式 · " + lvPickModeName(mv), list2.length + " 人", ldSortKids(list2));
    }
  };
}
function renderLeadReturn(){
  var box = $("ldBody");
  if(!box) return;
  if(!LV.depReady){
    box.innerHTML = lvLoadingHtml("正在读取返程信息…");
    lvLoadDeps(true).then(function(){ if(LD.tab === "return") renderLeader(); })
      .catch(function(e){ if(LD.tab === "return") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  var kids = LD.kids, done = 0, cnt = {};
  kids.forEach(function(m){ var d = lvDep(m.id) || {}; if(lvPlanFilled(d)){ done++; cnt[d.plan_mode] = (cnt[d.plan_mode] || 0) + 1; } });
  if($("ldCnt")) $("ldCnt").textContent = "返程 · 已填 " + done + " / " + kids.length + " · 未填 " + (kids.length - done);
  if($("ldBar")){
    $("ldBar").style.width = (kids.length ? Math.round(done / kids.length * 100) : 0) + "%";
    $("ldBar").style.background = done === kids.length ? "var(--ok)" : "var(--brand)";
  }
  if($("ldSync")) $("ldSync").textContent = "本队 " + kids.length + " 人 · 未填写 " + (kids.length - done) + " 人 · 每 " + refreshSec("rt_leader") + " 秒自动刷新";
  var html = kqBar("lead") + '<p class="lday">' + esc(LD.day) + " · 返程登记（只读）· 你队的孩子怎么离开</p>" +
    lvStatHtml([
      { label: "本队营员", value: kids.length, attr: 'data-lrk="all"' },
      { label: "已填写", value: done, tone: "ok", attr: 'data-lrk="done"' },
      { label: "未填写", value: kids.length - done, tone: done < kids.length ? "warn" : "", attr: 'data-lrk="none"' }
    ]) +
    '<p class="ameta" style="margin:12px 0 6px;color:var(--sub);font-size:12.5px">按返程方式统计（只算已填写的 ' + done + " 人）· 点任一格看名单</p>" +
    lvModeStatsHtml(LV_MODES, cnt, lvModeName, "data-lrm");
  kids.forEach(function(m){
    var d = lvDep(m.id) || {};
    var filled = lvPlanFilled(d);
    var line = "";
    if(d.plan_mode){
      line = (d.plan_time ? esc(lvDate(d.plan_date || PERIOD.end)) + " " + esc(d.plan_time) + " · " : "") +
        esc(lvModeName(d.plan_mode)) + (d.plan_other ? " · " + esc(d.plan_other) : "");
    }
    html += '<div class="lvcard"><div class="lvtop"><b>' + esc(m.name) + '</b><span class="lvsub">' + esc(roomDisplay(m.room_no, m.house)) + '</span>' +
      '<span class="tag ' + (filled ? "ok" : "") + '">' + (filled ? "已填" : "未填") + "</span></div>" +
      (line ? '<div class="lvtime">返程：' + line + "</div>" : '<div class="lvtime" style="color:var(--faint)">生活老师还没填返程方式</div>') +
      "</div>";
  });
  html += '<p class="hint" style="text-align:center;margin:14px 12px 0">队长只看不改；返程由生活老师在手机上填写，离开日期为 ' + esc(lvDate(PERIOD.end)) + "。</p>";
  box.innerHTML = html;
  box.onclick = function(e){
    var t = e.target;
    while(t && t !== box && !(t.getAttribute && (t.getAttribute("data-lrk") || t.getAttribute("data-lrm")))) t = t.parentNode;
    if(!t || t === box) return;
    var k = t.getAttribute("data-lrk");
    if(k){
      var list = kids.filter(function(m){
        var filled = lvPlanFilled(lvDep(m.id) || {});
        if(k === "done") return filled;
        if(k === "none") return !filled;
        return true;
      });
      return ldKidsSheet(k === "done" ? "返程 · 已填写" : (k === "none" ? "返程 · 未填写" : "返程 · 本队营员"),
        list.length + " 人", ldSortKids(list));
    }
    var mv = t.getAttribute("data-lrm");
    if(mv != null){
      var list2 = kids.filter(function(m){
        var d = lvDep(m.id) || {};
        return lvPlanFilled(d) && d.plan_mode === mv;
      });
      return ldKidsSheet("返程方式 · " + lvModeName(mv), list2.length + " 人", ldSortKids(list2));
    }
  };
}

/* ---------- 队长端 · 离营页（迭代 48 新增） ----------
   看本队所有孩子的离营状态；有「清空离营」权限（leave.clear）的人可以点「清空」把已离营改回未离营 */
function renderLeadLeave(){
  var box = $("ldBody");
  if(!box) return;
  if(!LV.depReady){
    box.innerHTML = lvLoadingHtml("正在读取离营情况…");
    lvLoadDeps(true).then(function(){ if(LD.tab === "leave") renderLeader(); })
      .catch(function(e){ if(LD.tab === "leave") box.innerHTML = lvLoadingHtml("读取失败：" + (e.message || "网络异常")); });
    return;
  }
  var kids = LD.kids, leftN = 0;
  kids.forEach(function(m){ if(lvDep(m.id) && lvDep(m.id).left_at) leftN++; });
  var canClr = can("leave.clear");
  if($("ldCnt")) $("ldCnt").textContent = "离营 · 已离营 " + leftN + " / " + kids.length + " · 未离营 " + (kids.length - leftN);
  if($("ldBar")){
    $("ldBar").style.width = (kids.length ? Math.round(leftN / kids.length * 100) : 0) + "%";
    $("ldBar").style.background = leftN === kids.length ? "var(--ok)" : "var(--brand)";
  }
  if($("ldSync")) $("ldSync").textContent = "本队 " + kids.length + " 人 · 未离营 " + (kids.length - leftN) + " 人 · 每 " + refreshSec("rt_leader") + " 秒自动刷新";
  var html = kqBar("lead") + '<p class="lday">' + esc(LD.day) + " · 离营状态（只读）· 你队的孩子走没走</p>" +
    lvStatHtml([
      { label: "本队营员", value: kids.length, attr: 'data-llk="all"' },
      { label: "已离营", value: leftN, tone: "ok", attr: 'data-llk="left"' },
      { label: "未离营", value: kids.length - leftN, tone: leftN < kids.length ? "warn" : "", attr: 'data-llk="notleft"' }
    ]) +
    '<p class="ameta" style="margin:8px 0 2px;color:var(--sub);font-size:12.5px">已离营 ' + leftN + " 人 · 未离营 " + (kids.length - leftN) + " 人 · 点上面任一格看名单</p>";
  ldKidGroups().forEach(function(g){
    var t = 0;
    g.kids.forEach(function(m){ if(lvDep(m.id) && lvDep(m.id).left_at) t++; });
    html += '<div class="lroom"><div class="lrh"><b>' + esc(g.title) + "</b>" +
      '<span class="sub">生活老师 ' + esc(g.teacher || "—") + "</span>" +
      '<span class="sub" style="margin-left:auto">' + t + "/" + g.kids.length + "</span></div>";
    g.kids.forEach(function(m){ html += ldLeaveRow(m, canClr); });
    html += "</div>";
  });
  html += '<p class="hint" style="text-align:center;margin:18px 12px 0">' +
    (canClr ? "离营状态由生活老师在手机上登记；点错了可以点右边的「清空」，清空后回到「未离营」，返程方式不受影响。"
            : "离营状态由生活老师在手机上登记；队长只看。点错了需要管理员或获授权的人清空。") + "</p>";
  box.innerHTML = html;
  box.onclick = function(e){
    var t = e.target;
    while(t && t !== box && !(t.getAttribute && (t.getAttribute("data-lvclr") || t.getAttribute("data-llk")))) t = t.parentNode;
    if(!t || t === box) return;
    var c = t.getAttribute("data-lvclr");
    if(c) return ldAskClearLeave(c, t);
    var k = t.getAttribute("data-llk");
    if(k){
      var list = kids.filter(function(m){
        var left = !!(lvDep(m.id) && lvDep(m.id).left_at);
        if(k === "left") return left;
        if(k === "notleft") return !left;
        return true;
      });
      return ldKidsSheet(k === "left" ? "离营 · 已离营" : (k === "notleft" ? "离营 · 未离营" : "离营 · 本队营员"),
        list.length + " 人", ldSortKids(list));
    }
  };
}
function ldLeaveRow(m, canClr){
  var d = lvDep(m.id) || {};
  var left = !!d.left_at;
  var bits = [];
  if(left){
    bits.push("离营时间 " + lvMDHM(d.left_at));
    if(d.left_by) bits.push("登记人 " + d.left_by);
  }
  return '<div class="lkid ro">' +
    '<span class="nm">' + esc(m.name) + "</span>" +
    '<span class="rsub">' + esc(bits.length ? bits.join(" · ") : "还没离营") + "</span>" +
    (left
      ? '<span class="st ok">已离营</span>' + (canClr ? '<button type="button" class="ldclr" data-lvclr="' + esc(m.id) + '">清空</button>' : "")
      : '<span class="st">未离营</span>') +
    "</div>";
}
/* 清空离营状态：只清 left_at / left_by，返程方式（plan_*）保留；
   队长端需要「清空离营」权限（leave.clear）；后台清除（迭代 54）需要「清除登记状态」权限（status.clear） */
async function clearLeave(mid, actor, adminVia){
  if(PERIOD.ro) throw new Error("这是往期存档，只能看不能改");
  if(adminVia){
    if(!can("status.clear")) throw new Error("没有「清除登记状态」权限（找管理员在「账号与权限」里勾上）");
  }else if(!can("leave.clear")){
    throw new Error("没有清空离营状态的权限（找管理员在「账号与权限」里勾上「清空离营」）");
  }
  var m = null;
  DB.members.forEach(function(x){ if(String(x.id) === String(mid)) m = x; });
  if(!m) throw new Error("找不到这个孩子");
  if(actor && actor.role === "leader" && String(m.leader_name || "").trim() !== String(actor.bind_key || actor.name || "").trim())
    throw new Error("这个孩子不在你队里，清空不了");
  var d = lvDep(mid);
  if(!d || !d.left_at) throw new Error("这个孩子现在不是已离营");
  var before = { left_at: d.left_at, by: d.left_by || "", member_id: String(mid), member_name: m.name };
  var now = new Date().toISOString();
  await TB("fy_departures").update({ left_at: null, left_by: "", updated_at: now }).eq("id", d.id);
  d.left_at = null; d.left_by = ""; d.updated_at = now;
  await audit(adminVia ? "leave.admin.clear" : "leave.clear", m.name + " · " + roomDisplay(m.room_no, m.house), before, null);
  return true;
}
async function ldAskClearLeave(mid, btn){
  var m = LD.byId[mid];
  if(!m) return;
  var d = lvDep(mid);
  if(!d || !d.left_at) return toast("这个孩子现在不是已离营", "");
  if(!can("leave.clear")) return toast("没有清空离营状态的权限，找管理员在「账号与权限」里勾上「清空离营」", "bad");
  var ok = window.confirm("清空「" + m.name + "」的离营状态？\n\n当前离营时间：" + lvMDHM(d.left_at) +
    "\n清空后回到「未离营」，返程方式不受影响。");
  if(!ok) return;
  if(btn){ btn.disabled = true; btn.textContent = "清空中…"; }
  LD.busy = true;
  try{
    await clearLeave(mid, auth.me);
    LD.syncTxt = "已清空离营状态 · " + hhmm(new Date().toISOString());
    toast("已清空 · " + m.name + " 回到未离营", "ok");
  }catch(e){
    toast("清空失败：" + (e.message || "网络异常"), "bad");
    if(btn){ btn.disabled = false; btn.textContent = "清空"; }
  }
  LD.busy = false;
  renderLeader();
}

/* ============================================================
   后台 · 清除已填状态（迭代 54，权限 status.clear）
   来程删 fy_pickups 行；返程只清 fy_departures.plan_*（保留离营 left_*）；离营清 left_at/left_by
   清掉后生活老师端回到「未填 / 未离营」，可以重新填写或登记
   ============================================================ */
function lvCanClearStatus(){ return can("status.clear"); }
function lvClearPermCheck(){
  if(!can("status.clear")) throw new Error("没有「清除登记状态」权限（找管理员在「账号与权限」里勾上）");
  if(PERIOD.ro) throw new Error("这是往期存档，只能看不能改");
}
function lvMemberOf(mid){
  var m = null;
  DB.members.forEach(function(x){ if(String(x.id) === String(mid)) m = x; });
  return m;
}
async function clearPickup(mid){
  lvClearPermCheck();
  var m = lvMemberOf(mid);
  if(!m) throw new Error("找不到这个孩子");
  var d = lvPick(mid);
  if(!d || (!d.plan_mode && !d.plan_time && !d.plan_other)) throw new Error("这个孩子没有来程登记");
  var before = { plan_time: d.plan_time || "", plan_mode: d.plan_mode || "",
    plan_modeName: d.plan_mode ? lvPickModeName(d.plan_mode) : "", plan_other: d.plan_other || "" };
  await TB("fy_pickups").delete().eq("id", d.id || lvPickId(PERIOD.id, mid));
  delete LV.picks[mid];
  await audit("pickup.clear", m.name + " 来程方式", before, null);
  return true;
}
async function clearReturnPlan(mid){
  lvClearPermCheck();
  var m = lvMemberOf(mid);
  if(!m) throw new Error("找不到这个孩子");
  var d = lvDep(mid);
  if(!d || (!d.plan_mode && !d.plan_time && !d.plan_other)) throw new Error("这个孩子没有返程方式");
  var before = { plan_time: d.plan_time || "", plan_mode: d.plan_mode || "",
    plan_modeName: d.plan_mode ? lvModeName(d.plan_mode) : "", plan_other: d.plan_other || "" };
  var now = new Date().toISOString();
  var patch = { plan_date: null, plan_time: "", plan_mode: "", plan_other: "", plan_by: "", plan_at: null, updated_at: now };
  await TB("fy_departures").update(patch).eq("id", d.id || lvId(PERIOD.id, mid));
  for(var k in patch) d[k] = patch[k];
  await audit("leave.plan.clear", m.name + " 返程方式", before, null);
  return true;
}
async function lvAdminClear(kind, mid, btn){
  if(!can("status.clear")) return toast("没有「清除登记状态」权限，找管理员在「账号与权限」里勾上", "bad");
  var m = lvMemberOf(mid);
  if(!m) return toast("找不到这个孩子", "bad");
  var msg = kind === "pickup"
    ? "清除「" + m.name + "」的来程方式？\n\n清除后生活老师端回到「未填」，可以重新填写。"
    : (kind === "return"
      ? "清除「" + m.name + "」的返程方式？\n\n只清返程方式（离开方式与离开时间），离营状态不受影响；清除后生活老师端回到「未填」。"
      : "清除「" + m.name + "」的离营状态？\n\n当前离营时间：" + ((lvDep(mid) && lvDep(mid).left_at) ? lvMDHM(lvDep(mid).left_at) : "—") +
        "\n清空后回到「未离营」，生活老师可以重新登记。");
  if(!window.confirm(msg)) return;
  if(btn){ btn.disabled = true; btn.textContent = "清除中…"; }
  try{
    if(kind === "pickup") await clearPickup(mid);
    else if(kind === "return") await clearReturnPlan(mid);
    else await clearLeave(mid, auth.me, true);
    toast("已清除 · " + m.name + (kind === "left" ? " 回到未离营" : " 回到未填"), "ok");
    if(kind === "pickup") await renderPickupAdmin();
    else if(kind === "return") await renderReturnAdmin();
    else await renderLeaveAdmin();
  }catch(e){
    toast("清除失败：" + (e.message || "网络异常"), "bad");
    if(btn){ btn.disabled = false; btn.textContent = "清除"; }
  }
}
function lvBindAdminClear(box){
  var tbl = box.querySelector("[data-lvadm]");
  if(!tbl) return;
  tbl.onclick = function(e){
    var t = e.target;
    while(t && t !== tbl && !(t.getAttribute && t.getAttribute("data-lvclrid"))) t = t.parentNode;
    if(!t || t === tbl) return;
    lvAdminClear(t.getAttribute("data-lvclrkind"), t.getAttribute("data-lvclrid"), t);
  };
}

/* ============================================================
   后台 · 导师类 · 离营登记（汇总 + 按权限清除）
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
    var tap = x.attr ? " tap" : "";
    return '<div class="lvstat' + (x.tone ? " " + x.tone : "") + tap + '"' + (x.attr ? " " + x.attr : "") + '><span>' + esc(x.label) + "</span><b>" + esc(x.value) + "</b></div>";
  }).join("") + "</div>";
}
/* 按方式统计小卡片：每种返程 / 来程方式各多少人（只算已填写的）
   attrName 传了就给每张卡加一个 data-* 属性（队长端用它点开看名单） */
function lvModeStatsHtml(modes, cnt, labelFn, attrName){
  var extra = [];
  Object.keys(cnt).forEach(function(k){
    if(!modes.some(function(m){ return m[0] === k; })) extra.push([k, labelFn(k)]);
  });
  return '<div class="lvstats modes">' + modes.concat(extra).map(function(m){
    var n = cnt[m[0]] || 0;
    return '<div class="lvstat sm' + (n ? "" : " zero") + (attrName ? " tap" : "") + '"' +
      (attrName ? ' ' + attrName + '="' + esc(m[0]) + '"' : "") + '><span>' + esc(m[1]) + "</span><b>" + n + " 人</b></div>";
  }).join("") + "</div>";
}
/* 后台「登记汇总」点统计卡看名单（迭代 64）：来程 / 返程 / 离营三页共用。
   box 是 #aMain；统计卡带 data-lvsk（all/done/none 或 all/left/notleft），方式小卡带 data-lvsm。
   kind：pickup | return | leave；kids：本页已排序的全部营员。 */
function lvBindAdminStats(box, kind, kids){
  box.onclick = function(e){
    var t = e.target;
    while(t && t !== box && !(t.getAttribute && (t.getAttribute("data-lvsk") != null || t.getAttribute("data-lvsm") != null))) t = t.parentNode;
    if(!t || t === box) return;
    var k = t.getAttribute("data-lvsk");
    if(k != null) return lvAdminOpenList(kind, k, kids);
    var mv = t.getAttribute("data-lvsm");
    if(mv != null) return lvAdminOpenList(kind, "mode:" + mv, kids);
  };
}
function lvAdminOpenList(kind, key, kids){
  var list = [], title = "";
  var modeKey = key.indexOf("mode:") === 0 ? key.slice(5) : null;
  if(kind === "pickup"){
    list = kids.filter(function(m){
      var d = lvPick(m.id) || {}, f = lvPickFilled(d);
      if(modeKey != null) return f && d.plan_mode === modeKey;
      if(key === "done") return f;
      if(key === "none") return !f;
      return true;
    });
    title = modeKey != null ? ("来程方式 · " + lvPickModeName(modeKey)) :
      (key === "done" ? "来程登记 · 已填写" : (key === "none" ? "来程登记 · 未填写" : "来程登记 · 全部营员"));
  }else if(kind === "return"){
    list = kids.filter(function(m){
      var d = lvDep(m.id) || {}, f = lvPlanFilled(d);
      if(modeKey != null) return f && d.plan_mode === modeKey;
      if(key === "done") return f;
      if(key === "none") return !f;
      return true;
    });
    title = modeKey != null ? ("返程方式 · " + lvModeName(modeKey)) :
      (key === "done" ? "返程方式 · 已填写" : (key === "none" ? "返程方式 · 未填写" : "返程方式 · 全部营员"));
  }else{
    list = kids.filter(function(m){
      var left = !!(lvDep(m.id) && lvDep(m.id).left_at);
      if(key === "done" || key === "left") return left;
      if(key === "none" || key === "notleft") return !left;
      return true;
    });
    title = (key === "done" || key === "left") ? "离营登记 · 已离营" :
      ((key === "none" || key === "notleft") ? "离营登记 · 未离营" : "离营登记 · 全部营员");
  }
  lvAdminKidsSheet(title, list.length + " 人", list, kind);
}
function lvAdminKidsSheet(title, sub, kids, kind){
  var box = $("sheet");
  if(!box) return;
  var head, rowFn;
  if(kind === "pickup"){
    head = "<th>房号</th><th>营员姓名</th><th>生活老师</th><th>队长</th><th>来程方式</th><th>来程时间</th><th>其它内容</th>";
    rowFn = function(m){
      var d = lvPick(m.id) || {}, f = lvPickFilled(d);
      return "<tr><td>" + esc(roomDisplay(m.room_no, m.house)) + "</td><td><b>" + esc(m.name) + "</b></td><td>" +
        esc(m.teacher_name || "—") + "</td><td>" + esc(m.leader_name || "—") + "</td><td>" +
        esc(f && d.plan_mode ? lvPickModeName(d.plan_mode) : "—") + "</td><td>" +
        esc(f && d.plan_time ? d.plan_time : "—") + '</td><td class="wrap">' + esc(f && d.plan_other ? d.plan_other : "") + "</td></tr>";
    };
  }else if(kind === "return"){
    head = "<th>房号</th><th>营员姓名</th><th>生活老师</th><th>队长</th><th>离开方式</th><th>离开时间</th><th>其它说明</th>";
    rowFn = function(m){
      var d = lvDep(m.id) || {}, f = lvPlanFilled(d);
      var when = d.plan_time ? lvDate(d.plan_date || PERIOD.end) + " " + d.plan_time : "—";
      return "<tr><td>" + esc(roomDisplay(m.room_no, m.house)) + "</td><td><b>" + esc(m.name) + "</b></td><td>" +
        esc(m.teacher_name || "—") + "</td><td>" + esc(m.leader_name || "—") + "</td><td>" +
        esc(f && d.plan_mode ? lvModeName(d.plan_mode) : "—") + "</td><td>" +
        esc(f ? when : "—") + '</td><td class="wrap">' + esc(f && d.plan_other ? d.plan_other : "") + "</td></tr>";
    };
  }else{
    head = "<th>房号</th><th>营员姓名</th><th>生活老师</th><th>队长</th><th>状态</th><th>离营时间</th><th>登记人</th>";
    rowFn = function(m){
      var d = lvDep(m.id) || {}, left = !!d.left_at;
      return "<tr><td>" + esc(roomDisplay(m.room_no, m.house)) + "</td><td><b>" + esc(m.name) + "</b></td><td>" +
        esc(m.teacher_name || "—") + "</td><td>" + esc(m.leader_name || "—") + "</td><td>" +
        '<span class="tag ' + (left ? "ok" : "") + '">' + (left ? "已离营" : "未离营") + "</span></td><td>" +
        esc(left ? lvMDHM(d.left_at) : "—") + "</td><td>" + esc(left ? (d.left_by || "—") : "—") + "</td></tr>";
    };
  }
  var rows = (kids || []).map(rowFn).join("");
  var body = rows
    ? '<div class="tblwrap lksheet lvsheet" style="border:0"><table><thead><tr>' + head + "</tr></thead><tbody>" + rows + "</tbody></table></div>"
    : '<div class="empty" style="padding:22px 8px"><b>这一类现在 0 人</b></div>';
  function close(){
    box.classList.add("hidden");
    box.innerHTML = "";
    box.onclick = null;
  }
  box.innerHTML = '<div class="sheetbox wide"><div class="shhead"><div><b>' + esc(title) + "</b>" +
    (sub ? '<em class="shsub">' + esc(sub) + "</em>" : "") + "</div>" +
    '<button class="lk" id="shClose">关闭</button></div>' + body +
    '<div class="mfoot"><button class="btn" id="shCancel">关闭</button></div></div>';
  box.classList.remove("hidden");
  box.onclick = function(e){ if(e.target === box) close(); };
  if($("shClose")) $("shClose").onclick = close;
  if($("shCancel")) $("shCancel").onclick = close;
}
function viewLeaveAdmin(){
  if(!can("mentor.leave")) return '<div class="empty"><b>没有「离营登记」权限</b>需要超级管理员在「账号与权限」里给你勾上「离营登记」</div>';
  renderLeaveAdmin();
  return '<div class="empty"><b>正在读取离营情况</b>稍等一下</div>';
}
/* 迭代 71：来程 / 返程 / 离营三个后台页右上角「导出 Excel」
   导出全量营员（和页面表格同一口径、同一排序），不按统计卡筛选。 */
function lvExpHd(id){
  return '<div class="bar" style="margin:0"><button class="btn primary lvbtn" id="' + id + '">导出 Excel</button></div>';
}
function lvExpPack(kind){
  var kids = lvSortedKids();
  if(kind === "pickup"){
    var h1 = ["队长", "生活老师", "营员姓名", "房号", "来程方式", "来程时间", "其它内容", "状态"];
    var r1 = kids.map(function(m){
      var d = lvPick(m.id) || {}, f = lvPickFilled(d);
      return [m.leader_name || "", m.teacher_name || "", m.name, roomDisplay(m.room_no, m.house),
        d.plan_mode ? lvPickModeName(d.plan_mode) : "", d.plan_time || "", d.plan_other || "", f ? "已填" : "未填"];
    });
    return { sheet: "来程登记", part: "来程登记", rows: [h1].concat(r1), widths: [10, 10, 10, 12, 20, 12, 24, 8] };
  }
  if(kind === "return"){
    var h2 = ["队长", "生活老师", "营员姓名", "房号", "离开方式", "离开时间", "其它说明", "状态"];
    var r2 = kids.map(function(m){
      var d = lvDep(m.id) || {}, f = lvPlanFilled(d);
      var when = d.plan_time ? (d.plan_date || PERIOD.end) + " " + d.plan_time : "";
      return [m.leader_name || "", m.teacher_name || "", m.name, roomDisplay(m.room_no, m.house),
        d.plan_mode ? lvModeName(d.plan_mode) : "", when, d.plan_other || "", f ? "已填" : "未填"];
    });
    return { sheet: "返程方式", part: "返程方式", rows: [h2].concat(r2), widths: [10, 10, 10, 12, 24, 17, 24, 8] };
  }
  var h3 = ["生活老师", "营员姓名", "房号", "状态", "离营时间", "登记人"];
  var r3 = kids.map(function(m){
    var d = lvDep(m.id) || {}, left = !!d.left_at;
    return [m.teacher_name || "", m.name, roomDisplay(m.room_no, m.house), left ? "已离营" : "未离营",
      left ? expDT(d.left_at) : "", left ? (d.left_by || "") : ""];
  });
  return { sheet: "离营登记", part: "离营登记", rows: [h3].concat(r3), widths: [10, 10, 12, 9, 17, 10] };
}
function lvExpRun(kind){
  var p = lvExpPack(kind);
  return expQuickXlsx(p.sheet, p.part, p.rows, p.widths);
}
async function renderLeaveAdmin(){
  if(!can("mentor.leave")) return;
  try{
    await lvLoadDeps(true);
    if(curTab !== "mentor_leave") return;
    var box = $("aMain"); if(!box) return;
    var kids = lvSortedKids(), leftN = 0;
    var canClr = lvCanClearStatus();
    kids.forEach(function(m){ if(lvDep(m.id) && lvDep(m.id).left_at) leftN++; });
    var html = '<div class="hd"><div style="flex:1 1 300px;min-width:0"><h2>离营登记</h2><p>生活老师在手机上点「已离营」后这里实时显示。' +
      (canClr ? "点错了可以点右边的「清除」回到未离营，生活老师可重新登记；" : "（清除已填状态需要「清除登记状态」权限，当前账号未开通；）") +
      "队长端有「清空离营」权限的也可清空本队。</p></div>" + lvExpHd("lvExpLeave") + "</div>" +
      kqBar("admin") +
      lvStatHtml([
        { label: "营员总数", value: kids.length, attr: 'data-lvsk="all"' },
        { label: "已离营", value: leftN, tone: "ok", attr: 'data-lvsk="left"' },
        { label: "未离营", value: kids.length - leftN, attr: 'data-lvsk="notleft"' }
      ]) +
      '<p class="ameta" style="margin:10px 0 0;color:var(--sub);font-size:12.5px">点上面任一格看名单</p>' +
      '<div class="tblwrap" style="margin-top:12px" data-lvadm="1"><table><thead><tr><th>生活老师</th><th>营员</th><th>房号</th><th>状态</th><th>离营时间</th><th>登记人</th>' +
      (canClr ? "<th>操作</th>" : "") + "</tr></thead><tbody>";
    kids.forEach(function(m){
      var d = lvDep(m.id) || {};
      var left = !!d.left_at;
      html += "<tr><td>" + esc(m.teacher_name || "—") + "</td><td>" + esc(m.name) + "</td><td>" + esc(roomDisplay(m.room_no, m.house)) +
        '</td><td><span class="tag ' + (left ? "ok" : "") + '">' + (left ? "已离营" : "未离营") + "</span></td><td>" +
        (left ? esc(lvMDHM(d.left_at)) : "—") + "</td><td>" + esc(left ? (d.left_by || "—") : "—") + "</td>" +
        (canClr ? "<td>" + (left ? '<button type="button" class="ldclr" data-lvclrkind="left" data-lvclrid="' + esc(m.id) + '">清除</button>' : "—") + "</td>" : "") +
        "</tr>";
    });
    html += "</tbody></table></div>";
    box.innerHTML = html;
    lvBindAdminClear(box);
    lvBindAdminStats(box, "leave", kids);
    if($("lvExpLeave")) $("lvExpLeave").onclick = function(){ lvExpRun("leave"); };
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
  if(!can("mentor.return")) return '<div class="empty"><b>没有「返程方式」权限</b>需要超级管理员在「账号与权限」里给你勾上「返程方式」</div>';
  renderReturnAdmin();
  return '<div class="empty"><b>正在读取返程方式</b>稍等一下</div>';
}
async function renderReturnAdmin(){
  if(!can("mentor.return")) return;
  try{
    await lvLoadDeps(true);
    if(curTab !== "mentor_return") return;
    var box = $("aMain"); if(!box) return;
    var kids = lvSortedKids(), done = 0, cnt = {};
    var canClr = lvCanClearStatus();
    kids.forEach(function(m){
      var d = lvDep(m.id) || {};
      if(lvPlanFilled(d)){ done++; cnt[d.plan_mode] = (cnt[d.plan_mode] || 0) + 1; }
    });
    var html = '<div class="hd"><div style="flex:1 1 300px;min-width:0"><h2>返程方式</h2><p>生活老师在手机上填写的孩子返程信息汇总；离开日期统一为每期最后一天 ' + esc(lvDate(PERIOD.end)) + "。" +
      (canClr ? "填错了可以点「清除」只清返程方式，离营状态不受影响。" : "清除已填状态需要「清除登记状态」权限。") + "</p></div>" +
      lvExpHd("lvExpReturn") + "</div>" +
      kqBar("admin") +
      lvStatHtml([
        { label: "营员总数", value: kids.length, attr: 'data-lvsk="all"' },
        { label: "已填写", value: done, tone: "ok", attr: 'data-lvsk="done"' },
        { label: "未填写", value: kids.length - done, tone: done < kids.length ? "warn" : "", attr: 'data-lvsk="none"' }
      ]) +
      '<p class="ameta" style="margin:12px 0 6px;color:var(--sub);font-size:12.5px">按返程方式统计（只算已填写的 ' + done + " 人；未填写 " + (kids.length - done) + " 人）· 点上面任一格看名单</p>" +
      lvModeStatsHtml(LV_MODES, cnt, lvModeName, "data-lvsm") +
      '<div class="tblwrap" style="margin-top:12px" data-lvadm="1"><table><thead><tr><th>队长</th><th>生活老师</th><th>营员</th><th>房号</th><th>离开方式</th><th>离开时间</th><th>其它说明</th><th>状态</th>' +
      (canClr ? "<th>操作</th>" : "") + "</tr></thead><tbody>";
    kids.forEach(function(m){
      var d = lvDep(m.id) || {};
      var filled = lvPlanFilled(d);
      var when = d.plan_time ? lvDate(d.plan_date || PERIOD.end) + " " + d.plan_time : "—";
      var mode = d.plan_mode ? lvModeName(d.plan_mode) : "—";
      html += "<tr><td>" + esc(m.leader_name || "—") + "</td><td>" + esc(m.teacher_name || "—") + "</td><td>" + esc(m.name) + "</td><td>" + esc(roomDisplay(m.room_no, m.house)) +
        "</td><td>" + esc(mode) + "</td><td>" + esc(when) + '</td><td class="wrap">' + esc(d.plan_other || "") +
        '</td><td><span class="tag ' + (filled ? "ok" : "") + '">' + (filled ? "已填" : "未填") + "</span></td>" +
        (canClr ? "<td>" + ((d.plan_mode || d.plan_time || d.plan_other) ? '<button type="button" class="ldclr" data-lvclrkind="return" data-lvclrid="' + esc(m.id) + '">清除</button>' : "—") + "</td>" : "") +
        "</tr>";
    });
    html += "</tbody></table></div>";
    box.innerHTML = html;
    lvBindAdminClear(box);
    lvBindAdminStats(box, "return", kids);
    if($("lvExpReturn")) $("lvExpReturn").onclick = function(){ lvExpRun("return"); };
  }catch(e){
    if(curTab === "mentor_return"){
      var b = $("aMain");
      if(b) b.innerHTML = '<div class="hd"><div><h2>返程方式</h2></div></div><div class="note bad">读取失败：' + esc(e.message || "网络异常") + "</div>";
    }
  }
}

/* ============================================================
   后台 · 导师类 · 来程登记（汇总只读 + 按方式统计）
   ============================================================ */
function viewPickupAdmin(){
  if(!can("mentor.pickup")) return '<div class="empty"><b>没有「来程登记」权限</b>需要超级管理员在「账号与权限」里给你勾上「来程登记」</div>';
  renderPickupAdmin();
  return '<div class="empty"><b>正在读取来程登记</b>稍等一下</div>';
}
async function renderPickupAdmin(){
  if(!can("mentor.pickup")) return;
  try{
    await lvLoadPicks(true);
    if(curTab !== "mentor_pickup") return;
    var box = $("aMain"); if(!box) return;
    var kids = lvSortedKids(), done = 0, cnt = {};
    var canClr = lvCanClearStatus();
    kids.forEach(function(m){
      var d = lvPick(m.id) || {};
      if(lvPickFilled(d)){ done++; cnt[d.plan_mode] = (cnt[d.plan_mode] || 0) + 1; }
    });
    var html = '<div class="hd"><div style="flex:1 1 300px;min-width:0"><h2>来程登记</h2><p>生活老师在手机上填写的孩子来程信息汇总；「家长自行送」「高铁太子城接驳车」带具体时间，「其它」必须填具体内容。' +
      (canClr ? "填错了可以点「清除」删掉这条已填状态，让生活老师重填。" : "清除已填状态需要「清除登记状态」权限。") + "</p></div>" +
      lvExpHd("lvExpPickup") + "</div>" +
      kqBar("admin") +
      lvStatHtml([
        { label: "营员总数", value: kids.length, attr: 'data-lvsk="all"' },
        { label: "已填写", value: done, tone: "ok", attr: 'data-lvsk="done"' },
        { label: "未填写", value: kids.length - done, tone: done < kids.length ? "warn" : "", attr: 'data-lvsk="none"' }
      ]) +
      '<p class="ameta" style="margin:12px 0 6px;color:var(--sub);font-size:12.5px">按来程方式统计（只算已填写的 ' + done + " 人；未填写 " + (kids.length - done) + " 人）· 点上面任一格看名单</p>" +
      lvModeStatsHtml(LV_PICK_MODES, cnt, lvPickModeName, "data-lvsm") +
      '<div class="tblwrap" style="margin-top:12px" data-lvadm="1"><table><thead><tr><th>队长</th><th>生活老师</th><th>营员</th><th>房号</th><th>来程方式</th><th>来程时间</th><th>其它内容</th><th>状态</th>' +
      (canClr ? "<th>操作</th>" : "") + "</tr></thead><tbody>";
    kids.forEach(function(m){
      var d = lvPick(m.id) || {};
      var filled = lvPickFilled(d);
      var when = d.plan_time ? d.plan_time : "—";
      var mode = d.plan_mode ? lvPickModeName(d.plan_mode) : "—";
      html += "<tr><td>" + esc(m.leader_name || "—") + "</td><td>" + esc(m.teacher_name || "—") + "</td><td>" + esc(m.name) + "</td><td>" + esc(roomDisplay(m.room_no, m.house)) +
        "</td><td>" + esc(mode) + "</td><td>" + esc(when) + '</td><td class="wrap">' + esc(d.plan_other || "") +
        '</td><td><span class="tag ' + (filled ? "ok" : "") + '">' + (filled ? "已填" : "未填") + "</span></td>" +
        (canClr ? "<td>" + ((d.plan_mode || d.plan_time || d.plan_other) ? '<button type="button" class="ldclr" data-lvclrkind="pickup" data-lvclrid="' + esc(m.id) + '">清除</button>' : "—") + "</td>" : "") +
        "</tr>";
    });
    html += "</tbody></table></div>";
    box.innerHTML = html;
    lvBindAdminClear(box);
    lvBindAdminStats(box, "pickup", kids);
    if($("lvExpPickup")) $("lvExpPickup").onclick = function(){ lvExpRun("pickup"); };
  }catch(e){
    if(curTab === "mentor_pickup"){
      var b = $("aMain");
      if(b) b.innerHTML = '<div class="hd"><div><h2>来程登记</h2></div></div><div class="note bad">读取失败：' + esc(e.message || "网络异常") + "</div>";
    }
  }
}

/* ============================================================
   后台 · 管理类 · 工资查询（大表按月填写；生活老师 + 队长 + 其他人员）
   ============================================================ */
/* 迭代 76：后台「我的工资」（只读，只看自己；复用生活老师端同一套 lvWageViewHtml）
   - 权限点 wage.own（默认不授，管理员按人勾选；xtt 按约定同步补行）
   - 姓名取账号绑定的名字：bind_key 优先，没绑就用账号姓名（staff 账号 name 就是本人名字） */
function myWageName(){
  var a = auth.me || {};
  return String(a.bind_key || a.name || "").trim();
}
function viewMyWage(){
  if(!can("wage.own")) return '<div class="empty"><b>没有权限</b>找管理员开「我的工资」这一项</div>';
  renderMyWage();
  return '<div class="empty"><b>正在读取工资</b>稍等一下</div>';
}
async function renderMyWage(){
  try{
    await Promise.all([lvLoadWages(true), lvLoadStaff(true)]);
    if(curTab !== "mywage") return;
    var box = $("aMain"); if(!box) return;
    var name = myWageName();
    var html = '<div class="hd"><div style="flex:1 1 300px;min-width:0"><h2>我的工资</h2>' +
      '<p>只显示你自己的工资：按月看每天白天 / 夜间明细与月合计；系数由管理员在后台填写。</p></div></div>';
    if(!name){
      box.innerHTML = html + '<div class="empty"><b>账号没有填姓名</b>找管理员确认账号姓名是不是本人名字。</div>';
      return;
    }
    box.innerHTML = html + '<div class="mywage"><div class="lpad">' + lvWageViewHtml(name) + '</div></div>';
    lvWageBind(box, renderMyWage);
  }catch(e){
    if(curTab === "mywage"){
      var b = $("aMain");
      if(b) b.innerHTML = '<div class="empty"><b>读取工资失败</b>' + esc((e && e.message) || "网络异常") + '</div>';
    }
  }
}
function viewWageAdmin(){
  if(!can("wage.manage")) return '<div class="empty"><b>没有权限</b>找管理员开「工资查询」这一项</div>';
  renderWageAdmin();
  return '<div class="empty"><b>正在读取工资表</b>稍等一下</div>';
}
async function renderWageAdmin(){
  try{
    await Promise.all([lvLoadWages(true), lvLoadStaff(true)]);
    if(curTab !== "wages") return;
    var box = $("aMain"); if(!box) return;
    var ym = lvCurMonth();
    var staff = lvStaffList(), days = lvMonthDays(ym), map = lvWageMap(ym);
    var html = '<div class="hd"><div style="flex:1 1 300px;min-width:0"><h2>工资查询</h2><p>工资以「月」为单位：左边是人员姓名、身份、联系方式、系数（生活老师自动读取名单/分房表里的电话；队长、只带「不住宿」走读生的老师名单里没有电话时，直接在「可填」格子里填手机号；「系数」是空白格，自己写，保存后本人手机端查工资时也能看到）；后面按整月的每一天填白天 / 夜间工资（元）。改完点最下面「确定保存」。右上角可导入 Excel（表头要有「姓名」；日期列写成「12/1 白天」「12/1 夜间」，多出来的列自动忽略）或导出当前工资表。</p></div>' +
      '<div class="hdr">' +
        '<button type="button" class="btn sm" id="wgImport">导入 Excel</button>' +
        '<button type="button" class="btn primary sm" id="wgExport">导出 Excel</button>' +
      '</div>' +
      '<input type="file" id="wgFile" accept=".xlsx,.xls,.csv" style="display:none"></div>' +
      '<div class="wgbar">' +
        '<button type="button" class="btn sm" data-wgmon="-1">‹ 上月</button>' +
        '<input type="month" id="wgMonth" class="wgmon" value="' + esc(ym) + '" aria-label="工资月份">' +
        '<button type="button" class="btn sm" data-wgmon="1">下月 ›</button>' +
        '<b class="wgmtitle">' + esc(lvMonthLabel(ym)) + '</b>' +
        '<span class="hint">共 ' + days.length + ' 天 · ' + staff.length + ' 人</span>' +
      '</div>';
    if(!staff.length){
      html += '<div class="note">名单里还没有生活老师或队长，无法填写工资。</div>';
      box.innerHTML = html; wireWageAdmin(); return;
    }
    html += '<div class="tblwrap wgtblwrap"><table class="wgtbl"><thead><tr>' +
      '<th class="wgnm" rowspan="2">姓名</th><th rowspan="2">身份</th><th class="wgph" rowspan="2">联系方式</th><th class="wgcoef" rowspan="2">系数</th>';
    days.forEach(function(d){
      var dt = new Date(d + "T00:00:00");
      var wk = "日一二三四五六".charAt(dt.getDay());
      html += '<th colspan="2" class="wgday">' + (dt.getMonth() + 1) + "/" + dt.getDate() + " 周" + wk + "</th>";
    });
    html += '<th colspan="3" class="wgsum">本月合计</th></tr><tr>';
    days.forEach(function(){ html += '<th class="wgsub">白天</th><th class="wgsub">夜间</th>'; });
    html += '<th class="wgsub">白天</th><th class="wgsub">夜间</th><th class="wgsub">总计</th></tr></thead><tbody>';
    staff.forEach(function(s){
      html += '<tr><td class="wgnm"><b>' + esc(s.name) + '</b></td><td><span class="tag ' + (s.role === "leader" ? "b" : "") + '">' + esc(s.roleName) + "</span></td>" +
        '<td class="wgph"><input class="wgphin" type="tel" inputmode="tel" data-wgph="' + esc(s.key) + '" value="' + esc(s.phone || "") + '" placeholder="可填" title="系统没抓到时手动填，保存后记住"></td>' +
        '<td class="wgcoef"><input class="wgphin wgcoefin" type="text" autocomplete="off" data-wgcoef="' + esc(s.key) + '" value="' + esc(s.coef || "") + '" title="系数：自己填，保存后手机端查工资也会显示"></td>';
      days.forEach(function(d){
        var r = map[s.key + "|" + d] || {};
        /* 迭代 48：数字格改成纯文字输入（inputmode=decimal 调数字键盘），不要上下调整的步进按钮 */
        html += '<td><input class="wgin" type="text" inputmode="decimal" autocomplete="off" data-wg="' + esc(s.key + "|" + d + "|d") + '" value="' + esc(r.day_amt == null ? "" : r.day_amt) + '"></td>' +
          '<td><input class="wgin" type="text" inputmode="decimal" autocomplete="off" data-wg="' + esc(s.key + "|" + d + "|n") + '" value="' + esc(r.night_amt == null ? "" : r.night_amt) + '"></td>';
      });
      html += '<td class="wgsumc" data-wgsum="' + esc(s.key + "|d") + '">¥0</td><td class="wgsumc" data-wgsum="' + esc(s.key + "|n") + '">¥0</td><td class="wgsumc" data-wgsum="' + esc(s.key + "|t") + '">¥0</td></tr>';
    });
    html += "</tbody></table></div>" +
      '<div class="wgfw"><div class="tqops"><button class="btn primary" style="width:auto;margin:0" id="wgSave">确定保存</button>' +
      '<span class="tqstat" id="wgStat">共 ' + staff.length + " 人 × " + days.length + " 天（" + esc(ym) + "）；只填有工资的格子，空着按没填算；联系方式可直接改</span></div></div>";
    box.innerHTML = html;
    wireWageAdmin();
    wgCoefFitAll(box);
    wgRecalc();
  }catch(e){
    if(curTab === "wages"){
      var b = $("aMain");
      if(b) b.innerHTML = '<div class="hd"><div><h2>工资查询</h2></div></div><div class="note bad">读取失败：' + esc(e.message || "网络异常") + "</div>";
    }
  }
}
/* 迭代 80：系数格按内容自动变宽（固定 70px 时「10三期开始20」这类备注显示不全）
   —— 中文/全角按 13px、其他按 7.2px 估宽，左右留 20px 内边距；最小 96px，最大 300px，超长可 hover 看 title */
function wgCoefFit(inp){
  if(!inp) return;
  var v = String(inp.value == null ? "" : inp.value);
  var w = 0;
  for(var i = 0; i < v.length; i++){
    w += v.charCodeAt(i) > 255 ? 13 : 7.2;
  }
  var px = Math.max(96, Math.min(300, Math.ceil(w) + 20));
  inp.style.width = px + "px";
}
function wgCoefFitAll(box){
  if(!box) return;
  var ins = box.querySelectorAll("input[data-wgcoef]");
  for(var i = 0; i < ins.length; i++) wgCoefFit(ins[i]);
}
function wireWageAdmin(){
  var box = $("aMain");
  if(!box || box.__wgBound) return;
  box.__wgBound = 1;
  box.addEventListener("input", function(e){
    if(e.target && e.target.getAttribute && e.target.getAttribute("data-wg")) wgRecalc();
    if(e.target && e.target.getAttribute && e.target.getAttribute("data-wgcoef") != null) wgCoefFit(e.target);
  });
  box.addEventListener("change", function(e){
    if(e.target && e.target.id === "wgMonth"){
      var v = String(e.target.value || "");
      if(lvMonthOk(v)){ LV.wm = v; if(curTab === "wages") renderWageAdmin(); }
      else { e.target.value = lvCurMonth(); }
      return;
    }
    if(e.target && e.target.id === "wgFile"){
      var f = e.target.files && e.target.files[0];
      if(f) wgImportFile(f);
    }
  });
  box.addEventListener("click", function(e){
    var t = e.target;
    if(t && t.id === "wgSave"){ saveWageTable(); return; }
    if(t && t.id === "wgImport"){
      var fi = $("wgFile");
      if(fi){ try{ fi.value = ""; }catch(err){} fi.click(); }
      return;
    }
    if(t && t.id === "wgExport"){ wgExportXlsx(); return; }
    var mb = t && t.getAttribute ? t.getAttribute("data-wgmon") : null;
    if(mb != null){
      var dir = Number(mb) || 0;
      if(dir){ LV.wm = lvMonthShift(lvCurMonth(), dir); if(curTab === "wages") renderWageAdmin(); }
    }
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
  if(!can("wage.manage")){ toast("没有权限", "bad"); return; }
  var box = $("aMain");
  if(!box) return;
  var ym = lvCurMonth();
  var staff = lvStaffList(), days = lvMonthDays(ym);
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
  var phs = {};
  var phIn = box.querySelectorAll("input[data-wgph]");
  for(var p = 0; p < phIn.length; p++){
    phs[phIn[p].getAttribute("data-wgph")] = String(phIn[p].value == null ? "" : phIn[p].value).trim();
  }
  /* 迭代 75：系数（空白格，自己填，存 fy_staff.coef；手机端查工资会显示） */
  var coefs = {};
  var cfIn = box.querySelectorAll("input[data-wgcoef]");
  for(var q = 0; q < cfIn.length; q++){
    coefs[cfIn[q].getAttribute("data-wgcoef")] = String(cfIn[q].value == null ? "" : cfIn[q].value).trim();
  }
  var now = new Date().toISOString();
  var by = (auth.me && auth.me.name) || "管理员";
  var rows = [], stRows = [];
  staff.forEach(function(s){
    var phone = phs[s.key] != null ? phs[s.key] : (s.phone || "");
    var coef = coefs[s.key] != null ? coefs[s.key] : (s.coef || "");
    stRows.push({ id: s.key, name: s.name, role: s.role, phone: phone, coef: coef, updated_at: now, updated_by: by });
    days.forEach(function(d){
      var id = "wg-" + ym + "-" + s.key + "-" + d;
      rows.push({
        id: id, period_id: PERIOD.id, month: ym, staff_key: s.key, staff_name: s.name, role: s.role,
        phone: phone, day: d,
        day_amt: vals[s.key + "|" + d + "|d"] || "",
        night_amt: vals[s.key + "|" + d + "|n"] || "",
        updated_at: now, updated_by: by
      });
    });
  });
  var btns = [$("wgSave")];
  btns.forEach(function(b){ if(b){ b.disabled = true; b.textContent = "保存中…"; } });
  var beforeN = (LV.wages || []).length;
  try{
    await TB("fy_wages").upsert(rows, { onConflict: "id" });
    await TB("fy_staff").upsert(stRows, { onConflict: "id" });
    await lvLoadWages(true);
    await lvLoadStaff(true);
    await audit("wage.save", "工资表 " + ym, { rows: beforeN, month: ym }, { month: ym, rows: rows.length, people: staff.length, days: days.length, updatedBy: by });
    if(curTab === "wages") await renderWageAdmin();
    toast("工资表已保存（" + ym + " · " + staff.length + " 人 × " + days.length + " 天）", "ok");
  }catch(e){
    toast("保存失败：" + (e.message || "网络异常"), "bad");
    btns.forEach(function(b){ if(b){ b.disabled = false; b.textContent = "确定保存"; } });
  }
}

/* ============================================================
   迭代 75：工资表导出 / 导入 Excel（后台右上角）
   - 导出：当前月份 + 页面上正在显示的内容（含未保存的改动）→ .xlsx
   - 导入：只摘取系统要的列（姓名 / 身份 / 联系方式 / 系数 / 每天的白天·夜间），
           多出来的列一律忽略；支持一行表头，也支持两行表头（上排日期、下排白天/夜间）
   ============================================================ */
function wgExportXlsx(){
  if(!can("wage.manage")){ toast("没有权限", "bad"); return; }
  var box = $("aMain"); if(!box) return;
  var ym = lvCurMonth(), staff = lvStaffList(), days = lvMonthDays(ym);
  var vals = {}, phs = {}, coefs = {};
  [].slice.call(box.querySelectorAll("input[data-wg]")).forEach(function(inp){
    vals[inp.getAttribute("data-wg")] = String(inp.value == null ? "" : inp.value).trim();
  });
  [].slice.call(box.querySelectorAll("input[data-wgph]")).forEach(function(inp){
    phs[inp.getAttribute("data-wgph")] = String(inp.value == null ? "" : inp.value).trim();
  });
  [].slice.call(box.querySelectorAll("input[data-wgcoef]")).forEach(function(inp){
    coefs[inp.getAttribute("data-wgcoef")] = String(inp.value == null ? "" : inp.value).trim();
  });
  var head = ["姓名", "身份", "联系方式", "系数"];
  days.forEach(function(d){
    var dt = new Date(d + "T00:00:00");
    var tag = (dt.getMonth() + 1) + "/" + dt.getDate() + " 周" + "日一二三四五六".charAt(dt.getDay());
    head.push(tag + " 白天", tag + " 夜间");
  });
  head.push("白天合计", "夜间合计", "本月总计");
  var rows = staff.map(function(s){
    var phone = phs[s.key] != null ? phs[s.key] : (s.phone || "");
    var coef = coefs[s.key] != null ? coefs[s.key] : (s.coef || "");
    var row = [s.name, s.roleName || lvRoleName(s.role), phone, coef];
    var sd = 0, sn = 0;
    days.forEach(function(d){
      var a = vals[s.key + "|" + d + "|d"], b = vals[s.key + "|" + d + "|n"];
      var an = a === "" ? null : Number(a), bn = b === "" ? null : Number(b);
      if(an != null && !isNaN(an)){ sd += an; row.push(an); } else row.push("");
      if(bn != null && !isNaN(bn)){ sn += bn; row.push(bn); } else row.push("");
    });
    row.push(sd, sn, sd + sn);
    return row;
  });
  var widths = [10, 9, 14, 8].concat(days.map(function(){ return 9; }).concat([9, 9, 9]));
  return expQuickXlsx("工资 " + ym, "工资-" + ym, [head].concat(rows), widths);
}
function wgNormHead(s){
  return String(s == null ? "" : s).replace(/[\s\u3000]/g, "").replace(/[（）()：:]/g, "").toLowerCase();
}
/* 表头识别：只认系统要的四列；身份证号 / 银行卡 / 备注 之类一律不当成要的列 */
function wgMatchHead(text){
  var t = wgNormHead(text);
  if(!t) return "";
  if(/身份证|证件|银行卡|卡号|备注|说明|合计|总计|小计|汇总/.test(t)) return "";
  var exact = {
    "姓名": "name", "名字": "name", "员工姓名": "name", "人员姓名": "name", "员工": "name", "人员": "name",
    "身份": "role", "角色": "role", "岗位": "role", "职位": "role", "人员类型": "role", "类型": "role", "类别": "role",
    "联系方式": "phone", "联系电话": "phone", "手机号": "phone", "手机号码": "phone", "手机": "phone", "电话": "phone",
    "系数": "coef", "工资系数": "coef", "系数值": "coef"
  };
  if(exact[t]) return exact[t];
  if(t.indexOf("系数") >= 0) return "coef";
  if(t.indexOf("姓名") >= 0 && !/家长|孩子|营员|学生|联系人/.test(t)) return "name";
  if(/身份|角色|岗位|职位/.test(t)) return "role";
  if(/联系方式|电话|手机/.test(t)) return "phone";
  return "";
}
/* 日期列识别：12/1 白天、12月1日 夜间、2026-12-01 白班、1日 白天 都认；合计列没有日期，不认 */
function wgDayHead(text){
  var t = String(text == null ? "" : text).replace(/[\s\u3000]/g, "");
  if(!t) return null;
  var kind = "";
  /* 迭代 78：夜间列有的表写「晚上 / 晚班 / 晚」，以前只认「夜」，整列会被当多余列忽略 */
  if(/夜|晚/.test(t)) kind = "n";
  else if(/白/.test(t)) kind = "d";
  if(!kind) return null;
  var y = 0, m = 0, d = 0, r;
  r = t.match(/(\d{4})[-\/年.](\d{1,2})[-\/月.](\d{1,2})/);
  if(r){ y = +r[1]; m = +r[2]; d = +r[3]; }
  else{
    r = t.match(/(\d{1,2})[-\/月.](\d{1,2})[日号]?/);
    if(r){ m = +r[1]; d = +r[2]; }
    else{
      r = t.match(/(\d{1,2})[日号]/);
      if(r) d = +r[1];
    }
  }
  if(!d || d < 1 || d > 31) return null;
  if(m && (m < 1 || m > 12)) return null;
  return { y: y, m: m, d: d, kind: kind };
}
function wgCell(v){
  if(v == null) return "";
  if(typeof v === "number") return isFinite(v) ? String(v) : "";
  return String(v).trim();
}
/* 金额格：空 / — / 休 / 请假 当没填；数字去掉 ¥ 和逗号；其它文字算无效 */
function wgAmt(v){
  if(v == null) return "";
  if(typeof v === "number") return (!isFinite(v) || v < 0) ? null : String(v);
  var s = String(v).trim().replace(/[¥￥,，\s\u3000]/g, "");
  if(s === "" || /^[-—－–\/]+$/.test(s)) return "";
  if(/休|假|无|请假|旷/.test(s)) return "";
  var n = Number(s);
  if(isNaN(n) || n < 0) return null;
  return String(n);
}
function wgRoleOf(txt){
  var t = String(txt || "");
  if(/生活老师|老师|导师|辅导员/.test(t)) return "teacher";
  if(/队长|带队/.test(t)) return "leader";
  return "other";
}
function wgParseSheet(arr, fallbackYm){
  arr = arr || [];
  var hIdx = -1, r, c;
  for(r = 0; r < Math.min(arr.length, 15) && hIdx < 0; r++){
    var row0 = arr[r] || [];
    for(c = 0; c < row0.length; c++){
      if(wgMatchHead(row0[c]) === "name"){ hIdx = r; break; }
    }
  }
  if(hIdx < 0) return { err: "表头里没找到「姓名」列：第一行（或前几行）要有 姓名 / 名字 / 员工姓名 这样的列名" };
  var head = arr[hIdx] || [];
  var nxt = arr[hIdx + 1] || [];
  var sub = null, subHit = 0;
  for(c = 0; c < nxt.length; c++){
    var sn = wgNormHead(nxt[c]);
    if(sn === "白天" || sn === "夜间" || sn === "白班" || sn === "夜班" || sn === "白" || sn === "夜") subHit++;
  }
  if(subHit > 0) sub = nxt;
  var cols = { name: -1, role: -1, phone: -1, coef: -1 };
  var dayCols = [], ignored = [], seenIg = {};
  var maxC = Math.max(head.length, sub ? sub.length : 0);
  for(c = 0; c < maxC; c++){
    var h1 = head[c], h2 = sub ? sub[c] : "";
    var kind = wgMatchHead(h1);
    if(kind){
      if(cols[kind] < 0) cols[kind] = c;
      else if(wgCell(h1)){ if(!seenIg[wgCell(h1)]){ seenIg[wgCell(h1)] = 1; ignored.push(wgCell(h1)); } }
      continue;
    }
    var combo = (wgCell(h1) + " " + wgCell(h2)).trim();
    var dh = wgDayHead(combo);
    if(dh){ dayCols.push({ i: c, y: dh.y, m: dh.m, d: dh.d, kind: dh.kind, head: combo }); continue; }
    var lab = wgCell(h1);
    if(lab && !seenIg[lab]){ seenIg[lab] = 1; ignored.push(lab); }
  }
  var months = {}, years = {};
  dayCols.forEach(function(x){ if(x.m) months[x.m] = 1; if(x.y) years[x.y] = 1; });
  var mk = Object.keys(months), yk = Object.keys(years);
  if(mk.length > 1) return { err: "表头里出现了多个月份（" + mk.join("、") + " 月），一次只能导入一个月的工资" };
  if(yk.length > 1) return { err: "表头里出现了多个年份（" + yk.join("、") + "），一次只能导入一个月的工资" };
  var fym = lvMonthOk(fallbackYm) ? fallbackYm : lvCurMonth();
  var mm = mk.length ? Number(mk[0]) : Number(fym.slice(5, 7));
  var yy = yk.length ? Number(yk[0]) : Number(fym.slice(0, 4));
  var ym = yy + "-" + ("0" + mm).slice(-2);
  var valid = {};
  lvMonthDays(ym).forEach(function(d){ valid[d] = 1; });
  var dayMap = {}, badCols = [];
  dayCols.forEach(function(x){
    var ds = ym + "-" + ("0" + x.d).slice(-2);
    if(!valid[ds]){ badCols.push(x.head || (x.d + " 日")); return; }
    if(!dayMap[ds]) dayMap[ds] = { d: -1, n: -1 };
    if(dayMap[ds][x.kind] >= 0){ badCols.push((x.head || (x.d + " 日")) + "（重复）"); return; }
    dayMap[ds][x.kind] = x.i;
  });
  if(dayCols.length && !Object.keys(dayMap).length){
    return { err: "表头里有「白天 / 夜间」日期列，但没有一列落在 " + lvMonthLabel(ym) + " 里（日期写法例如 12/1 白天、12月1日 夜间）" };
  }
  var dayColsN = 0;
  Object.keys(dayMap).forEach(function(ds){
    if(dayMap[ds].d >= 0) dayColsN++;
    if(dayMap[ds].n >= 0) dayColsN++;
  });
  var start = hIdx + 1 + (sub ? 1 : 0);
  var people = [], seen = {}, dupNames = [], skipTotal = 0, badAmt = 0;
  for(r = start; r < arr.length; r++){
    var row = arr[r] || [];
    var nm = wgCell(row[cols.name]);
    if(!nm) continue;
    var nmKey = nm.replace(/[\s\u3000]/g, "");
    if(/^(合计|总计|小计|汇总|备注|说明)$/.test(nmKey)){ skipTotal++; continue; }
    var roleTxt = cols.role >= 0 ? wgCell(row[cols.role]) : "";
    var phone = cols.phone >= 0 ? wgCell(row[cols.phone]) : "";
    var coef = cols.coef >= 0 ? wgCell(row[cols.coef]) : "";
    var amt = {};
    Object.keys(dayMap).forEach(function(ds){
      var col = dayMap[ds], o = {};
      ["d", "n"].forEach(function(k){
        if(col[k] < 0) return;
        var raw = row[col[k]];
        var v = wgAmt(raw);
        if(v === null){
          if(wgCell(raw) !== "") badAmt++;
          v = "";
        }
        o[k] = v;
      });
      amt[ds] = o;
    });
    if(seen[nm]){ if(dupNames.indexOf(nm) < 0) dupNames.push(nm); }
    else seen[nm] = 1;
    people.push({ name: nm, roleTxt: roleTxt, phone: phone, coef: coef, amt: amt });
  }
  if(!people.length) return { err: "表里没有读到人员（「姓名」列整列都是空的？）" };
  return { ym: ym, cols: cols, dayMap: dayMap, dayColsN: dayColsN, dayCols: dayCols.length,
    people: people, ignored: ignored, badCols: badCols, badAmt: badAmt, dupNames: dupNames, skipTotal: skipTotal };
}
function wgImportErr(fileName, msg){
  modal({
    title: "导入工资 Excel",
    sub: esc(fileName || ""),
    body: '<div class="note bad">' + esc(msg) + "</div>",
    okText: "知道了",
    onOk: modalClose
  });
}
function wgImportFile(f){
  var fr = new FileReader();
  fr.onload = function(){
    try{
      var wb = XLSX.read(new Uint8Array(fr.result), { type: "array" });
      var ws = wb.Sheets[wb.SheetNames[0]];
      var arr = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: true, blankrows: true });
      var P = wgParseSheet(arr, lvCurMonth());
      P.fileName = f.name;
      P.sheetName = wb.SheetNames[0];
      if(P.err){ wgImportErr(f.name, P.err); return; }
      wgImportPreview(P).catch(function(e){
        wgImportErr(f.name, "读取账号名单失败：" + (e && e.message ? e.message : "网络异常"));
      });
    }catch(e){
      wgImportErr(f.name, "这个文件读不了：" + (e && e.message ? e.message : "格式不支持") + "（建议用 Excel 另存为 .xlsx 再试）");
    }
  };
  fr.onerror = function(){ wgImportErr(f.name, "文件读取出错，换一个再试"); };
  fr.readAsArrayBuffer(f);
}
function wgImpRow(k, v){ return "<tr><th>" + esc(k) + "</th><td>" + v + "</td></tr>"; }
/* 迭代 77：导入工资表时，表里不在「账号与权限」的人自动建号
   - 登录名 = 姓名（和现有生活老师账号一致）；初始密码统一 DEF_INIT_PWD，第一次登录必须改
   - 角色固定 staff，权限只给「我的工资」（wage.own）：什么功能都没有，只能看自己的工资
   - 姓名超过 20 字 / 带 / \ ? # & / 登录名已被别人占用 → 不建，预览里提醒手动处理 */
function wgInitPwd(){
  return (typeof DEF_INIT_PWD !== "undefined" && DEF_INIT_PWD) ? DEF_INIT_PWD : "chafang2026";
}
function wgAcctIdOk(n){
  n = String(n || "").trim();
  if(!n || n.length < 1 || n.length > 20) return false;
  if(/[\/\\?#&]/.test(n)) return false;
  return true;
}
function wgAcctPlan(P, accts){
  var covered = {}, ids = {};
  (accts || []).forEach(function(a){
    /* 姓名 / 绑定名命中算「已有账号」；登录名（id）被占用单独记，姓名和登录名撞了要提示而不是默默当已有 */
    [a.name, a.bind_key].forEach(function(v){
      v = String(v || "").trim();
      if(v) covered[v] = 1;
    });
    if(a.id) ids[String(a.id).trim()] = 1;
  });
  var need = [], skip = [];
  P.people.forEach(function(p){
    if(covered[p.name]) return;
    if(!wgAcctIdOk(p.name) || ids[p.name]){ skip.push(p.name); return; }
    need.push(p.name);
  });
  return { need: need, skip: skip };
}
async function wgImportPreview(P){
  var curYm = lvCurMonth();
  var staff = lvStaffList(), byName = {};
  staff.forEach(function(s){ byName[s.name] = s; });
  var matched = [], added = [];
  P.people.forEach(function(p){ (byName[p.name] ? matched : added).push(p); });
  P.matched = matched; P.added = added;
  var accts = [];
  try{ accts = await sel("fy_accounts"); }catch(e){}
  var ap = wgAcctPlan(P, accts);
  P.acctPlan = ap;
  var dayN = Object.keys(P.dayMap).length;
  var colTxt = [];
  if(P.cols.name >= 0) colTxt.push("姓名");
  if(P.cols.role >= 0) colTxt.push("身份");
  if(P.cols.phone >= 0) colTxt.push("联系方式");
  if(P.cols.coef >= 0) colTxt.push("系数");
  if(dayN) colTxt.push("每天工资 " + P.dayColsN + " 列（覆盖 " + dayN + " 天）");
  var ignoredTxt = P.ignored.length
    ? P.ignored.slice(0, 16).join("、") + (P.ignored.length > 16 ? " 等 " + P.ignored.length + " 列" : "")
    : "没有";
  var html = '<div class="wgi">' +
    '<p class="sub" style="margin:0 0 10px">文件：<b>' + esc(P.fileName || "") + "</b> · 工作表：" + esc(P.sheetName || "第 1 张") + "</p>" +
    '<div class="tblwrap"><table class="wgitb"><tbody>' +
    wgImpRow("目标月份", esc(lvMonthLabel(P.ym)) + (P.ym !== curYm ? ' <em class="wgiem">（当前页面是 ' + esc(lvMonthLabel(curYm)) + "，导入后自动切到目标月份）</em>" : "")) +
    wgImpRow("摘取的列", esc(colTxt.join(" / ") || "—")) +
    wgImpRow("忽略的列（多余内容）", esc(ignoredTxt)) +
    wgImpRow("人员", "表里 " + P.people.length + " 人：匹配系统名单 <b>" + matched.length + "</b> 人" +
      (added.length ? "，<b>新增 " + added.length + "</b> 人（" + esc(added.slice(0, 8).map(function(x){ return x.name; }).join("、")) +
        (added.length > 8 ? " 等" : "") + "；会加进工资表，身份按表里「身份」列，没有就归「其他」）" : "")) +
    wgImpRow("工资格规则", dayN ? "表里有这一天的列就按表里写（空白 = 清空这一天这格）；表里没有的日期保持系统原值"
      : "表里没有识别到每天的工资列，只导入人员 / 系数 / 联系方式") +
    wgImpRow("联系方式 / 系数", (P.cols.phone >= 0 || P.cols.coef >= 0) ? "表里有值才覆盖，空白保留系统原值" : "表里没有这两列，保持系统原值") +
    wgImpRow("自动建账号", ap.need.length
      ? "这 <b>" + ap.need.length + "</b> 人还没有账号，导入后自动建号：" + esc(ap.need.slice(0, 12).join("、")) + (ap.need.length > 12 ? " 等" : "") +
        "；登录名 = 姓名，初始密码 <b>" + esc(wgInitPwd()) + "</b>（第一次登录要改密码）；只开「我的工资」一项，只能看自己的工资，其他功能都看不到（以后可在「账号与权限」里按需加权限）"
      : "表里人员都已有账号，不用新建") +
    "</tbody></table></div>";
  var warns = [];
  if(ap.skip.length) warns.push("这些姓名不能自动建号（登录名被占用 / 含特殊符号 / 超过 20 字）：" + ap.skip.slice(0, 10).join("、") + (ap.skip.length > 10 ? " 等" : "") + "，请到「账号与权限」手动建");
  if(P.badCols.length) warns.push("这些日期列不在当月或重复，已忽略：" + P.badCols.slice(0, 10).join("、") + (P.badCols.length > 10 ? " 等" : ""));
  if(P.badAmt) warns.push("有 " + P.badAmt + " 个金额格不是数字（按空白处理）");
  if(P.dupNames.length) warns.push("表里有重名：" + P.dupNames.slice(0, 8).join("、") + "（后面的行覆盖前面的）");
  if(P.skipTotal) warns.push("已跳过 " + P.skipTotal + " 行合计 / 说明行");
  if(warns.length) html += '<div class="note" style="margin-top:10px"><b>提醒</b><br>' + warns.map(esc).join("<br>") + "</div>";
  html += '<p class="err" id="mErr"></p></div>';
  modal({
    title: "导入工资 Excel",
    sub: "确认后写入系统（覆盖同一月份里表里出现的人与格）",
    wide: true,
    body: html,
    okText: "确认导入",
    onOk: function(btn){ wgImportCommit(P, btn); }
  });
}
async function wgImportCommit(P, btn){
  if(!can("wage.manage")){ modalErr("没有权限"); return; }
  if(btn){ btn.disabled = true; btn.textContent = "导入中…"; }
  var ym = P.ym, days = lvMonthDays(ym);
  var now = new Date().toISOString();
  var by = (auth.me && auth.me.name) || "管理员";
  try{
    await lvLoadStaff(true);
    await lvLoadWages(true);
    var accts = [];
    try{ accts = await sel("fy_accounts"); }catch(e){}
    var staff = lvStaffList(), byName = {};
    staff.forEach(function(s){ byName[s.name] = s; });
    var map = lvWageMap(ym);
    var stRows = [], wageRows = [], newCount = 0;
    var dayKeys = Object.keys(P.dayMap);
    P.people.forEach(function(p){
      var s = byName[p.name];
      var isNew = !s;
      var role = s ? s.role : wgRoleOf(p.roleTxt);
      var phone = p.phone !== "" ? p.phone : (s ? (s.phone || "") : "");
      var coef = p.coef !== "" ? p.coef : (s ? (s.coef || "") : "");
      if(isNew){
        newCount++;
        byName[p.name] = { key: p.name, name: p.name, role: role, roleName: lvRoleName(role), phone: phone, coef: coef };
      }else{
        s.phone = phone; s.coef = coef;
      }
      stRows.push({ id: p.name, name: p.name, role: role, phone: phone, coef: coef, updated_at: now, updated_by: by });
      days.forEach(function(d){
        var ex = map[p.name + "|" + d] || {};
        var da = ex.day_amt == null ? "" : String(ex.day_amt);
        var na = ex.night_amt == null ? "" : String(ex.night_amt);
        if(P.dayMap[d]){
          var o = p.amt[d] || {};
          if(o.d !== undefined) da = o.d;
          if(o.n !== undefined) na = o.n;
        }
        wageRows.push({
          id: "wg-" + ym + "-" + p.name + "-" + d, period_id: PERIOD.id, month: ym,
          staff_key: p.name, staff_name: p.name, role: role, phone: phone, day: d,
          day_amt: da, night_amt: na, updated_at: now, updated_by: by
        });
      });
    });
    await TB("fy_staff").upsert(stRows, { onConflict: "id" });
    if(wageRows.length) await TB("fy_wages").upsert(wageRows, { onConflict: "id" });
    /* 迭代 77：表里还没有账号的人自动建号（staff + 仅「我的工资」wage.own） */
    var ap = wgAcctPlan(P, accts), createdAccts = [], acctFails = [];
    for(var ai = 0; ai < ap.need.length; ai++){
      var nm = ap.need[ai];
      try{
        var salt = rndSalt();
        var h = await hashPwd(wgInitPwd(), salt);
        await insertRows("fy_accounts", [{
          id: nm, name: nm, role: "staff", salt: salt, hash: h,
          pwd_set: true, must_change: true, active: true, fail_count: 0, bind_key: null
        }]);
        try{
          await savePerms(nm, ["wage.own"]);
        }catch(pe){
          /* 权限没写上就回滚账号，避免建出一个什么权限都没有、还能看概览/营员名单的号 */
          try{ await TB("fy_accounts").delete().eq("id", nm); }catch(e2){}
          throw pe;
        }
        await audit("account.create", nm, null, { role: "staff", bind: null, perms: ["wage.own"], from: "wage.import" });
        createdAccts.push(nm);
      }catch(e){ acctFails.push(nm); }
    }
    LV.wm = ym;
    await lvLoadWages(true);
    await lvLoadStaff(true);
    await audit("wage.import", "工资表 " + ym + " · " + (P.fileName || ""),
      { month: ym, matched: P.matched.length },
      { month: ym, people: P.people.length, added: newCount, matched: P.matched.length,
        days: dayKeys.length, rows: wageRows.length, ignoredCols: P.ignored.length, file: P.fileName || "",
        accounts: createdAccts.length, accountNames: createdAccts, accountFails: acctFails.length });
    modalClose();
    if(curTab === "wages") await renderWageAdmin();
    var msg = "已导入 " + ym + " · " + P.people.length + " 人" + (newCount ? "（新增 " + newCount + " 人）" : "");
    if(createdAccts.length) msg += "，自动建账号 " + createdAccts.length + " 个（初始密码 " + wgInitPwd() + "）";
    if(acctFails.length) msg += "；" + acctFails.length + " 个账号没建成：" + acctFails.join("、");
    toast(msg, acctFails.length ? "bad" : "ok");
  }catch(e){
    modalErr("导入失败：" + (e && e.message ? e.message : "网络异常"));
    if(btn){ btn.disabled = false; btn.textContent = "确认导入"; }
  }
}

/* ============================================================
   迭代 63：来程 / 报到 / 返程 / 离营四板块顶部「孩子状态查询」
   - 后台（admin）/ 队长端（lead）/ 老师端（teacher）共用同一个组件
   - 输入孩子姓名（支持部分匹配、自动忽略空格；英文名不区分大小写），
     直接列出匹配到的孩子：房号 / 生活老师 / 队长 + 来程 / 报到 / 返程 / 离营 四项状态
   - 状态来自同一批全局数据：来程 LV.picks、返程 + 离营 LV.deps、报到 DB.arrivals；
     某个板块还没加载时（跨页查）会先按需加载，加载完自动刷新结果
   - 轮询重绘整页时用 KQ.q / KQ.focus 回填并恢复焦点，输入到一半不被刷新打断
   ============================================================ */
var KQ = { q: {}, focus: {}, loading: false, done: false, err: false };
function kqKids(scope){
  if(scope === "lead") return (typeof LD !== "undefined" && LD.kids) || [];
  if(scope === "teacher") return (typeof T !== "undefined" && T.kids) || [];
  return (typeof DB !== "undefined" && DB.members) || [];
}
function kqScopeNote(scope){
  if(scope === "lead") return "（只查本队）";
  if(scope === "teacher") return "（只查你名下）";
  return "";
}
function kqStatusOf(m){
  var out = [];
  /* 来程 */
  var p = lvPick(m.id) || {};
  var pf = lvPickFilled(p);
  var ptxt = pf ? (lvPickModeName(p.plan_mode) + (p.plan_time ? " " + p.plan_time : "") + (p.plan_other ? "（" + p.plan_other + "）" : "")) : "未填";
  out.push({ label: "来程", text: ptxt, tone: pf ? "ok" : "" });
  /* 报到（未登记 / 未到达 / 已到达未录公安网 / 已到达并录公安网） */
  var a = (typeof DB !== "undefined" && DB.arrivals && DB.arrivals[m.id]) || null;
  var at, atone;
  if(!a){ at = "未登记"; atone = ""; }
  else if(a.status === "arrived"){
    if(typeof arrIsPolice === "function" && arrIsPolice(a)){ at = "已到达并录公安网"; atone = "ok"; }
    else { at = "已到达未录公安网"; atone = "b"; }
  }else{
    at = "未到达" + (a.etaDate ? " · 预计 " + etaText(a) + (etaOverdue(a) ? "（已超时）" : "") : " · 未填预计时间");
    if(a.note) at += " · " + a.note;
    atone = "warn";
  }
  out.push({ label: "报到", text: at, tone: atone });
  /* 返程方式 + 离营 */
  var d = lvDep(m.id) || {};
  var rf = lvPlanFilled(d);
  var rtxt = rf ? ((d.plan_time ? lvDate(d.plan_date || PERIOD.end) + " " + d.plan_time + " · " : "") +
    lvModeName(d.plan_mode) + (d.plan_other ? "（" + d.plan_other + "）" : "")) : "未填";
  out.push({ label: "返程", text: rtxt, tone: rf ? "ok" : "" });
  var left = !!d.left_at;
  out.push({ label: "离营", text: left ? ("已离营 " + lvMDHM(d.left_at) + (d.left_by ? " · " + d.left_by : "")) : "未离营", tone: left ? "ok" : "" });
  return out;
}
function kqResHtml(scope, q){
  var kw = String(q || "").replace(/[\s\u3000]/g, "").toLowerCase();
  if(!kw) return "";
  if(typeof LV === "undefined") return "";
  if(!LV.pickReady || !LV.depReady) return '<div class="kqmsg">正在读取来程 / 报到 / 返程 / 离营状态…</div>';
  var kids = kqKids(scope), hit = [];
  for(var i = 0; i < kids.length; i++){
    var m = kids[i];
    var nm = String(m.name || "").replace(/[\s\u3000]/g, "").toLowerCase();
    if(nm.indexOf(kw) >= 0) hit.push(m);
  }
  if(!hit.length) return '<div class="kqmsg">没有找到姓名包含「' + esc(q) + '」的孩子' + kqScopeNote(scope) + '</div>';
  var total = hit.length;
  if(hit.length > 30) hit = hit.slice(0, 30);
  var html = '<div class="kqhead">找到 ' + total + ' 个孩子' + (total > 30 ? "（只显示前 30 个，输入更全的姓名更准）" : "") + ' · 来程 / 报到 / 返程 / 离营 一眼看全</div>';
  hit.forEach(function(m){
    var st = kqStatusOf(m);
    html += '<div class="kqrow">' +
      '<div class="kqt"><b>' + esc(m.name) + '</b><span>' + esc(roomDisplay(m.room_no, m.house)) +
        ' · 生活老师 ' + esc(m.teacher_name || "—") + (m.leader_name ? " · 队长 " + esc(m.leader_name) : "") + '</span></div>' +
      '<div class="kqst">' + st.map(function(x){
        return '<span class="tag ' + x.tone + '"><em>' + esc(x.label) + '</em>' + esc(x.text) + '</span>';
      }).join("") + '</div>' +
      '</div>';
  });
  return html;
}
function kqRefresh(){
  if(typeof document === "undefined" || !document.querySelectorAll) return;
  var bars = document.querySelectorAll(".kqbar");
  for(var i = 0; i < bars.length; i++){
    var bar = bars[i], scope = bar.getAttribute("data-kqscope") || "admin";
    var res = bar.querySelector("[data-kqres]");
    if(!res) continue;
    var q = String(KQ.q[scope] || "").trim();
    if(!q){ res.className = "kqres hidden"; res.innerHTML = ""; continue; }
    res.className = "kqres";
    res.innerHTML = kqResHtml(scope, q);
  }
  if(bars.length) kqEnsure();
}
/* 跨页查状态：来程 / 返程数据按需补加载（已加载直接返回；失败后等下一次输入再重试） */
function kqEnsure(){
  if(typeof LV === "undefined") return;
  if(LV.pickReady && LV.depReady){ KQ.done = true; return; }
  if(KQ.loading || KQ.done || KQ.err) return;
  KQ.loading = true;
  var ps = [];
  try{ if(!LV.pickReady) ps.push(lvLoadPicks().catch(function(){})); }catch(e){}
  try{ if(!LV.depReady) ps.push(lvLoadDeps().catch(function(){})); }catch(e){}
  if(!ps.length){ KQ.loading = false; return; }
  Promise.all(ps).then(function(){
    KQ.loading = false;
    if(LV.pickReady && LV.depReady) KQ.done = true; else KQ.err = true;
    kqRefresh();
  }, function(){
    KQ.loading = false; KQ.err = true; kqRefresh();
  });
}
function kqAfterRender(){
  if(typeof document === "undefined" || !document.querySelectorAll) return;
  var ins = document.querySelectorAll("[data-kqinput]");
  for(var i = 0; i < ins.length; i++){
    var el = ins[i], scope = el.getAttribute("data-kqinput") || "admin";
    if(KQ.focus[scope] && document.activeElement !== el){
      try{
        el.focus();
        var v = el.value, n = v.length;
        if(el.setSelectionRange) el.setSelectionRange(n, n);
      }catch(e){}
    }
  }
}
function kqWire(){
  if(typeof document === "undefined" || document.__kqBound) return;
  document.__kqBound = 1;
  var comp = null;   /* 迭代 66：输入法拼写中的输入框（拼写期间不查，等上屏后再查） */
  function kqSync(t){
    var scope = t.getAttribute("data-kqinput") || "admin";
    KQ.q[scope] = t.value;
    KQ.focus[scope] = true;   /* 正在输入 = 有焦点；轮询重绘后自动恢复焦点，不打断打字 */
    KQ.err = false; KQ.done = (typeof LV !== "undefined" && LV.pickReady && LV.depReady);
    kqRefresh();
  }
  document.addEventListener("compositionstart", function(e){
    var t = e.target;
    if(t && t.getAttribute && t.getAttribute("data-kqinput")) comp = t;
  });
  document.addEventListener("compositionend", function(e){
    var t = e.target;
    if(t && t.getAttribute && t.getAttribute("data-kqinput")){ comp = null; kqSync(t); }
  });
  document.addEventListener("input", function(e){
    var t = e.target;
    if(!t || !t.getAttribute || !t.getAttribute("data-kqinput")) return;
    if(t === comp || e.isComposing) return;
    kqSync(t);
  });
  document.addEventListener("focusin", function(e){
    var t = e.target;
    if(t && t.getAttribute && t.getAttribute("data-kqinput")) KQ.focus[t.getAttribute("data-kqinput") || "admin"] = true;
  });
  document.addEventListener("focusout", function(e){
    var t = e.target;
    if(t && t.getAttribute && t.getAttribute("data-kqinput")) KQ.focus[t.getAttribute("data-kqinput") || "admin"] = false;
  });
}
function kqBar(scope){
  scope = scope || "admin";
  kqWire();
  var q = KQ.q[scope] || "";
  var html = '<div class="kqbar" data-kqscope="' + esc(scope) + '">' +
    '<div class="kqinwrap"><span class="kqico" aria-hidden="true">查</span>' +
    '<input class="kqin" type="search" inputmode="search" data-kqinput="' + esc(scope) + '" value="' + esc(q) +
      '" placeholder="输入孩子姓名，查 来程 / 报到 / 返程 / 离营 状态" autocomplete="off" aria-label="查孩子姓名看状态">' +
    '</div>' +
    '<div class="kqres' + (q ? "" : " hidden") + '" data-kqres="' + esc(scope) + '">' + (q ? kqResHtml(scope, q) : "") + '</div>' +
    '</div>';
  setTimeout(function(){
    kqAfterRender();
    if(KQ.q[scope]) kqRefresh();
  }, 0);
  return html;
}
