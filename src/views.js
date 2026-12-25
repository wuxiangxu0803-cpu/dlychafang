/* ============================================================
   查房系统 · 视图层
   登录 / 强制改密 / 后台骨架 / 导入名单 / 房间
   ============================================================ */
var pendingAcc = null;

/* ================= 登录 ================= */
function loginErr(msg){ $("lErr").textContent = msg || ""; }

async function doLogin(){
  var name = ($("lName").value || "").trim().replace(/\s/g, "");
  var pwd = $("lPwd").value || "";
  var btn = $("lGo");
  loginErr("");
  if(!name) return loginErr("请填账号（你的姓名）");
  if(!pwd) return loginErr("请填密码");
  btn.disabled = true; btn.textContent = "登录中…";
  try{
    var acc = await fetchAccount(name);
    if(!acc) throw new Error("没有这个账号，先找管理员确认姓名写法");
    if(acc.active === false) throw new Error("这个账号已停用，找管理员");
    if(!acc.pwd_set || !acc.hash) throw new Error("账号还没初始化密码，找管理员");
    var ok;
    try{
      ok = await checkPwd(pwd, acc.salt, acc.hash);
    }catch(e){
      throw new Error("当前地址不支持安全登录，请用 https 链接打开");
    }
    if(!ok){
      try{ await TB("fy_accounts").upsert([{ id: acc.id, name: acc.name, role: acc.role, fail_count: (acc.fail_count || 0) + 1 }], { onConflict: "id" }); }catch(e){}
      throw new Error("密码不对。忘了就让管理员重置");
    }
    if(acc.must_change){
      pendingAcc = acc;
      $("spSub").textContent = " · " + acc.name;
      $("spPwd").value = ""; $("spPwd2").value = ""; $("spErr").textContent = "";
      show("vSetPwd");
      setTimeout(function(){ $("spPwd").focus(); }, 120);
      return;
    }
    await enter(acc, null, true);
  }catch(e){
    loginErr(e.message || "登录失败");
  }finally{
    btn.disabled = false; btn.textContent = "登录";
  }
}

async function doSetPwd(){
  var a = $("spPwd").value || "", b = $("spPwd2").value || "";
  var err = $("spErr"), btn = $("spGo");
  err.textContent = "";
  if(a.length < 6) return err.textContent = "密码至少 6 位";
  if(a !== b) return err.textContent = "两次输的密码不一样";
  if(!pendingAcc) return err.textContent = "会话丢失，请重新登录";
  btn.disabled = true; btn.textContent = "正在设置…";
  try{
    var salt = rndSalt();
    var h = await hashPwd(a, salt);
    await TB("fy_accounts").upsert([{
      id: pendingAcc.id, name: pendingAcc.name, role: pendingAcc.role,
      salt: salt, hash: h, pwd_set: true, must_change: false,
      active: true, fail_count: 0
    }], { onConflict: "id" });
    var acc = pendingAcc;
    acc.salt = salt; acc.hash = h; acc.pwd_set = true; acc.must_change = false;
    pendingAcc = null;
    toast("密码已设好", "ok");
    await enter(acc, null, true);
  }catch(e){
    err.textContent = "设置失败：" + (e.message || "网络异常");
  }finally{
    btn.disabled = false; btn.textContent = "设好并进入";
  }
}

/* ================= 后台骨架 ================= */
/* 左侧菜单：一级可以直接是一个页面（概览 / 操作日志），也可以是一组（带二级） */
var NAV = [
  { k: "overview", t: "概览", perm: null },
  { g: "manage", t: "管理类", items: [
    { k: "periods",  t: "期管理",      perm: "period.manage" },
    { k: "import",   t: "导入名单",    perm: "roster.import" },
    { k: "accounts", t: "账号与权限",  perm: "account.manage" },
    { k: "statuses", t: "状态与提示词", perm: "status.manage" },
    { k: "switches", t: "开关控制",    perm: "live.manage" },
    { k: "wages",    t: "工资查询",    perm: "wage.manage" },
    { k: "mywage",   t: "我的工资",    perm: "wage.own" },
    { k: "export",   t: "导出表格",    perm: ["export.data", "wage.export"] }
  ] },
  { g: "mentor", t: "导师类", items: [
    { k: "mentor_rooms",  t: "导师房间查询", perm: "mentor.rooms" },
    { k: "mentor_pickup", t: "来程登记",     perm: "mentor.pickup" },
    { k: "arrivals",      t: "报到登记",     perm: "arrive.view" },
    { k: "mentor_return", t: "返程方式",     perm: "mentor.return" },
    { k: "mentor_leave",  t: "离营登记",     perm: "mentor.leave" }
  ] },
  { g: "leader", t: "队长类", items: [] },
  { g: "room", t: "房间类", items: [
    { k: "rooms",    t: "房间与分房", perm: "room.assign" },
    { k: "members",  t: "营员名单",   perm: null },
    { k: "kidsearch", t: "营员查询",  perm: "kid.search" },
    { k: "mentor_lookup", t: "报到处导师查询", perm: "mentor.lookup" },
    { k: "progress", t: "查房进度",   perm: "board.view" },
    { k: "transfer", t: "换房",       perm: "transfer.manage" }
  ] },
  { g: "meal", t: "用餐类", items: [
    { k: "meal", t: "用餐统计", perm: "meal.manage" }
  ] },
  { k: "audit", t: "操作日志", perm: "audit.view" }
];
var curTab = "overview";

/* 迭代 77：只有「我的工资」一项权限的账号（导入工资表自动建的号）
   什么功能都没有：菜单只留「我的工资」，登录后也直接落到这一页；
   一旦管理员在「账号与权限」里再给它勾了别的权限，就恢复正常菜单。 */
function onlyOwnWage(){
  if(!auth.me || auth.role === "admin") return false;
  if(!can("wage.own")) return false;
  var has = {};
  (auth.perms || []).forEach(function(k){ has[k] = 1; });
  for(var i = 0; i < PERMS.length; i++){
    var k = PERMS[i][0];
    if(k !== "wage.own" && has[k]) return false;
  }
  return true;
}
/* 菜单权限：perm 可以是单个权限点，也可以是数组（任意一个命中即可） */
function navOk(t){
  if(onlyOwnWage()) return t.k === "mywage";
  if(!t.perm) return true;
  if(Array.isArray(t.perm)) return t.perm.some(function(k){ return can(k); });
  return can(t.perm);
}

/* 展平成当前账号能看到的页面列表（给权限判断 / 页内查找用） */
function visibleTabs(){
  var out = [];
  NAV.forEach(function(n){
    if(n.items){
      n.items.forEach(function(t){ if(navOk(t)) out.push(t); });
    }else if(navOk(n)){
      out.push(n);
    }
  });
  return out;
}
/* 默认落地页：能看概览就落概览；只有「我的工资」的账号（迭代 77）直接落「我的工资」 */
function homeTab(){
  var vis = visibleTabs();
  for(var i = 0; i < vis.length; i++) if(vis[i].k === "overview") return "overview";
  return vis.length ? vis[0].k : "overview";
}

/* 分组展开状态存本地，默认全部展开 */
var NAV_OPEN_KEY = "fy_nav_open";
function navOpenMap(){
  var m = null;
  try{ m = JSON.parse(localStorage.getItem(NAV_OPEN_KEY) || "null"); }catch(e){}
  return (m && typeof m === "object") ? m : {};
}
function navIsOpen(g){ return navOpenMap()[g] !== false; }
function setNavOpen(g, on){
  var m = navOpenMap();
  m[g] = !!on;
  try{ localStorage.setItem(NAV_OPEN_KEY, JSON.stringify(m)); }catch(e){}
}
function navLeafHtml(t){
  return '<button type="button" class="tab' + (t.k === curTab ? " on" : "") + '" data-k="' + esc(t.k) + '">' +
    '<span class="dot"></span><span>' + esc(t.t) + '</span>' +
    (t.soon ? '<em class="navtag">待开发</em>' : '') + '</button>';
}
function renderNav(){
  var nav = $("sNav");
  if(!nav) return;
  var h = "";
  NAV.forEach(function(n){
    if(n.items){
      var items = n.items.filter(function(t){ return navOk(t); });
      /* 有子项但都没权限就整组隐藏；本身是空的组（队长类）保留占位；
         迭代 77：只有「我的工资」的账号连空组也不显示，左侧只留「管理类 → 我的工资」 */
      if(!items.length && (n.items.length || onlyOwnWage())) return;
      var open = navIsOpen(n.g);
      var hasOn = items.some(function(t){ return t.k === curTab; });
      h += '<div class="navg' + (open ? " open" : "") + (hasOn ? " has" : "") + '" data-g="' + esc(n.g) + '">' +
        '<button type="button" class="navgh" data-gopen="' + esc(n.g) + '" aria-expanded="' + (open ? "true" : "false") + '">' +
          '<span>' + esc(n.t) + '</span><i class="chev"></i></button>' +
        '<div class="navsub">' +
          (items.length ? items.map(navLeafHtml).join("") : '<div class="navnone">暂无二级分类</div>') +
        '</div></div>';
    }else if(navOk(n)){
      h += navLeafHtml(n);
    }
  });
  nav.innerHTML = h;
  nav.onclick = function(e){
    var g = upAttr(e.target, nav, "data-gopen");
    if(g != null){
      var on = !navIsOpen(g);
      setNavOpen(g, on);
      var wrap = nav.querySelector('.navg[data-g="' + g + '"]');
      if(wrap){
        wrap.classList.toggle("open", on);
        var hb = wrap.querySelector(".navgh");
        if(hb) hb.setAttribute("aria-expanded", on ? "true" : "false");
      }
      return;
    }
    var k = upAttr(e.target, nav, "data-k");
    if(k != null) goTab(k);
  };
}
function syncNav(){
  var nav = $("sNav");
  if(!nav) return;
  Array.prototype.forEach.call(nav.querySelectorAll(".tab[data-k]"), function(b){
    b.classList.toggle("on", b.getAttribute("data-k") === curTab);
  });
  Array.prototype.forEach.call(nav.querySelectorAll(".navg"), function(g){
    g.classList.toggle("has", !!g.querySelector('.tab[data-k="' + curTab + '"]'));
  });
}
/* 跳到某个页面时，如果它所在的分组是收起的，自动展开 */
function openGroupForTab(k){
  var group = null;
  NAV.forEach(function(n){
    if(n.items && n.items.some(function(t){ return t.k === k; })) group = n.g;
  });
  if(group && !navIsOpen(group)){
    setNavOpen(group, true);
    renderNav();
  }
}
function renderShell(){
  $("sWho").textContent = auth.me.name;
  $("sRole").textContent = roleLabel();
  /* 迭代 88：admin 账号在侧栏顶部显示「管理 / 队长」两个切换按钮（其他账号隐藏） */
  var am = $("adminMode");
  if(am){
    var isAdmin = auth.role === "admin";
    am.style.display = isAdmin ? "" : "none";
    if(isAdmin && !am.__w){
      am.__w = 1;
      am.onclick = function(e){
        var t = e.target;
        while(t && t !== am && !(t.getAttribute && t.getAttribute("data-amode"))) t = t.parentNode;
        if(!t || t === am) return;
        if(t.getAttribute("data-amode") === "leader" && typeof setAdminMode === "function") setAdminMode("leader");
      };
    }
    Array.prototype.forEach.call(am.querySelectorAll("button[data-amode]"), function(b){
      b.classList.toggle("on", b.getAttribute("data-amode") === "admin");
    });
  }
  if(!visibleTabs().some(function(t){ return t.k === curTab; })) curTab = homeTab();
  renderNav();
  renderTab();
  /* 切期后要落到指定页（比如新建完直接去导入名单） */
  var want = "";
  try{ want = sessionStorage.getItem(VIEW_TAB) || ""; sessionStorage.removeItem(VIEW_TAB); }catch(e){}
  if(want && visibleTabs().some(function(t){ return t.k === want; })) goTab(want);
}
/* ---------- 开关控制（多项目，存 fy_switches） ----------
   每个项目两个选项：开启类（查房开启 / 开始报道）与完毕类（查房完毕 / 报道完毕）。
   后续新增开关：在 core.js 的 SWITCH_DEFS 里加一项，这里自动出一张卡片。 */
function swMetaText(key){
  var rows = PERIOD.swRows || [];
  for(var i = 0; i < rows.length; i++){
    if(rows[i] && String(rows[i].key) === key){
      var d = swDef(key);
      return "上次操作：" + (rows[i].updated_by || "管理员") + " · " + fmtTime(rows[i].updated_at) +
        "（" + (rows[i].is_on ? (d ? d.onText : "开启") : (d ? d.offText : "完毕")) + "）";
    }
  }
  var dd = swDef(key);
  return "还没有操作过 · 默认「" + (dd ? dd.offText : "完毕") + "」";
}
function swCardsHtml(){
  var h = '<div class="swlist">';
  SWITCH_DEFS.forEach(function(d){
    var on = swOn(d.key);
    var dis = PERIOD.ro ? " disabled" : "";
    h += '<div class="card swcard' + (on ? " on" : "") + '">' +
      '<div class="swtop">' +
        '<div class="swname"><b>' + esc(d.name) + "</b>" +
          '<span class="tag ' + (on ? "ok" : "") + '">' + esc(on ? d.onText : d.offText) + "</span></div>" +
        '<div class="swbtns">' +
          '<button class="btn sm swbtn' + (on ? " cur" : "") + '" data-sw="' + esc(d.key) + '" data-on="1"' +
            (on ? " disabled" : dis) + ">" + esc(d.onText) + "</button>" +
          '<button class="btn sm swbtn' + (!on ? " cur" : "") + '" data-sw="' + esc(d.key) + '" data-on="0"' +
            (!on ? " disabled" : dis) + ">" + esc(d.offText) + "</button>" +
        "</div>" +
      "</div>" +
      '<p class="sub">' + esc(d.desc) + "</p>" +
      '<p class="hint">' + esc(swMetaText(d.key)) + "</p>" +
    "</div>";
  });
  return h + "</div>" + rtCardHtml();
}
/* 刷新时间卡片：后台端 / 队长端 / 生活老师端，单位秒，可自己输入 */
function rtRowHtml(d){
  var cur = refreshSec(d.key);
  var meta = "";
  var rows = (PERIOD && PERIOD.swRows) || [];
  for(var i = 0; i < rows.length; i++){
    if(rows[i] && String(rows[i].key) === d.key){
      meta = " · 上次修改：" + (rows[i].updated_by || "管理员") + " " + fmtTime(rows[i].updated_at);
      break;
    }
  }
  var dis = PERIOD.ro ? " disabled" : "";
  return '<div class="rtrow">' +
    '<div class="rtinfo"><b>' + esc(d.name) + '</b><span>' + esc(d.desc) + esc(meta) + '</span></div>' +
    '<div class="rtctl">' +
      '<input type="number" inputmode="numeric" min="' + d.min + '" max="' + d.max + '" step="1" value="' + cur + '" data-rt="' + esc(d.key) + '"' + dis + '>' +
      '<span class="unit">秒</span>' +
      '<button class="btn sm rtbtn" data-rtsave="' + esc(d.key) + '"' + dis + '>保存</button>' +
    '</div>' +
  '</div>';
}
function rtCardHtml(){
  var h = '<div class="card rtcard">' +
    '<h3>刷新时间</h3>' +
    '<p class="sub">各端自动刷新 / 同步的间隔，单位秒（可填 ' + REFRESH_DEFS[0].min + '–' + REFRESH_DEFS[0].max + '）。改完点「保存」，各端下一轮自动生效；刷新页面立刻生效。</p>' +
    '<div class="rtlist">';
  REFRESH_DEFS.forEach(function(d){ h += rtRowHtml(d); });
  return h + '</div></div>';
}
function viewSwitches(){
  if(!can("live.manage")) return '<div class="empty"><b>没有权限</b>找管理员开「开关控制」这一项</div>';
  return '<div class="hd"><div><h2>开关控制</h2><p>每个项目一个开关，各管各的页面 · 点「开启 / 开始…」后对应页面才开始自动刷新，点「完毕」立刻停 · 按当前期保存，新的一期默认都是完毕</p></div></div>' +
    (PERIOD.ro ? '<div class="note">往期存档只读，开关只能看不能改</div>' : "") +
    '<div id="swBox">' + swCardsHtml() + "</div>" +
    '<p class="hint">开关只管「自动刷新」：关闭期间手机上仍可登记，记录照常保存。各端最迟按各自的刷新时间（下一轮）跟上；刷新页面立刻生效。</p>';
}
function wireSwitches(){
  var box = $("swBox");
  if(box){
    box.onclick = function(e){
      var rb = upAttr(e.target, box, "data-rtsave");
      if(rb != null){ saveRefresh(rb); return; }
      var b = upAttr(e.target, box, "data-sw");
      if(b == null) return;
      setSwitch(b, upAttr(e.target, box, "data-on") === "1");
    };
    box.onkeydown = function(e){
      if(e.key !== "Enter") return;
      var t = e.target;
      if(t && t.getAttribute && t.getAttribute("data-rt")){
        e.preventDefault();
        saveRefresh(t.getAttribute("data-rt"));
      }
    };
  }
  swPagePull();
}
async function swPagePull(){
  await livePull(false);
  if(curTab !== "switches") return;
  var box = $("swBox");
  if(box) box.innerHTML = swCardsHtml();
  if(LIVE.err) toast("开关状态读取失败：" + LIVE.err, "bad");
}
async function setSwitch(key, on){
  if(!can("live.manage")) return toast("没有权限", "bad");
  if(PERIOD.ro) return toast("往期存档不能改开关", "bad");
  var d = swDef(key);
  if(!d) return toast("没有这个开关", "bad");
  on = !!on;
  if(swOn(key) === on) return;
  if(!on && !window.confirm("确认「" + d.offText + "」？\n\n" + d.desc + "，会立刻停止自动刷新。\n已经登记的数据不受影响。")) return;
  var now = new Date().toISOString();
  var row = { id: "sw-" + PERIOD.id + "-" + key, period_id: PERIOD.id, key: key, is_on: on, updated_at: now, updated_by: auth.me ? auth.me.name : "管理员" };
  try{
    await TB("fy_switches").upsert([row], { onConflict: "id" });
    PERIOD.sw = PERIOD.sw || {};
    PERIOD.sw[key] = on;
    PERIOD.swRows = (PERIOD.swRows || []).filter(function(r){ return r && String(r.key) !== key; }).concat([row]);
    LIVE.at = Date.now();
    audit("switch.set", d.name + " · " + (on ? d.onText : d.offText),
      { key: key, name: d.name, on: !on, text: on ? d.offText : d.onText },
      { key: key, name: d.name, on: on, text: on ? d.onText : d.offText, where: "后台" });
    var box = $("swBox");
    if(box) box.innerHTML = swCardsHtml();
    toast("已切换为「" + (on ? d.onText : d.offText) + "」 · 各端最迟约 1 分钟跟上", "ok");
  }catch(e){ toast("保存失败：" + (e.message || "网络异常"), "bad"); }
}
/* 保存某一端的刷新时间（秒） */
async function saveRefresh(key){
  if(!can("live.manage")) return toast("没有权限", "bad");
  if(PERIOD.ro) return toast("往期存档不能改", "bad");
  var d = refreshDef(key);
  if(!d) return toast("没有这一项", "bad");
  var box = $("swBox");
  var inp = box ? box.querySelector('input[data-rt="' + key + '"]') : null;
  if(!inp) return;
  var raw = String(inp.value || "").trim();
  var n = Number(raw);
  if(!raw || !isFinite(n) || Math.floor(n) !== n){
    toast("请填整数秒数，比如 " + d.def, "bad"); try{ inp.focus(); inp.select(); }catch(e){} return;
  }
  n = Math.floor(n);
  if(n < d.min || n > d.max){
    toast(d.name + "刷新时间要填 " + d.min + "–" + d.max + " 秒", "bad"); try{ inp.focus(); inp.select(); }catch(e){} return;
  }
  var old = refreshSec(key);
  var rows = (PERIOD && PERIOD.swRows) || [];
  var hasRow = rows.some(function(r){ return r && String(r.key) === key; });
  if(hasRow && old === n){ toast("没有变化", "ok"); return; }
  var now = new Date().toISOString();
  var row = { id: "sw-" + PERIOD.id + "-" + key, period_id: PERIOD.id, key: key, val: String(n), is_on: false, updated_at: now, updated_by: auth.me ? auth.me.name : "管理员" };
  inp.disabled = true;
  try{
    await TB("fy_switches").upsert([row], { onConflict: "id" });
    PERIOD.swRows = rows.filter(function(r){ return !(r && String(r.key) === key); }).concat([row]);
    LIVE.at = Date.now();
    audit("refresh.set", d.name + "刷新时间 · " + n + " 秒",
      { key: key, name: d.name, seconds: old },
      { key: key, name: d.name, seconds: n });
    if(box) box.innerHTML = swCardsHtml();
    toast(d.name + "刷新时间已改为 " + n + " 秒", "ok");
  }catch(e){
    inp.disabled = false;
    toast("保存失败：" + (e.message || "网络异常"), "bad");
  }
}

