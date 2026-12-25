/* ============================================================
   查房系统 · 账号与权限 / 操作日志
   ============================================================ */

var ACCT = { list: [], perms: {}, loading: false, err: "" };
var DEF_INIT_PWD = "chafang2026";
/* 迭代 79：队长账号默认权限 = 本队查房 + 撤销登记 + 营员查询（kid.search）。
   新建 / 改角色 / 名单同步 / 批量建号都走 leaderDefPerms()，别在各处手写数组漏掉新项 */
var LEAD_DEF_PERMS = ["check.own", "record.undo", "kid.search"];
function leaderDefPerms(keys){
  keys = (keys || []).slice();
  LEAD_DEF_PERMS.forEach(function(k){ if(keys.indexOf(k) < 0) keys.push(k); });
  return keys;
}
/* 迭代 82：生活老师账号固定带「我的工资」（wage.own）——手机端「工资」页签只显示自己，
   不影响报到。生活老师角色不带任何后台功能点：弹窗里功能点区域是隐藏的，
   读到的勾选（新建时默认勾的队长三项）不能带进生活老师账号，这里直接忽略传入值只返回固定项。
   新建 / 改角色 / 批量建号都走 teacherDefPerms()，别在各处手写空数组 */
var TEACHER_DEF_PERMS = ["wage.own"];
function teacherDefPerms(keys){
  return TEACHER_DEF_PERMS.slice();
}

/* ---------- 弹窗 ---------- */
function modalClose(){
  var m = $("modal");
  if(!m) return;
  m.classList.add("hidden");
  m.innerHTML = "";
}
function modal(cfg){
  var m = $("modal");
  if(!m) return;
  m.innerHTML = '<div class="mbox' + (cfg.wide ? " wide" : "") + '">' +
    '<button type="button" class="mx" id="mClose" aria-label="关闭" title="关闭">×</button>' +
    '<h3>' + esc(cfg.title || "") + "</h3>" +
    (cfg.sub ? '<p class="msub">' + cfg.sub + "</p>" : "") +
    '<div class="mbody">' + (cfg.body || "") + "</div>" +
    '<div class="mfoot"><button class="btn" id="mCancel">取消</button>' +
    '<button class="btn primary" id="mOk">' + esc(cfg.okText || "确定") + "</button></div></div>";
  m.classList.remove("hidden");
  /* 迭代 68：修「新建账号弹窗闪退」——
     以前只判 click 的 e.target===遮罩：在输入框里按下鼠标拖选文字、滑到遮罩上松开，
     浏览器把 click 派发到共同祖先 #modal，弹窗就被当成「点了遮罩」直接关掉。
     现在必须「按下也在遮罩空白处」才关；表单里改过内容后点遮罩也不再关（只能点 × / 取消），
     右侧滚动条区域不算遮罩。 */
  m._bdDown = false;
  m._dirty = false;
  function onBdDown(e){
    m._bdDown = (e.target === m) && e.clientX < m.clientWidth - 18;
  }
  m.onpointerdown = onBdDown;
  m.onmousedown = onBdDown;
  m.oninput = function(){ m._dirty = true; };
  m.onchange = function(){ m._dirty = true; };
  m.onclick = function(e){
    if(e.target !== m) return;
    var ok = m._bdDown; m._bdDown = false;
    if(!ok || m._dirty) return;
    if(e.clientX >= m.clientWidth - 18) return;
    modalClose();
  };
  if($("mClose")) $("mClose").onclick = modalClose;
  if($("mCancel")) $("mCancel").onclick = modalClose;
  if($("mOk")) $("mOk").onclick = function(){
    if(cfg.onOk) cfg.onOk($("mOk"));
  };
  if(m.querySelector){
    var f = m.querySelector("input,select");
    if(f) setTimeout(function(){ try{ f.focus(); }catch(e){} }, 90);
  }
}
function modalErr(msg){
  var e = $("mErr");
  if(e) e.textContent = msg || "";
}

/* ---------- 队长名单（从本期名单里取） ---------- */
function leaderStat(){
  var m = {}, order = [];
  DB.members.forEach(function(x){
    leaderNameList(x).forEach(function(n){
      if(!m[n]){ m[n] = { kids: 0, rooms: {}, houses: {} }; order.push(n); }
      m[n].kids++;
      if(x.room_no) m[n].rooms[roomKeyOf(x)] = 1;   /* 迭代 53：房间按 楼阁|房号 去重 */
      if(x.house) m[n].houses[x.house] = 1;
    });
  });
  return { map: m, order: order };
}

/* ---------- 生活老师名单（报到登记用） ---------- */
function teacherStat(){
  var m = {}, order = [];
  DB.members.forEach(function(x){
    var n = String(x.teacher_name || "").trim();
    if(!n) return;
    if(!m[n]){ m[n] = { kids: 0, rooms: {} }; order.push(n); }
    m[n].kids++;
    if(x.room_no) m[n].rooms[roomKeyOf(x)] = 1;   /* 迭代 53：房间按 楼阁|房号 去重 */
  });
  return { map: m, order: order };
}

/* ---------- 云端读写 ---------- */
async function loadAccounts(){
  var accs = [], perms = {};
  try{
    accs = await sel("fy_accounts");
    var pr = await sel("fy_perms");
    pr.forEach(function(r){ (perms[r.account_id] = perms[r.account_id] || []).push(r.perm_key); });
  }catch(e){
    ACCT.err = e.message || "网络异常";
    accs = [];
  }
  var ord = { admin: 0, staff: 1, leader: 2 };
  accs.sort(function(a, b){
    var d = (ord[a.role] == null ? 9 : ord[a.role]) - (ord[b.role] == null ? 9 : ord[b.role]);
    if(d) return d;
    return String(a.name).localeCompare(String(b.name), "zh-Hans-CN");
  });
  ACCT.list = accs;
  ACCT.perms = perms;
  return accs;
}
async function savePerms(id, keys){
  try{ await TB("fy_perms").delete().eq("account_id", id); }catch(e){}
  if(keys && keys.length){
    await insertRows("fy_perms", keys.map(function(k){ return { account_id: id, perm_key: k }; }));
  }
  /* 落库后回读核对：接口报错但 SDK 不抛异常时，不能给管理员一个假的「已保存」 */
  var got = (await sel("fy_perms", "account_id", id)).map(function(r){ return r.perm_key; }).sort();
  var want = (keys || []).slice().sort();
  if(got.join(",") !== want.join(",")) throw new Error("权限没保存上（数据接口返回不完整），请刷新页面后重试");
}

/* ---------- 权限勾选框 ---------- */
function permGrid(checked, isAdmin, ro){
  var set = {};
  (checked || []).forEach(function(k){ set[k] = 1; });
  return '<div class="pgrid">' + PERMS.map(function(p){
    var on = isAdmin ? true : !!set[p[0]];
    var dis = isAdmin || ro;
    return '<label class="pitem"><input type="checkbox" data-perm="' + p[0] + '"' +
      (on ? " checked" : "") + (dis ? " disabled" : "") + "><span>" + esc(p[1]) +
      "<small>" + esc(p[2]) + "</small></span></label>";
  }).join("") + "</div>";
}
function readPermGrid(){
  var out = [];
  Array.prototype.forEach.call(document.querySelectorAll("[data-perm]"), function(b){
    if(b.checked && !b.disabled) out.push(b.getAttribute("data-perm"));
  });
  return out;
}