function goTab(k){
  /* 没有这一页（没权限 / 不存在）就落回默认页（一般是概览；只有「我的工资」的账号落我的工资），避免白屏 */
  if(!visibleTabs().some(function(t){ return t.k === k; })) k = homeTab();
  curTab = k;
  openGroupForTab(k);
  syncNav();
  renderTab();
  window.scrollTo(0, 0);
}
function renderTab(){
  var box = $("aMain");
  /* 迭代 77：兜底 —— 当前页签不在可见列表里（比如只有「我的工资」的账号）就强制回到默认页 */
  if(!visibleTabs().some(function(t){ return t.k === curTab; })) curTab = homeTab();
  if(curTab !== "progress" && typeof progStopLive === "function"){
    try{ progStopLive(); }catch(e){}
  }
  /* 切走报到页时把明细浮层收掉，不然会盖在别的页上 */
  if(curTab !== "arrivals" && typeof AD !== "undefined" && AD.hist.length){
    AD.hist = [];
    var ad = $("adetail");
    if(ad){ ad.className = "hidden"; ad.innerHTML = ""; }
  }
  var fn = {
    overview: viewOverview, arrivals: viewArrivals, periods: viewPeriods, import: viewImport,
    rooms: viewRooms, members: viewMembers, mentor_lookup: viewMentorLookup, kidsearch: viewKidSearch,
    progress: viewProgress, transfer: viewTransfer, accounts: viewAccounts, statuses: viewStatuses,
    switches: viewSwitches, export: viewExport, audit: viewAudit,
    mentor_rooms: viewMentorRooms, mentor_leave: viewLeaveAdmin, mentor_return: viewReturnAdmin,
    mentor_pickup: viewPickupAdmin, wages: viewWageAdmin, mywage: viewMyWage, meal: viewMeal
  }[curTab] || viewOverview;
  if(curTab === "mentor_rooms") TQ.draft = null;
  box.innerHTML = (PERIOD.ro ? roBar() : "") + fn();
  if(curTab === "import") wireImport();
  if(curTab === "mentor_rooms") wireMentorRooms();
  if(curTab === "members") wireMembers();
  if(curTab === "mentor_lookup") wireMentorLookup();
  if(curTab === "arrivals") wireArrivals();
  if(curTab === "transfer") wireTransfer();
  if(curTab === "export") wireExport();
  if(curTab === "overview") wireOverview();
  if(curTab === "periods") wirePeriods();
  if(curTab === "statuses") wireStatuses();
  if(curTab === "switches") wireSwitches();
  if(curTab === "meal") wireMeal();
}

/* ---------- 往期只读提示条 ---------- */
function roBar(){
  return '<div class="robar"><div><b>正在看往期存档 · ' + esc(PERIOD.label) + "</b>" +
    "<span>" + esc(PERIOD.start) + " 至 " + esc(PERIOD.end) + " · 只能查看和导出，不能改</span></div>" +
    '<button class="btn sm" onclick="backToActive()">回到进行中的期</button></div>';
}

/* ================= 概览 ================= */
function statsOf(){
  var m = DB.members, rooms = DB.rooms;
  var houses = {}, teachers = {}, leaders = {}, noRoom = 0, boys = 0, girls = 0, noStay = 0;
  m.forEach(function(x){
    if(x.house) houses[x.house] = 1;
    if(x.teacher_name) teachers[x.teacher_name] = 1;
    leaderNameList(x).forEach(function(n){ leaders[n] = (leaders[n] || 0) + 1; });
    if(isNoStay(x)) noStay++;
    else if(!x.room_no) noRoom++;
    if(x.gender === "男") boys++; else if(x.gender === "女") girls++;
  });
  return {
    kids: m.length, rooms: rooms.length,
    houses: Object.keys(houses).length,
    teachers: Object.keys(teachers).length,
    leaders: Object.keys(leaders).length,
    leaderMap: leaders, noRoom: noRoom, noStay: noStay, boys: boys, girls: girls
  };
}
function viewOverview(){
  if(!DB.ready) return '<div class="empty"><b>正在读取名单</b>稍等一下</div>';
  var s = statsOf();
  if(!s.kids){
    return '<div class="hd"><div><h2>概览</h2><p>' + esc(PERIOD.label) + " · 还没有名单</p></div></div>" +
      '<div class="card"><h3>先把名单导进来</h3><p class="sub">导一次之后，房间、生活老师、队长、营员编号都会自动建好。</p>' +
      '<button class="btn primary" style="width:auto;margin:0" onclick="goTab(\'import\')">去导入名单</button></div>';
  }
  var days = dayList(PERIOD.start, PERIOD.end);
  var leadRows = Object.keys(s.leaderMap).sort(function(a, b){ return s.leaderMap[b] - s.leaderMap[a]; })
    .map(function(n){ return "<span class='tag b'>" + esc(n) + " " + s.leaderMap[n] + " 人</span>"; }).join(" ");
  return '<div class="hd"><div><h2>概览</h2><p>' + esc(PERIOD.label) + " · " + PERIOD.start + " 至 " + PERIOD.end +
      "，共 " + days.length + " 晚</p></div></div>" +
    '<div class="grid g4">' +
      kpi("营员", s.kids, "男 " + s.boys + " / 女 " + s.girls) +
      kpi("房间", s.rooms, s.houses + " 个楼阁") +
      kpi("生活老师", s.teachers, "每房 1 位") +
      kpi("队长", s.leaders, "按队员人数") +
    "</div>" +
    '<div class="grid g2" style="margin-top:12px">' +
      '<div class="card"><h3>队长分工</h3><p class="sub">按名单里「营员队长」一列统计</p><div style="display:flex;flex-wrap:wrap;gap:6px">' + leadRows + "</div></div>" +
      '<div class="card"><h3>数据状态</h3><p class="sub">本期的名单与结构</p>' +
        '<div class="chk">' + (s.noRoom ? '<span class="tag warn">' + s.noRoom + " 人未分房</span>" : '<span class="tag ok">全部已分房</span>') +
          (s.noStay ? '<span class="tag b">不住宿 ' + s.noStay + " 人 · 当「不住宿」这一组照常查房</span>" : "") + '</div>' +
        '<div class="chk"><span class="tag ok">营员编号已生成</span> 形如 ' + esc(PERIOD.id) + "-001</div>" +
        '<div class="chk"><span class="tag">查房记录</span> 队长端开放后产生</div>' +
      "</div>" +
    "</div>";
}
function kpi(label, val, sub){
  return '<div class="kpi"><span>' + esc(label) + "</span><b>" + esc(val) + "</b><em>" + esc(sub) + "</em></div>";
}
function wireOverview(){}

/* ================= 导入名单 ================= */
var IMPORT = { wires: false, model: null, fileName: "" };

function viewImport(){
  return '<div class="hd"><div><h2>导入名单</h2><p>上传本期的查房表（.xlsx / .xls / .csv），系统自动建房间、分配编号</p></div></div>' +
    '<div class="steps"><div class="on" id="st1">1 选文件</div><div id="st2">2 核对</div><div id="st3">3 写入</div></div>' +
    '<div class="drop" id="drop"><b>点这里选文件，或把表格拖进来</b>' +
      '支持 Excel 和 CSV。窄模板（序号/营员姓名/性别/年龄/楼阁/房间号/生活老师/队长）走覆盖导入；' +
      '<b>本期真实分房表（宽表，含营种/是否住宿/房号/营员马甲/证件等）</b>自动识别为<b>「安全增量同步」</b>：只更新和补充字段，<b>不删任何查房记录</b>' +
      '<input type="file" id="fileX" accept=".xlsx,.xls,.csv" style="display:none"></div>' +
    '<div id="impBody" style="margin-top:14px"></div>';
}
function wireImport(){
  var drop = $("drop"), file = $("fileX");
  if(!drop || drop.__wired) return;
  drop.__wired = 1;
  drop.onclick = function(){ file.click(); };
  file.onchange = function(){ if(file.files && file.files[0]) handleFile(file.files[0]); };
  ["dragenter", "dragover"].forEach(function(t){
    drop.addEventListener(t, function(e){ e.preventDefault(); drop.classList.add("hot"); });
  });
  ["dragleave", "drop"].forEach(function(t){
    drop.addEventListener(t, function(e){ e.preventDefault(); drop.classList.remove("hot"); });
  });
  drop.addEventListener("drop", function(e){
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if(f) handleFile(f);
  });
}

var ALIASES = [
  ["name",   ["营员姓名", "学员姓名", "孩子姓名", "姓名", "名字"]],
  ["code",   ["识别码", "学员编号", "营员编号"]],
  ["gender", ["营员性别", "性别"]],
  ["age",    ["营员年龄", "年龄"]],
  ["house",  ["营员所属楼阁", "所属楼阁", "楼阁", "楼栋"]],
  ["room",   ["营员房间号", "房间号", "房号", "房间"]],
  ["teacher",["营员生活老师", "生活老师", "辅导员", "老师"]],
  ["phone",  ["生活老师联系方式", "联系方式", "手机号", "电话", "手机"]],
  ["leader", ["营员队长", "带队队长", "队长", "带队"]]
];
var HOUSE_BY_FLOOR = { "1": "龙宫", "2": "中华龙", "3": "金龙", "4": "银龙", "5": "玉龙", "6": "飞龙", "7": "双龙", "8": "盛龙" };

function normHead(s){ return String(s == null ? "" : s).replace(/[\s\u3000]/g, "").replace(/[（）()：:]/g, ""); }
function mapHeads(headRow){
  var map = {}, flat = [];
  ALIASES.forEach(function(a){ a[1].forEach(function(alias){ flat.push([alias, a[0]]); }); });
  flat.sort(function(a, b){ return b[0].length - a[0].length; });
  headRow.forEach(function(h, i){
    var v = normHead(h);
    if(!v) return;
    for(var k = 0; k < flat.length; k++){
      if(v.indexOf(flat[k][0]) >= 0 && !(flat[k][1] in map)){
        map[flat[k][1]] = i;
        break;
      }
    }
  });
  return map;
}

function handleFile(f){
  IMPORT.fileName = f.name;
  $("impBody").innerHTML = '<div class="card"><p class="sub">正在解析 ' + esc(f.name) + " …</p></div>";
  var fr = new FileReader();
  fr.onload = function(){
    try{
      var wb = XLSX.read(new Uint8Array(fr.result), { type: "array" });
      var ws = wb.Sheets[wb.SheetNames[0]];
      /* 迭代 60：blankrows:true 让空行也占位，arr 下标与 sheet 行号一一对应（合并单元格按 !ref 起始行对齐才准） */
      var arr = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false, blankrows: true });
      parseSheet(arr, ws);
    }catch(e){
      $("impBody").innerHTML = '<div class="note bad">这个文件读不了：' + esc(e.message || "格式不支持") +
        "<br>建议用 Excel 另存为 .xlsx 再试。</div>";
    }
  };
  fr.onerror = function(){ $("impBody").innerHTML = '<div class="note bad">文件读取出错，换一个再试。</div>'; };
  fr.readAsArrayBuffer(f);
}

/* ============================================================
   安全增量同步：本期真实分房表（宽表）
   · 表头精确匹配：「房号」才当房号，「生活老师联系方式」才当老师电话
   · 按姓名匹配现有成员：保留 id/seq/code/leader_name 和全部历史记录
   · 只更新基础字段 + 把其余列存进 fy_members.extra（JSON）
   绝不删除或软删任何查房 / 报到 / 换房 / 房间问题 / 住宿记录
   ============================================================ */
/* 迭代 50：宽表也认「队长」列（营员队长 / 带队队长 / 队长 / 带队 / 队长姓名 …），
   写进基础字段 leader_name（不再当扩展字段丢掉）。队长账号按 leader_name 分孩子，必须有这一列。 */
var RICH_HEAD = {
  "营员姓名": "name", "性别": "gender", "年龄": "age", "楼阁": "house", "房号": "room",
  "生活老师": "teacher", "生活老师联系方式": "teacher_phone", "生活老师电话": "teacher_phone",
  "生活老师手机号": "teacher_phone", "生活老师联系电话": "teacher_phone", "老师联系方式": "teacher_phone",
  "老师电话": "teacher_phone", "老师手机号": "teacher_phone", "辅导员联系方式": "teacher_phone",
  "辅导员电话": "teacher_phone", "辅导员手机号": "teacher_phone", "房间": "room_type",
  "营员队长": "leader", "带队队长": "leader", "队长": "leader", "队长姓名": "leader", "带队": "leader",
  "营种": "camp_type", "是否住宿": "stay_flag", "订单号": "order_no", "营员马甲": "vest",
  "马甲": "vest", "马甲尺码": "vest", "马甲型号": "vest", "马甲号": "vest", "营员马甲尺码": "vest", "营员马甲型号": "vest",
  "出生日期": "birth", "证件号": "id_no", "证件类型": "id_type",
  "身高": "height", "鞋码": "shoe", "滑雪类型": "ski_type", "滑雪等级": "ski_level",
  "监护人姓名": "guardian", "营员手机号": "kid_phone", "监护人有效证件号": "guardian_id",
  "孩子的参营经历": "experience", "营员性格": "personality", "饮食禁忌": "diet",
  "药物过敏": "allergy", "营员同屋备注": "room_note", "营员滑雪同组备注": "ski_note",
  "营员其它备注": "other_note", "订单备注": "order_note", "教练": "coach",
  "教练联系方式": "coach_phone", "教练电话": "coach_phone", "教练手机号": "coach_phone",
  "教练手机": "coach_phone", "教练联系电话": "coach_phone", "带队教练电话": "coach_phone",
  "带队教练联系方式": "coach_phone"
};
var RICH_CORE = ["name", "gender", "age", "house", "room", "teacher", "teacher_phone", "leader"];
var RICH_LABEL = { name: "姓名", gender: "性别", age: "年龄", house: "楼阁", room: "房号", teacher: "生活老师", teacher_phone: "生活老师联系方式", leader: "队长" };
function cleanCell(v){ return String(v == null ? "" : v).replace(/[\r\n]+/g, " ").replace(/[\s\u3000]+/g, " ").trim(); }
/* 迭代 61：营种分界行 —— 分房表里有时会插一行只有「1：4营」「不住宿营：1：2营」这类分界文字、
   没有任何营员信息的行（自己做的营种分隔线）；导入时整行忽略，只认有营员信息的行。
   sepTextLike 判断一格文字像不像分界/合计文字；isSepRow 要求整行所有非空格子都像分界文字才算分界行
   （只要有一格是正常营员信息——姓名、性别、房号、老师等——就不算，避免误伤真实营员）。 */
function sepTextLike(v){
  var s = cleanCell(v).replace(/[\s\u3000]/g, "");
  if(!s || s.length > 30) return false;
  if(/^(合计|总计|小计|共计|人数|备注|说明|共\s*[0-9０-９]+\s*人)[:：]?/.test(s)) return true;
  if(/[:：]/.test(s)) return true;
  if(/^(不?住宿|走读|通勤|营种|分组|分类|分隔|分界)/.test(s) && s.length <= 12) return true;
  if(/[0-9０-９]/.test(s) && /营|住宿|走读|通勤|期|组/.test(s)) return true;
  if(/^[0-9０-９]+([、.．\-－—~～]|$)/.test(s)) return true;
  if(s.length >= 3 && /营$/.test(s)) return true;
  return false;
}
function isSepRow(row, map){
  var any = false;
  for(var c = 0; c < row.length; c++){
    var v = cleanCell(row[c]);
    if(!v) continue;
    if(!sepTextLike(v)) return false;
    any = true;
  }
  return any;
}
/* 宽表表头 → 字段 key：先精确匹配；队长列再兜底兼容各种写法（「队长」「所属队长」「营员带队队长」…），
   带电话 / 联系 / 手机的列不算（避免「队长联系方式」被当成队长姓名） */
function richHeadKey(v){
  if(v in RICH_HEAD) return RICH_HEAD[v];
  if(/队长|带队/.test(v) && !/电话|联系|手机|号码/.test(v)) return "leader";
  /* 迭代 58：营员马甲列兼容各种写法（「马甲」「马甲尺码」「营员马甲（必填）」…），电话类列不算 */
  if(/马甲/.test(v) && !/电话|联系|手机|号码/.test(v)) return "vest";
  /* 迭代 52：教练电话列兼容各种写法（「教练电话」「教练联系方式（必填）」「教练手机号」…），
     带电话 / 联系 / 手机 / 号码且指教练的列归 coach_phone；营员手机号 / 生活老师电话 / 队长电话不误判 */
  if(/教练/.test(v) && /电话|联系|手机|号码/.test(v) && !/营员|孩子|家长|监护人|老师|辅导员|队长/.test(v)) return "coach_phone";
  /* 迭代 51：生活老师电话列兼容各种写法（「生活老师电话」「老师联系电话」「生活老师联系方式（必填）」…），
     带电话 / 联系 / 手机 / 号码且指老师的列归 teacher_phone；营员手机号 / 教练联系方式 / 队长电话不误判 */
  if(/老师|辅导员/.test(v) && /电话|联系|手机|号码/.test(v) && !/营员|孩子|家长|监护人|教练|队长/.test(v)) return "teacher_phone";
  return null;
}
function richHeadRow(arr){
  for(var i = 0; i < Math.min(arr.length, 20); i++){
    var row = arr[i] || [], map = {};
    row.forEach(function(h, idx){
      var v = normHead(h);
      if(!v) return;
      var k = richHeadKey(v);
      if(!k) return;
      if(!(k in map)) map[k] = idx;
    });
    if(map.name != null && map.room != null && map.teacher != null &&
       (map.room_type != null || map.camp_type != null || map.vest != null || map.coach != null)){
      /* 迭代 52：生活老师 / 教练 的电话列如果表头是合并单元格（右半格为空）或只写「联系方式 / 电话 / 手机号」，
         按「就在姓名列右边一列」补齐（只补未被别的字段占用的紧邻列，且该列下面确实有数据） */
      ["teacher", "coach"].forEach(function(k){
        if(map[k] == null || map[k + "_phone"] != null) return;
        var ci = map[k] + 1;
        if(ci >= row.length) return;
        var used = false;
        Object.keys(map).forEach(function(kk){ if(map[kk] === ci) used = true; });
        if(used) return;
        var hv = normHead(row[ci]);
        var looksPhone = /电话|联系|手机|号码/.test(hv);
        var hasVal = false, phoneLike = false;
        for(var rr = i + 1; rr < Math.min(arr.length, i + 80); rr++){
          var cv = cleanCell((arr[rr] || [])[ci]);
          if(!cv) continue;
          hasVal = true;
          if(/\d{7,}/.test(cv.replace(/\D/g, ""))){ phoneLike = true; break; }
        }
        /* 标题明确写电话类，或标题为空（合并表头右半格）但这一列下面是一串手机号 */
        if(hasVal && (looksPhone || (!hv && phoneLike))) map[k + "_phone"] = ci;
      });
      return { headIdx: i, map: map };
    }
  }
  return null;
}
/* 出生日期统一成 YYYY-MM-DD：Excel 有的格子显示成 2018-11-12，有的显示成 11/13/11 */
function normBirth(v){
  var t = cleanCell(v);
  if(!t) return "";
  var m = t.match(/^(\d{1,4})[\/\-](\d{1,2})[\/\-](\d{1,4})$/);
  if(!m) return t;
  var y, mo, d;
  if(m[1].length === 4){ y = m[1]; mo = parseInt(m[2], 10); d = parseInt(m[3], 10); }
  else { mo = parseInt(m[1], 10); d = parseInt(m[2], 10); y = m[3]; if(y.length === 2) y = (parseInt(y, 10) >= 50 ? "19" : "20") + y; }
  if(!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y.length === 4)) return t;
  return y + "-" + (mo < 10 ? "0" : "") + mo + "-" + (d < 10 ? "0" : "") + d;
}
/* 迭代 60：合并单元格自动补齐 —— 表里出现纵向合并（几个孩子同一间房 / 同一个生活老师 / 同一个生活老师联系方式 /
   同一个楼阁 / 同一个队长 / 同一个教练 / 同一个营种 …），说明这几个孩子是共同的信息；把合并区左上角的值补到
   该合并区的每一行（只补空格、不覆盖已有值），返回新数组不改原 arr。
   · 只处理同列纵向合并（跨列合并一般是表头）；表头区（<= headIdx）的合并跳过
   · ws 行号与 arr 下标按 !ref 起始行对齐（handleFile 用 blankrows:true 读表，空行也占位）
   · 返回 { arr, count, cols }：count = 补了多少格，cols = 涉及哪些字段（预览里提示用户） */