/* ---------- 账号页 ---------- */
function viewAccounts(){
  renderAccounts();
  return '<div class="empty"><b>正在读取账号</b>稍等一下</div>';
}
async function renderAccounts(){
  var box = $("aMain");
  if(!box) return;
  ACCT.loading = true;
  await loadAccounts();
  ACCT.loading = false;
  var accs = ACCT.list, perms = ACCT.perms;
  var ls = leaderStat();
  var ts = teacherStat();

  // 还没建号的队长 / 生活老师；以及「名单里是队长、账号却还是生活老师/工作人员」的人
  var coveredL = {}, coveredT = {}, fixMap = {}, fixList = [];
  accs.forEach(function(a){
    if(a.role === "leader"){
      if(a.bind_key) coveredL[a.bind_key] = 1;
      coveredL[a.name] = 1;
    }
    if(a.role === "teacher"){
      if(a.bind_key) coveredT[a.bind_key] = 1;
      coveredT[a.name] = 1;
    }
  });
  ls.order.forEach(function(n){
    if(coveredL[n]) return;
    var hit = null;
    for(var i = 0; i < accs.length; i++){
      var a = accs[i];
      if(!a || a.role === "leader" || a.role === "admin" || a.active === false) continue;
      if(String(a.id) === n || String(a.name || "").trim() === n || String(a.bind_key || "").trim() === n){ hit = a; break; }
    }
    if(hit){
      fixMap[n] = 1;
      fixList.push({ name: n, acc: hit, kids: ls.map[n].kids, rooms: Object.keys(ls.map[n].rooms).length });
    }
  });
  var missing = ls.order.filter(function(n){ return !coveredL[n] && !fixMap[n]; });
  var missT = ts.order.filter(function(n){ return !coveredT[n] && !fixMap[n]; });

  var canAssign = can("perm.assign");
  var html = '<div class="hd"><div><h2>账号与权限</h2><p>登录名就是人名，密码由本人第一次登录时自己设</p></div>' +
    (canAssign ? '<button class="btn primary sm2" id="acNew">+ 新建账号</button>' : "") + '</div>';

  if(!canAssign) html += '<div class="note" style="margin-bottom:12px">你的账号没有「分配权限」功能点：可以查看每个人的权限、重置非超级管理员密码，但不能新建账号、改角色或给别人勾权限。</div>';
  if(ACCT.err) html += '<div class="note bad">账号读不出来：' + esc(ACCT.err) + "（检查网络后刷新）</div>";

  if(fixList.length){
    html += '<div class="note" style="margin-bottom:12px"><b>有 ' + fixList.length + " 位名单里的队长，账号角色还是其他身份</b><br>" +
      fixList.map(function(x){
        return esc(x.name) + "（现在是" + (x.acc.role === "teacher" ? "生活老师" : (x.acc.role === "staff" ? "工作人员" : "其他账号")) +
          "，" + x.kids + " 人 / " + x.rooms + " 间房）";
      }).join("、") +
      (canAssign
        ? '<div class="bar" style="margin-top:10px"><button class="btn primary sm2" id="acFixRoles">一键改为队长权限</button></div>' +
          '<p class="hint" style="margin:8px 0 0">会把角色改成队长、绑定到本人，并勾上「本队查房」+「撤销登记」；不改密码、不动已有记录。</p>'
        : '<p class="hint" style="margin:8px 0 0">需要「分配权限」的账号（超级管理员）处理。</p>') + '</div>';
  }
  if(missing.length){
    html += '<div class="note" style="margin-bottom:12px"><b>有 ' + missing.length + " 位队长还没账号</b><br>" +
      missing.map(function(n){
        return esc(n) + "（" + ls.map[n].kids + " 人 / " + Object.keys(ls.map[n].rooms).length + " 间房）";
      }).join("、") +
      (canAssign ? '<div class="bar" style="margin-top:10px"><button class="btn primary sm2" id="acBulk">给这些队长一键建号</button></div>'
        : '<p class="hint" style="margin:8px 0 0">需要「分配权限」的账号（超级管理员）处理。</p>') + '</div>';
  }
  if(missT.length){
    html += '<div class="note" style="margin-bottom:12px"><b>有 ' + missT.length + " 位生活老师还没账号</b><br>" +
      missT.map(function(n){
        return esc(n) + "（" + Object.keys(ts.map[n].rooms).length + " 间房 / " + ts.map[n].kids + " 人）";
      }).join("、") +
      (canAssign ? '<div class="bar" style="margin-top:10px"><button class="btn primary sm2" id="acBulkT">给这些生活老师一键建号</button></div>' +
        '<p class="hint" style="margin:8px 0 0">生活老师用手机登记报到，只能改自己名下孩子的状态。</p>'
        : '<p class="hint" style="margin:8px 0 0">需要「分配权限」的账号（超级管理员）处理。</p>') + '</div>';
  }

  if(!accs.length){
    html += '<div class="card"><h3>还没有账号</h3><p class="sub">先建队长账号，他们才能用自己的名字登录查房。</p></div>';
    box.innerHTML = html;
    wireAccounts();
    return;
  }

  html += '<div class="tblwrap"><table><thead><tr><th>账号</th><th>姓名</th><th>角色</th><th>管的范围</th>' +
    "<th>权限</th><th>状态</th><th>最近登录</th><th>操作</th></tr></thead><tbody>";
  accs.forEach(function(a){
    var ps = a.role === "admin" ? [] : (perms[a.id] || []);
    var scope = "—";
    if(a.role === "leader"){
      var key = a.bind_key || a.name;
      var st = ls.map[key];
      scope = st ? (Object.keys(st.rooms).length + " 间房 · " + st.kids + " 人") : '<span class="tag warn">名单里没这个人</span>';
    }else if(a.role === "teacher"){
      var keyT = a.bind_key || a.name;
      var stT = ts.map[keyT];
      scope = stT ? (Object.keys(stT.rooms).length + " 间房 · " + stT.kids + " 人（报到）") : '<span class="tag warn">名单里没这个人</span>';
    }else if(a.role === "staff"){
      scope = "全营（按权限）";
    }else{
      scope = "全部";
    }
    var ptxt = a.role === "admin" ? "（全部）" :
      (a.role === "teacher" ? "手机端 · 登记报到（只能改自己名下）" + (ps.length ? " · " + ps.map(function(k){ return PLABEL[k] || k; }).join("、") : "") :
        (ps.length ? ps.map(function(k){ return PLABEL[k] || k; }).join("、") : '<span class="tag warn">没勾权限</span>'));
    html += "<tr data-id='" + esc(a.id) + "'><td><b>" + esc(a.id) + "</b></td><td>" + esc(a.name) + "</td><td>" +
      (a.role === "admin" ? '<span class="tag b">超级管理员</span>' :
        a.role === "staff" ? '<span class="tag">工作人员</span>' :
        a.role === "teacher" ? '<span class="tag b">生活老师</span>' : '<span class="tag">队长</span>') +
      "</td><td>" + scope + "</td><td class='wrap'>" + ptxt + "</td><td>" +
      (a.active === false ? '<span class="tag bad">停用</span>' : '<span class="tag ok">正常</span>') +
      (a.pwd_set ? "" : ' <span class="tag warn">未设密码</span>') +
      "</td><td>" + esc(fmtTime(a.last_login)) + "</td><td>" +
      '<button class="lk" data-act="edit" data-id="' + esc(a.id) + '">' + (canAssign ? "改权限" : "看权限") + '</button>' +
      ((a.role === "admin" && !canAssign) ? "" : '<button class="lk" data-act="pwd" data-id="' + esc(a.id) + '">重置密码</button>') +
      (a.role === "admin" ? "" :
        '<button class="lk" data-act="toggle" data-id="' + esc(a.id) + '">' + (a.active === false ? "启用" : "停用") + "</button>" +
        '<button class="lk danger" data-act="del" data-id="' + esc(a.id) + '">删除</button>') +
      "</td></tr>";
  });
  html += "</tbody></table></div>" +
    '<p class="hint">队长账号登录后只能查自己队的孩子，房间按名单里的「营员队长」自动算，不用手工配。<br>' +
    "超级管理员不可删除、不可停用，避免把自己锁在外面。</p>";
  box.innerHTML = html;
  wireAccounts();
}