function fillMergedCells(arr, ws, headIdx, map){
  var out = { arr: arr, count: 0, cols: [] };
  if(!ws || !ws["!merges"] || !ws["!merges"].length) return out;
  var base = 0;
  try{ base = XLSX.utils.decode_range(String(ws["!ref"] || "A1")).s.r || 0; }catch(e){ base = 0; }
  var merges = [];
  ws["!merges"].forEach(function(mg){
    if(!mg || !mg.s || !mg.e) return;
    if(mg.s.c !== mg.e.c) return;
    if(mg.e.r - base <= headIdx) return;
    merges.push({ c: mg.s.c, r0: Math.max(mg.s.r - base, headIdx + 1), r1: Math.min(mg.e.r - base, arr.length - 1) });
  });
  if(!merges.length) return out;
  var copy = null;
  merges.forEach(function(mg){
    if(mg.r0 > mg.r1) return;
    var v = "";
    for(var k = mg.r0; k <= mg.r1 && !v; k++) v = cleanCell((arr[k] || [])[mg.c]);
    if(!v) return;
    for(var rr = mg.r0; rr <= mg.r1; rr++){
      var rw = arr[rr] || [];
      if(cleanCell(rw[mg.c])) continue;
      if(!copy) copy = arr.map(function(x){ return x ? x.slice() : []; });
      var rw2 = copy[rr] || (copy[rr] = []);
      rw2[mg.c] = v;
      out.count++;
      var ck = null;
      if(map) Object.keys(map).forEach(function(kk){ if(map[kk] === mg.c) ck = kk; });
      var label = ck ? (RICH_LABEL[ck] || (typeof tqFieldDef === "function" && (tqFieldDef(ck) || {}).label) || ck) : ("第 " + (mg.c + 1) + " 列");
      if(out.cols.indexOf(label) < 0) out.cols.push(label);
    }
  });
  if(copy) out.arr = copy;
  return out;
}
function parseRichSheet(arr, heads, ws){
  var map = heads.map, rows = [], dups = [], seen = {}, skipped = 0, stayNote = [], sepRows = [];
  /* 迭代 60：数据区任意列的合并单元格 = 这几个孩子共同的信息（房间 / 楼阁 / 生活老师 / 生活老师联系方式 / 队长 / 教练 / 营种 …），
     统一按合并区补到每一行（替代迭代 50 只给队长列做的 leadFill） */
  var mf = fillMergedCells(arr, ws, heads.headIdx, map);
  if(mf.arr !== arr) arr = mf.arr;
  for(var r = heads.headIdx + 1; r < arr.length; r++){
    var row = arr[r] || [];
    var name = cleanCell(map.name != null ? row[map.name] : "").replace(/[\s\u3000]/g, "");
    if(!name){ if(isSepRow(row, map)) sepRows.push(r + 1); skipped++; continue; }
    /* 迭代 61：整行只有「1：4营」「不住宿营：1：2营」这类营种分界文字 → 忽略，不当营员 */
    if(isSepRow(row, map)){ sepRows.push(r + 1); continue; }
    if(seen[name]){
      dups.push({ name: name, first: seen[name].row, dup: r + 1 });
      continue;
    }
    var rawRoom = cleanCell(map.room != null ? row[map.room] : "");
    var rawHouse = cleanCell(map.house != null ? row[map.house] : "");
    var noStay = /不住宿|不住|不寄宿|走读|通勤/.test(rawRoom) || /不住宿|不住|不寄宿|走读|通勤/.test(rawHouse);
    var roomNo = noStay ? "" : rawRoom.replace(/[^\dA-Za-z]/g, "");
    var house = noStay ? "" : houseNorm(rawHouse);
    var floor = roomNo ? parseInt(String(roomNo).charAt(0), 10) : 0;
    if(!house && floor && HOUSE_BY_FLOOR[floor]) house = HOUSE_BY_FLOOR[floor];
    var g = cleanCell(map.gender != null ? row[map.gender] : "");
    var ageRaw = cleanCell(map.age != null ? row[map.age] : "").replace(/[^\d]/g, "");
    var stayFlag = cleanCell(map.stay_flag != null ? row[map.stay_flag] : "");
    var extra = {};
    Object.keys(map).forEach(function(k){
      if(RICH_CORE.indexOf(k) >= 0) return;
      var xv = cleanCell(row[map[k]]);
      if(k === "birth") xv = normBirth(xv);
      if(xv === "0") xv = "";
      extra[k] = xv;
    });
    if(stayFlag && /不住宿/.test(stayFlag) && roomNo && !noStay){
      stayNote.push(name + "（第 " + (r + 1) + " 行：是否住宿写「不住宿」，但房号填了 " + roomNo + "，按房号优先算「住宿」）");
    }
    var leadRaw = cleanCell(map.leader != null ? row[map.leader] : "");
    var rec = {
      row: r + 1, name: name,
      gender: g === "男" || g === "女" ? g : "",
      age: ageRaw ? parseInt(ageRaw, 10) : null,
      room_no: noStay ? NOSTAY : (roomNo || null),
      house: noStay ? null : (house || null),
      room_raw: rawRoom,
      teacher_name: cleanCell(map.teacher != null ? row[map.teacher] : "") || null,
      teacher_phone: cleanCell(map.teacher_phone != null ? row[map.teacher_phone] : "") || null,
      leader_name: leadRaw || null,
      extra: extra, noStay: noStay
    };
    seen[name] = rec; rows.push(rec);
  }
  var byName = {};
  DB.members.forEach(function(m){ byName[String(m.name || "").replace(/[\s\u3000]/g, "")] = m; });
  var matched = 0, added = 0, changed = 0, extraChangedCnt = 0, missing = [];
  rows.forEach(function(rec){
    var m = byName[rec.name];
    rec.matchId = m ? m.id : "";
    var exOld = (m && m.extra) || {};
    var exDiff = false;
    /* 迭代 63：重新上传只补「表里新填的 / 改动的」——表里空格不算差异（不会覆盖系统已有内容） */
    Object.keys(rec.extra).forEach(function(k){
      var nv = String(rec.extra[k] == null ? "" : rec.extra[k]).trim();
      if(!nv) return;
      var a = exOld[k] == null ? "" : String(exOld[k]).trim();
      if(a !== nv) exDiff = true;
    });
    rec.extraChanged = exDiff;
    if(m){
      matched++;
      var diffs = [];
      if(rec.gender && String(m.gender || "") !== String(rec.gender)) diffs.push("性别");
      if(rec.age != null && String(m.age == null ? "" : m.age) !== String(rec.age)) diffs.push("年龄");
      /* 分房：表里给出房号或「不住宿」才比较 / 更新；表里房号空白保留现有房间 */
      if(rec.noStay || rec.room_no){
        if(String(m.room_no || "") !== String(rec.room_no || "")) diffs.push("房号");
        if(String(m.house || "") !== String(rec.house || "")) diffs.push("楼阁");
      }
      if(rec.teacher_name && String(m.teacher_name || "") !== String(rec.teacher_name)) diffs.push("生活老师");
      if(rec.leader_name && String(m.leader_name || "") !== String(rec.leader_name)) diffs.push("队长");
      rec.diffs = diffs;
      if(diffs.length) changed++;
    }else{
      added++; rec.diffs = [];
    }
    if(exDiff) extraChangedCnt++;
  });
  var inFile = {};
  rows.forEach(function(r){ inFile[r.name] = 1; });
  DB.members.forEach(function(m){
    var n = String(m.name || "").replace(/[\s\u3000]/g, "");
    if(!inFile[n]) missing.push(m.name);
  });
  var extraKeys = [];
  Object.keys(map).forEach(function(k){
    if(RICH_CORE.indexOf(k) >= 0) return;
    if(extraKeys.indexOf(k) < 0) extraKeys.push(k);
  });
  extraKeys.sort(function(a, b){ return (TQ_ORDER[a] == null ? 99 : TQ_ORDER[a]) - (TQ_ORDER[b] == null ? 99 : TQ_ORDER[b]); });
  IMPORT.rich = {
    fileName: IMPORT.fileName, headIdx: heads.headIdx, map: map, rows: rows, dups: dups,
    skipped: skipped, stayNote: stayNote, matched: matched, added: added, changed: changed,
    extraChanged: extraChangedCnt, extraKeys: extraKeys, missing: missing,
    mergeFilled: mf.count, mergeCols: mf.cols, sepRows: sepRows
  };
  renderRichPreview();
}
function renderRichPreview(){
  var R = IMPORT.rich, box = $("impBody");
  if(!box || !R) return;
  if($("st1")) $("st1").className = "done";
  if($("st2")) $("st2").className = "on";
  var html = '<div class="card"><h3>安全增量同步预览</h3><p class="sub">' + esc(R.fileName) +
    " · 表头在第 " + (R.headIdx + 1) + " 行 · 识别到 " + Object.keys(R.map).length + " 列</p>" +
    '<div class="chk wrap">' +
      '<span class="tag b">表内 ' + R.rows.length + " 人</span>" +
      '<span class="tag ok">匹配现有 ' + R.matched + " 人</span>" +
      (R.added ? '<span class="tag warn">新增 ' + R.added + " 人</span>" : '<span class="tag ok">新增 0 人</span>') +
      '<span class="tag ok">不在表内 ' + R.missing.length + " 人（保持不动）</span>" +
      (R.changed ? '<span class="tag warn">基础字段变化 ' + R.changed + " 人</span>" : '<span class="tag ok">基础字段 0 变化</span>') +
      (R.extraChanged ? '<span class="tag b">补充扩展字段 ' + R.extraChanged + " 人</span>" : "") +
    "</div>" +
    '<div class="note ok" style="margin-top:12px"><b>安全保护：只补 / 只改，不删除、不动已有且没改动的部分</b><br>' +
      "· 保留现有 " + DB.members.length + " 人的营员编号、序号、识别码、住宿区间<br>" +
      "· 已有成员按姓名匹配：<b>表里空白的格子不覆盖系统里已有的内容</b>（包括手工补过的电话 / 档案 / 房号）；表里有值且与现在不同 = 你的改动，才更新；表里和现在一样的跳过不写<br>" +
      (R.map.leader != null
        ? "· 表里有「队长」列：该格有名字就更新成表里的队长，空白不覆盖现有队长<br>"
        : "· <b>本表没识别到「队长」列</b>（表头要有「营员队长 / 带队队长 / 队长」），导入后队长会留空<br>") +
      (R.map.teacher_phone != null
        ? "· 表里有「生活老师联系方式」列：同步时更新房间电话，并写入工资查询的联系方式<br>"
        : "· <b>本表没识别到「生活老师联系方式」列</b>（表头要有「生活老师联系方式 / 生活老师电话 / 老师电话」），工资查询里老师联系方式会为空<br>") +
      (R.map.coach_phone != null
        ? "· 表里有「教练联系方式」列：同步后查房页 / 导师房间查询会自动带出教练电话（可点击拨号）<br>"
        : "· <b>本表没识别到「教练联系方式」列</b>（表头要有「教练联系方式 / 教练电话 / 教练手机号」，或紧跟在「教练」列右边），查房页教练电话会为空<br>") +
      "· 房间按「楼阁 + 房号」建：飞龙101、银龙101、玉龙101 是 3 间不同的房，各挂各的生活老师、各算各的电话<br>" +
      "· 不删除、不软删任何查房记录、报到记录、换房流水、房间问题、房间<br>" +
      "· 分房表多出来的列存入成员扩展档案（默认只存档，不在查房进度/导出里新增或减少列）</div>";
  if(R.map.leader != null){
    var leadVals = [], leadN = 0;
    R.rows.forEach(function(r){ if(r.leader_name){ leadN++; if(leadVals.indexOf(r.leader_name) < 0) leadVals.push(r.leader_name); } });
    html += leadN
      ? '<div class="note ok" style="margin-top:10px"><b>队长列：</b>表里 ' + leadN + " / " + R.rows.length + " 人有队长，共 " + leadVals.length +
        " 位：" + esc(leadVals.slice(0, 12).join("、")) + (leadVals.length > 12 ? " 等" : "") + "</div>"
      : '<div class="note bad" style="margin-top:10px"><b>识别到「队长」列，但这一列整列都是空的</b>，导入后孩子会没有队长；请检查表格最后一列是否填了名字。</div>';
  }
  if(R.sepRows && R.sepRows.length){
    html += '<div class="note ok" style="margin-top:10px"><b>已忽略 ' + R.sepRows.length + ' 行营种分界行</b>（只有分界文字、没有营员信息，如「1：4营」「不住宿营：1：2营」，第 ' +
      R.sepRows.slice(0, 12).join("、") + (R.sepRows.length > 12 ? " 等" : "") + ' 行），不会当成营员导入</div>';
  }
  if(R.mergeFilled){
    html += '<div class="note ok" style="margin-top:10px"><b>合并单元格已自动补齐：</b>表里 ' +
      esc((R.mergeCols || []).join(" / ")) + ' 等列有合并单元格，已把合并区的共同信息补到同一合并区的每个孩子（共补 ' + R.mergeFilled + ' 格，只补空格不覆盖已有值）</div>';
  }
  if(R.dups.length){
    html += '<div class="note" style="margin-top:10px"><b>重复行已按一人处理（' + R.dups.length + " 处）：</b><br>" +
      R.dups.map(function(d){ return esc(d.name) + "：第 " + d.first + " 行与第 " + d.dup + " 行重复，取第 " + d.first + " 行"; }).join("<br>") + "</div>";
  }
  if(R.stayNote.length){
    html += '<div class="note" style="margin-top:10px"><b>口径提醒（按房号优先，与你确认的一致）：</b><br>' + R.stayNote.map(esc).join("<br>") + "</div>";
  }
  if(R.missing.length){
    html += '<div class="note" style="margin-top:10px">现有名单中不在本表的人（<b>保持原样</b>）：' + esc(R.missing.join("、")) + "</div>";
  }
  html += '<div style="margin-top:12px"><b style="font-size:13px">将补充的扩展字段（' + R.extraKeys.length + " 项）</b>" +
    '<div class="chk wrap" style="margin-top:6px">' +
    R.extraKeys.map(function(k){
      var d = tqFieldDef(k);
      return '<span class="tag' + (d && d.sens ? " bad" : " b") + '">' + esc(d ? d.label : k) + "</span>";
    }).join("") + "</div></div>";
  html += '<div class="tblwrap" style="margin-top:12px;max-height:340px;overflow:auto"><table><thead><tr>' +
    "<th>结果</th><th>姓名</th><th>性别</th><th>年龄</th><th>楼阁</th><th>房号</th><th>生活老师</th><th>队长</th><th>扩展字段</th><th>说明</th>" +
    "</tr></thead><tbody>";
  R.rows.forEach(function(r){
    var exN = Object.keys(r.extra).filter(function(k){ return r.extra[k]; }).length;
    html += "<tr><td>" + (r.matchId ? '<span class="tag ok">匹配</span>' : '<span class="tag warn">新增</span>') + "</td><td>" +
      esc(r.name) + "</td><td>" + esc(r.gender || "—") + "</td><td>" + esc(r.age == null ? "—" : r.age) + "</td><td>" +
      esc(r.house || (r.noStay ? NOSTAY : "—")) + "</td><td>" + esc(r.room_no || "—") + "</td><td>" +
      esc(r.teacher_name || "—") + "</td><td>" + esc(r.leader_name || "—") + "</td><td>" + exN + " 项</td><td>" +
      (r.diffs.length ? "基础字段改：" + esc(r.diffs.join("/")) : (r.matchId ? (r.extraChanged ? "只补扩展字段" : "无变化") : "新建成员")) +
      "</td></tr>";
  });
  html += "</tbody></table></div>";
  html += '<div class="bar"><button class="btn primary" style="width:auto;margin:0" id="richGo">确认安全同步（不删记录）</button>' +
    '<button class="btn sm" id="richReset">换一个文件</button></div>' +
    '<p class="hint">' + (PERIOD.ro ? "往期存档只读，不能同步。" : "同步只更新/新增本表涉及的人，旧记录一条不删；重复执行也安全（幂等）。") + "</p></div>";
  box.innerHTML = html;
  if($("richGo")){ $("richGo").disabled = !!PERIOD.ro; $("richGo").onclick = commitRichSync; }
  if($("richReset")) $("richReset").onclick = function(){ IMPORT.rich = null; renderTab(); };
}
async function commitRichSync(){
  var R = IMPORT.rich;
  if(!R) return;
  if(PERIOD.ro){ toast("往期存档只读，不能同步", "bad"); return; }
  var btn = $("richGo");
  if(btn){ btn.disabled = true; btn.textContent = "正在同步…"; }
  try{
    var byName = {};
    DB.members.forEach(function(m){ byName[String(m.name || "").replace(/[\s\u3000]/g, "")] = m; });
    /* 迭代 53：房间按「楼阁 + 房号」建（飞龙101 / 银龙101 / 玉龙101 各是一间），
       不再按房号一把抓导致同号房互相覆盖老师/电话 */
    var roomByKey = {};
    DB.rooms.forEach(function(r){ roomByKey[roomKey(r.house, r.room_no)] = r; });
    var updates = 0, added = 0, roomsUpd = 0, roomsAdd = 0;
    /* 迭代 49：新增营员的序号必须从「本期已有 + 本次已分配」里往后排。
       原写法每新增一个都重新遍历 DB.members（新增行又没放回 DB.members），
       每次算出来都是 seq=1 / id=<期>-001；逐个 insert 时第一个成功、其余 409，
       而 SDK 不抛异常被静默吞掉 → 空期一次导入 122 人只剩 1 个。 */
    var usedSeq = {};
    DB.members.forEach(function(x){ if(x.seq) usedSeq[x.seq] = 1; });
    var nextSeq = 1;
    function takeSeq(){
      while(usedSeq[nextSeq]) nextSeq++;
      var sq = nextSeq; usedSeq[sq] = 1; nextSeq++;
      return sq;
    }
    for(var i = 0; i < R.rows.length; i++){
      var rec = R.rows[i];
      /* 1) 房间：缺了就补建，有电话/老师/楼阁不一样就更新；不删任何房间 */
      var rKey = (!rec.noStay && rec.room_no) ? roomKey(rec.house, rec.room_no) : "";
      var rId = (!rec.noStay && rec.room_no) ? roomIdOf(rec.house, rec.room_no) : "";
      if(rKey){
        var rm = roomByKey[rKey];
        if(!rm){
          var newRm = {
            id: rId, period_id: PERIOD.id, house: rec.house || "",
            floor: parseInt(String(rec.room_no).charAt(0), 10) || null, room_no: rec.room_no,
            teacher_name: rec.teacher_name || null, teacher_phone: rec.teacher_phone || null, active: true
          };
          await TB("fy_rooms").upsert([newRm], { onConflict: "id" });
          roomByKey[rKey] = newRm; roomsAdd++;
        }else{
          var rp = {};
          if(rec.teacher_phone && String(rm.teacher_phone || "") !== rec.teacher_phone) rp.teacher_phone = rec.teacher_phone;
          if(rec.teacher_name && String(rm.teacher_name || "") !== rec.teacher_name) rp.teacher_name = rec.teacher_name;
          if(rec.house && String(rm.house || "") !== rec.house) rp.house = rec.house;
          if(Object.keys(rp).length){
            await TB("fy_rooms").update(rp).eq("id", rm.id);
            Object.keys(rp).forEach(function(k){ rm[k] = rp[k]; });
            roomsUpd++;
          }
        }
      }
      /* 2) 成员：按姓名匹配；保留 id/seq/code/leader_name；合并扩展字段
         迭代 63：重新上传 = 只补「表里新填的 / 我改动的」，已有且没改动的部分不动：
         · 表里空白（性别 / 年龄 / 房号 / 楼阁 / 生活老师 / 队长 / 扩展字段）→ 不覆盖系统已有值
         · 表里有值且与现在不同 → 视为改动，更新
         · 表里有值且与现在相同 → 不重复写库（真正只写变化） */
      var m = byName[rec.name];
      if(m){
        var patch = {};
        if(rec.gender && String(m.gender || "") !== String(rec.gender)) patch.gender = rec.gender;
        if(rec.age != null && String(m.age == null ? "" : m.age) !== String(rec.age)) patch.age = rec.age;
        var recHasRoom = rec.noStay || !!rec.room_no;
        if(recHasRoom){
          var newRoomNo = rec.noStay ? NOSTAY : rec.room_no;
          var newHouse = rec.noStay ? null : (rec.house || null);
          if(String(m.room_no || "") !== String(newRoomNo || "")) patch.room_no = newRoomNo;
          if(String(m.house || "") !== String(newHouse || "")) patch.house = newHouse;
          var newRoomId = rec.noStay ? null : (rId || null);
          if(String(m.room_id || "") !== String(newRoomId || "")) patch.room_id = newRoomId;
        }
        if(rec.teacher_name && String(m.teacher_name || "") !== String(rec.teacher_name)) patch.teacher_name = rec.teacher_name;
        /* 迭代 50：表里「队长」格有名字才覆盖；空白保留现有队长（不把手工设的冲掉） */
        if(rec.leader_name && String(m.leader_name || "") !== String(rec.leader_name)) patch.leader_name = rec.leader_name;
        /* 扩展字段：只补表里非空的键；空串 / 空白不覆盖已有；只把真正变化的键合并进 extra */
        var ex = {};
        if(m.extra && typeof m.extra === "object") Object.keys(m.extra).forEach(function(k){ ex[k] = m.extra[k]; });
        var exChanged = false;
        Object.keys(rec.extra).forEach(function(k){
          var nv = rec.extra[k];
          if(nv == null || String(nv).trim() === "") return;
          var ov = ex[k] == null ? "" : String(ex[k]);
          if(ov !== String(nv)){ ex[k] = nv; exChanged = true; }
        });
        if(exChanged) patch.extra = ex;
        if(Object.keys(patch).length){
          await TB("fy_members").update(patch).eq("id", m.id);
          Object.keys(patch).forEach(function(k){ m[k] = patch[k]; });
        }
        updates++;
      }else{
        var exNewRow = {};
        Object.keys(rec.extra).forEach(function(k){
          var nv = rec.extra[k];
          if(nv != null && String(nv).trim() !== "") exNewRow[k] = nv;
        });
        var seq = takeSeq();
        var nm = {
          id: PERIOD.id + "-" + pad3(seq), period_id: PERIOD.id, seq: seq, name: rec.name,
          gender: rec.gender || null, age: rec.age,
          room_id: rId || null,
          room_no: rec.noStay ? NOSTAY : rec.room_no, house: rec.noStay ? null : rec.house,
          teacher_name: rec.teacher_name, leader_name: rec.leader_name || "", code: null, extra: exNewRow, deleted: false
        };
        await insertRows("fy_members", [nm]);
        DB.members.push(nm);
        byName[rec.name] = nm; added++;
      }
    }
    /* 迭代 47：名单里的「生活老师联系方式」也写进 fy_staff（含只带「不住宿」走读生、没有房间行的老师），
       工资页/导出才抓得到电话；人工在工资页填过的电话不覆盖（updated_by 不是「名单同步」的保留） */
    var tPh = {};
    R.rows.forEach(function(rec){
      var tn = String(rec.teacher_name || "").trim();
      var tp = String(rec.teacher_phone || "").trim();
      if(tn && tp) tPh[tn] = tp;
    });
    var stUp = 0;
    var tKeys = Object.keys(tPh);
    if(tKeys.length){
      var stOld = {};
      try{ (await sel("fy_staff") || []).forEach(function(x){ if(x && x.id) stOld[x.id] = x; }); }catch(e){}
      var stNow = new Date().toISOString();
      var stRows = [];
      tKeys.forEach(function(tn){
        var old = stOld[tn];
        var oldPh = old ? String(old.phone || "").trim() : "";
        if(old && oldPh === tPh[tn] && String(old.updated_by || "") === "名单同步") return;
        if(old && oldPh !== "" && String(old.updated_by || "") !== "名单同步") return;
        stRows.push({ id: tn, name: tn, role: (old && old.role) || "teacher", phone: tPh[tn], updated_at: stNow, updated_by: "名单同步" });
      });
      if(stRows.length){
        await TB("fy_staff").upsert(stRows, { onConflict: "id" });
        stUp = stRows.length;
      }
    }
    await loadData();
    /* 迭代 51：名单里的队长如果已有账号（之前是生活老师/工作人员），同步后自动改成队长角色 + 队长默认权限，
       避免「这期是队长，但账号还是生活老师」 */
    var roleUp = [];
    try{ if(typeof syncLeaderRolesFromRoster === "function") roleUp = await syncLeaderRolesFromRoster("名单同步"); }catch(e){}
    await audit("roster.sync", PERIOD.id,
      { members: DB.members.length },
      { fileName: R.fileName, matched: R.matched, updated: updates, added: added,
        baseChanged: R.changed, extraUpdated: R.extraChanged, roomsUpdated: roomsUpd, roomsAdded: roomsAdd,
        duplicates: R.dups.length, recordsDeleted: 0, staffPhones: stUp, roleUpgraded: roleUp });
    try{ await loadArrivals(); }catch(e){}
    IMPORT.rich = null;
    if($("st2")) $("st2").className = "done";
    if($("st3")) $("st3").className = "on";
    $("impBody").innerHTML = '<div class="note ok"><b>安全同步完成</b><br>' +
      "匹配现有 " + R.matched + " 人（其中基础字段变化 " + R.changed + " 人、扩充字段有变化 " + (R.extraChanged || 0) + " 人，未变化的不动）" +
      (added ? "，新增 " + added + " 人" : "") +
      (roomsUpd ? "，更新房间 " + roomsUpd + " 间" : "") + (roomsAdd ? "，新增房间 " + roomsAdd + " 间" : "") +
      (stUp ? "，同步老师电话 " + stUp + " 个" : "") +
      (roleUp.length ? "，同步队长权限 " + roleUp.length + " 人（" + esc(roleUp.join("、")) + "）" : "") +
      "。<br><b>没有删除或软删任何查房记录、报到记录、换房流水、房间问题。</b><br>" +
      "营员的编号、识别码保持原样；队长按表里的「队长」列更新（空白格不覆盖）。</div>" +
      '<div class="bar">' + (can("mentor.rooms") ? '<button class="btn primary" style="width:auto;margin:0" onclick="goTab(\'mentor_rooms\')">去设「导师房间查询」字段</button>' : '') +
      '<button class="btn sm" onclick="goTab(\'progress\')">看查房进度</button></div>';
    toast("安全同步完成", "ok");
  }catch(e){
    if($("impBody")) $("impBody").innerHTML = '<div class="note bad">同步失败：' + esc(e.message || "网络异常") +
      "<br>可以刷新页面后重试（本操作不删除任何记录，重复执行也安全）。</div>";
  }
}

function parseSheet(arr, ws){
  var rh = richHeadRow(arr);
  if(rh){ parseRichSheet(arr, rh, ws); return; }
  var headIdx = -1, map = null;
  for(var i = 0; i < Math.min(arr.length, 20); i++){
    var m = mapHeads(arr[i] || []);
    if(m.name != null && (m.room != null || m.house != null)){ headIdx = i; map = m; break; }
  }
  if(headIdx < 0){
    $("impBody").innerHTML = '<div class="note bad">找不到表头。<br>至少要有一列「姓名」，还要有「房间号」或「楼阁」。' +
      "现在的第一行是：" + esc(((arr[0] || []).slice(0, 8).join(" | ")) || "（空）") + "</div>";
    return;
  }
  /* 迭代 60：旧表同样按合并单元格补齐共同信息 */
  var mfOld = fillMergedCells(arr, ws, headIdx, map);
  if(mfOld.arr !== arr) arr = mfOld.arr;
  var rooms = {}, members = [], warns = [], errs = [], nameSeen = {}, sepRows = [];
  var seq = 0, noStayCnt = 0;
  for(var r = headIdx + 1; r < arr.length; r++){
    var row = arr[r] || [];
    var name = String(map.name != null ? row[map.name] : "").replace(/[\s\u3000]/g, "");
    if(!name){ if(isSepRow(row, map)) sepRows.push(r + 1); continue; }
    /* 迭代 61：整行只有营种分界文字 → 忽略 */
    if(isSepRow(row, map)){ sepRows.push(r + 1); continue; }
    seq++;
    // 「不住宿」写在楼阁或房号任意一格都算，这是正常情况，不报警也不建房间
    var rawRoom = String(map.room != null ? row[map.room] : "").trim();
    var rawHouse = String(map.house != null ? row[map.house] : "").trim();
    var noStay = /不住宿|不住|不寄宿|走读|通勤/.test(rawRoom) || /不住宿|不住|不寄宿|走读|通勤/.test(rawHouse);
    var roomNo = noStay ? "" : rawRoom.replace(/[^\dA-Za-z]/g, "");
    var house = noStay ? "" : houseNorm(rawHouse);
    var floor = roomNo ? parseInt(String(roomNo).charAt(0), 10) : 0;
    if(!house && floor && HOUSE_BY_FLOOR[floor]) house = HOUSE_BY_FLOOR[floor];
    if(noStay) noStayCnt++;
    else{
      if(!house) errs.push("第 " + (r + 1) + " 行「" + name + "」没有楼阁，房号也推不出来");
      if(roomNo && !/^\d{3,4}$/.test(roomNo)) warns.push("第 " + (r + 1) + " 行房号「" + roomNo + "」不是 3 位数字");
      if(!roomNo) warns.push("「" + name + "」没有房号，先记为未分房");
    }
    if(nameSeen[name]) warns.push("名单里「" + name + "」出现两次（第 " + nameSeen[name] + " 行和第 " + (r + 1) + " 行）");
    nameSeen[name] = r + 1;

    var g = String(map.gender != null ? row[map.gender] : "").trim();
    var ageRaw = String(map.age != null ? row[map.age] : "").replace(/[^\d]/g, "");
    var mem = {
      id: PERIOD.id + "-" + pad3(seq),
      period_id: PERIOD.id,
      seq: seq,
      name: name,
      code: String(map.code != null ? row[map.code] : "").trim() || null,
      gender: g === "男" || g === "女" ? g : "",
      age: ageRaw ? parseInt(ageRaw, 10) : null,
      room_no: noStay ? NOSTAY : (roomNo || null),
      house: house || null,
      teacher_name: String(map.teacher != null ? row[map.teacher] : "").trim() || null,
      leader_name: String(map.leader != null ? row[map.leader] : "").trim() || null,
      phone: String(map.phone != null ? row[map.phone] : "").trim() || null
    };
    mem.room_id = roomNo ? roomIdOf(house, roomNo) : null;
    members.push(mem);

    /* 迭代 53：房间按「楼阁 + 房号」建（同房号不同楼阁是不同房间，不再报错也不再互相覆盖） */
    if(roomNo){
      var rKey = roomKey(house, roomNo);
      if(!rooms[rKey]){
        rooms[rKey] = { no: roomNo, house: house, floor: floor, teacher: mem.teacher_name, phone: mem.phone, kids: [] };
      }
      var rm = rooms[rKey];
      if(!rm.teacher && mem.teacher_name) rm.teacher = mem.teacher_name;
      if(!rm.phone && mem.phone) rm.phone = mem.phone;
      rm.kids.push(mem);
    }
  }
  var roomArr = Object.keys(rooms).map(function(k){ return rooms[k]; });
  // 每房老师是否唯一
  roomArr.forEach(function(rm){
    var ts = [];
    rm.kids.forEach(function(k){ if(k.teacher_name && ts.indexOf(k.teacher_name) < 0) ts.push(k.teacher_name); });
    if(ts.length > 1) warns.push("房号 " + rm.no + " 里有 " + ts.length + " 位生活老师（" + ts.join(" / ") + "），按第一位算");
    var ls = [];
    rm.kids.forEach(function(k){ if(k.leader_name && ls.indexOf(k.leader_name) < 0) ls.push(k.leader_name); });
    if(ls.length > 1) warns.push("房号 " + rm.no + " 跨队长：" + ls.join(" / ") + "（允许，进度按人算）");
  });
  // 同房近名
  roomArr.forEach(function(rm){
    for(var i = 0; i < rm.kids.length; i++){
      for(var j = i + 1; j < rm.kids.length; j++){
        var a = rm.kids[i].name, b = rm.kids[j].name;
        if(a === b){ errs.push("房号 " + rm.no + " 有同名「" + a + "」，分不清"); }
        else if(a.slice(-2) === b.slice(-2)) warns.push("房号 " + rm.no + " 近名：" + a + " / " + b + "（查房和语音要看清年龄）");
      }
    }
  });
  // 团员唯一性
  var ids = {};
  members.forEach(function(m){ ids[m.id] = 1; });

  IMPORT.model = { members: members, rooms: roomArr, warns: warns, errs: errs, headIdx: headIdx, map: map, fileName: IMPORT.fileName, seq: seq, noStay: noStayCnt, page: 0, sepRows: sepRows };
  renderImportPreview();
}

function renderImportPreview(){
  var M = IMPORT.model, box = $("impBody");
  var st1 = $("st1"), st2 = $("st2"), st3 = $("st3");
  if(st1){ st1.className = "done"; st2.className = "on"; }
  var roomCnt = M.rooms.length;
  var noRoom = M.members.filter(function(m){ return !m.room_no; }).length;
  var noStay = M.members.filter(isNoStay).length;
  var html = '<div class="card"><h3>文件里读到这些</h3><p class="sub">' + esc(M.fileName) +
    " · 表头在第 " + (M.headIdx + 1) + " 行 · 识别到 " + Object.keys(M.map).length + " 列</p>" +
    '<div class="chk"><span class="tag b">营员 ' + M.members.length + " 人</span>" +
    '<span class="tag b">房间 ' + roomCnt + " 间</span>" +
    (noStay ? '<span class="tag b">不住宿 ' + noStay + " 人</span>" : "") +
    (noRoom ? '<span class="tag warn">未分房 ' + noRoom + " 人</span>" : '<span class="tag ok">全部已分房</span>') +
    "</div>";

  // 分页：每页 20 行，不截断
  var PAGE = 20;
  var total = M.members.length;
  var pages = Math.max(1, Math.ceil(total / PAGE));
  var page = Math.min(Math.max(0, M.page || 0), pages - 1);
  M.page = page;
  var from = page * PAGE, to = Math.min(total, from + PAGE);
  var cols = ["姓名", "识别码", "性别", "年龄", "楼阁", "房号", "生活老师", "队长"];
  html += '<div class="tblwrap" style="margin-top:12px"><table><thead><tr>' + cols.map(function(c){ return "<th>" + c + "</th>"; }).join("") +
    "</tr></thead><tbody>" + M.members.slice(from, to).map(function(m){
      var no = isNoStay(m) ? NOSTAY : (m.room_no || "—");
      var ho = isNoStay(m) ? NOSTAY : (m.house || "");
      return "<tr><td>" + esc(m.name) + "</td><td>" + esc(m.code || "") + "</td><td>" + esc(m.gender) + "</td><td>" + esc(m.age == null ? "" : m.age) +
        "</td><td>" + esc(ho) + "</td><td>" + esc(no) + "</td><td>" +
        esc(m.teacher_name || "") + "</td><td>" + esc(m.leader_name || "") + "</td></tr>";
    }).join("") + "</tbody></table></div>";
  if(pages > 1){
    html += '<div class="pager"><span class="pginfo">第 ' + (page + 1) + " / " + pages + " 页 · 第 " + (from + 1) + "–" + to + " 行，共 " + total + " 行</span>" +
      '<button class="btn sm" id="impPrev"' + (page === 0 ? " disabled" : "") + ">上一页</button>" +
      '<button class="btn sm" id="impNext"' + (page >= pages - 1 ? " disabled" : "") + ">下一页</button></div>";
  }
  html += "</div>";

  if(M.sepRows && M.sepRows.length){
    html += '<div class="note ok" style="margin-top:10px"><b>已忽略 ' + M.sepRows.length + ' 行营种分界行</b>（只有分界文字、没有营员信息，第 ' +
      M.sepRows.slice(0, 12).join("、") + (M.sepRows.length > 12 ? " 等" : "") + ' 行），不会当成营员导入</div>';
  }
  if(M.errs.length){
    html += '<div class="note bad" style="margin-top:12px"><b>有 ' + M.errs.length + " 处必须修掉才能导入</b><br>" +
      M.errs.slice(0, 8).map(esc).join("<br>") + (M.errs.length > 8 ? "<br>…还有 " + (M.errs.length - 8) + " 条" : "") + "</div>";
  }
  if(M.warns.length){
    html += '<div class="note" style="margin-top:12px"><b>' + M.warns.length + " 处提醒（不影响导入，建议看一眼）</b><br>" +
      M.warns.slice(0, 10).map(esc).join("<br>") + (M.warns.length > 10 ? "<br>…还有 " + (M.warns.length - 10) + " 条" : "") + "</div>";
  }
  html += '<div class="bar"><button class="btn primary" style="width:auto;margin:0" id="impGo"' +
    (M.errs.length ? " disabled" : "") + ">确认导入（覆盖本期名单）</button>" +
    '<button class="btn sm" id="impReset">换一个文件</button></div>' +
    '<p class="hint">导入会先清掉本期已有的名单和房间，再按这个文件重建。营员编号按顺序重新生成（' + esc(PERIOD.id) + '-001 起）。</p>';
  box.innerHTML = html;
  $("impGo").onclick = commitImport;
  $("impReset").onclick = function(){ IMPORT.model = null; renderTab(); };
  if($("impPrev")) $("impPrev").onclick = function(){ if(M.page > 0){ M.page--; renderImportPreview(); } };
  if($("impNext")) $("impNext").onclick = function(){ M.page++; renderImportPreview(); };
}

async function commitImport(){
  var M = IMPORT.model;
  if(!M) return;
  var btn = $("impGo");
  btn.disabled = true; btn.textContent = "正在写入…";
  try{
    var had = DB.members.length;
    var past = { checks: 0, arrivals: 0 };
    try{
      var ckRows = await sel("fy_checks", "period_id", PERIOD.id);
      past.checks = (ckRows || []).filter(function(r){ return !r.deleted; }).length;
      var arRows = await sel("fy_arrivals", "period_id", PERIOD.id);
      past.arrivals = (arRows || []).filter(function(r){ return !r.deleted; }).length;
    }catch(e){}
    if(had || past.checks || past.arrivals){
      var msg = "本期已有 " + had + " 人，导入会全部替换。\n\n旧名单会被清掉，重新按这个文件生成。";
      if(past.checks || past.arrivals){
        msg += "\n\n注意：营员编号会按新名单重排，旧记录留着会挂到别人名下，所以会一并清掉：\n" +
          "· 查房记录 " + past.checks + " 条\n· 报到登记 " + past.arrivals + " 条\n· 换房流水、房间问题";
      }
      var ok = window.confirm(msg + "\n\n确定继续？");
      if(!ok){ btn.disabled = false; btn.textContent = "确认导入（覆盖本期名单）"; return; }
    }
    /* 编号按 seq 重排：旧记录必须跟着软删，否则会挂到别人名下 */
    if(past.checks) await TB("fy_checks").update({ deleted: true }).eq("period_id", PERIOD.id);
    if(past.arrivals) await TB("fy_arrivals").update({ deleted: true }).eq("period_id", PERIOD.id);
    await TB("fy_room_issues").update({ deleted: true }).eq("period_id", PERIOD.id);
    await TB("fy_transfers").update({ deleted: true }).eq("period_id", PERIOD.id);
    var roomRows = M.rooms.map(function(r){
      return {
        id: roomIdOf(r.house, r.no), period_id: PERIOD.id, house: r.house || "",
        floor: r.floor || null, room_no: r.no,
        teacher_name: r.teacher || null, teacher_phone: r.phone || null, active: true
      };
    });
    var memRows = M.members.map(function(m){
      return {
        id: m.id, period_id: PERIOD.id, seq: m.seq, name: m.name, code: m.code, gender: m.gender || null,
        age: m.age, room_id: m.room_id, room_no: m.room_no, house: m.house,
        teacher_name: m.teacher_name, leader_name: m.leader_name, deleted: false
      };
    });
    var stayRows = M.members.filter(function(m){ return m.room_no && m.room_id && !isNoStay(m); }).map(function(m){
      return {
        id: "st-" + m.id, period_id: PERIOD.id, member_id: m.id, room_id: m.room_id,
        from_date: PERIOD.start, to_date: null, reason: null
      };
    });

    await delPeriod("fy_stays", PERIOD.id);
    await delPeriod("fy_members", PERIOD.id);
    await delPeriod("fy_rooms", PERIOD.id);
    await insertRows("fy_rooms", roomRows);
    await insertRows("fy_members", memRows);
    await insertRows("fy_stays", stayRows);
    await audit("roster.import", PERIOD.id, { members: had }, { members: memRows.length, rooms: roomRows.length });
    await loadData();
    try{ await loadArrivals(); }catch(e){}

    if($("st2")){ $("st2").className = "done"; $("st3").className = "on"; }
    $("impBody").innerHTML = '<div class="note ok"><b>导入完成</b><br>营员 ' + memRows.length +
      " 人、房间 " + roomRows.length + " 间已写入 " + esc(PERIOD.label) + "。编号 " + esc(PERIOD.id) + "-001 起。" +
      '</div><div class="bar"><button class="btn primary" style="width:auto;margin:0" onclick="goTab(\'rooms\')">去看房间</button>' +
      '<button class="btn sm" onclick="goTab(\'overview\')">回概览</button></div>';
    toast("导入完成", "ok");
  }catch(e){
    $("impBody").innerHTML = '<div class="note bad">写入失败：' + esc(e.message || "网络异常") +
      "<br>名单可能只写进去一部分，刷新页面看「房间与分房」，必要时重导一次。</div>";
    btn.disabled = false; btn.textContent = "重试导入";
  }
}