function acctById(id){
  return ACCT.list.filter(function(a){ return a.id === id; })[0] || null;
}

function wireAccounts(){
  var box = $("aMain");
  if(!box) return;
  if($("acNew")) $("acNew").onclick = function(){ openAccountForm(null); };
  if($("acBulk")) $("acBulk").onclick = bulkCreateLeaders;
  if($("acBulkT")) $("acBulkT").onclick = bulkCreateTeachers;
  if($("acFixRoles")) $("acFixRoles").onclick = fixLeaderRolesUI;
  box.onclick = function(e){
    var t = e.target;
    if(!t || !t.getAttribute) return;
    var act = t.getAttribute("data-act");
    if(!act) return;
    var id = t.getAttribute("data-id");
    if(act === "edit") openAccountForm(acctById(id));
    else if(act === "pwd") openResetPwd(acctById(id));
    else if(act === "toggle") toggleActive(acctById(id));
    else if(act === "del") delAccount(acctById(id));
  };
}

/* ---------- 新建 / 编辑 ---------- */
function bindOptions(role, want){
  var list, stat;
  if(role === "teacher"){
    stat = teacherStat();
    return stat.order.map(function(n){
      return '<option value="' + esc(n) + '"' + (n === want ? " selected" : "") + ">" + esc(n) +
        " · " + Object.keys(stat.map[n].rooms).length + " 间房 / " + stat.map[n].kids + " 人（报到）</option>";
    }).join("");
  }
  stat = leaderStat();
  return stat.order.map(function(n){
    return '<option value="' + esc(n) + '"' + (n === want ? " selected" : "") + ">" + esc(n) +
      " · " + Object.keys(stat.map[n].rooms).length + " 间房 / " + stat.map[n].kids + " 人</option>";
  }).join("");
}

function openAccountForm(acc){
  var isNew = !acc;
  var canAssign = can("perm.assign");
  if(isNew && !canAssign) return toast("你的账号没有「分配权限」功能点，不能新建账号", "bad");
  var ro = !isNew && !canAssign;   /* 迭代 65：没有「分配权限」只能查看，不能改角色 / 功能点 */
  var ls = leaderStat();
  var role = acc ? acc.role : "leader";
  var bind = acc ? (acc.bind_key || "") : (role === "teacher" ? "" : (ls.order[0] || ""));

  var body = "";
  body += '<label class="fld"><span>登录名（本人姓名，不能有空格）</span>' +
    '<input id="fId" value="' + esc(isNew ? (role === "teacher" ? "" : (ls.order[0] || "")) : acc.id) + '"' +
    (isNew ? "" : " disabled") + ' placeholder="例如：佳佳"></label>';
  body += '<label class="fld"><span>显示名（后台里怎么称呼）</span>' +
    '<input id="fName" value="' + esc(acc ? acc.name : "") + '" placeholder="一般和登录名一样"></label>';
  body += '<label class="fld"><span>角色</span><select id="fRole">' +
    '<option value="leader"' + (role === "leader" ? " selected" : "") + '>队长（手机查房 + 看报到）</option>' +
    '<option value="teacher"' + (role === "teacher" ? " selected" : "") + ">生活老师（手机登记报到 + 看自己工资）</option>" +
    '<option value="staff"' + (role === "staff" ? " selected" : "") + ">工作人员（后台，按权限）</option>" +
    (role === "admin" ? '<option value="admin" selected>超级管理员</option>' : "") +
    "</select></label>";
  body += '<label class="fld" id="fBindWrap"><span id="fBindLab">绑定名单里的队长（决定能查哪些孩子）</span>' +
    '<select id="fBind">' + bindOptions(role, bind) + "</select></label>";
  body += '<label class="fld"><span>' + (isNew ? "初始密码（他第一次登录后要自己改）" : "不需要填，改权限不影响密码") + "</span>" +
    (isNew ? '<input id="fInit" value="' + DEF_INIT_PWD + '">' : '<input id="fInit" value="" disabled placeholder="重置密码请用行内按钮">') +
    "</label>";
  body += '<div class="fld" id="fPermWrap"><span>功能点（队长默认勾「本队查房」+「撤销登记」+「营员查询」；取消「撤销登记」队长手机上就没有撤销按钮；取消「营员查询」队长手机顶部就没有「查询」页签；生活老师不用勾，默认带「我的工资」，手机端只多一个「工资」页签、只看自己）</span>' +
    permGrid(acc ? (ACCT.perms[acc.id] || []) : (role === "teacher" ? TEACHER_DEF_PERMS.slice() : (role === "leader" ? LEAD_DEF_PERMS.slice() : ["check.own"])), role === "admin", ro) + "</div>";
  body += '<p class="err" id="mErr"></p>';

  modal({
    title: isNew ? "新建账号" : (ro ? "看权限 · " + acc.name : "改权限 · " + acc.name),
    sub: isNew ? "建好后把「登录名 + 初始密码」发给本人，不用发链接。"
      : (ro ? "你的账号没有「分配权限」功能点，只能查看，不能修改。" : "改完立即生效，本人不用重新登录。"),
    body: body,
    okText: ro ? "关闭" : (isNew ? "创建" : "保存"),
    onOk: function(btn){
      if(ro) return modalClose();
      if(isNew) createAccount(btn);
      else saveAccount(btn, acc);
    }
  });
  if(ro){
    ["fName", "fRole", "fBind", "fInit"].forEach(function(id){ var e = $(id); if(e) e.disabled = true; });
    if($("mCancel")) $("mCancel").style.display = "none";
  }

  // 角色切换：手机端（队长 / 生活老师）才显示绑定，绑定名单也跟着换
  // 注意：打开弹窗时也要跑一次做显隐，但不能把已绑定的队长/老师冲掉（否则保存权限时会把人绑错队）
  var sel = $("fRole");
  var prevBind = "";
  function applyRole(initial){
    if(!sel) return;
    var r = sel.value;
    var phone = (r === "leader" || r === "teacher");
    var w = $("fBindWrap");
    if(w) w.style.display = phone ? "" : "none";
    var lab = $("fBindLab"), fb = $("fBind");
    if(phone && lab && fb){
      lab.textContent = r === "teacher"
        ? "绑定名单里的生活老师（决定能登记哪些孩子）"
        : "绑定名单里的队长（决定能查哪些孩子）";
      var want = "";
      if(initial){
        // 打开已有账号：保留原来的绑定；原绑定在新角色名单里找不到时才退回第一项
        var st = r === "teacher" ? teacherStat() : leaderStat();
        want = (bind && st.order.indexOf(bind) >= 0) ? bind : (acc ? "" : "");
      }
      fb.innerHTML = bindOptions(r, want);
    }
    var pw = $("fPermWrap");
    if(pw) pw.style.display = r === "teacher" ? "none" : "";
    /* 迭代 82：切到生活老师时把隐藏的勾选清成固定项（只留「我的工资」），
       否则新建时默认勾的队长三项会被 readPermGrid 读进去 */
    if(r === "teacher"){
      Array.prototype.forEach.call(document.querySelectorAll('#fPermWrap input[data-perm]'), function(cb){
        cb.checked = TEACHER_DEF_PERMS.indexOf(cb.getAttribute("data-perm")) >= 0;
      });
    }
    if(phone && isNew){
      var idIn = $("fId"), nm = $("fName");
      var first = fb ? fb.value : "";
      /* 新建时登录名 / 显示名若是上一角色自动带出的（没手改过），跟着换角色一起更新 */
      if(idIn && first && (!idIn.value || idIn.value === prevBind)) idIn.value = first;
      if(nm && first && (!nm.value || nm.value === prevBind)) nm.value = first;
    }
    prevBind = fb ? fb.value : "";
  }
  if(sel) sel.onchange = function(){ applyRole(false); };
  applyRole(true);
  // 选队长 / 老师时自动带出登录名
  var fb2 = $("fBind");
  if(fb2 && isNew) fb2.onchange = function(){
    var idIn = $("fId"), nm = $("fName");
    if(idIn && !idIn.disabled) idIn.value = fb2.value;
    if(nm) nm.value = fb2.value;
    prevBind = fb2.value;
  };
}