/* ================= 房间与分房 ================= */
function viewRooms(){
  if(!DB.ready) return '<div class="empty"><b>正在读取</b>稍等一下</div>';
  if(!DB.rooms.length){
    return '<div class="hd"><div><h2>房间与分房</h2><p>还没有房间数据</p></div></div>' +
      '<div class="card"><h3>先导入名单</h3><p class="sub">房间是从名单里的「楼阁 + 房间号」自动建出来的。</p>' +
      '<button class="btn primary" style="width:auto;margin:0" onclick="goTab(\'import\')">去导入名单</button></div>';
  }
  var byHouse = {}, order = [];
  DB.rooms.forEach(function(r){
    if(!byHouse[r.house]){ byHouse[r.house] = []; order.push(r.house); }
    byHouse[r.house].push(r);
  });
  order.sort(function(a, b){
    return (byHouse[a][0].floor || 0) - (byHouse[b][0].floor || 0);
  });
  var total = DB.members.length;
  var nsKids = DB.members.filter(isNoStay);
  var tempCnt = DB.rooms.filter(function(r){ return r.temp; }).length;
  var html = '<div class="hd"><div><h2>房间与分房</h2><p>' + order.length + " 个楼阁 · " +
    DB.rooms.length + " 间房" + (tempCnt ? "（含 " + tempCnt + " 间临时房）" : "") + " · " + total + " 人" +
    (nsKids.length ? "（含 " + nsKids.length + " 人不住宿，算「不住宿」这一组，照常查房）" : "") + "</p></div></div>";
  order.forEach(function(h){
    var rs = byHouse[h];
    var cnt = rs.reduce(function(n, r){ return n + membersOfRoom(roomKey(r.house, r.room_no)).length; }, 0);
    html += '<div class="house"><h4>' + esc(h) + " · " + esc(rs[0].floor) + "F<span class='cnt'>" +
      rs.length + " 间 / " + cnt + " 人</span></h4><div class='rooms'>";
    rs.forEach(function(r){
      var rKey = roomKey(r.house, r.room_no);
      var kids = membersOfRoom(rKey);
      var ls = leadersOfRoom(rKey);
      var near = nearNames(kids);
      html += '<div class="room' + (r.temp ? " temproom" : "") + '"><div class="rh"><b>' + esc(r.room_no) +
        (r.temp ? ' <span class="tag warn">临时</span>' : "") + "</b><span>" + kids.length + " 人</span></div>";
      kids.forEach(function(k, i){
        html += '<div class="kid"><i>' + pad3(k.seq) + "</i>" + esc(k.name) +
          (k.code ? " <span class='tag'>" + esc(k.code) + "</span>" : "") +
          (can("transfer.manage") ? '<button class="lktr" onclick="openTransfer(\'' + esc(k.id) + '\')">换房</button>' : "") + "</div>";
      });
      if(!kids.length) html += '<div class="kid" style="color:var(--faint)">（空房）</div>';
      html += '<div class="meta"><span>老师 ' + esc(r.teacher_name || "—") + "</span><span>队长 " + esc(ls.join(" / ") || "—") + "</span></div>";
      if(ls.length > 1) html += '<div class="warnline">这间房跨两位队长，进度按人算</div>';
      if(near.length) html += '<div class="warnline">近名：' + esc(near.join(" / ")) + "</div>";
      html += "</div>";
    });
    html += "</div></div>";
  });
  /* 「不住宿」当成一间虚拟房展示：不占真实房间，但照常按房间查房 */
  if(nsKids.length){
    var nsLs = [], nsTs = [];
    nsKids.forEach(function(k){
      if(k.leader_name && nsLs.indexOf(k.leader_name) < 0) nsLs.push(k.leader_name);
      if(k.teacher_name && nsTs.indexOf(k.teacher_name) < 0) nsTs.push(k.teacher_name);
    });
    html += '<div class="house"><h4>走读 · 不住宿<span class="cnt">' + nsKids.length + " 人 · 当一组照常查房</span></h4>" +
      '<div class="rooms"><div class="room"><div class="rh"><b>' + esc(NOSTAY) + "</b><span>" + nsKids.length + " 人</span></div>" +
      nsKids.map(function(k){
        return '<div class="kid"><i>' + pad3(k.seq) + "</i>" + esc(k.name) +
          (k.code ? " <span class='tag'>" + esc(k.code) + "</span>" : "") + "</div>";
      }).join("") +
      '<div class="meta"><span>老师 ' + esc(nsTs.join(" / ") || "—") + "</span><span>队长 " + esc(nsLs.join(" / ") || "—") + "</span></div>" +
      "</div></div></div>";
  }
  return html;
}
function nearNames(kids){
  var out = [];
  for(var i = 0; i < kids.length; i++){
    for(var j = i + 1; j < kids.length; j++){
      var a = kids[i].name, b = kids[j].name;
      if(a === b) continue;
      if(a.slice(-2) === b.slice(-2) || (a.charAt(0) === b.charAt(0) && a.slice(-1) === b.slice(-1))){
        out.push(a + " / " + b);
      }
    }
  }
  return out;
}

/* ================= 营员名单（迭代 56：显示上传的全部信息 + 按权限修改） ================= */
var memQuery = "";
var MEM_BASE_KEYS = ["name", "gender", "age", "house", "room_no", "teacher_name", "teacher_phone", "code", "leader_name"];
var MEM_LONG_KEYS = { experience: 1, ski_level: 1, diet: 1, allergy: 1, personality: 1, room_note: 1, ski_note: 1, other_note: 1, order_note: 1 };
function memCanEdit(){ return can("member.edit"); }
/* 表格列 = 基础列 + 上传档案（TQ_FIELDS 里除基础字段外的全部列）+ 上传表里出现但未登记的额外键 */
function memColsAll(){
  var cols = [
    { k: "id", label: "编号" }, { k: "name", label: "姓名", sticky: 1 }, { k: "gender", label: "性别" },
    { k: "age", label: "年龄" }, { k: "house", label: "楼阁" }, { k: "room_no", label: "房号" },
    { k: "teacher_name", label: "生活老师" }, { k: "teacher_phone", label: "生活老师联系方式" },
    { k: "leader_name", label: "队长" }, { k: "code", label: "识别码" }
  ];
  TQ_FIELDS.forEach(function(f){
    if(MEM_BASE_KEYS.indexOf(f.key) >= 0) return;
    cols.push({ k: f.key, label: f.label });
  });
  DB.members.forEach(function(m){
    var ex = m.extra || {};
    Object.keys(ex).forEach(function(k){
      if(k === "stay_flag") return;
      var hit = false;
      for(var i = 0; i < cols.length; i++){ if(cols[i].k === k){ hit = true; break; } }
      if(!hit) cols.push({ k: k, label: k });
    });
  });
  return cols;
}
function memColVal(m, k){
  if(k === "teacher_phone") return tqAttr(m, "teacher_phone");
  if(k === "stay_flag"){
    var ex0 = m.extra || {};
    if(ex0.stay_flag != null && String(ex0.stay_flag) !== "") return String(ex0.stay_flag);
    return isNoStay(m) ? NOSTAY : "住宿";
  }
  if(k === "house") return isNoStay(m) ? NOSTAY : (m.house || "");
  if(k === "room_no") return m.room_no || "";
  if(k === "name" || k === "gender" || k === "age" || k === "teacher_name" || k === "code" || k === "leader_name" || k === "id"){
    var v = m[k];
    return v == null ? "" : String(v);
  }
  var ex = m.extra || {};
  var x = ex[k];
  return x == null ? "" : String(x);
}
function memHay(m){
  var a = [m.id, m.name, m.gender, m.age, m.house, m.room_no, m.teacher_name, m.leader_name, m.code, tqAttr(m, "teacher_phone")];
  var ex = m.extra || {};
  Object.keys(ex).forEach(function(k){ a.push(ex[k]); });
  return a.join(" ").toLowerCase();
}
/* 迭代 92：把筛选逻辑抽出来，页面表格与「导出 Excel」共用同一份结果 */
function memFiltered(){
  var q = String(memQuery || "").trim().toLowerCase();
  var words = q ? q.split(/\s+/) : [];
  /* 迭代 69：优先按「姓名包含」筛选 —— 输入一个字（如「张」）只留名字里含这个字的人，
     不再把「张老师」「备注里提到张」的无关营员混进来；姓名里一个都没匹配到时，
     再退回全字段搜（房号 / 队长 / 编号 / 电话 / 备注…），保证原有搜法不丢 */
  var list = DB.members, byName = false;
  if(words.length){
    var nameHit = DB.members.filter(function(m){
      var nm = String(m.name || "").toLowerCase();
      for(var i = 0; i < words.length; i++) if(nm.indexOf(words[i]) < 0) return false;
      return true;
    });
    if(nameHit.length){
      list = nameHit; byName = true;
    }else{
      list = DB.members.filter(function(m){
        var h = memHay(m);
        for(var i = 0; i < words.length; i++) if(h.indexOf(words[i]) < 0) return false;
        return true;
      });
    }
  }
  return { list: list, byName: byName, q: q };
}
function memListHtml(){
  var cols = memColsAll();
  var canEdit = memCanEdit();
  var f = memFiltered(), list = f.list, byName = f.byName, q = f.q;
  var editTip = canEdit ? "" : " · 修改名单信息需要「修改营员名单」权限，找管理员在「账号与权限」里勾选";
  var sumHtml = "";
  if(q){
    sumHtml = byName
      ? '<p class="hint">按姓名匹配 ' + list.length + " 人（名字里含「" + esc(memQuery) + "」）" + editTip + "</p>"
      : '<p class="hint">名字里没有含「' + esc(memQuery) + "」的，已按房号 / 队长 / 编号 / 电话 / 备注等全部字段匹配 " + list.length + " 人" + editTip + "</p>";
  }else if(list.length){
    sumHtml = '<p class="hint">显示 ' + list.length + " 人" + editTip + "</p>";
  }
  return '<p class="hint" style="margin:0 0 8px">表格在框内上下滚动；按住底部横向滚动条左右拖动（或 Shift + 鼠标滚轮）可看全部字段' +
    (canEdit ? '，最右侧「修改」按钮固定显示' : "；修改名单信息需要「修改营员名单」权限，找管理员在「账号与权限」里勾选") + "</p>" +
    '<div class="tblwrap memwrap"><table class="memtb"><thead><tr>' +
    cols.map(function(c){
      return '<th' + (c.sticky ? ' class="memnm"' : "") + '>' + esc(c.label) + "</th>";
    }).join("") + (canEdit ? '<th class="memop">操作</th>' : "") + "</tr></thead><tbody>" +
    (list.length ? list.map(function(m){
      return "<tr>" + cols.map(function(c){
        var v = memColVal(m, c.k);
        var cls = [];
        if(c.sticky) cls.push("memnm");
        if(MEM_LONG_KEYS[c.k] && String(v).length > 12) cls.push("wrap");
        return "<td" + (cls.length ? ' class="' + cls.join(" ") + '"' : "") + ">" + esc(v) + "</td>";
      }).join("") +
        (canEdit ? '<td class="memop"><button type="button" class="lk" data-memedit="' + esc(m.id) + '">修改</button></td>' : "") + "</tr>";
    }).join("") : '<tr><td colspan="' + (cols.length + (canEdit ? 1 : 0)) + '" style="text-align:center;color:var(--faint)">没有匹配的人</td></tr>') +
    "</tbody></table></div>" + sumHtml;
}
/* 迭代 92：营员名单「导出 Excel」——按页面同样的列顺序与当前筛选结果导出，列宽按字段类型给 */
function memWidthOf(c){
  var k = c.k;
  if(k === "id") return 12;
  if(k === "name") return 10;
  if(k === "gender") return 5;
  if(k === "age") return 5;
  if(k === "house") return 9;
  if(k === "room_no") return 8;
  if(k === "teacher_name") return 10;
  if(k === "teacher_phone") return 15;
  if(k === "leader_name") return 12;
  if(k === "code") return 8;
  if(MEM_LONG_KEYS[k]) return 26;
  if(k === "id_no" || k === "guardian_id" || k === "order_no") return 22;
  if(k === "kid_phone" || k === "coach_phone") return 14;
  if(k === "birth") return 12;
  return 12;
}
function memExport(){
  if(!DB.ready) return toast("名单还在读取，稍等", "bad");
  var cols = memColsAll();
  var f = memFiltered();
  var head = cols.map(function(c){ return c.label; });
  var rows = f.list.map(function(m){
    return cols.map(function(c){ return memColVal(m, c.k); });
  });
  var part = "营员名单" + (String(memQuery || "").trim() ? "-筛选" : "");
  return expQuickXlsx("营员名单", part, [head].concat(rows), cols.map(memWidthOf));
}
function viewMembers(){
  if(!DB.ready) return '<div class="empty"><b>正在读取</b>稍等一下</div>';
  var cols = memColsAll();
  var canEdit = memCanEdit();
  return '<div class="hd"><div><h2>营员名单</h2><p>共 ' + DB.members.length + " 人 · 显示上传的全部信息（" + cols.length + " 项）" +
    (canEdit ? " · 最右侧固定显示「修改」" : "") + "</p></div>" +
    '<div class="bar" style="margin:0"><button class="btn primary lvbtn" id="memExport" title="把当前显示的名单（有搜索时按筛选结果）导出为 Excel，列与页面一致">导出 Excel</button></div></div>' +
    '<div class="bar" style="margin:0 0 12px"><input id="memQ" type="search" placeholder="搜姓名（打一个字就能筛）/ 房号 / 队长 / 编号 / 电话 / 备注…" value="' + esc(memQuery) +
    '" style="height:38px;padding:0 12px;border:1px solid var(--line);border-radius:10px;width:320px;max-width:100%"></div>' +
    '<div id="memList">' + memListHtml() + "</div>";
}
function wireMembers(){
  var exBtn = $("memExport");
  if(exBtn) exBtn.onclick = function(){ memExport(); };
  var q = $("memQ");
  if(q){
    /* 迭代 66：修中文输入法被打断 —— 迭代 56 起每敲一下 220ms 后整页 renderTab()，输入框被重建、拼音组合被取消，
       所以只能打出单个字母、敲不完整个拼音。现在：输入法拼写期间（composition）不筛选，上屏后再查；
       查询只局部更新 #memList（输入框不动），光标和拼音都不受影响 */
    var t = null, composing = false;
    function apply(){
      memQuery = q.value.trim();
      var box = $("memList");
      if(box) box.innerHTML = memListHtml();
    }
    q.addEventListener("compositionstart", function(){ composing = true; clearTimeout(t); });
    q.addEventListener("compositionend", function(){ composing = false; clearTimeout(t); t = setTimeout(apply, 120); });
    q.oninput = function(e){
      if(composing || (e && e.isComposing)) return;
      clearTimeout(t);
      t = setTimeout(apply, 200);
    };
  }
  var box = $("aMain");
  if(box && !box.__memEditBound){
    box.__memEditBound = 1;
    box.addEventListener("click", function(e){
      var t = e.target;
      while(t && t !== box && !(t.getAttribute && t.getAttribute("data-memedit"))) t = t.parentNode;
      if(!t || t === box) return;
      var id = t.getAttribute("data-memedit");
      if(id) openMemberEdit(id);
    });
  }
}
function memDatalists(){
  var hs = [], ts = [], ls = [];
  DB.rooms.forEach(function(r){
    var h = houseNorm(r.house);
    if(h && hs.indexOf(h) < 0) hs.push(h);
    var tn = String(r.teacher_name || "").trim();
    if(tn && ts.indexOf(tn) < 0) ts.push(tn);
  });
  DB.members.forEach(function(m){
    if(m.house && hs.indexOf(m.house) < 0) hs.push(m.house);
    var tn = String(m.teacher_name || "").trim(); if(tn && ts.indexOf(tn) < 0) ts.push(tn);
    leaderNameList(m).forEach(function(ln){ if(ls.indexOf(ln) < 0) ls.push(ln); });
  });
  function opts(a){ return a.map(function(x){ return '<option value="' + esc(x) + '"></option>'; }).join(""); }
  return '<datalist id="memHouses">' + opts(hs) + '</datalist><datalist id="memTeachers">' + opts(ts) +
    '</datalist><datalist id="memLeaders">' + opts(ls) + "</datalist>";
}
/* 修改弹窗里可编辑的扩展字段：TQ_FIELDS 去掉基础字段与是否住宿（是否住宿由房号决定），再补 extra 里的未知键 */
function memExtraDefs(m){
  var out = [];
  TQ_FIELDS.forEach(function(f){
    if(MEM_BASE_KEYS.indexOf(f.key) >= 0 || f.key === "stay_flag") return;
    out.push(f);
  });
  var ex = (m && m.extra) || {};
  Object.keys(ex).forEach(function(k){
    if(k === "stay_flag") return;
    var known = false;
    for(var i = 0; i < out.length; i++) if(out[i].key === k) known = true;
    if(!known && MEM_BASE_KEYS.indexOf(k) < 0) out.push({ key: k, label: k, grp: "其它上传字段" });
  });
  return out;
}
function openMemberEdit(mid){
  if(!memCanEdit()) return toast("没有「修改营员名单」权限，找管理员在「账号与权限」里勾上", "bad");
  if(PERIOD.ro) return toast("往期存档只读，不能修改", "bad");
  var m = null;
  DB.members.forEach(function(x){ if(x.id === mid) m = x; });
  if(!m) return toast("找不到这个营员", "bad");
  var ex = m.extra || {};
  var body = '<div class="mgrp">基础信息</div><div class="mgrid2">' +
    '<label class="fld"><span>姓名</span><input data-memf="name" value="' + esc(m.name || "") + '" placeholder="必填"></label>' +
    '<label class="fld"><span>性别</span><select data-memf="gender">' +
      '<option value=""' + (!m.gender ? " selected" : "") + '>（未填）</option>' +
      '<option value="男"' + (m.gender === "男" ? " selected" : "") + '>男</option>' +
      '<option value="女"' + (m.gender === "女" ? " selected" : "") + '>女</option></select></label>' +
    '<label class="fld"><span>年龄</span><input data-memf="age" type="number" min="0" max="99" value="' + esc(m.age == null ? "" : m.age) + '"></label>' +
    '<label class="fld"><span>识别码</span><input data-memf="code" value="' + esc(m.code || "") + '" placeholder="没有就留空"></label>' +
    '<label class="fld"><span>楼阁</span><input data-memf="house" list="memHouses" value="' + esc(isNoStay(m) ? "" : (m.house || "")) + '" placeholder="例如：龙宫"></label>' +
    '<label class="fld"><span>房号</span><input data-memf="room_no" value="' + esc(m.room_no || "") + '" placeholder="例如：701；不住宿填「不住宿」"></label>' +
    '<label class="fld"><span>生活老师</span><input data-memf="teacher_name" list="memTeachers" value="' + esc(m.teacher_name || "") + '"></label>' +
    '<label class="fld"><span>生活老师联系方式</span><input data-memf="teacher_phone" type="tel" inputmode="tel" value="' + esc(tqAttr(m, "teacher_phone")) + '" placeholder="例如：13800000000"></label>' +
    '<label class="fld"><span>队长</span><input data-memf="leader_name" list="memLeaders" value="' + esc(m.leader_name || "") + '"></label>' +
    '</div><p class="hint" style="margin:8px 0 0">房号填「不住宿」= 走读；改楼阁 / 房号会把孩子挪到新房间（房间不存在会自动建），原房间的查房记录不删；生活老师没手动改的话会跟新房间的老师走。换房仍建议用「房间类 → 换房」以留下换房流水。生活老师联系方式 = 这位老师名下房间的电话，改了会同步到该老师的所有房间和工资表联系方式。</p>';
  var defs = memExtraDefs(m);
  var groups = [], gmap = {};
  defs.forEach(function(f){
    var g = f.grp || "其它上传字段";
    if(!gmap[g]){ gmap[g] = { name: g, items: [] }; groups.push(gmap[g]); }
    gmap[g].items.push(f);
  });
  groups.forEach(function(g){
    body += '<div class="mgrp">' + esc(g.name) + '</div><div class="mgrid2">';
    g.items.forEach(function(f){
      var v = ex[f.key] == null ? "" : String(ex[f.key]);
      var lab = "<span>" + esc(f.label) + (f.sens ? " · 敏感" : "") + "</span>";
      if(MEM_LONG_KEYS[f.key]){
        body += '<label class="fld" style="grid-column:1/-1">' + lab + '<textarea data-memf="x_' + esc(f.key) + '" rows="2">' + esc(v) + "</textarea></label>";
      }else{
        body += '<label class="fld">' + lab + '<input data-memf="x_' + esc(f.key) + '" value="' + esc(v) + '"></label>';
      }
    });
    body += "</div>";
  });
  body += memDatalists() + '<p class="err" id="mErr"></p>';
  modal({
    title: "修改营员信息 · " + (m.name || m.id),
    sub: "编号 " + esc(m.id) + " · 改完点「保存」立即生效，并记入操作日志。",
    wide: true, body: body, okText: "保存",
    onOk: function(btn){ saveMemberEdit(btn, m); }
  });
}
async function saveMemberEdit(btn, m){
  if(!memCanEdit()) return modalErr("没有「修改营员名单」权限");
  if(PERIOD.ro) return modalErr("往期存档只读，不能修改");
  var box = $("modal");
  if(!box) return;
  function val(k){
    var el = box.querySelector('[data-memf="' + k + '"]');
    return el ? cleanCell(el.value) : "";
  }
  var name = val("name");
  if(!name) return modalErr("姓名不能空");
  var nameNorm = name.replace(/[\s\u3000]/g, "");
  var dup = null;
  DB.members.forEach(function(x){
    if(x.id !== m.id && String(x.name || "").replace(/[\s\u3000]/g, "") === nameNorm) dup = x;
  });
  if(dup) return modalErr("名单里已经有同名的「" + name + "」（编号 " + dup.id + "），姓名不能重复");
  var gender = val("gender");
  var ageRaw = val("age"), age = null;
  if(ageRaw !== ""){
    if(!/^\d{1,2}$/.test(ageRaw)) return modalErr("年龄填 0–99 的数字");
    age = parseInt(ageRaw, 10);
  }
  var code = val("code");
  var houseRaw = val("house"), noRaw = val("room_no");
  var ns = /不住宿|不住|不寄宿|走读|通勤/.test(noRaw) || /不住宿|不住|不寄宿|走读|通勤/.test(houseRaw);
  var nHouse = ns ? "" : houseNorm(houseRaw);
  var nNo = ns ? NOSTAY : noRaw.replace(/[^\dA-Za-z]/g, "");
  if(!ns && nNo && !nHouse) return modalErr("填了房号，还要填楼阁（例如 龙宫、飞龙）");
  if(!ns && !nNo && nHouse) return modalErr("填了楼阁，还要填房号；不住宿就把房号填「不住宿」");
  var teacher = val("teacher_name");
  var tpNew = val("teacher_phone");
  if(tpNew && !/^[0-9+\-\s()（）]{5,25}$/.test(tpNew)) return modalErr("生活老师联系方式填电话格式（数字、+、-、空格），例如 13800000000");
  if(tpNew && !teacher) return modalErr("填了生活老师联系方式，还要填「生活老师」姓名");
  var tpOld = tqAttr(m, "teacher_phone");
  var tpChanged = tpNew !== tpOld;
  var leader = val("leader_name");
  var oldTeacher = cleanCell(m.teacher_name || "");
  var exOld = (m.extra && typeof m.extra === "object") ? m.extra : {};
  var exNew = {};
  Object.keys(exOld).forEach(function(k){ exNew[k] = exOld[k]; });
  var defs = memExtraDefs(m);
  defs.forEach(function(f){ exNew[f.key] = val("x_" + f.key); });
  /* 对比改动 */
  var changed = [], detail = {};
  function diff(label, a, b){
    a = a == null ? "" : String(a); b = b == null ? "" : String(b);
    if(a !== b){ if(changed.indexOf(label) < 0) changed.push(label); detail[label] = { from: a, to: b }; }
  }
  var oldHouseDisp = isNoStay(m) ? NOSTAY : (m.house || "");
  var oldNoDisp = String(m.room_no || "");
  diff("姓名", m.name || "", name);
  diff("性别", m.gender || "", gender);
  diff("年龄", m.age == null ? "" : m.age, age == null ? "" : age);
  diff("识别码", m.code || "", code);
  diff("楼阁", oldHouseDisp, ns ? NOSTAY : nHouse);
  diff("房号", oldNoDisp, ns ? NOSTAY : nNo);
  diff("生活老师", m.teacher_name || "", teacher);
  if(tpChanged) diff("生活老师联系方式", tpOld, tpNew);
  diff("队长", m.leader_name || "", leader);
  defs.forEach(function(f){ diff(f.label, exOld[f.key] == null ? "" : exOld[f.key], exNew[f.key]); });
  if(!changed.length){ modalClose(); toast("没有改动", ""); return; }

  /* 楼阁 / 房号变了：把成员挪到新房间（新房间不存在就建），住宿区间跟着挪，不然下次打开会被旧区间切回去 */
  var oldKey = roomKeyOf(m);
  var newKey = ns ? NOSTAY : roomKey(nHouse, nNo);
  var roomMoved = oldKey !== newKey;
  var targetRoom = null;
  if(!ns && nNo){
    targetRoom = (DB.roomMap && DB.roomMap[newKey]) || null;
    if(!targetRoom){
      targetRoom = { id: roomIdOf(nHouse, nNo), period_id: PERIOD.id, house: nHouse,
        floor: parseInt(String(nNo).charAt(0), 10) || null, room_no: nNo,
        teacher_name: teacher || null, teacher_phone: tpChanged ? (tpNew || null) : null, active: true, __new: true };
    }else if(roomMoved && teacher === oldTeacher && targetRoom.teacher_name){
      teacher = String(targetRoom.teacher_name);
      diff("生活老师", m.teacher_name || "", teacher);
    }
  }
  var patch = {
    name: name, gender: gender || null, age: age, code: code || null,
    teacher_name: teacher || null, leader_name: leader || "", extra: exNew
  };
  if(roomMoved){
    if(targetRoom){ patch.room_id = targetRoom.id; patch.room_no = String(targetRoom.room_no); patch.house = targetRoom.house || nHouse; }
    else { patch.room_id = null; patch.room_no = ns ? NOSTAY : ""; patch.house = null; }
  }
  var before = { name: m.name, gender: m.gender || "", age: m.age == null ? "" : m.age, code: m.code || "",
    house: oldHouseDisp, room_no: oldNoDisp, teacher_name: m.teacher_name || "", teacher_phone: tpOld, leader_name: m.leader_name || "", extra: exOld };
  var after = { name: name, gender: gender, age: age == null ? "" : age, code: code,
    house: ns ? NOSTAY : nHouse, room_no: ns ? NOSTAY : nNo, teacher_name: teacher, teacher_phone: tpNew, leader_name: leader,
    changed: changed, detail: detail, room_moved: roomMoved || undefined };
  btn.disabled = true; btn.textContent = "保存中…";
  try{
    if(roomMoved && targetRoom && targetRoom.__new){
      var roomRow = { id: targetRoom.id, period_id: targetRoom.period_id, house: targetRoom.house,
        floor: targetRoom.floor, room_no: targetRoom.room_no, teacher_name: targetRoom.teacher_name,
        teacher_phone: targetRoom.teacher_phone || null, active: true };
      await TB("fy_rooms").upsert([roomRow], { onConflict: "id" });
      delete targetRoom.__new;
      DB.rooms.push(targetRoom);
      DB.roomMap[newKey] = targetRoom;
      DB.rooms.sort(function(a, b){
        var ha = houseRank(a.house), hb = houseRank(b.house);
        if(ha !== hb) return ha - hb;
        var rc = roomNoCmp(a.room_no, b.room_no);
        if(rc) return rc;
        return cmpHouse(a.house, b.house);
      });
    }
    await TB("fy_members").update(patch).eq("id", m.id);
    /* 迭代 58：生活老师联系方式改了 → 同步该老师名下所有房间的 teacher_phone 与 fy_staff.phone（工资页优先取 fy_staff） */
    if(tpChanged){
      var tpVal = tpNew || null;
      var tname = String(teacher || "").trim();
      var roomSet = {};
      if(targetRoom && targetRoom.id) roomSet[targetRoom.id] = targetRoom;
      if(!roomMoved){
        var curRoom = (DB.roomMap && DB.roomMap[oldKey]) || null;
        if(curRoom) roomSet[curRoom.id] = curRoom;
      }
      DB.rooms.forEach(function(r){
        if(tname && String(r.teacher_name || "").trim() === tname) roomSet[r.id] = r;
      });
      for(var rid in roomSet){
        var rUpd = roomSet[rid];
        if(rUpd.__new) continue;
        await TB("fy_rooms").update({ teacher_phone: tpVal }).eq("id", rUpd.id);
        rUpd.teacher_phone = tpVal;
      }
      if(tname){
        try{
          var stOld = null;
          (await sel("fy_staff") || []).forEach(function(x){
            if(x && (x.id === tname || String(x.name || "").trim() === tname)) stOld = x;
          });
          var stNow = new Date().toISOString();
          if(stOld){
            await TB("fy_staff").update({ phone: tpNew || "", updated_at: stNow, updated_by: "修改名单" }).eq("id", stOld.id);
          }else{
            await TB("fy_staff").upsert([{ id: tname, name: tname, role: "teacher", phone: tpNew || "", updated_at: stNow, updated_by: "修改名单" }], { onConflict: "id" });
          }
          /* 迭代 62：同步本地 fy_staff 缓存（DB.staff / DB.staffMap），保存后名单立即显示新电话，不用刷新 */
          if(typeof DB !== "undefined" && DB){
            DB.staff = DB.staff || []; DB.staffMap = DB.staffMap || {};
            var stRow = null;
            for(var si = 0; si < DB.staff.length; si++){
              var sx = DB.staff[si];
              if(sx && stOld && sx.id === stOld.id){ stRow = sx; break; }
            }
            if(!stRow) for(var sj = 0; sj < DB.staff.length; sj++){
              var sy = DB.staff[sj];
              if(sy && String(sy.name || "").trim() === tname){ stRow = sy; break; }
            }
            if(stRow){ stRow.phone = tpNew || ""; if(!stRow.name) stRow.name = tname; }
            else { stRow = { id: (stOld && stOld.id) || tname, name: tname, role: "teacher", phone: tpNew || "" }; DB.staff.push(stRow); }
            DB.staffMap[tname] = stRow;
          }
          if(typeof LV !== "undefined"){ LV.staffReady = false; LV.staff = null; }
        }catch(e){}
      }
    }
    if(roomMoved){
      var eff = todayInPeriod();
      var mine = DB.stays.filter(function(s){ return s.member_id === m.id; });
      for(var i = 0; i < mine.length; i++){
        var s = mine[i];
        if(s.to_date) continue;
        if(targetRoom){ await TB("fy_stays").update({ room_id: targetRoom.id }).eq("id", s.id); s.room_id = targetRoom.id; }
        else { var closeDay = dayAdd(eff, -1); await TB("fy_stays").update({ to_date: closeDay, reason: "修改名单" }).eq("id", s.id); s.to_date = closeDay; }
      }
    }
    Object.keys(patch).forEach(function(k){ m[k] = patch[k]; });
    await audit("member.edit", m.id, before, after);
    modalClose();
    toast("已保存 · " + name + (roomMoved ? "（已挪到 " + (targetRoom ? roomKeyLabel(newKey) : NOSTAY) + "）" : ""), "ok");
    if(curTab === "members") renderTab();
  }catch(e){
    modalErr("保存失败：" + (e && e.message ? e.message : "网络异常"));
    btn.disabled = false; btn.textContent = "保存";
  }
}

/* ================= 账号与权限 / 操作日志 见 accounts.js ================= */
function fmtTime(s){
  if(!s) return "—";
  try{
    var d = new Date(s);
    if(isNaN(d.getTime())) return String(s).slice(0, 16).replace("T", " ");
    return (d.getMonth() + 1) + "-" + d.getDate() + " " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }catch(e){ return "—"; }
}

/* ================= 报到处导师查询（迭代 66） =================
   报到处用：输入孩子姓名（可只输其中几个字、自动忽略空格），立刻看到孩子的生活老师是谁、电话是多少。
   电话沿用 tqAttr(m,"teacher_phone") 三级兜底：本房间行 → 同老师名下房间 → fy_staff 老师档案（纯走读老师也有）。
   输入法保护与营员名单同一套：拼写期间不查，上屏后再查；只刷新结果区，输入框不重建。 */
var ML = { q: "" };
function mlTeacherOf(m){
  var tn = String((m && m.teacher_name) || "").trim();
  if(tn) return tn;
  var r = roomByKey(roomKeyOf(m));
  return r ? String(r.teacher_name || "").trim() : "";
}
function mlPhoneOf(m){
  try{ return String(tqAttr(m, "teacher_phone") || "").trim(); }catch(e){ return ""; }
}
function mlResHtml(){
  var raw = String(ML.q || "").trim();
  var kw = raw.replace(/[\s\u3000]/g, "").toLowerCase();
  if(!kw) return "";
  if(!DB.ready) return '<div class="mlmsg">正在读取名单…</div>';
  var kids = DB.members || [], hit = [];
  for(var i = 0; i < kids.length; i++){
    var m = kids[i];
    var nm = String(m.name || "").replace(/[\s\u3000]/g, "").toLowerCase();
    if(nm.indexOf(kw) >= 0) hit.push(m);
  }
  if(!hit.length) return '<div class="mlmsg">没有找到姓名包含「' + esc(raw) + '」的孩子</div>';
  var total = hit.length;
  if(hit.length > 30) hit = hit.slice(0, 30);
  var html = '<div class="mlhead">找到 ' + total + ' 个孩子' + (total > 30 ? "（只显示前 30 个，输入更全的姓名更准）" : "") + '</div>';
  hit.forEach(function(m){
    var tn = mlTeacherOf(m), phone = mlPhoneOf(m);
    var tel = phone.replace(/[^\d+\-]/g, "");
    html += '<div class="mlrow">' +
      '<div class="mlwho"><b>' + esc(m.name) + '</b><span>' + esc(roomDisplay(m.room_no, m.house)) +
        (m.leader_name ? ' · 队长 ' + esc(m.leader_name) : '') + '</span></div>' +
      '<div class="mlt"><em>生活老师</em><b>' + esc(tn || "未登记") + '</b></div>' +
      '<div class="mlp"><em>电话</em>' +
        (phone ? '<a href="tel:' + esc(tel) + '">' + esc(phone) + '</a><button type="button" class="lk" data-mlcopy="' + esc(phone) + '">复制</button>'
               : '<span class="mlnone">未登记电话</span>') +
      '</div></div>';
  });
  return html;
}
function mlCopy(txt){
  function ok(){ toast("已复制电话 " + txt, "ok"); }
  function fallback(){
    try{
      var ta = document.createElement("textarea");
      ta.value = txt; ta.style.position = "fixed"; ta.style.left = "-9999px"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      var done = document.execCommand("copy");
      document.body.removeChild(ta);
      if(done) ok(); else toast("复制失败，请手动选中电话复制", "bad");
    }catch(e){ toast("复制失败，请手动选中电话复制", "bad"); }
  }
  if(navigator.clipboard && navigator.clipboard.writeText){
    try{ navigator.clipboard.writeText(txt).then(ok, fallback); return; }catch(e){}
  }
  fallback();
}
/* 迭代 79：后台「营员查询」——复用队长端「查询」页同一套组件（ksPageHtml / ksResHtml），只读 */
function viewKidSearch(){
  if(!can("kid.search")) return '<div class="empty"><b>没有「营员查询」权限</b>需要超级管理员在「账号与权限」里给你勾上「营员查询」</div>';
  if(!DB.ready) return '<div class="empty"><b>正在读取名单</b>稍等一下</div>';
  return '<div class="hd"><div style="flex:1 1 300px;min-width:0"><h2>营员查询</h2>' +
    '<p>按营员姓名、营员马甲号、教练姓名、生活老师姓名、房间（楼阁 + 房间号）查本期所有营员；任意填一项就能查，支持模糊查找（只打一个字也能查）。只读，不改数据。</p></div></div>' +
    ksPageHtml("admin");
}
function viewMentorLookup(){
  if(!can("mentor.lookup")) return '<div class="empty"><b>没有「报到处导师查询」权限</b>需要超级管理员在「账号与权限」里给你勾上「报到处导师查询」</div>';
  if(!DB.ready) return '<div class="empty"><b>正在读取名单</b>稍等一下</div>';
  var q = ML.q || "";
  return '<div class="hd"><div><h2>报到处导师查询</h2><p>输入孩子姓名，查他的生活老师是谁、电话是多少 · 本期共 ' + DB.members.length + ' 人</p></div></div>' +
    '<div class="mlbar"><div class="kqinwrap"><span class="kqico" aria-hidden="true">查</span>' +
    '<input class="kqin" id="mlQ" type="search" inputmode="search" value="' + esc(q) +
      '" placeholder="输入孩子姓名（可只输其中几个字）" autocomplete="off" aria-label="输入孩子姓名查生活老师与电话">' +
    '</div></div>' +
    '<div class="mlres' + (q ? "" : " hidden") + '" id="mlRes">' + (q ? mlResHtml() : "") + '</div>' +
    '<p class="hint" style="margin:10px 0 0">只读查询，不会改动任何数据。电话取「房间生活老师联系方式」；走读孩子按生活老师从房间 / 老师档案里取。</p>';
}
function wireMentorLookup(){
  var q = $("mlQ");
  if(!q) return;
  var t = null, composing = false;
  function apply(){
    ML.q = q.value;
    var res = $("mlRes");
    if(!res) return;
    if(!String(ML.q || "").trim()){ res.className = "mlres hidden"; res.innerHTML = ""; return; }
    res.className = "mlres";
    res.innerHTML = mlResHtml();
  }
  q.addEventListener("compositionstart", function(){ composing = true; clearTimeout(t); });
  q.addEventListener("compositionend", function(){ composing = false; clearTimeout(t); t = setTimeout(apply, 100); });
  q.oninput = function(e){
    if(composing || (e && e.isComposing)) return;
    clearTimeout(t);
    t = setTimeout(apply, 160);
  };
  var res = $("mlRes");
  if(res) res.onclick = function(e){
    var x = e.target;
    while(x && x !== res && !(x.getAttribute && x.getAttribute("data-mlcopy"))) x = x.parentNode;
    if(!x || x === res) return;
    var txt = x.getAttribute("data-mlcopy") || "";
    if(txt) mlCopy(txt);
  };
  setTimeout(function(){ try{ q.focus(); }catch(e){} }, 30);
}

/* ================= 导师房间查询（生活老师只读） ================= */
var TQ = { pick: "", draft: null };
function tqGroupsHtml(selected){
  var groups = [], gmap = {};
  TQ_FIELDS.forEach(function(f){
    if(!gmap[f.grp]){ gmap[f.grp] = { name: f.grp, items: [] }; groups.push(gmap[f.grp]); }
    gmap[f.grp].items.push(f);
  });
  var h = '<div class="tqgroups">';
  groups.forEach(function(g){
    h += '<div class="tqgrp"><b>' + esc(g.name) + '</b><div class="tqchks">';
    g.items.forEach(function(f){
      var on = selected.indexOf(f.key) >= 0;
      h += '<label class="tqchk' + (f.sens ? " sens" : "") + '"><input type="checkbox" data-tqf="' + esc(f.key) + '"' + (on ? " checked" : "") + ">" +
        "<span>" + esc(f.label) + "</span>" + (f.sens ? "<em>敏感</em>" : "") + "</label>";
    });
    h += "</div></div>";
  });
  return h + "</div>";
}
function tqSavedMeta(){
  var rows = (PERIOD && PERIOD.swRows) || [];
  for(var i = 0; i < rows.length; i++){
    if(rows[i] && String(rows[i].key) === TQ_KEY){
      return "上次保存：" + (rows[i].updated_by || "管理员") + " · " + fmtTime(rows[i].updated_at);
    }
  }
  return "还没保存过 · 当前用默认字段（姓名、性别、年龄、楼阁、房号）";
}
function viewMentorRooms(){
  if(!can("mentor.rooms")) return '<div class="empty"><b>没有「导师房间查询」权限</b>需要超级管理员在「账号与权限」里给你勾上「导师房间查询」</div>';
  if(!DB.ready) return '<div class="empty"><b>正在读取</b>稍等一下</div>';
  var teachers = tqTeachers();
  if(!TQ.pick || teachers.indexOf(TQ.pick) < 0) TQ.pick = teachers[0] || "";
  var draft = TQ.draft || tqSelected();
  var selOpt = teachers.map(function(n){
    var kids = DB.members.filter(function(m){ return String(m.teacher_name || "").trim() === n; }).length;
    return '<option value="' + esc(n) + '"' + (n === TQ.pick ? " selected" : "") + ">" + esc(n) + "（" + kids + " 人）</option>";
  }).join("");
  var html = '<div class="hd"><div><h2>导师房间查询</h2><p>生活老师手机上只看自己负责的孩子；这里点选他们能看到哪些信息，并且只能看、不能改。</p></div></div>';
  if(PERIOD.ro) html += '<div class="note" style="margin-bottom:12px">正在看往期存档：字段设置只能在进行中的期修改，下面只能预览。</div>';
  html += '<div class="card"><h3>1. 点选生活老师可以看到的信息</h3>' +
    '<p class="sub">勾选哪些，老师手机端「房间查询」就只显示哪些。红色为敏感信息，勾上老师就能看到，请谨慎。</p>' +
    tqGroupsHtml(draft) +
    '<div class="tqops"><button class="btn primary" style="width:auto;margin:0" id="tqSave"' + (PERIOD.ro ? " disabled" : "") + '>保存字段设置</button>' +
    '<button class="btn sm" id="tqReset">恢复默认</button>' +
    '<span class="tqstat" id="tqStat">已选 ' + draft.length + " 项 · " + esc(tqSavedMeta()) + "</span></div></div>";
  html += '<div class="card" style="margin-top:12px"><div class="tqprevhead"><h3>2. 老师端效果预览</h3>' +
    '<label class="tqpicksel">预览老师 <select id="tqTeacher">' + selOpt + "</select></label></div>" +
    '<p class="sub">下面就是该老师手机登录后「房间查询」页看到的样子（只读，按房间分组）；换房后名单会自动增减。</p>' +
    '<div id="tqPreview" class="tqpreview">' + tqRoomCardsHtml(TQ.pick, draft, { extraHint: "以上为生活老师手机端看到的效果" }) + "</div>" +
    '<p class="hint" style="margin-top:8px">说明：房间查询按房间分组展示，所以「楼阁 + 房号」会作为分组标题始终显示；其他每一项都可以单独勾选或取消。</p></div>';
  return html;
}
function wireMentorRooms(){
  if(TQ.draft == null) TQ.draft = tqSelected().slice();
  var box = $("aMain");
  function readDraft(){
    var arr = [];
    var ins = box.querySelectorAll("input[data-tqf]");
    for(var i = 0; i < ins.length; i++){
      if(ins[i].checked){
        var k = ins[i].getAttribute("data-tqf");
        if(TQ_ORDER[k] != null) arr.push(k);
      }
    }
    arr.sort(function(a, b){ return TQ_ORDER[a] - TQ_ORDER[b]; });
    return arr;
  }
  function repaintPreview(){
    var p = $("tqPreview");
    if(p) p.innerHTML = tqRoomCardsHtml(TQ.pick, TQ.draft, { extraHint: "以上为生活老师手机端看到的效果" });
    var st = $("tqStat");
    if(st) st.textContent = "已选 " + TQ.draft.length + " 项 · " + tqSavedMeta();
  }
  var ins = box.querySelectorAll("input[data-tqf]");
  for(var i = 0; i < ins.length; i++){
    ins[i].onchange = function(){ TQ.draft = readDraft(); repaintPreview(); };
  }
  var ts = $("tqTeacher");
  if(ts) ts.onchange = function(){ TQ.pick = ts.value; repaintPreview(); };
  var rst = $("tqReset");
  if(rst) rst.onclick = function(){
    TQ.draft = TQ_DEFAULT.slice();
    var ins2 = box.querySelectorAll("input[data-tqf]");
    for(var j = 0; j < ins2.length; j++){
      ins2[j].checked = TQ_DEFAULT.indexOf(ins2[j].getAttribute("data-tqf")) >= 0;
    }
    repaintPreview();
    toast("已恢复默认勾选，点「保存字段设置」后生效", "ok");
  };
  var sv = $("tqSave");
  if(sv) sv.onclick = saveTqFields;
}
async function saveTqFields(){
  var keys = (TQ.draft || []).slice().sort(function(a, b){ return TQ_ORDER[a] - TQ_ORDER[b]; });
  if(!keys.length){ toast("至少勾选一项给老师看", "bad"); return; }
  if(PERIOD.ro){ toast("往期存档不能改", "bad"); return; }
  var btn = $("tqSave");
  if(btn){ btn.disabled = true; btn.textContent = "正在保存…"; }
  try{
    var oldKeys = tqSelected();
    var row = {
      id: "sw-" + PERIOD.id + "-" + TQ_KEY, period_id: PERIOD.id, key: TQ_KEY, is_on: true,
      val: JSON.stringify(keys), updated_at: new Date().toISOString(),
      updated_by: (auth.me && auth.me.name) || "管理员"
    };
    await TB("fy_switches").upsert([row], { onConflict: "id" });
    PERIOD.swRows = (PERIOD.swRows || []).filter(function(r){ return String(r.key) !== TQ_KEY; }).concat([row]);
    await audit("tq.save", TQ_KEY,
      { fields: oldKeys.map(function(k){ var d = tqFieldDef(k); return d ? d.label : k; }) },
      { fields: keys.map(function(k){ var d = tqFieldDef(k); return d ? d.label : k; }), count: keys.length });
    renderTab();
    toast("字段设置已保存，生活老师端自动刷新后按新字段显示", "ok");
  }catch(e){
    toast("保存失败：" + (e.message || "网络异常"), "bad");
    if(btn){ btn.disabled = false; btn.textContent = "保存字段设置"; }
  }
}