async function createAccount(btn){
  if(!can("perm.assign")) return modalErr("你的账号没有「分配权限」功能点，不能建号");
  var id = ($("fId").value || "").trim().replace(/\s/g, "");
  var name = ($("fName").value || "").trim() || id;
  var role = $("fRole").value;
  var phone = (role === "leader" || role === "teacher");
  var bind = phone ? ($("fBind") ? $("fBind").value : "") : null;
  var init = $("fInit").value || "";
  if(!id) return modalErr("登录名不能空");
  if(id.length < 1 || id.length > 20) return modalErr("登录名 1-20 个字");
  if(/[\/\\?#&]/.test(id)) return modalErr("登录名不能带 / \\ ? # & 这些符号");
  if(init.length < 6) return modalErr("初始密码至少 6 位");
  if(acctById(id)) return modalErr("这个登录名已经有人用了");
  if(role === "leader" && !bind) return modalErr("队长必须绑定名单里的一个队长");
  if(role === "teacher" && !bind) return modalErr("生活老师必须绑定名单里的一个老师");
  btn.disabled = true; btn.textContent = "创建中…";
  try{
    var salt = rndSalt();
    var h = await hashPwd(init, salt);
    await TB("fy_accounts").insert([{
      id: id, name: name, role: role, salt: salt, hash: h,
      pwd_set: true, must_change: true, active: true, fail_count: 0, bind_key: bind
    }]);
    var keys = readPermGrid();
    if(role === "leader") keys = leaderDefPerms(keys);
    if(role === "teacher") keys = teacherDefPerms(keys);
    await savePerms(id, keys);
    await audit("account.create", id, null, { role: role, bind: bind, perms: keys });
    modalClose();
    toast("已建账号 " + id, "ok");
    await renderAccounts();
  }catch(e){
    modalErr("创建失败：" + (e.message || "网络异常"));
    btn.disabled = false; btn.textContent = "创建";
  }
}

async function saveAccount(btn, acc){
  if(!can("perm.assign")) return modalErr("你的账号没有「分配权限」功能点，不能修改权限");
  var name = ($("fName").value || "").trim() || acc.name;
  var role = ($("fRole") && $("fRole").value) || acc.role;
  var phone = (role === "leader" || role === "teacher");
  var bind = phone ? ($("fBind") ? $("fBind").value : (acc.bind_key || acc.name)) : null;
  var keys = readPermGrid();
  if(role === "leader") keys = leaderDefPerms(keys);
  if(role === "teacher") keys = teacherDefPerms(keys);
  btn.disabled = true; btn.textContent = "保存中…";
  try{
    // 只改这几个字段，绝不碰 salt / hash / pwd_set（用 upsert 会把它们写成空）
    await TB("fy_accounts").update({ name: name, role: role, bind_key: bind }).eq("id", acc.id);
    await savePerms(acc.id, keys);
    await audit("account.perms", acc.id, { name: acc.name, role: acc.role, bind: acc.bind_key, perms: ACCT.perms[acc.id] || [] },
      { name: name, role: role, bind: bind, perms: keys });
    modalClose();
    toast("已保存", "ok");
    await renderAccounts();
  }catch(e){
    modalErr("保存失败：" + (e.message || "网络异常"));
    btn.disabled = false; btn.textContent = "保存";
  }
}

/* ---------- 重置密码 ---------- */
function openResetPwd(acc){
  if(!acc) return;
  if(acc.role === "admin" && !can("perm.assign")) return toast("超级管理员账号只有超级管理员能重置密码", "bad");
  modal({
    title: "重置密码 · " + acc.name,
    sub: "重置后告诉他新密码，他登录时会要求自己改掉。密码只有他本人能设，管理员看不到。",
    body: '<label class="fld"><span>新的初始密码</span><input id="rInit" value="' + DEF_INIT_PWD + '"></label>' +
      '<p class="err" id="mErr"></p>',
    okText: "重置",
    onOk: async function(btn){
      var p = $("rInit").value || "";
      if(p.length < 6) return modalErr("至少 6 位");
      btn.disabled = true; btn.textContent = "重置中…";
      try{
        var salt = rndSalt();
        var h = await hashPwd(p, salt);
        await TB("fy_accounts").update({
          salt: salt, hash: h, pwd_set: true, must_change: true, fail_count: 0
        }).eq("id", acc.id);
        await audit("account.resetpwd", acc.id, null, { must_change: true });
        modalClose();
        toast("已重置为 " + p, "ok");
        await renderAccounts();
      }catch(e){
        modalErr("重置失败：" + (e.message || "网络异常"));
        btn.disabled = false; btn.textContent = "重置";
      }
    }
  });
}

/* ---------- 启停 / 删除 ---------- */
async function toggleActive(acc){
  if(!acc) return;
  var to = acc.active === false;
  var ok = window.confirm((to ? "启用 " : "停用 ") + acc.name + "？" +
    (to ? "\n启用后他能重新登录。" : "\n停用后他登录会被拒绝，但已有记录不动。"));
  if(!ok) return;
  try{
    await TB("fy_accounts").update({ active: to }).eq("id", acc.id);
    await audit("account.toggle", acc.id, { active: acc.active !== false }, { active: to });
    toast(to ? "已启用" : "已停用", "ok");
    await renderAccounts();
  }catch(e){ toast("操作失败：" + (e.message || "网络异常"), "bad"); }
}

async function delAccount(acc){
  if(!acc) return;
  if(acc.role === "admin") return toast("超级管理员不能删除", "bad");
  var ok = window.confirm("删除账号「" + acc.name + "」？\n\n账号会消失，他查过的记录还在（记录里存的是姓名）。\n如果只是暂时不用，建议点「停用」。");
  if(!ok) return;
  try{
    await savePerms(acc.id, []);
    await TB("fy_accounts").delete().eq("id", acc.id);
    await audit("account.delete", acc.id, { role: acc.role, name: acc.name }, null);
    toast("已删除", "ok");
    await renderAccounts();
  }catch(e){ toast("删除失败：" + (e.message || "网络异常"), "bad"); }
}

/* ---------- 名单里的队长 → 账号角色/权限同步（迭代 51） ----------
   名单（fy_members.leader_name）是队长身份的唯一依据：本期是队长的人，如果之前建过生活老师/工作人员账号，
   自动把角色改成 leader、绑定本人，并补上队长默认权限（本队查房 + 撤销登记）。
   只升级、不降级；admin 不动；停用账号不动。返回本次升级的姓名数组。 */
async function syncLeaderRolesFromRoster(who){
  if(auth.me && !can("perm.assign")) return [];   /* 迭代 65：没有分配权限不自动升角色 / 补权限 */
  var leaders = [];
  (DB.members || []).forEach(function(m){
    leaderNameList(m).forEach(function(n){ if(leaders.indexOf(n) < 0) leaders.push(n); });
  });
  if(!leaders.length) return [];
  var accs = [];
  try{ accs = await sel("fy_accounts") || []; }catch(e){ return []; }
  var done = [];
  for(var i = 0; i < leaders.length; i++){
    var n = leaders[i], a = null;
    for(var j = 0; j < accs.length; j++){
      var x = accs[j];
      if(!x) continue;
      if(String(x.id) === n || String(x.name || "").trim() === n || String(x.bind_key || "").trim() === n){ a = x; break; }
    }
    if(!a || a.role === "leader" || a.role === "admin" || a.active === false) continue;
    try{
      await TB("fy_accounts").update({ role: "leader", bind_key: n }).eq("id", a.id);
      var oldPerms = [];
      try{ oldPerms = (await sel("fy_perms", "account_id", a.id) || []).map(function(r){ return r.perm_key; }); }catch(e){}
      var keys = oldPerms.slice();
      LEAD_DEF_PERMS.forEach(function(k){ if(keys.indexOf(k) < 0) keys.push(k); });
      await savePerms(a.id, keys);
      await audit("account.roleSync", a.id,
        { role: a.role, bind: a.bind_key || null, perms: oldPerms },
        { role: "leader", bind: n, perms: keys, by: who || "名单同步" });
      a.role = "leader"; a.bind_key = n;
      done.push(n);
    }catch(e){ /* 单个失败不影响其他人，账号页会再次提示 */ }
  }
  return done;
}
async function fixLeaderRolesUI(){
  if(!can("perm.assign")) return toast("你的账号没有「分配权限」功能点", "bad");
  var btn = $("acFixRoles");
  if(btn){ btn.disabled = true; btn.textContent = "正在改…"; }
  try{
    var done = await syncLeaderRolesFromRoster((auth.me && auth.me.name) || "管理员");
    if(done.length) toast("已改为队长权限：" + done.join("、"), "ok");
    else toast("没有需要改的队长账号", "");
  }catch(e){ toast("同步失败：" + (e.message || "网络异常"), "bad"); }
  await renderAccounts();
}

/* ---------- 一键给队长建号 ---------- */
async function bulkCreateLeaders(){
  if(!can("perm.assign")) return toast("你的账号没有「分配权限」功能点", "bad");
  var ls = leaderStat();
  var covered = {};
  ACCT.list.forEach(function(a){ if(a.bind_key) covered[a.bind_key] = 1; if(a.role === "leader") covered[a.name] = 1; });
  var todo = ls.order.filter(function(n){ return !covered[n]; });
  if(!todo.length) return toast("队长都已有账号", "ok");
  var ok = window.confirm("给这 " + todo.length + " 位队长建号：\n\n" + todo.join("、") +
    "\n\n初始密码统一 " + DEF_INIT_PWD + "，他们第一次登录后必须自己改。");
  if(!ok) return;
  var done = 0, fails = [];
  for(var i = 0; i < todo.length; i++){
    var n = todo[i];
    try{
      var salt = rndSalt();
      var h = await hashPwd(DEF_INIT_PWD, salt);
      await TB("fy_accounts").upsert([{
        id: n, name: n, role: "leader", salt: salt, hash: h,
        pwd_set: true, must_change: true, active: true, fail_count: 0, bind_key: n
      }], { onConflict: "id" });
      await savePerms(n, LEAD_DEF_PERMS.slice());
      done++;
    }catch(e){ fails.push(n + "：" + (e.message || "失败")); }
  }
  await audit("account.bulk", PERIOD.id, null, { created: done, fails: fails.length });
  if(fails.length) toast("建成 " + done + " 个，" + fails.length + " 个失败", "bad");
  else toast("已建 " + done + " 个队长账号，初始密码 " + DEF_INIT_PWD, "ok");
  await renderAccounts();
}

/* ---------- 一键给生活老师建号 ---------- */
async function bulkCreateTeachers(){
  if(!can("perm.assign")) return toast("你的账号没有「分配权限」功能点", "bad");
  var ts = teacherStat();
  var covered = {};
  ACCT.list.forEach(function(a){
    if(a.bind_key) covered[a.bind_key] = 1;
    if(a.role === "teacher") covered[a.name] = 1;
  });
  var todo = ts.order.filter(function(n){ return !covered[n]; });
  if(!todo.length) return toast("生活老师都已有账号", "ok");
  var ok = window.confirm("给这 " + todo.length + " 位生活老师建号：\n\n" + todo.join("、") +
    "\n\n初始密码统一 " + DEF_INIT_PWD + "，他们第一次登录后必须自己改。\n" +
    "他们登录后只能给自己名下孩子登记报到，还能在手机端「工资」页签看自己的工资（只看自己）。");
  if(!ok) return;
  var done = 0, fails = [];
  for(var i = 0; i < todo.length; i++){
    var n = todo[i];
    try{
      var salt = rndSalt();
      var h = await hashPwd(DEF_INIT_PWD, salt);
      await TB("fy_accounts").upsert([{
        id: n, name: n, role: "teacher", salt: salt, hash: h,
        pwd_set: true, must_change: true, active: true, fail_count: 0, bind_key: n
      }], { onConflict: "id" });
      await savePerms(n, TEACHER_DEF_PERMS.slice());
      done++;
    }catch(e){ fails.push(n + "：" + (e.message || "失败")); }
  }
  await audit("account.bulkTeacher", PERIOD.id, null, { created: done, fails: fails.length });
  if(fails.length) toast("建成 " + done + " 个，" + fails.length + " 个失败", "bad");
  else toast("已建 " + done + " 个生活老师账号，初始密码 " + DEF_INIT_PWD, "ok");
  await renderAccounts();
}

/* ================= 操作日志（后台 + 手机端） ================= */
var AUD_PAGE = 200;
var AUD_FETCH = 1000;
var AUD = { all: [], src: "all", act: "", q: "", show: AUD_PAGE, loaded: false, err: "" };
var AUD_ACT = {
  "login": "登录",
  "ld.check": "记查房",
  "ld.check.edit": "改查房",
  "ld.check.undo": "撤销登记",
  "ld.bulk": "整房一键",
  "ld.issue": "报房间问题",
  "issue.del": "删除房间问题",
  "issue.edit": "修改房间问题",
  "check.edit": "修改异常记录",
  "check.del": "删除异常记录",
  "roster.import": "导入名单",
  "roster.sync": "安全同步分房表",
  "tq.save": "导师查询字段设置",
  "leave.plan": "填写返程方式",
  "leave.plan.clear": "清除返程方式",
  "pickup.save": "填写来程方式",
  "pickup.clear": "清除来程方式",
  "leave.mark": "登记离营",
  "leave.clear": "清空离营状态",
  "leave.admin.clear": "后台清除离营状态",
  "wage.save": "保存工资表",
  "wage.import": "导入工资表",
  "member.edit": "修改营员信息",
  "room.assign": "校准房号",
  "transfer.manage": "登记换房",
  "period.manage": "期管理",
  "period.arrive": "改报到日",
  "period.clear": "清空期业务数据",
  "account.resetall": "全部账号重置初始密码",
  "account.create": "建账号",
  "account.perms": "改权限",
  "account.resetpwd": "重置密码",
  "account.toggle": "启停账号",
  "account.delete": "删账号",
  "account.bulk": "批量建号",
  "account.bulkTeacher": "批量建生活老师",
  "account.roleSync": "同步队长角色",
  "arrive.set": "登记报到",
  "arrive.clear": "清空报到状态",
  "check.clear": "清空记录",
  "export.data": "导出表格",
  "room.move": "调整房间",
  "check.submit": "记查房",
  "transfer.create": "登记换房",
  "status.add": "新增状态",
  "status.edit": "改状态",
  "status.move": "调状态顺序",
  "note.add": "新增提示词",
  "note.edit": "改提示词",
  "note.move": "调提示词顺序",
  "note.del": "删除提示词",
  "rkind.add": "新增房间问题类型",
  "rkind.edit": "改房间问题类型",
  "rkind.move": "调房间问题类型顺序",
  "check.live": "开关查房",
  "switch.set": "开关控制",
  "refresh.set": "刷新时间"
};

function auditLabel(a){ return AUD_ACT[a] || a || "—"; }
function auditSrc(r){
  var a = String(r.action || "");
  if(a.indexOf("ld.") === 0 || a === "arrive.set" || a === "arrive.clear" || a === "leave.clear") return "leader";
  if(a === "login"){
    var av = r.after_val || {};
    return (av.where === "手机端" || av.role === "leader") ? "leader" : "admin";
  }
  return "admin";
}
function auditBrief(r){
  var a = r.after_val || {}, b = r.before_val || {}, act = String(r.action || "");
  if(act === "login") return (a.roleName || "账号") + "登录";
  if(act === "ld.check" || act === "check.submit" || act === "ld.check.edit"){
    var st = a.statusName || (a.status ? stName(a.status) : "");
    var was = (b.status && b.status !== a.status) ? "（原 " + (b.statusName || stName(b.status)) + "）" : "";
    return (a.day ? md(a.day) + " · " : "") + st + (a.note ? " · " + a.note : "") + was;
  }
  if(act === "ld.check.undo"){
    return (b.day ? md(b.day) + " · " : "") + "撤销登记" +
      (b.status ? "（原 " + (b.statusName || stName(b.status)) + (b.note ? " · " + b.note : "") + "）" : "");
  }
  if(act === "check.live") return a.check_live ? "开启查房（各端开始自动刷新）" : "结束查房（各端停止自动刷新）";
  if(act === "switch.set") return (a.name || a.key || "开关") + " → " + (a.text || (a.on ? "开启" : "完毕"));
  if(act === "refresh.set") return (a.name || a.key || "端") + "刷新时间 " + (b.seconds != null ? b.seconds + " → " : "") + (a.seconds != null ? a.seconds + " 秒" : "");
  if(act === "ld.bulk") return (a.day ? md(a.day) + " · " : "") + "整房 " + (a.count || 0) + " 人记为无状况";
  if(act === "ld.issue") return (a.day ? md(a.day) + " · " : "") + (a.kindName || a.kind || "") + (a.note ? "：" + a.note : "");
  if(act === "issue.del") return (b.room ? b.room + " 房 · " : "") + (b.day ? md(b.day) + " · " : "") +
    (b.kindName || b.kind || "") + (b.note ? "：" + b.note : "") + "（误报删除）";
  if(act === "issue.edit"){
    var ich = [];
    if(String(b.room || "") !== String(a.room || "")) ich.push("房号 " + b.room + " → " + a.room);
    if(String(b.kind || "") !== String(a.kind || "")) ich.push("类型 " + (b.kindName || b.kind || "") + " → " + (a.kindName || a.kind || ""));
    if(String(b.note || "") !== String(a.note || "")) ich.push("说明改为：" + (a.note || "（空）"));
    return (b.day ? md(b.day) + " · " : "") + (a.room || b.room || "") + " 房 · " + (ich.length ? ich.join("；") : "无改动");
  }
  if(act === "check.edit"){
    var was = b.statusName || (b.status ? stName(b.status) : "");
    var now = a.statusName || (a.status ? stName(a.status) : "");
    var cch = [];
    if(was !== now) cch.push(was + " → " + now);
    if(String(b.note || "") !== String(a.note || "")) cch.push("备注改为：" + (a.note || "（空）"));
    return (b.day ? md(b.day) + " · " : "") + (b.member_name ? b.member_name + " · " : "") + (cch.length ? cch.join("；") : "无改动");
  }
  if(act === "check.del") return (b.day ? md(b.day) + " · " : "") + (b.room ? b.room + " 房 · " : "") +
    (b.member_name || "") + " · " + (b.statusName || b.status || "") + (b.note ? "：" + b.note : "") + "（删除记录）";
  if(act === "roster.import") return "导入 " + (a.members || 0) + " 人 / " + (a.rooms || 0) + " 间房";
  if(act === "roster.sync") return "安全同步分房表：匹配 " + (a.matched || 0) + " 人，更新 " + (a.updated || 0) + " 条，未删记录";
  if(act === "tq.save") return "生活老师可见字段 " + ((a.fields || []).length) + " 项";
  if(act === "leave.plan") return "离开时间 " + (a.plan_time || "—") + " · " + (a.plan_modeName || a.plan_mode || "") +
    (a.plan_other ? "：" + a.plan_other : "");
  if(act === "pickup.save") return "来程方式 " + (a.plan_modeName || a.plan_mode || "") +
    (a.plan_time ? " · " + a.plan_time : "") + (a.plan_other ? "：" + a.plan_other : "");
  if(act === "pickup.clear") return "清除来程方式" + (b.plan_modeName
    ? "（原 " + b.plan_modeName + (b.plan_time ? " · " + b.plan_time : "") + (b.plan_other ? "：" + b.plan_other : "") + "）" : "");
  if(act === "leave.plan.clear") return "清除返程方式" + (b.plan_modeName
    ? "（原 " + b.plan_modeName + (b.plan_time ? " · " + b.plan_time : "") + (b.plan_other ? "：" + b.plan_other : "") + "）" : "");
  if(act === "leave.mark") return "记为已离营" + (a.by ? " · 登记人 " + a.by : "");
  if(act === "leave.clear" || act === "leave.admin.clear"){
    var wasLeft = b.left_at ? "（原离营时间 " + (typeof lvMDHM === "function" ? lvMDHM(b.left_at) : b.left_at) +
      (b.by ? " · 登记人 " + b.by : "") + "）" : "";
    return (act === "leave.admin.clear" ? "后台清除离营状态" : "清空离营状态") + "，回到未离营" + wasLeft;
  }
  if(act === "member.edit"){
    var mch = a.changed || [];
    return (b.name && a.name && b.name !== a.name ? "「" + b.name + "」→「" + a.name + "」 · " : "") +
      (mch.length ? "改了 " + mch.join("、") : "无改动") + (a.room_moved ? "（房号有变动）" : "");
  }
  if(act === "wage.save") return "保存工资表" + (a.month ? " " + a.month : "") + "（" + (a.people || 0) + " 人 × " + (a.days || 0) + " 天 / " + (a.rows || 0) + " 格）";
  if(act === "wage.import") return "导入工资表" + (a.month ? " " + a.month : "") + "（" + (a.people || 0) + " 人" +
    (a.added ? "，新增 " + a.added + " 人" : "") + (a.days ? "，" + a.days + " 天" : "") +
    (a.accounts ? "，自动建账号 " + a.accounts + " 个" : "") + (a.file ? "，" + a.file : "") + "）";
  if(act === "transfer.manage" || act === "transfer.create")
    return (b.room || "—") + " → " + (a.room || "—") + " · 老师 " + (b.teacher || "—") + " → " + (a.teacher || "—") +
      " · 队长 " + (a.leaders || "—") + (a.eff ? " · " + md(a.eff) + " 起" : "");
  if(act === "room.assign") return (a.sync || "校准名单房号") + (a.fixed != null ? " · " + a.fixed + " 人" : "");
  if(act === "period.clear"){
    return "清空 " + (r.target || "") + " 的名单 / 房间 / 来程 / 报到 / 返程 / 离营 / 查房 / 换房 / 工资数据（保留账号、权限、期配置与老师档案）";
  }
  if(act === "account.resetall") return "全部 " + ((a && a.count) || "") + " 个账号密码重置为初始密码（下次登录必须改密）";
  if(act === "period.manage"){
    if(a.status === "archived") return "存档期 " + (r.target || "");
    if(a.status === "active" && a.start) return "新建 " + (r.target || "") + " · " + a.start + "~" + a.end + "，设为进行中";
    return "把 " + (r.target || "") + " 设为进行中";
  }
  if(act === "account.create")
    return "建" + (a.role === "leader" ? "队长号" : (a.role === "staff" ? "工作人员号" : "账号")) + (a.bind ? " · 绑 " + a.bind : "") +
      (a.from === "wage.import" ? "（导入工资表自动建，仅我的工资）" : "");
  if(act === "account.perms") return "权限 " + ((a.perms || []).length) + " 项" + (a.bind ? " · 绑 " + a.bind : "");
  if(act === "account.resetpwd") return "重置为初始密码，下次登录要改";
  if(act === "account.toggle") return a.active ? "启用账号" : "停用账号";
  if(act === "account.delete") return "删除账号" + ((b && b.name) ? "（" + b.name + "）" : "");
  if(act === "account.bulk") return "批量建 " + (a.created || 0) + " 个账号";
  if(act === "account.bulkTeacher") return "批量建 " + (a.created || 0) + " 个生活老师账号（报到）";
  if(act === "arrive.set"){
    var arrSt = (a.status === "arrived")
      ? (String(a.police || "") === "1" ? "已到达并录公安网" : "已到达未录公安网")
      : (a.eta ? "未到达 · 预计 " + a.eta : "未到达（没填预计）");
    return arrSt + (a.note ? " · " + a.note : "");
  }
  if(act === "arrive.clear") return "清空报到状态" + (b.stateName ? "（原 " + b.stateName + "）" : "");
  if(act === "check.clear") return "清空 " + (a.day ? md(a.day) + " " : "") + "的查房记录" +
    (a.count ? "（" + a.count + " 条）" : "");
  if(act.indexOf("status.") === 0 || act.indexOf("note.") === 0 || act.indexOf("rkind.") === 0) return r.target || "—";
  var s = "";
  try{ s = JSON.stringify(a); }catch(e){ s = ""; }
  if(s === "{}") try{ s = JSON.stringify(b); }catch(e){ s = ""; }
  return s === "{}" ? "—" : s;
}
function auditToday(){
  var d = new Date(), m = d.getMonth() + 1, dd = d.getDate();
  return d.getFullYear() + "-" + (m < 10 ? "0" + m : m) + "-" + (dd < 10 ? "0" + dd : dd);
}
function auditFiltered(){
  var q = String(AUD.q || "").trim().toLowerCase(), words = q ? q.split(/\s+/) : [];
  return AUD.all.filter(function(r){
    if(AUD.src !== "all" && auditSrc(r) !== AUD.src) return false;
    if(AUD.act && r.action !== AUD.act) return false;
    if(!words.length) return true;
    var s = [r.account_name, r.target, auditLabel(r.action), auditBrief(r), r.action].join(" ").toLowerCase();
    for(var i = 0; i < words.length; i++) if(s.indexOf(words[i]) < 0) return false;
    return true;
  });
}

function viewAudit(){
  if(!can("audit.view")) return '<div class="empty"><b>没有日志权限</b>找管理员开「操作日志」这一项</div>';
  AUD.loaded = false; AUD.show = AUD_PAGE;
  setTimeout(auditBoot, 0);
  return '<div class="hd"><div><h2>操作日志</h2><p>后台和手机端谁在什么时候做了什么，只增不删</p></div></div>' +
    '<div class="card"><div class="empty"><b>正在读取日志</b>稍等一下</div></div>';
}

async function auditBoot(){
  var box = $("aMain");
  if(!box) return;
  try{
    /* 日志会越积越多，只取最近 1000 条；筛选都在这一批里做 */
    var q = TB("fy_audit").select("*");
    if(q && typeof q.order === "function") q = q.order("at_time", { ascending: false });
    if(q && typeof q.limit === "function") q = q.limit(AUD_FETCH);
    var rows = rowsOf(await q);
    /* 迭代 46：新日志是 UTC ISO，老日志带 +08:00，按真实时间排（解析不了的排最后） */
    rows.sort(function(a, b){
      var ta = new Date(a.at_time || 0).getTime(), tb = new Date(b.at_time || 0).getTime();
      ta = isNaN(ta) ? 0 : ta; tb = isNaN(tb) ? 0 : tb;
      return tb - ta;
    });
    AUD.all = rows; AUD.err = ""; AUD.loaded = true;
  }catch(e){
    AUD.all = []; AUD.err = e.message || "网络异常"; AUD.loaded = true;
  }
  paintAudit();
}

function paintAudit(){
  var box = $("aMain");
  if(!box) return;
  var all = AUD.all;
  var list = auditFiltered();
  var today = auditToday();
  var nLead = all.filter(function(r){ return auditSrc(r) === "leader"; }).length;
  var nAdmin = all.length - nLead;
  /* 迭代 46：at_time 现在由客户端写 ISO（UTC）；统计「今日动作」要按本地日期换算，不能直接切字符串 */
  var nToday = all.filter(function(r){
    var s = String(r.at_time || ""), d = new Date(s);
    if(!isNaN(d.getTime())) s = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
    return s.slice(0, 10) === today;
  }).length;
  var people = {};
  all.forEach(function(r){ if(r.account_name) people[r.account_name] = 1; });

  var acts = {};
  all.forEach(function(r){ if(r.action) acts[r.action] = 1; });
  var actKeys = Object.keys(acts).sort(function(a, b){ return (AUD_ACT[a] || a).localeCompare(AUD_ACT[b] || b, "zh-Hans-CN"); });

  var head = '<div class="hd"><div><h2>操作日志</h2><p>后台和手机端谁在什么时候做了什么，只增不删</p></div>' +
    '<span class="tag">共 ' + all.length + " 条" + (all.length >= AUD_FETCH ? "（只取最近 " + AUD_FETCH + " 条）" : "") + "</span></div>";

  var kpi = '<div class="grid g4" style="margin:0 0 14px">' +
    '<div class="kpi"><span>今日动作</span><b>' + nToday + '</b><em>' + today.slice(5) + "</em></div>" +
    '<div class="kpi"><span>手机端（队长 / 生活老师）</span><b>' + nLead + '</b><em>记查房 / 报房间问题 / 登记报到</em></div>' +
    '<div class="kpi"><span>后台</span><b>' + nAdmin + "</b><em>名单 / 分房 / 换房 / 账号</em></div>" +
    '<div class="kpi"><span>涉及账号</span><b>' + Object.keys(people).length + "</b><em>去重后的人头</em></div>" +
    "</div>";

  if(AUD.err){
    box.innerHTML = head + '<div class="note bad">日志读不出来：' + esc(AUD.err) + "</div>";
    return;
  }
  if(!all.length){
    box.innerHTML = head + '<div class="card"><h3>还没有日志</h3><p class="sub">登录、记查房、报房间问题、改名单都会记在这里。</p></div>';
    return;
  }

  var CH = [["all", "全部"], ["leader", "手机端"], ["admin", "后台"]];
  var chips = CH.map(function(x){
    return '<button data-src="' + x[0] + '"' + (AUD.src === x[0] ? ' class="on"' : "") + ">" + x[1] +
      (x[0] === "leader" ? " " + nLead : (x[0] === "admin" ? " " + nAdmin : " " + all.length)) + "</button>";
  }).join("");
  var opts = '<option value="">全部动作</option>' + actKeys.map(function(k){
    return '<option value="' + esc(k) + '"' + (AUD.act === k ? " selected" : "") + ">" + esc(auditLabel(k)) + "</option>";
  }).join("");

  var html = head + kpi +
    '<div class="card">' +
      '<div class="audbar">' +
        '<div class="chips" id="audSrc">' + chips + "</div>" +
        '<select id="audAct" class="audsel">' + opts + "</select>" +
        '<input id="audQ" class="audq" placeholder="搜人 / 孩子 / 房号 / 内容" value="' + esc(AUD.q) + '">' +
      "</div>" +
      '<div id="audTable"></div>' +
    "</div>";
  box.innerHTML = html;
  wireAuditBar();
  paintAuditTable();
}

function paintAuditTable(){
  var box = $("audTable"), cnt = $("audCnt");
  if(!box) return;
  var list = auditFiltered();
  if(!list.length){
    box.innerHTML = '<div class="empty" style="padding:26px 10px"><b>没有符合的日志</b>换个筛选或清空搜索试试</div>';
    if(cnt) cnt.textContent = "0 条";
    return;
  }
  var shown = list.slice(0, AUD.show);
  var rows = shown.map(function(r){
    var lead = auditSrc(r) === "leader";
    var who = r.account_name || r.account_id || "系统";
    var raw = "";
    try{ raw = "前：" + JSON.stringify(r.before_val || {}) + "\n后：" + JSON.stringify(r.after_val || {}); }catch(e){}
    return "<tr" + (lead ? ' class="ldrow"' : "") + ">" +
      "<td>" + esc(fmtTime(r.at_time)) + "</td>" +
      '<td><span class="tag ' + (lead ? "b" : "") + '">' + (lead ? "手机端" : "后台") + "</span></td>" +
      "<td>" + esc(who) + "</td>" +
      "<td>" + esc(auditLabel(r.action)) + "</td>" +
      "<td>" + esc(r.target || "—") + "</td>" +
      '<td class="wrap" style="color:var(--sub);font-size:12.5px" title="' + esc(raw) + '">' + esc(auditBrief(r)) + "</td></tr>";
  }).join("");
  var more = list.length > shown.length
    ? '<div class="bar" style="justify-content:center;margin-top:12px">' +
        '<button class="btn sm" id="audMore">再看 ' + Math.min(AUD_PAGE, list.length - shown.length) + " 条</button>" +
        '<span class="excnt">已显示 ' + shown.length + " / " + list.length + "</span></div>"
    : '<p class="hint" style="margin-top:10px">已显示全部 ' + list.length + " 条</p>";
  box.innerHTML = '<div class="tblwrap"><table><thead><tr><th>时间</th><th>来源</th><th>谁</th><th>动作</th><th>对象</th><th>内容</th></tr></thead><tbody>' +
    rows + "</tbody></table></div>" + more;
  if($("audMore")) $("audMore").onclick = function(){ AUD.show += AUD_PAGE; paintAuditTable(); };
}

function wireAuditBar(){
  var src = $("audSrc"), sel = $("audAct"), q = $("audQ");
  if(src){
    src.onclick = function(e){
      var t = e.target;
      while(t && t !== src && !(t.getAttribute && t.getAttribute("data-src"))) t = t.parentNode;
      if(!t || t === src) return;
      AUD.src = t.getAttribute("data-src");
      AUD.show = AUD_PAGE;
      Array.prototype.forEach.call(src.querySelectorAll("button"), function(b){
        b.classList.toggle("on", b.getAttribute("data-src") === AUD.src);
      });
      paintAuditTable();
    };
  }
  if(sel){
    sel.onchange = function(){ AUD.act = sel.value; AUD.show = AUD_PAGE; paintAuditTable(); };
  }
  if(q){
    q.oninput = function(){ AUD.q = q.value; AUD.show = AUD_PAGE; paintAuditTable(); };
  }
}