/* ================= 占位（稍后开发的功能，先把框架留好） ================= */
function viewFrame(){
  var t = visibleTabs().filter(function(x){ return x.k === curTab; })[0] || { t: "" };
  return '<div class="hd"><div><h2>' + esc(t.t) + '</h2><p>' + esc(PERIOD.label) + ' · 功能预留，稍后上线</p></div></div>' +
    '<div class="card soon"><h3>这一页先占个位</h3><p class="sub">' + esc(t.soon || "") + '</p>' +
    '<p class="hint">菜单和入口已经留好，功能做好之后直接放在这里，不用再改导航。</p></div>';
}
function viewSoon(){
  var t = visibleTabs().filter(function(x){ return x.k === curTab; })[0] || { t: "" };
  var body = {
    transfer: ["登记换房", "换房会同时做两件事：写一条换房流水、把孩子挪到新房间（从某天起生效）。历史记录不改写，已经查过的那晚还在老房间。", "两人对调不做，只支持搬到有空床的房间。"],
    export: ["导出表格", "五个维度：① 按孩子 ② 房间问题 ③ 每晚明细 ④ 异常汇总 ⑤ 换房记录。导出在后台做，队长端不提供下载。", "导出会带生活老师、队长，方便交班。"],
    audit: ["操作日志", "谁在什么时候导入了名单、改了什么，都留在这里。记录只增不删。", "下一步开放。"]
  }[curTab] || ["", "", ""];
  return '<div class="hd"><div><h2>' + esc(t.t) + '</h2><p>这一步还没开放</p></div></div>' +
    '<div class="card soon"><h3>' + esc(body[0]) + "</h3><p class=\"sub\">" + esc(body[1]) + "</p>" +
    (body[2] ? '<p class="hint">' + esc(body[2]) + "</p>" : "") +
    '<div class="note" style="margin-top:12px">当前进度：登录、后台骨架、导入名单、房态已完成。这一块在下一步做。</div></div>';
}

/* ================= 期管理 ================= */
/* 一期一份数据：new period -> active，旧期 archived 只读；账号权限沿用 */
function viewPeriods(){
  renderPeriods();
  return '<div class="empty"><b>正在读取各期</b>稍等一下</div>';
}

function periodNameGuess(){
  var last = PERIODS[PERIODS.length - 1];
  var m = last && String(last.id).match(/^(.*?)(\d+)$/);
  if(m) return m[1] + (parseInt(m[2], 10) + 1);
  var y = new Date().getFullYear();
  return String(y).slice(2) + "-1";
}
function periodDateGuess(){
  var last = PERIODS[PERIODS.length - 1] || PERIOD;
  var s = dShift(last.end || todayStr(), 1);
  return { s: s, e: dShift(s, 5) };
}

async function renderPeriods(){
  var box = $("aMain");
  if(!box) return;
  var rows = [], mems = [], err = "";
  try{
    rows = await sel("fy_periods");
    mems = await sel("fy_members");
  }catch(e){ err = e.message || "网络异常"; }
  if(rows.length){
    PERIODS = rows.map(normPeriod).sort(function(a, b){ return String(a.start).localeCompare(String(b.start)); });
  }
  var cnt = {};
  (mems || []).forEach(function(m){
    if(m.deleted) return;
    cnt[m.period_id] = (cnt[m.period_id] || 0) + 1;
  });
  var opens = openPeriods();
  var list = PERIODS.slice().reverse();

  var html = (PERIOD.ro ? roBar() : "") + '<div class="hd"><div><h2>期管理</h2><p>一期一份数据，互不影响 · 现在进行中的是 ' +
    (opens.length ? opens.map(function(p){ return esc(p.label) + "（" + esc(md(p.start)) + " – " + esc(md(p.end)) + "）"; }).join("、") : "还没有") +
    (opens.length > 1 ? "（重叠期可并存，数据各自独立）" : "") + "</p></div></div>";
  if(err) html += '<div class="note bad">读不到期列表：' + esc(err) + "</div>";

  /* 迭代 90：进行中的可能有 1 期（常规）或 2 期以上（新旧期重叠并存），逐期给切换 / 导出 / 存档入口 */
  if(opens.length){
    opens.slice().reverse().forEach(function(p){
      var n = cnt[p.id] || 0;
      var ended = p.end < todayStr();
      html += '<div class="card livecard" style="margin-top:8px"><h3>进行中 · ' + esc(p.label) +
        (ended ? ' <span class="tag warn">已到结束日</span>' : "") + "</h3>" +
        '<p class="sub">' + esc(p.start) + " 至 " + esc(p.end) + " · " + n + " 人 · " +
        (p.id === PERIOD.id ? "就是你现在看的这一期" : "你现在看的是别的期，切过去才能改") + "</p>" +
        '<div class="bar">' +
          (p.id === PERIOD.id ? "" : '<button class="btn sm" onclick="switchPeriod(\'' + esc(p.id) + '\')">切到这一期</button>') +
          '<button class="btn sm" onclick="openPeriodExport(\'' + esc(p.id) + '\')">导出这一期</button>' +
          '<button class="btn sm" onclick="archivePeriod(\'' + esc(p.id) + '\')">存档这一期</button>' +
        "</div></div>";
    });
  }else if(PERIODS.length){
    html += '<div class="note warn">现在没有进行中的一期。新建一期，或把某一期重新设为进行中。</div>';
  }

  /* 全部期 */
  html += '<div class="card" style="margin-top:12px"><h3>各期 <span class="cnt">' + PERIODS.length + " 期</span></h3>" +
    '<p class="sub">存档的期只读：能看进度、点明细、导出表格，不能改名单和记录。</p>' +
    '<div class="tblwrap"><table><thead><tr><th>期</th><th>起止</th><th>报到日</th><th>人数</th><th>状态</th><th>操作</th></tr></thead><tbody>';
  if(!list.length){
    html += '<tr><td colspan="6" style="text-align:center;color:var(--faint)">还没有任何一期</td></tr>';
  }
  list.forEach(function(p){
    var isView = p.id === PERIOD.id, isAct = p.status === "active";
    html += "<tr" + (isView ? ' class="prow-on"' : "") + ">" +
      "<td><b>" + esc(p.label) + "</b>" + (isView ? ' <span class="tag b">正在看</span>' : "") + "</td>" +
      "<td>" + esc(md(p.start)) + " – " + esc(md(p.end)) + "</td>" +
      "<td>" + esc(md(p.arrive || p.start)) +
        (isAct ? ' <button class="lk" onclick="editArriveDay(\'' + esc(p.id) + '\')">改</button>' : "") + "</td>" +
      "<td>" + (cnt[p.id] || 0) + " 人</td>" +
      '<td><span class="tag ' + (isAct ? "ok" : "") + '">' + (isAct ? "进行中" : "已存档") + "</span></td>" +
      '<td class="wrap"><button class="btn sm" onclick="' +
        (isView ? 'goTab(\'overview\')' : "switchPeriod('" + esc(p.id) + "')") + '">' + (isView ? "看概览" : "查看") + "</button> " +
        '<button class="btn sm" onclick="openPeriodExport(\'' + esc(p.id) + '\')">导出</button>' +
        (isAct ? " " : ' <button class="btn sm" onclick="unarchivePeriod(\'' + esc(p.id) + '\')">设为进行中</button>') +
      "</td></tr>";
  });
  html += "</tbody></table></div></div>";

  /* 新建下一期 */
  var g = periodDateGuess();
  html += '<div class="card" style="margin-top:12px"><h3>新建下一期</h3>' +
    '<p class="sub">新建后它就是进行中的一期：队长和后台默认进这一期。上一期如果已经结束（结束日早于新期开始）自动转存档、只读；' +
    '如果和新期日期重叠（旧期结束日 ≥ 新期开始日），旧期会保留进行中、两期并存，等旧期收尾完再手动存档。' +
    '登录账号和权限沿用，不用重建；名单进去之后单独导入。</p>' +
    '<div class="grid g4" style="gap:10px;margin-top:8px">' +
      '<label class="f" style="margin:0"><span>期名（也是营员编号前缀）</span><input id="npName" maxlength="20" value="' + esc(periodNameGuess()) + '"></label>' +
      '<label class="f" style="margin:0"><span>开始</span><input id="npStart" type="date" value="' + esc(g.s) + '"></label>' +
      '<label class="f" style="margin:0"><span>结束</span><input id="npEnd" type="date" value="' + esc(g.e) + '"></label>' +
      '<label class="f" style="margin:0"><span>报到日（默认开营当天）</span><input id="npArrive" type="date" value="' + esc(g.s) + '"></label>' +
    "</div>" +
    '<button class="btn primary" id="npGo" style="margin-top:12px">新建并设为进行中</button>' +
    '<p class="hint">新一期是空的：名单、房间、查房记录都要重新导入和记录。旧期数据一条不删，随时能切回来看。</p>' +
    "</div>";
  box.innerHTML = html;
  var go = $("npGo");
  if(go) go.onclick = createPeriod;
}

function wirePeriods(){
  var b = $("npGo");
  if(b) b.onclick = createPeriod;
}

async function createPeriod(){
  var btn = $("npGo");
  var nm = (($("npName") || {}).value || "").trim().replace(/\s/g, "");
  var s = ($("npStart") || {}).value || "", e = ($("npEnd") || {}).value || "";
  var ar = ($("npArrive") || {}).value || s;
  if(!nm) return toast("给这一期起个名字，比如 26-3", "bad");
  if(!/^[A-Za-z0-9_\-]+$/.test(nm)) return toast("期名只能用字母、数字、短横，别用空格和符号", "bad");
  if(nm.length > 20) return toast("期名太长了，20 个字符以内", "bad");
  if(!s || !e) return toast("起止日期都要填", "bad");
  if(s > e) return toast("结束日期不能早于开始日期", "bad");
  if(ar && (ar < dShift(s, -3) || ar > e)) return toast("报到日应在开营前后几天之内", "bad");
  if(periodById(nm)) return toast("已经有叫「" + nm + "」的一期了，换个名字", "bad");

  var act = activePeriod();
  /* 迭代 90：日期重叠的进行中期保留（并存）；已经结束（结束日早于新期开始日）的才自动存档 */
  var stay = [], closeOld = [];
  for(var q = 0; q < PERIODS.length; q++){
    if(PERIODS[q].status !== "active") continue;
    if(String(PERIODS[q].end) >= s) stay.push(PERIODS[q]); else closeOld.push(PERIODS[q]);
  }
  var msg = "新建「" + nm + "」期：" + s + " 至 " + e + "。\n\n" +
    "它将成为进行中的一期。\n" +
    (stay.length ? "「" + stay.map(function(x){ return x.label; }).join("」「") + "」与本期日期重叠，会保留进行中、两期并存；旧期收尾完在「期管理」里手动存档。\n" : "") +
    (closeOld.length ? "已经结束的「" + closeOld.map(function(x){ return x.label; }).join("」「") + "」自动转存档、只读。\n" : "") +
    "登录账号和权限沿用，队长按名字自动绑到新名单。\n\n" +
    "新一期是空的，接着要导入这一期的名单。";
  if(!window.confirm(msg)) return;

  if(btn){ btn.disabled = true; btn.textContent = "正在新建…"; }
  try{
    await TB("fy_periods").insert([{ id: nm, name: nm, start_date: s, end_date: e, arrive_date: ar, status: "active" }]);
    for(var i = 0; i < PERIODS.length; i++){
      if(PERIODS[i].id !== nm && PERIODS[i].status === "active" && String(PERIODS[i].end) < s){
        await TB("fy_periods").update({ status: "archived" }).eq("id", PERIODS[i].id);
      }
    }
    await audit("period.manage", nm, act ? { active: act.id } : null, { start: s, end: e, status: "active" });
    toast("「" + nm + "」已建好，正在切过去", "ok");
    switchPeriod(nm, "import");
  }catch(err){
    if(btn){ btn.disabled = false; btn.textContent = "新建并设为进行中"; }
    window.alert("新建没成功：" + (err && err.message ? err.message : "网络异常") + "\n\n可能已经建了一半，刷新页面看「期管理」。");
  }
}

/* 改报到日：默认是开营当天，个别期提前一天到、或第二天才开营时用得上 */
async function editArriveDay(id){
  var p = periodById(id);
  if(!p) return;
  var cur = p.arrive || p.start;
  var v = window.prompt("「" + p.label + "」的报到日（yyyy-mm-dd）\n\n报到登记只在当天做一次，" +
    "预计到达时间也按这一天分档。", cur);
  if(v == null) return;
  v = String(v).trim();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v)) return toast("日期要写成 2026-12-13 这样", "bad");
  if(v < dShift(p.start, -3) || v > p.end) return toast("报到日应在开营前后几天之内", "bad");
  try{
    await TB("fy_periods").update({ arrive_date: v }).eq("id", id);
    await audit("period.arrive", id, { arrive: cur }, { arrive: v });
    toast("报到日改为 " + md(v), "ok");
    if(PERIOD.id === id) switchPeriod(id, "arrivals");
    else renderTab();
  }catch(e){
    toast("改报到日失败：" + (e && e.message ? e.message : "网络异常"), "bad");
  }
}

async function archivePeriod(id){
  var p = periodById(id);
  if(!p) return;
  if(p.status === "archived") return toast("这一期已经存档了", "ok");
  if(!window.confirm("存档「" + p.label + "」？\n\n存档后这一期只读：名单、查房、换房都不能再改，" +
    "但随时能切回来看进度、点明细、导出表格。数据一条不删。")) return;
  try{
    await TB("fy_periods").update({ status: "archived" }).eq("id", id);
    /* 迭代 90：本地期列表同步改状态，多期并存时存档当前期能正确落到另一期（或留在存档只读） */
    for(var i = 0; i < PERIODS.length; i++) if(PERIODS[i].id === id) PERIODS[i].status = "archived";
    await audit("period.manage", id, { status: "active" }, { status: "archived" });
    toast("已存档", "ok");
    var act = activePeriod();
    if(PERIOD.id === id) switchPeriod(act ? act.id : id);
    else renderTab();
  }catch(e){
    window.alert("存档没成功：" + (e && e.message ? e.message : "网络异常"));
  }
}

async function unarchivePeriod(id){
  var p = periodById(id);
  if(!p) return;
  if(!window.confirm("把「" + p.label + "」设为进行中？\n\n现在支持重叠期并存：其它进行中的期不会被自动存档，会一起保留为进行中；" +
    "哪期收尾完，到「期管理」里单独点存档（存档后只读）。")) return;
  try{
    await TB("fy_periods").update({ status: "active" }).eq("id", id);
    await audit("period.manage", id, { status: "archived" }, { status: "active" });
    toast("「" + p.label + "」已设为进行中", "ok");
    switchPeriod(id);
  }catch(e){
    window.alert("没成功：" + (e && e.message ? e.message : "网络异常"));
  }
}

function openPeriodExport(id){
  if(id === PERIOD.id) return goTab("export");
  switchPeriod(id, "export");
}

/* ================= 队长端 见 leader.js ================= */

/* ================= 事件绑定 ================= */
document.addEventListener("DOMContentLoaded", function(){
  var go = $("lGo");
  if(go) go.onclick = doLogin;
  var lName = $("lName");
  if(lName) lName.addEventListener("keydown", function(e){ if(e.key === "Enter") $("lPwd").focus(); });
  var lPwd = $("lPwd");
  if(lPwd) lPwd.addEventListener("keydown", function(e){ if(e.key === "Enter") doLogin(); });
  var spGo = $("spGo");
  if(spGo) spGo.onclick = doSetPwd;
  var sp2 = $("spPwd2");
  if(sp2) sp2.addEventListener("keydown", function(e){ if(e.key === "Enter") doSetPwd(); });
  var sl = $("sLogout");
  if(sl) sl.onclick = function(){
    if(window.confirm("退出登录？下次要用账号密码重新登。")) logout();
  };
  var ld = $("ldLogout");
  if(ld) ld.onclick = function(){ if(window.confirm("退出登录？")) logout(); };
});

/* ================= 状态与提示词（全局配置，不分期；存 fy_statuses / fy_status_notes） ================= */
function stToneName(tone){
  for(var i = 0; i < ST_TONES.length; i++) if(ST_TONES[i][0] === tone) return ST_TONES[i][1];
  return "灰色 · 其他";
}
function stTagHtml(tone){
  var k = tone === "ok" ? "ok" : tone === "danger" ? "bad" : tone === "warn" ? "warn" : tone === "info" ? "b" : "";
  return '<span class="tag' + (k ? " " + k : "") + '">' + esc(stToneName(tone)) + "</span>";
}
function stOpts(sel, withNone){
  var h = withNone ? '<option value=""' + (!sel ? " selected" : "") + ">通用（所有状态都显示）</option>" : "";
  stSorted(stAll()).forEach(function(s){
    h += '<option value="' + esc(s.id) + '"' + (String(sel || "") === s.id ? " selected" : "") + ">" +
      esc(s.name) + (s.active === false ? "（已停用）" : "") + "</option>";
  });
  return h;
}
function viewStatuses(){
  if(!can("status.manage")) return '<div class="empty"><b>没有权限</b>找管理员开「状态与提示词」这一项</div>';
  var sts = stSorted(stAll());
  var notes = STCFG.notes.slice();
  var html = '<div class="hd"><div><h2>状态与提示词</h2><p>队长查房时点的「基础状态」及其「备注提示词」，以及「报房间问题」可选的问题类型 · 全营通用、不分期 · 改完队长端一分钟内自动跟着变</p></div></div>';
  if(STCFG.err) html += '<div class="note bad">配置读不出来（' + esc(STCFG.err) + '），现在页面上是内置默认值，先别改；网络好了刷新本页。</div>';

  /* ---- 基础状态 ---- */
  html += '<div class="card"><h3>基础状态 <span class="cnt">' + sts.length + ' 个</span></h3>' +
    '<p class="sub">表格顺序就是队长手机上点选弹层里的顺序。标了「算异常」的状态会计入异常数、连续 N 天提醒并按颜色标出来；停用后队长端不再出现，历史记录仍按名字照常显示。</p>' +
    '<div class="tblwrap"><table class="sttbl"><thead><tr><th>顺序</th><th>状态名称</th><th>颜色</th><th>算异常</th><th>是否启用</th><th>操作</th></tr></thead><tbody>';
  sts.forEach(function(s, i){
    var isOk = s.id === "ok";
    html += '<tr><td class="ord">' + (i + 1) + "</td>" +
      "<td><b>" + esc(s.name) + "</b> " + stTagHtml(s.tone) + (s.active === false ? ' <span class="tag">已停用</span>' : "") + "</td>" +
      '<td><select onchange="stSetTone(\'' + esc(s.id) + '\', this.value)">' +
        ST_TONES.map(function(t){ return '<option value="' + t[0] + '"' + (s.tone === t[0] ? " selected" : "") + ">" + esc(t[1]) + "</option>"; }).join("") +
      "</select></td>" +
      "<td>" + (isOk ? '<span class="hint">固定不算异常</span>' :
        '<input type="checkbox"' + (s.bad !== false ? " checked" : "") + ' onchange="stSetBad(\'' + esc(s.id) + '\', this.checked)">') + "</td>" +
      '<td><span class="tag ' + (s.active === false ? "" : "ok") + '">' + (s.active === false ? "停用中" : "启用中") + "</span></td>" +
      '<td class="wrap">' +
        '<button class="lk" onclick="stMoveStatus(\'' + esc(s.id) + '\', -1)">上移</button>' +
        '<button class="lk" onclick="stMoveStatus(\'' + esc(s.id) + '\', 1)">下移</button>' +
        '<button class="lk" onclick="stRenameStatus(\'' + esc(s.id) + '\')">改名</button>' +
        (isOk ? "" : '<button class="lk' + (s.active === false ? "" : " danger") + '" onclick="stToggleStatus(\'' + esc(s.id) + '\')">' + (s.active === false ? "启用" : "停用") + "</button>") +
      "</td></tr>";
  });
  html += "</tbody></table></div>" +
    '<div class="bar" style="margin-top:12px;align-items:center;flex-wrap:wrap">' +
      '<input id="nsName" maxlength="10" placeholder="新状态名称，如：过敏" style="height:36px;border:1px solid var(--line);border-radius:8px;padding:0 10px;font-size:13px;width:200px">' +
      '<select id="nsTone" style="height:36px;border:1px solid var(--line);border-radius:8px;background:#fff;padding:0 8px;font-size:13px">' +
        ST_TONES.map(function(t){ return '<option value="' + t[0] + '"' + (t[0] === "warn" ? " selected" : "") + ">" + esc(t[1]) + "</option>"; }).join("") +
      "</select>" +
      '<label style="display:flex;align-items:center;gap:5px;font-size:13px;color:var(--sub)"><input type="checkbox" id="nsBad" checked> 算异常</label>' +
      '<button class="btn sm" id="nsAdd">＋ 新增状态</button>' +
    "</div>" +
    '<p class="hint">新加的状态排在最后，队长手机上一分钟内自动出现。内置 5 个状态不能删，不想用可以「停用」；「无状况」是默认正常状态，不能停用、也不算异常。</p>' +
  "</div>";

  /* ---- 备注提示词：按状态分组 ---- */
  function sortedNotes(list){
    return list.slice().sort(function(a, b){
      var d = (a.sort || 0) - (b.sort || 0);
      if(d) return d;
      try{ return String(a.text || "").localeCompare(String(b.text || ""), "zh-Hans-CN"); }catch(e){ return 0; }
    });
  }
  function noteTable(list){
    if(!list.length) return '<div class="emptyline">还没有提示词</div>';
    return '<div class="tblwrap"><table class="sttbl"><thead><tr><th>提示词</th><th>归属状态</th><th>操作</th></tr></thead><tbody>' +
      list.map(function(n){
        return "<tr><td><b>" + esc(n.text) + "</b></td>" +
          '<td><select onchange="stSetNoteStatus(\'' + esc(n.id) + '\', this.value)">' + stOpts(n.status_id, true) + "</select></td>" +
          '<td class="wrap">' +
            '<button class="lk" onclick="stMoveNote(\'' + esc(n.id) + '\', -1)">上移</button>' +
            '<button class="lk" onclick="stMoveNote(\'' + esc(n.id) + '\', 1)">下移</button>' +
            '<button class="lk" onclick="stRenameNote(\'' + esc(n.id) + '\')">改名</button>' +
            '<button class="lk danger" onclick="stDelNote(\'' + esc(n.id) + '\')">删除</button>' +
          "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }
  html += '<div class="card" style="margin-top:12px"><h3>备注提示词 <span class="cnt">' + notes.length + ' 条</span></h3>' +
    '<p class="sub">队长在弹层里选中某个状态后，只显示挂在这个状态下的提示词 + 通用提示词；点一下追加进备注框，备注仍可手打。删除提示词不影响已经写进历史备注的文字。</p>';
  var known = {};
  sts.forEach(function(s){
    known[s.id] = 1;
    var list = sortedNotes(notes.filter(function(n){ return n.status_id === s.id; }));
    html += '<div class="stgrp"><h4>' + esc(s.name) + " " + stTagHtml(s.tone) +
      (s.active === false ? ' <span class="tag">已停用</span>' : "") +
      ' <span class="cnt">' + list.length + " 条</span></h4>" + noteTable(list) + "</div>";
  });
  var uni = sortedNotes(notes.filter(function(n){ return !n.status_id; }));
  html += '<div class="stgrp"><h4>通用 <span class="tag b">所有状态都显示</span> <span class="cnt">' + uni.length + " 条</span></h4>" + noteTable(uni) + "</div>";
  var orphan = sortedNotes(notes.filter(function(n){ return n.status_id && !known[n.status_id]; }));
  if(orphan.length){
    html += '<div class="stgrp"><h4>其他（对应状态已不存在） <span class="cnt">' + orphan.length + " 条</span></h4>" + noteTable(orphan) + "</div>";
  }
  html += '<div class="bar" style="margin-top:12px;align-items:center;flex-wrap:wrap">' +
      '<input id="nnText" maxlength="20" placeholder="新提示词，如：头晕" style="height:36px;border:1px solid var(--line);border-radius:8px;padding:0 10px;font-size:13px;width:220px">' +
      '<select id="nnStatus" style="height:36px;border:1px solid var(--line);border-radius:8px;background:#fff;padding:0 8px;font-size:13px">' + stOpts("", true) + "</select>" +
      '<button class="btn sm" id="nnAdd">＋ 新增提示词</button>' +
    "</div>" +
    '<p class="hint">归属选「通用」就所有状态都显示；选某个状态就只在该状态下出现（例如「发烧」只挂在「身体不适」下）。</p>' +
  "</div>";

  /* ---- 报房间问题类型 ---- */
  var rks = rkSorted(rkAll());
  html += '<div class="card" style="margin-top:12px"><h3>报房间问题类型 <span class="cnt">' + rks.length + ' 个</span></h3>' +
    '<p class="sub">队长在房间里点「报房间问题」时选的问题类型。表格顺序就是手机上的按钮顺序；停用后队长端不再出现，历史记录仍按名字照常显示；至少要留一个启用中的类型。</p>' +
    '<div class="tblwrap"><table class="sttbl"><thead><tr><th>顺序</th><th>类型名称</th><th>颜色</th><th>是否启用</th><th>操作</th></tr></thead><tbody>';
  rks.forEach(function(k, i){
    html += '<tr><td class="ord">' + (i + 1) + "</td>" +
      "<td><b>" + esc(k.name) + "</b> " + stTagHtml(k.tone) + (k.active === false ? ' <span class="tag">已停用</span>' : "") + "</td>" +
      '<td><select onchange="rkSetTone(\'' + esc(k.id) + '\', this.value)">' +
        ST_TONES.map(function(t){ return '<option value="' + t[0] + '"' + (k.tone === t[0] ? " selected" : "") + ">" + esc(t[1]) + "</option>"; }).join("") +
      "</select></td>" +
      '<td><span class="tag ' + (k.active === false ? "" : "ok") + '">' + (k.active === false ? "停用中" : "启用中") + "</span></td>" +
      '<td class="wrap">' +
        '<button class="lk" onclick="rkMoveKind(\'' + esc(k.id) + '\', -1)">上移</button>' +
        '<button class="lk" onclick="rkMoveKind(\'' + esc(k.id) + '\', 1)">下移</button>' +
        '<button class="lk" onclick="rkRenameKind(\'' + esc(k.id) + '\')">改名</button>' +
        '<button class="lk' + (k.active === false ? "" : " danger") + '" onclick="rkToggleKind(\'' + esc(k.id) + '\')">' + (k.active === false ? "启用" : "停用") + "</button>" +
      "</td></tr>";
  });
  html += "</tbody></table></div>" +
    '<div class="bar" style="margin-top:12px;align-items:center;flex-wrap:wrap">' +
      '<input id="rkName" maxlength="10" placeholder="新类型名称，如：空调问题" style="height:36px;border:1px solid var(--line);border-radius:8px;padding:0 10px;font-size:13px;width:200px">' +
      '<select id="rkTone" style="height:36px;border:1px solid var(--line);border-radius:8px;background:#fff;padding:0 8px;font-size:13px">' +
        ST_TONES.map(function(t){ return '<option value="' + t[0] + '"' + (t[0] === "warn" ? " selected" : "") + ">" + esc(t[1]) + "</option>"; }).join("") +
      "</select>" +
      '<button class="btn sm" id="rkAdd">＋ 新增类型</button>' +
    "</div>" +
    '<p class="hint">新加的类型排在最后，队长手机上一分钟内自动出现。内置 3 个类型不能删，不想用可以「停用」。</p>' +
  "</div>";
  return html;
}

function wireStatuses(){
  var nsAdd = $("nsAdd"), nnAdd = $("nnAdd"), rkAdd = $("rkAdd");
  if(nsAdd) nsAdd.onclick = stAddStatus;
  if(nnAdd) nnAdd.onclick = stAddNote;
  if(rkAdd) rkAdd.onclick = rkAddKind;
  var n1 = $("nsName");
  if(n1) n1.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); stAddStatus(); } });
  var n2 = $("nnText");
  if(n2) n2.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); stAddNote(); } });
  var n3 = $("rkName");
  if(n3) n3.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); rkAddKind(); } });
}

function stFail(e){ toast("保存失败：" + (e && e.message ? e.message : "网络异常"), "bad"); }
function stNewId(prefix){ return prefix + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
async function stRefreshView(msg){
  var ok = await loadStatusCfg(true);
  renderTab();
  if(!ok) toast("改动已写入，但重新读取失败：" + (STCFG.err || "网络异常"), "bad");
  else if(msg) toast(msg, "ok");
}
function stNameTaken(name, exceptId){
  return STCFG.statuses.some(function(s){ return s.id !== exceptId && s.name === name; });
}

async function stAddStatus(){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var elx = $("nsName");
  var name = elx ? String(elx.value || "").trim() : "";
  if(!name) return toast("先填状态名称", "bad");
  if(name.length > 10) return toast("状态名称最多 10 个字", "bad");
  if(stNameTaken(name)) return toast("已经有叫「" + name + "」的状态了", "bad");
  var tone = $("nsTone") ? $("nsTone").value : "warn";
  if(!ST_TONE_KEYS[tone]) tone = "warn";
  var bad = $("nsBad") ? !!$("nsBad").checked : true;
  var maxSort = 0;
  STCFG.statuses.forEach(function(s){ if((s.sort || 0) > maxSort) maxSort = s.sort || 0; });
  var row = { id: stNewId("st"), name: name, tone: tone, bad: bad, sort: maxSort + 10, active: true };
  try{
    await TB("fy_statuses").insert([row]);
    audit("status.add", "状态「" + name + "」", null, row);
    await stRefreshView("已新增状态「" + name + "」，队长刷新页面就能点到");
  }catch(e){ stFail(e); }
}
async function stRenameStatus(id){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var s = stById(id);
  if(!s) return;
  var v = window.prompt("状态名称（最多 10 个字）\n\n改名后队长端和历史记录都显示新名字。", s.name);
  if(v === null) return;
  v = String(v).trim();
  if(!v) return toast("名称不能为空", "bad");
  if(v.length > 10) return toast("状态名称最多 10 个字", "bad");
  if(v === s.name) return;
  if(stNameTaken(v, id)) return toast("已经有叫「" + v + "」的状态了", "bad");
  try{
    await TB("fy_statuses").update({ name: v }).eq("id", id);
    audit("status.edit", "状态「" + s.name + "」改为「" + v + "」", { name: s.name }, { name: v });
    await stRefreshView("已改名为「" + v + "」");
  }catch(e){ stFail(e); }
}
async function stSetTone(id, tone){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var s = stById(id);
  if(!s || !ST_TONE_KEYS[tone] || s.tone === tone) return;
  try{
    await TB("fy_statuses").update({ tone: tone }).eq("id", id);
    audit("status.edit", "状态「" + s.name + "」配色", { tone: s.tone }, { tone: tone });
    await stRefreshView("「" + s.name + "」颜色已改");
  }catch(e){ stFail(e); }
}
async function stSetBad(id, bad){
  if(!can("status.manage")) return toast("没有权限", "bad");
  if(id === "ok"){ renderTab(); return toast("「" + stName("ok") + "」是默认正常状态，不能算异常", "bad"); }
  var s = stById(id);
  if(!s) return;
  bad = !!bad;
  if((s.bad !== false) === bad) return;
  try{
    await TB("fy_statuses").update({ bad: bad }).eq("id", id);
    audit("status.edit", "状态「" + s.name + "」" + (bad ? "算异常" : "不算异常"), { bad: s.bad !== false }, { bad: bad });
    await stRefreshView("「" + s.name + "」已设为" + (bad ? "算异常" : "不算异常"));
  }catch(e){ stFail(e); }
}
async function stToggleStatus(id){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var s = stById(id);
  if(!s) return;
  if(id === "ok" && s.active !== false) return toast("「" + s.name + "」是默认正常状态，不能停用", "bad");
  var next = s.active === false;
  try{
    await TB("fy_statuses").update({ active: next }).eq("id", id);
    audit("status.edit", "状态「" + s.name + "」" + (next ? "启用" : "停用"), { active: s.active !== false }, { active: next });
    await stRefreshView("「" + s.name + "」已" + (next ? "启用" : "停用"));
  }catch(e){ stFail(e); }
}
async function stMoveStatus(id, dir){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var all = stSorted(stAll());
  var i = -1;
  for(var k = 0; k < all.length; k++) if(all[k].id === id) i = k;
  var j = i + dir;
  if(i < 0 || j < 0 || j >= all.length) return;
  var tmp = all[i]; all[i] = all[j]; all[j] = tmp;
  try{
    for(var n = 0; n < all.length; n++){
      var ns = (n + 1) * 10;
      if((all[n].sort || 0) !== ns) await TB("fy_statuses").update({ sort: ns }).eq("id", all[n].id);
    }
    audit("status.move", "状态「" + stById(id).name + "」" + (dir < 0 ? "上移" : "下移"), null, { order: all.map(function(s){ return s.name; }) });
    await stRefreshView("顺序已调整");
  }catch(e){ stFail(e); }
}

/* ---- 提示词 ---- */
async function stAddNote(){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var elx = $("nnText");
  var text = elx ? String(elx.value || "").trim() : "";
  if(!text) return toast("先填提示词", "bad");
  if(text.length > 20) return toast("提示词最多 20 个字", "bad");
  var sid = $("nnStatus") ? String($("nnStatus").value || "") : "";
  if(sid && !stById(sid)) sid = "";
  var dup = STCFG.notes.some(function(n){ return (n.status_id || "") === sid && n.text === text; });
  if(dup) return toast("这个归属下已经有「" + text + "」了", "bad");
  var maxSort = 0;
  STCFG.notes.forEach(function(n){ if((n.status_id || "") === sid && (n.sort || 0) > maxSort) maxSort = n.sort || 0; });
  var row = { id: stNewId("nt"), status_id: sid || null, text: text, sort: maxSort + 10, active: true };
  try{
    await TB("fy_status_notes").insert([row]);
    audit("note.add", "提示词「" + text + "」" + (sid ? "→ " + stName(sid) : "→ 通用"), null, row);
    await stRefreshView("已新增提示词「" + text + "」");
  }catch(e){ stFail(e); }
}
function stNoteById(id){
  for(var i = 0; i < STCFG.notes.length; i++) if(STCFG.notes[i].id === id) return STCFG.notes[i];
  return null;
}
async function stRenameNote(id){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var n = stNoteById(id);
  if(!n) return;
  var v = window.prompt("提示词文字（最多 20 个字）\n\n只影响以后点选，已经写进历史备注的文字不变。", n.text);
  if(v === null) return;
  v = String(v).trim();
  if(!v) return toast("文字不能为空", "bad");
  if(v.length > 20) return toast("提示词最多 20 个字", "bad");
  if(v === n.text) return;
  var dup = STCFG.notes.some(function(x){ return x.id !== id && (x.status_id || "") === (n.status_id || "") && x.text === v; });
  if(dup) return toast("这个归属下已经有「" + v + "」了", "bad");
  try{
    await TB("fy_status_notes").update({ text: v }).eq("id", id);
    audit("note.edit", "提示词「" + n.text + "」改为「" + v + "」", { text: n.text }, { text: v });
    await stRefreshView("已改为「" + v + "」");
  }catch(e){ stFail(e); }
}
async function stSetNoteStatus(id, sid){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var n = stNoteById(id);
  if(!n) return;
  sid = String(sid || "");
  if(sid && !stById(sid)) sid = "";
  if((n.status_id || "") === sid) return;
  var maxSort = 0;
  STCFG.notes.forEach(function(x){ if((x.status_id || "") === sid && (x.sort || 0) > maxSort) maxSort = x.sort || 0; });
  var nextSort = maxSort + 10;
  try{
    await TB("fy_status_notes").update({ status_id: sid || null, sort: nextSort }).eq("id", id);
    audit("note.edit", "提示词「" + n.text + "」归属改为" + (sid ? "「" + stName(sid) + "」" : "通用"), { status_id: n.status_id || "" }, { status_id: sid });
    await stRefreshView("「" + n.text + "」已归到" + (sid ? "「" + stName(sid) + "」" : "通用"));
  }catch(e){ stFail(e); }
}
async function stMoveNote(id, dir){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var n = stNoteById(id);
  if(!n) return;
  var g = stNotesGroup(n.status_id || "");
  var i = -1;
  for(var k = 0; k < g.length; k++) if(g[k].id === id) i = k;
  var j = i + dir;
  if(i < 0 || j < 0 || j >= g.length) return;
  var tmp = g[i]; g[i] = g[j]; g[j] = tmp;
  try{
    for(var m = 0; m < g.length; m++){
      var ns = (m + 1) * 10;
      if((g[m].sort || 0) !== ns) await TB("fy_status_notes").update({ sort: ns }).eq("id", g[m].id);
    }
    audit("note.move", "提示词「" + n.text + "」" + (dir < 0 ? "上移" : "下移"), null, { order: g.map(function(x){ return x.text; }) });
    await stRefreshView("顺序已调整");
  }catch(e){ stFail(e); }
}
function stNotesGroup(sid){
  return STCFG.notes.filter(function(n){ return (n.status_id || "") === (sid || ""); }).sort(function(a, b){
    var d = (a.sort || 0) - (b.sort || 0);
    if(d) return d;
    try{ return String(a.text || "").localeCompare(String(b.text || ""), "zh-Hans-CN"); }catch(e){ return 0; }
  });
}
async function stDelNote(id){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var n = stNoteById(id);
  if(!n) return;
  var ok = window.confirm("删除提示词「" + n.text + "」？\n\n队长端以后点不到它了；已经写进历史备注的文字不受影响。");
  if(!ok) return;
  try{
    await TB("fy_status_notes").delete().eq("id", id);
    audit("note.del", "删除提示词「" + n.text + "」", n, null);
    await stRefreshView("已删除「" + n.text + "」");
  }catch(e){ stFail(e); }
}

/* ---- 报房间问题类型 ---- */
function rkNameTaken(name, exceptId){
  return (STCFG.rkinds || []).some(function(k){ return k.id !== exceptId && k.name === name; });
}
async function rkAddKind(){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var elx = $("rkName");
  var name = elx ? String(elx.value || "").trim() : "";
  if(!name) return toast("先填类型名称", "bad");
  if(name.length > 10) return toast("类型名称最多 10 个字", "bad");
  if(rkNameTaken(name)) return toast("已经有叫「" + name + "」的类型了", "bad");
  var tone = $("rkTone") ? $("rkTone").value : "warn";
  if(!ST_TONE_KEYS[tone]) tone = "warn";
  var maxSort = 0;
  (STCFG.rkinds || []).forEach(function(k){ if((k.sort || 0) > maxSort) maxSort = k.sort || 0; });
  var row = { id: stNewId("rk"), name: name, tone: tone, sort: maxSort + 10, active: true };
  try{
    await TB("fy_room_kinds").insert([row]);
    audit("rkind.add", "房间问题类型「" + name + "」", null, row);
    await stRefreshView("已新增类型「" + name + "」，队长刷新页面就能点到");
  }catch(e){ stFail(e); }
}
async function rkRenameKind(id){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var k = rkById(id);
  if(!k) return;
  var v = window.prompt("类型名称（最多 10 个字）\n\n改名后队长端和历史记录都显示新名字。", k.name);
  if(v === null) return;
  v = String(v).trim();
  if(!v) return toast("名称不能为空", "bad");
  if(v.length > 10) return toast("类型名称最多 10 个字", "bad");
  if(v === k.name) return;
  if(rkNameTaken(v, id)) return toast("已经有叫「" + v + "」的类型了", "bad");
  try{
    await TB("fy_room_kinds").update({ name: v }).eq("id", id);
    audit("rkind.edit", "房间问题类型「" + k.name + "」改为「" + v + "」", { name: k.name }, { name: v });
    await stRefreshView("已改名为「" + v + "」");
  }catch(e){ stFail(e); }
}
async function rkSetTone(id, tone){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var k = rkById(id);
  if(!k || !ST_TONE_KEYS[tone] || k.tone === tone) return;
  try{
    await TB("fy_room_kinds").update({ tone: tone }).eq("id", id);
    audit("rkind.edit", "房间问题类型「" + k.name + "」配色", { tone: k.tone }, { tone: tone });
    await stRefreshView("「" + k.name + "」颜色已改");
  }catch(e){ stFail(e); }
}
async function rkToggleKind(id){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var k = rkById(id);
  if(!k) return;
  var next = k.active === false;
  if(!next){
    var left = rkActive().filter(function(x){ return x.id !== id; }).length;
    if(!left) return toast("至少要留一个启用中的问题类型", "bad");
  }
  try{
    await TB("fy_room_kinds").update({ active: next }).eq("id", id);
    audit("rkind.edit", "房间问题类型「" + k.name + "」" + (next ? "启用" : "停用"), { active: k.active !== false }, { active: next });
    await stRefreshView("「" + k.name + "」已" + (next ? "启用" : "停用"));
  }catch(e){ stFail(e); }
}
async function rkMoveKind(id, dir){
  if(!can("status.manage")) return toast("没有权限", "bad");
  var all = rkSorted(rkAll());
  var i = -1;
  for(var k = 0; k < all.length; k++) if(all[k].id === id) i = k;
  var j = i + dir;
  if(i < 0 || j < 0 || j >= all.length) return;
  var tmp = all[i]; all[i] = all[j]; all[j] = tmp;
  try{
    for(var n = 0; n < all.length; n++){
      var ns = (n + 1) * 10;
      if((all[n].sort || 0) !== ns) await TB("fy_room_kinds").update({ sort: ns }).eq("id", all[n].id);
    }
    var cur = rkById(id);
    audit("rkind.move", "房间问题类型「" + (cur ? cur.name : id) + "」" + (dir < 0 ? "上移" : "下移"), null, { order: all.map(function(x){ return x.name; }) });
    await stRefreshView("顺序已调整");
  }catch(e){ stFail(e); }
}
