/* ============================================================
   查房系统 · 换房
   一次换房动四张表：fy_stays 关旧开新、fy_members 同步房号、
   fy_transfers 写流水（带原/新房间的老师与队长快照）、fy_audit 留痕
   ============================================================ */

var TR = { kid: "", toRoom: "", date: "", reason: "", toLeader: "", q: "", newHouse: "", newNo: "", newTeacher: "" };
var NEW_ROOM = "__new__";

/* ---------- 日期小工具 ---------- */
function dayAdd(s, n){
  var d = new Date(String(s).slice(0, 10) + "T00:00:00");
  d.setDate(d.getDate() + n);
  var m = d.getMonth() + 1, dd = d.getDate();
  return d.getFullYear() + "-" + (m < 10 ? "0" + m : m) + "-" + (dd < 10 ? "0" + dd : dd);
}
function dOnly(v){ return v ? String(v).slice(0, 10) : ""; }
function md(s){ return dOnly(s).slice(5).replace("-", "/"); }
function inPeriod(d){ return d >= PERIOD.start && d <= PERIOD.end; }

/* ---------- 房间与人员 ---------- */
function memberById(id){
  for(var i = 0; i < DB.members.length; i++){ if(DB.members[i].id === id) return DB.members[i]; }
  return null;
}
/* 迭代 53：房间一律按「楼阁|房号」键取（同房号不同楼阁是两间房） */
function roomMeta(key){
  var k = String(key == null ? "" : key);
  if(!k) return null;
  return roomByKey(k);
}
function roomOrder(){
  return DB.rooms.map(function(r){ return roomKey(r.house, r.room_no); });
}
function kidsInRoom(key){
  var k = String(key == null ? "" : key);
  if(k === NOSTAY || k === "未分房" || k.indexOf("|") >= 0) return DB.members.filter(function(m){ return roomKeyOf(m) === k; });
  return DB.members.filter(function(m){ return String(m.room_no || "") === k; });
}
function leaderSetOf(keyOrNo, extra){
  var s = leadersOfRoom(keyOrNo).slice();
  if(extra && extra.leader_name && s.indexOf(extra.leader_name) < 0) s.push(extra.leader_name);
  return s;
}
function joinLeaders(a){ return a.length ? a.join(" / ") : "—"; }

/* 新房间的队长：按房里现在住的孩子取多数；空房就看同楼层，再没有就留空等手选 */
function roomLeaderInfo(key, exceptId){
  var cnt = {}, best = "", bestN = 0;
  kidsInRoom(key).forEach(function(k){
    if(exceptId && k.id === exceptId) return;
    var n = String(k.leader_name || "").trim();
    if(!n) return;
    cnt[n] = (cnt[n] || 0) + 1;
    if(cnt[n] > bestN){ best = n; bestN = cnt[n]; }
  });
  return { name: best, list: Object.keys(cnt).sort(function(a, b){ return cnt[b] - cnt[a]; }) };
}
function guessLeaderOf(key, exceptId){
  var hit = roomLeaderInfo(key, exceptId);
  if(hit.name) return hit.name;
  var r = roomMeta(key), cnt = {}, best = "", bestN = 0;
  if(r){
    var rh = houseNorm(r.house);
    DB.rooms.forEach(function(x){
      if(houseNorm(x.house) !== rh) return;
      if((x.floor || 0) !== (r.floor || 0)) return;
      roomLeaderInfo(roomKey(x.house, x.room_no), exceptId).list.forEach(function(n){ cnt[n] = (cnt[n] || 0) + 1; });
    });
    Object.keys(cnt).forEach(function(n){ if(cnt[n] > bestN){ best = n; bestN = cnt[n]; } });
  }
  return best;
}
function allTeacherNames(){
  var out = [];
  DB.members.forEach(function(m){
    var n = String(m.teacher_name || "").trim();
    if(n && out.indexOf(n) < 0) out.push(n);
  });
  DB.rooms.forEach(function(r){
    var n = String(r.teacher_name || "").trim();
    if(n && out.indexOf(n) < 0) out.push(n);
  });
  out.sort(function(a, b){ return a.localeCompare(b, "zh-Hans-CN"); });
  return out;
}
function allLeaderNames(){
  var out = [];
  DB.members.forEach(function(m){
    var n = String(m.leader_name || "").trim();
    if(n && out.indexOf(n) < 0) out.push(n);
  });
  out.sort(function(a, b){ return a.localeCompare(b, "zh-Hans-CN"); });
  return out;
}
/* 自动推的队长：普通房按房间推；临时新房没有历史数据，默认沿用孩子原来的队长 */
function autoLeaderOf(no, mid){
  if(no === NEW_ROOM){
    var m = memberById(mid), n = m ? String(m.leader_name || "").trim() : "";
    return (n && allLeaderNames().indexOf(n) >= 0) ? n : "";
  }
  return guessLeaderOf(no, mid);
}
/* 这个人换到新房后应该归谁：手选优先，其次自动推 */
function targetLeaderOf(no, mid){
  if(TR.toRoom === String(no) && TR.toLeader) return TR.toLeader;
  return autoLeaderOf(no, mid);
}

/* 某人某晚住哪：按住宿区间解析，历史那几晚能还原 */
function stayOn(memberId, day){
  var d = dOnly(day), hit = null;
  DB.stays.forEach(function(s){
    if(s.member_id !== memberId) return;
    var f = dOnly(s.from_date), t = s.to_date ? dOnly(s.to_date) : "";
    if(f <= d && (!t || t >= d)){
      if(!hit || f > dOnly(hit.from_date)) hit = s;
    }
  });
  return hit;
}
function openStay(memberId){
  for(var i = 0; i < DB.stays.length; i++){
    var s = DB.stays[i];
    if(s.member_id === memberId && !s.to_date) return s;
  }
  return null;
}
function roomNoOfStay(st){
  if(!st) return "";
  var r = null;
  for(var i = 0; i < DB.rooms.length; i++){ if(DB.rooms[i].id === st.room_id) r = DB.rooms[i]; }
  return r ? roomKey(r.house, r.room_no) : "";
}

/* 生效日到了的换房：打开后台时把名单房号、老师、队长一起切过去。队长不开这个口子 */
async function syncSnapshot(){
  if(!DB.ready || auth.role === "leader" || PERIOD.ro) return 0;
  var t = todayInPeriod(), fix = [];
  DB.members.forEach(function(m){
    var st = stayOn(m.id, t);
    if(!st) return;
    var k = roomNoOfStay(st);
    if(k && roomKeyOf(m) !== k) fix.push({ m: m, key: k });
  });
  if(!fix.length) return 0;
  var n = 0;
  for(var i = 0; i < fix.length; i++){
    var x = fix[i], r = roomMeta(x.key);
    if(!r) continue;
    var lg = guessLeaderOf(x.key, x.m.id) || x.m.leader_name || null;
    await TB("fy_members").update({
      room_id: r.id, room_no: String(r.room_no), house: r.house || x.m.house || "",
      teacher_name: r.teacher_name || null, leader_name: lg
    }).eq("id", x.m.id);
    x.m.room_id = r.id; x.m.room_no = String(r.room_no);
    x.m.house = r.house || x.m.house || ""; x.m.teacher_name = r.teacher_name || null;
    x.m.leader_name = lg;
    n++;
  }
  if(n){ try{ await audit("room.assign", PERIOD.id, { sync: "等待生效的换房" }, { fixed: n }); }catch(e){} }
  return n;
}

/* 数据校准：住宿记录是准，名单房号是快照。不一致时就地修好 */
async function recalcRooms(){
  var fixed = 0, list = [];
  for(var i = 0; i < DB.members.length; i++){
    var m = DB.members[i];
    var st = stayOn(m.id, todayInPeriod());
    if(!st) continue;
    var k = roomNoOfStay(st);
    if(k && roomKeyOf(m) !== k) list.push({ m: m, key: k });
  }
  if(!list.length){ toast("名单房号和住宿记录一致", "ok"); return; }
  if(!window.confirm("有 " + list.length + " 人的房号和住宿记录对不上，按住宿记录改正？\n\n" +
      list.slice(0, 6).map(function(x){ return x.m.name + "：" + roomKeyLabel(roomKeyOf(x.m)) + " → " + roomKeyLabel(x.key); }).join("\n") +
      (list.length > 6 ? "\n…" : ""))) return;
  for(var j = 0; j < list.length; j++){
    var x = list[j], r = roomMeta(x.key);
    if(!r) continue;
    var lg2 = guessLeaderOf(x.key, x.m.id) || x.m.leader_name || null;
    await TB("fy_members").update({
      room_id: r.id, room_no: String(r.room_no), house: r.house || x.m.house || "",
      teacher_name: r.teacher_name || null, leader_name: lg2
    }).eq("id", x.m.id);
    fixed++;
  }
  await audit("room.assign", PERIOD.id, { sync: "按住宿记录" }, { fixed: fixed });
  await loadData();
  renderTab();
  toast("已校准 " + fixed + " 人的房号", "ok");
}
function todayInPeriod(){
  var t = todayStr();
  if(t < PERIOD.start) return PERIOD.start;
  if(t > PERIOD.end) return PERIOD.end;
  return t;
}

/* ---------- 页面 ---------- */
function viewTransfer(){
  if(!DB.ready) return '<div class="empty"><b>正在读取</b>稍等一下</div>';
  if(!can("transfer.manage")) return '<div class="empty"><b>没有换房权限</b>找管理员开「登记换房」这一项</div>';
  if(!DB.members.length){
    return '<div class="hd"><div><h2>登记换房</h2><p>还没有名单</p></div></div>' +
      '<div class="card"><h3>先导入名单</h3><button class="btn primary" style="width:auto;margin:0" onclick="goTab(\'import\')">去导入</button></div>';
  }
  if(!TR.date) TR.date = todayInPeriod();
  if(TR.kid && !memberById(TR.kid)){ TR.kid = ""; TR.toLeader = ""; }
  if(!TR.toRoom) TR.toLeader = "";
  var kids = DB.members.slice().sort(function(a, b){
    var rc = roomNoCmp(a.room_no || "未分房", b.room_no || "未分房");
    if(rc) return rc;
    return (a.seq || 0) - (b.seq || 0);
  });

  var curKid = TR.kid ? memberById(TR.kid) : null;
  var qVal = (TR.q !== "" && TR.q != null) ? TR.q : trKidLabel(curKid);

  /* 楼阁下拉 */
  var byHouse = {}, hOrder = [];
  DB.rooms.forEach(function(r){
    var h = r.house || "未标楼阁";
    if(!byHouse[h]){ byHouse[h] = []; hOrder.push(h); }
    byHouse[h].push(r);
  });
  hOrder.sort(function(a, b){ return (byHouse[a][0].floor || 0) - (byHouse[b][0].floor || 0); });
  var roomOpt = '<option value=""' + (!TR.toRoom ? " selected" : "") + '>换到哪一间</option>' +
    '<option value="' + NEW_ROOM + '"' + (TR.toRoom === NEW_ROOM ? " selected" : "") + '>＋ 新开临时房（不在原名单，隔离用）</option>';
  hOrder.forEach(function(h){
    roomOpt += '<optgroup label="' + esc(h) + " · " + esc(byHouse[h][0].floor || "") + 'F">';
    byHouse[h].forEach(function(r){
      var rk = roomKey(r.house, r.room_no);
      var n = kidsInRoom(rk).length;
      roomOpt += '<option value="' + esc(rk) + '"' + (TR.toRoom === rk ? " selected" : "") + ">" +
        esc(r.room_no) + " · 现 " + n + " 人" + (r.teacher_name ? " · " + esc(r.teacher_name) : "") + (r.temp ? " · 临时房" : "") + "</option>";
    });
    roomOpt += "</optgroup>";
  });

  var days = dayList(PERIOD.start, PERIOD.end);
  var dateOpt = days.map(function(d){
    return '<option value="' + d + '"' + (TR.date === d ? " selected" : "") + ">" + md(d) + "</option>";
  }).join("");

  var html = '<div class="hd"><div><h2>登记换房</h2><p>' + esc(PERIOD.label) +
    " · 选好人和新房间，当晚就按新房查，老师和队长跟着新房间走；之前几晚的记录仍算在这个孩子身上。</p></div></div>" +
    '<div class="grid g2">' +

    '<div class="card"><h3>1 · 谁换房</h3>' +
      '<label class="f"><span>孩子（' + DB.members.length + " 人，输姓名 / 房号 / 编号 / 队长就能搜）</span>" +
        '<div class="pick" id="trPick">' +
          '<input id="trQ" class="pickq" autocomplete="off" spellcheck="false" value="' + esc(qVal) +
            '" placeholder="比如：佳佳、102、26-2-010，边打边筛">' +
          '<div class="picklist" id="trPickList"></div>' +
        "</div>" +
      "</label>" +
      '<div id="trWho"></div>' +
    "</div>" +

    '<div class="card"><h3>2 · 换到哪</h3>' +
      '<label class="f"><span>新房间</span><select id="trRoom">' + roomOpt + "</select></label>" +
      '<div id="trNewMeta"></div>' +
      '<div class="grid g2" style="gap:8px;margin-top:8px">' +
        '<label class="f"><span>从哪天起生效</span><select id="trDate">' + dateOpt + "</select></label>" +
        '<label class="f"><span>原因（可不填）</span><input id="trReason" maxlength="40" placeholder="打呼、闹矛盾、合住…"></label>' +
      "</div>" +
      '<div id="trPrev"></div>' +
      '<button class="btn primary" id="trGo" style="margin-top:10px">确认换房</button>' +
      '<p class="hint">换房当天生效：房号、生活老师、队长一起换成新房间的，孩子之前每一晚的查房记录不动，仍跟着他。</p>' +
    "</div>" +

    "</div>" +
    '<div id="trHist" style="margin-top:16px">' + transferListHtml() + "</div>";
  return html;
}

/* 新房间的老师（只读）+ 队长（可改）：队长跟着房间带过去 */
function trLeaderSelectHtml(){
  var names = allLeaderNames(), pick = targetLeaderOf(TR.toRoom, TR.kid) || "";
  var opt = '<option value=""' + (pick ? "" : " selected") + ">（这间房暂时没有队长）</option>";
  names.forEach(function(n){
    opt += '<option value="' + esc(n) + '"' + (n === pick ? " selected" : "") + ">" + esc(n) + "</option>";
  });
  return names.length ? '<select id="trLeader">' + opt + "</select>" : '<div class="trro off">名单里还没有队长</div>';
}
function trNewMetaHtml(){
  if(TR.toRoom === NEW_ROOM){
    var houses = [], teachers = allTeacherNames();
    DB.rooms.forEach(function(x){
      var h = String(x.house || "").trim();
      if(h && houses.indexOf(h) < 0) houses.push(h);
    });
    var pick = targetLeaderOf(NEW_ROOM, TR.kid) || "";
    var tip = pick ? "" : '<div class="note bad" style="margin-top:8px">新房间还没有队长，请在上面的「新房间队长」里选一位，不然今晚没人查他。</div>';
    return '<div class="trbox">' +
      '<div><span>楼阁（可手填）</span><input id="trNHouse" list="trHouseList" autocomplete="off" value="' + esc(TR.newHouse) + '" placeholder="如 金龙"></div>' +
      '<div><span>房号（3–4 位数字）</span><input id="trNNo" inputmode="numeric" maxlength="4" autocomplete="off" value="' + esc(TR.newNo) + '" placeholder="如 512"></div>' +
      '<div><span>生活老师（可填新老师）</span><input id="trNTeacher" list="trTeacherList" autocomplete="off" value="' + esc(TR.newTeacher) + '" placeholder="姓名"></div>' +
      "<div><span>新房间队长（可改）</span>" + trLeaderSelectHtml() + "</div>" +
      "</div>" +
      '<datalist id="trHouseList">' + houses.map(function(h){ return '<option value="' + esc(h) + '">'; }).join("") + "</datalist>" +
      '<datalist id="trTeacherList">' + teachers.map(function(t){ return '<option value="' + esc(t) + '">'; }).join("") + "</datalist>" +
      '<p class="hint" style="margin-top:8px">临时房会加进「房间与分房」并标「临时」；新老师不在原名单也能填，换房后到「账号与权限 → 一键给生活老师建号」给她建号，她手机登录只看到这间房的孩子。</p>' +
      tip;
  }
  var r = TR.toRoom ? roomMeta(TR.toRoom) : null;
  if(!r) return '<p class="hint" style="margin-top:10px">选好新房间，这里会显示它的生活老师和队长。</p>';
  var pick2 = targetLeaderOf(TR.toRoom, TR.kid) || "";
  var tip2 = pick2 ? "" : '<div class="note bad" style="margin-top:8px">这间房现在没有孩子，也没有可推的队长，换过去之前请手动选一位，不然今晚没人查他。</div>';
  return '<div class="trbox">' +
    "<div><span>新房间生活老师</span><div class=\"trro" + (r.teacher_name ? "" : " off") + '">' + esc(r.teacher_name || "未指定") + "</div></div>" +
    "<div><span>新房间队长（可改）</span>" + trLeaderSelectHtml() + "</div>" +
    "</div>" + tip2;
}

/* ---------- 孩子搜索选择器 ---------- */
var PICK_MAX = 40;
function trKidLabel(m){ return m ? (m.name + " · " + roomKeyLabel(roomKeyOf(m))) : ""; }
function trKidPool(){
  var q = String(TR.q || "").trim().toLowerCase();
  var words = q ? q.split(/\s+/) : [];
  var list = DB.members.slice().sort(function(a, b){
    var rc = roomNoCmp(a.room_no || "未分房", b.room_no || "未分房");
    if(rc) return rc;
    return (a.seq || 0) - (b.seq || 0);
  });
  if(!words.length) return list;
  return list.filter(function(m){
    var s = [m.name, m.code, m.room_no, m.leader_name, m.teacher_name, m.id].join(" ").toLowerCase();
    for(var i = 0; i < words.length; i++) if(s.indexOf(words[i]) < 0) return false;
    return true;
  });
}
function trPickHtml(){
  var all = trKidPool();
  if(!all.length) return '<div class="pkempty">没有匹配的孩子。可以搜姓名、房号、识别码或队长名。</div>';
  var shown = all.slice(0, PICK_MAX);
  var head = all.length > PICK_MAX
    ? '<div class="pkmore top">共 ' + all.length + " 人 · 列前 " + PICK_MAX + " 个，多输几个字更准</div>"
    : "";
  var html = head + shown.map(function(m){
    var cur = TR.kid === m.id ? " on" : "";
    return '<button type="button" class="pkrow' + cur + '" data-kid="' + esc(m.id) + '">' +
      "<b>" + esc(m.name) + "</b>" +
      '<span>' + esc(roomKeyLabel(roomKeyOf(m))) + (m.code ? " · " + esc(m.code) : "") + "</span>" +
      "<em>" + esc(m.leader_name || "无队长") + "</em></button>";
  }).join("");
  return html;
}
function trPickShow(on){
  var box = $("trPickList");
  if(!box) return;
  if(on){ box.innerHTML = trPickHtml(); box.classList.add("open"); }
  else box.classList.remove("open");
}
function trPickKid(id){
  var m = memberById(id);
  if(!m) return;
  TR.kid = id; TR.q = ""; TR.toRoom = ""; TR.toLeader = ""; TR.newHouse = ""; TR.newNo = ""; TR.newTeacher = "";
  var q = $("trQ");
  if(q) q.value = trKidLabel(m);
  trPickShow(false);
  if($("trWho")) $("trWho").innerHTML = trWhoHtml();
  if($("trRoom")) $("trRoom").value = "";
  if($("trNewMeta")) $("trNewMeta").innerHTML = trNewMetaHtml();
  if($("trPrev")) $("trPrev").innerHTML = trPrevHtml();
}
function wireKidPick(){
  var q = $("trQ"), box = $("trPickList");
  if(!q || !box) return;
  q.oninput = function(){ TR.q = q.value; trPickShow(true); };
  q.onfocus = function(){
    var m = TR.kid ? memberById(TR.kid) : null;
    if(m && q.value === trKidLabel(m) && q.select) q.select();
    trPickShow(true);
  };
  q.onblur = function(){ setTimeout(function(){ trPickShow(false); }, 170); };
  q.onkeydown = function(e){
    var open = box.classList && box.classList.contains("open");
    if(!open) return;
    if(e.key === "Escape"){ trPickShow(false); return; }
    var rows = box.querySelectorAll ? box.querySelectorAll(".pkrow") : [];
    if(!rows || !rows.length) return;
    var cur = -1;
    for(var i = 0; i < rows.length; i++){ if(rows[i].classList && rows[i].classList.contains("on")) cur = i; }
    if(e.key === "ArrowDown" || e.key === "ArrowUp"){
      e.preventDefault();
      var nxt = e.key === "ArrowDown" ? (cur + 1) : (cur <= 0 ? 0 : cur - 1);
      if(nxt > rows.length - 1) nxt = rows.length - 1;
      for(var j = 0; j < rows.length; j++){ if(rows[j].classList) rows[j].classList.remove("on"); }
      if(rows[nxt] && rows[nxt].classList) rows[nxt].classList.add("on");
      if(rows[nxt] && rows[nxt].scrollIntoView) rows[nxt].scrollIntoView({ block: "nearest" });
    }else if(e.key === "Enter"){
      e.preventDefault();
      var pick = rows[cur >= 0 ? cur : 0];
      if(pick) trPickKid(pick.getAttribute("data-kid"));
    }
  };
  box.onclick = function(e){
    var t = e.target;
    while(t && t !== box && !(t.getAttribute && t.getAttribute("data-kid"))) t = t.parentNode;
    if(t && t !== box) trPickKid(t.getAttribute("data-kid"));
  };
}

function trWhoHtml(){
  var m = TR.kid ? memberById(TR.kid) : null;
  if(!m) return '<p class="hint" style="margin-top:10px">在上面搜一个孩子，右边会显示换到哪一间。</p>';
  var room = roomMeta(roomKeyOf(m));
  return '<div class="trbox">' +
    "<div><span>现在住</span><b>" + esc(isNoStay(m) ? NOSTAY : roomKeyLabel(roomKeyOf(m))) + "</b></div>" +
    "<div><span>生活老师</span><b>" + esc((room && room.teacher_name) || m.teacher_name || "—") + "</b></div>" +
    "<div><span>队长</span><b>" + esc(m.leader_name || "—") + "</b></div>" +
    "<div><span>识别码</span><b>" + esc(m.code || "—") + "</b></div>" +
    "</div>";
}

function trPrevHtml(){
  var m = TR.kid ? memberById(TR.kid) : null;
  if(!m) return "";
  if(!TR.toRoom) return '<p class="hint" style="margin-top:10px">还没选新房间。</p>';
  if(TR.toRoom === NEW_ROOM){
    var no = String(TR.newNo || "").trim(), house = String(TR.newHouse || "").trim(), teacher = String(TR.newTeacher || "").trim();
    if(!no && !house) return '<p class="hint" style="margin-top:10px">上面填好楼阁、房号和生活老师，这里会预览换房结果。</p>';
    if(!/^\d{3,4}$/.test(no)) return '<div class="note bad" style="margin-top:10px">房号填 3–4 位数字，例如 512。</div>';
    if(!house) return '<div class="note bad" style="margin-top:10px">还没填楼阁，例如 金龙。</div>';
    if(roomMeta(roomKey(house, no))) return '<div class="note bad" style="margin-top:10px">「' + esc(house + " " + no) + '」本期已经存在，直接在上面选它，或换一个房号。</div>';
    var fromKey = roomKeyOf(m), fromRoom = roomMeta(fromKey);
    var fromTeacher = (fromRoom && fromRoom.teacher_name) || m.teacher_name || "—";
    var fromLeaders = joinLeaders(leaderSetOf(fromKey, null));
    var toL = targetLeaderOf(NEW_ROOM, m.id) || "";
    var existingTs = allTeacherNames();
    var isNewT = teacher && existingTs.indexOf(teacher) < 0;
    var warnT = !teacher
      ? '<div class="note bad" style="margin-top:8px">新开临时房要指定生活老师。</div>'
      : (isNewT ? '<div class="note ok" style="margin-top:8px">「' + esc(teacher) + '」不在原名单：换房后到「账号与权限 → 一键给生活老师建号」给她建号，她手机登录只看到这间房的孩子。</div>' : "");
    var noLeader = toL ? "" : '<div class="note bad" style="margin-top:8px">新房间没有队长，先选一位，不然今晚没人查他。</div>';
    return '<table class="trprev"><thead><tr><th>换房后</th><th>原房间</th><th>新房间（临时）</th></tr></thead><tbody>' +
      "<tr><td>房号</td><td><b>" + esc(roomKeyLabel(roomKeyOf(m))) + "</b></td><td><b>" + esc(house + " " + no) + '</b> <span class="tag warn">临时</span></td></tr>' +
      "<tr><td>生活老师</td><td>" + esc(fromTeacher) + "</td><td><b>" + esc(teacher || "未指定") + "</b></td></tr>" +
      "<tr><td>队长</td><td>" + esc(fromLeaders) + "</td><td><b>" + esc(toL || "待选") + "</b></td></tr>" +
      "<tr><td>人数</td><td>" + kidsInRoom(roomKeyOf(m)).length + " 人</td><td>1 人</td></tr>" +
      "</tbody></table>" + warnT + noLeader +
      '<div class="note ok" style="margin-top:8px">他前面每一晚的查房记录不删，仍算在他身上；隔离结束想换回去，再登记一次换房即可。</div>';
  }
  if(roomKeyOf(m) === String(TR.toRoom)){
    return '<div class="note bad" style="margin-top:10px">这间就是他现在的房间，换个别的。</div>';
  }
  var fromKey = roomKeyOf(m), fromRoom = roomMeta(fromKey), toRoom = roomMeta(TR.toRoom);
  var fromL = leaderSetOf(fromKey, null);
  var toL = targetLeaderOf(TR.toRoom, m);
  var nTo = kidsInRoom(TR.toRoom).length;
  var warn = nTo + 1 > 4 ? '<div class="note warn" style="margin-top:8px">搬过去就是 ' + (nTo + 1) + " 人，确认床位够。</div>" : "";
  var noTeacher = (toRoom && !toRoom.teacher_name) ? '<div class="note warn" style="margin-top:8px">新房间在名单里没写生活老师，换过去老师会显示「未指定」。</div>' : "";
  return '<table class="trprev"><thead><tr><th>换房后</th><th>原房间</th><th>新房间</th></tr></thead><tbody>' +
    "<tr><td>房号</td><td><b>" + esc(roomKeyLabel(fromKey)) + "</b></td><td><b>" + esc(roomKeyLabel(TR.toRoom)) + "</b></td></tr>" +
    "<tr><td>生活老师</td><td>" + esc((fromRoom && fromRoom.teacher_name) || "—") + "</td><td><b>" + esc((toRoom && toRoom.teacher_name) || "未指定") + "</b></td></tr>" +
    "<tr><td>队长</td><td>" + esc(joinLeaders(fromL)) + "</td><td><b>" + esc(toL || "待选") + "</b></td></tr>" +
    "<tr><td>人数</td><td>" + kidsInRoom(fromKey).length + " 人</td><td>" + (nTo + 1) + " 人</td></tr>" +
    "</tbody></table>" + warn + noTeacher +
    '<div class="note ok" style="margin-top:8px">他前面每一晚的查房记录不删，仍算在他身上；换房前记的那几晚照旧留在 ' +
      esc(roomKeyLabel(fromKey)) + "的日期里。</div>";
}

function transferListHtml(){
  if(!DB.transfers || !DB.transfers.length){
    return '<div class="card"><h3>换房记录</h3><p class="sub">本期还没有换房。登记过之后会逐条列在这里，只增不删。</p>' +
      '<button class="btn sm" onclick="recalcRooms()" style="margin-top:8px">检查名单房号是否与住宿记录一致</button></div>';
  }
  var rows = DB.transfers.map(function(t){
    return "<tr><td>" + esc(md(t.effective_date)) + "</td>" +
      "<td><b>" + esc(t.member_name || "") + "</b></td>" +
      "<td>" + esc(t.from_room || "—") + '<em class="sub2">' + esc(t.from_teacher || "—") + " / " + esc(t.from_leaders || "—") + "</em></td>" +
      "<td>" + esc(t.to_room || "—") + '<em class="sub2">' + esc(t.to_teacher || "—") + " / " + esc(t.to_leaders || "—") + "</em></td>" +
      '<td class="wrap">' + esc(t.reason || "—") + "</td>" +
      "<td>" + esc(t.by_name || "—") + '<em class="sub2">' + esc(fmtTime(t.at_time)) + "</em></td></tr>";
  }).join("");
  return '<div class="card"><h3>换房记录 <span class="cnt">' + DB.transfers.length + " 条</span></h3>" +
    '<p class="sub">生活老师 / 队长 是换房那一刻的快照：换过去就归新房间的老师和队长，之前几晚的查房记录仍挂在这个孩子身上。</p>' +
    '<div class="tblwrap"><table><thead><tr><th>生效</th><th>孩子</th><th>原房间</th><th>新房间</th><th>原因</th><th>操作人</th></tr></thead>' +
    "<tbody>" + rows + "</tbody></table></div>" +
    '<div class="bar" style="margin-top:10px"><button class="btn sm" onclick="recalcRooms()">校准名单房号</button></div></div>';
}

function wireTransfer(){
  var room = $("trRoom"), day = $("trDate"), go = $("trGo");
  wireKidPick();
  if(room){
    room.onchange = function(){
      TR.toRoom = room.value; TR.toLeader = "";
      if(TR.toRoom === NEW_ROOM){
        var m = TR.kid ? memberById(TR.kid) : null;
        if(!TR.newHouse) TR.newHouse = (m && m.house && m.house !== NOSTAY) ? m.house : ((DB.rooms[0] && DB.rooms[0].house) || "");
        TR.newNo = ""; TR.newTeacher = "";
      }
      $("trNewMeta").innerHTML = trNewMetaHtml();
      wireLeaderSel();
      wireNewRoom();
      $("trPrev").innerHTML = trPrevHtml();
    };
  }
  if(day){
    day.onchange = function(){ TR.date = day.value; $("trPrev").innerHTML = trPrevHtml(); };
  }
  if(go) go.onclick = trSubmit;
  if($("trWho")) $("trWho").innerHTML = trWhoHtml();
  if($("trNewMeta")) $("trNewMeta").innerHTML = trNewMetaHtml();
  wireLeaderSel();
  wireNewRoom();
  if($("trPrev")) $("trPrev").innerHTML = trPrevHtml();
}

/* 临时新房的三个输入框：边改边更新预览 */
function wireNewRoom(){
  var h = $("trNHouse"), n = $("trNNo"), t = $("trNTeacher");
  if(h) h.oninput = function(){ TR.newHouse = h.value; if($("trPrev")) $("trPrev").innerHTML = trPrevHtml(); };
  if(n) n.oninput = function(){ TR.newNo = n.value; if($("trPrev")) $("trPrev").innerHTML = trPrevHtml(); };
  if(t) t.oninput = function(){ TR.newTeacher = t.value; if($("trPrev")) $("trPrev").innerHTML = trPrevHtml(); };
}
/* 队长下拉：默认跟着房间走，也可以手动指定（空房、跨队房用得上） */
function wireLeaderSel(){
  var sel = $("trLeader");
  if(!sel) return;
  sel.onchange = function(){
    var m = TR.kid ? memberById(TR.kid) : null;
    var auto = (m && TR.toRoom) ? autoLeaderOf(TR.toRoom, m.id) : "";
    /* 选的正好是自动推的那位，就当作「跟着房间走」，房间一变重新推 */
    TR.toLeader = (sel.value && sel.value !== auto) ? sel.value : "";
    if($("trPrev")) $("trPrev").innerHTML = trPrevHtml();
  };
}

/* 从别处跳过来时预选孩子 */
function openTransfer(id){
  TR.kid = id || "";
  TR.q = "";
  TR.toRoom = "";
  TR.toLeader = "";
  TR.newHouse = ""; TR.newNo = ""; TR.newTeacher = "";
  TR.date = todayInPeriod();
  if(curTab !== "transfer"){ goTab("transfer"); return; }
  renderTab();
  setTimeout(function(){
    var q = $("trQ"), m = TR.kid ? memberById(TR.kid) : null;
    if(q){
      q.value = trKidLabel(m);
      if($("trWho")) $("trWho").innerHTML = trWhoHtml();
      if($("trNewMeta")) $("trNewMeta").innerHTML = trNewMetaHtml();
      if($("trPrev")) $("trPrev").innerHTML = trPrevHtml();
      if(q.scrollIntoView) q.scrollIntoView({ block: "center" });
      if(q.focus) try{ q.focus(); }catch(e){}
    }
  }, 60);
}

/* ---------- 提交 ---------- */
async function trSubmit(){
  var btn = $("trGo");
  var m = TR.kid ? memberById(TR.kid) : null;
  if(!m){ toast("先选孩子", "bad"); return; }
  if(!TR.toRoom){ toast("先选新房间", "bad"); return; }
  var isNew = TR.toRoom === NEW_ROOM;
  var newNo = "", newHouse = "", newTeacher = "";
  if(isNew){
    newNo = String(TR.newNo || "").trim();
    newHouse = houseNorm(String(TR.newHouse || ""));
    newTeacher = String(TR.newTeacher || "").replace(/[\s\u3000]/g, "");
    if(!/^\d{3,4}$/.test(newNo)){ toast("房号填 3–4 位数字，例如 512", "bad"); return; }
    if(!newHouse){ toast("填一下楼阁，例如 金龙", "bad"); return; }
    if(roomMeta(roomKey(newHouse, newNo))){ toast(newHouse + " " + newNo + " 已存在，直接选它或换一个房号", "bad"); return; }
    if(!newTeacher){ toast("新开临时房要填生活老师", "bad"); return; }
    if(roomKeyOf(m) === roomKey(newHouse, newNo)){ toast("和现在住的是同一间", "bad"); return; }
  }else if(roomKeyOf(m) === String(TR.toRoom)){ toast("和现在住的是同一间", "bad"); return; }
  var eff = TR.date || todayInPeriod();
  if(!inPeriod(eff)){ toast("生效日要在这期内", "bad"); return; }
  var toRoom = isNew ? {
    id: roomIdOf(newHouse, newNo), period_id: PERIOD.id, house: newHouse,
    floor: parseInt(newNo.charAt(0), 10) || null, room_no: newNo,
    teacher_name: newTeacher, teacher_phone: null, active: true, temp: true
  } : roomMeta(TR.toRoom);
  if(!toRoom){ toast("新房间不存在", "bad"); return; }
  var toKey = roomKey(toRoom.house, toRoom.room_no);
  var isNewTeacher = isNew && allTeacherNames().indexOf(newTeacher) < 0;

  var fromKey = roomKeyOf(m), fromNo = String(m.room_no || ""), fromRoom = roomMeta(fromKey);
  var fromTeacher = (fromRoom && fromRoom.teacher_name) || m.teacher_name || null;
  var toTeacher = toRoom.teacher_name || null;
  var fromLeaders = joinLeaders(leaderSetOf(fromKey, null));
  var toLeader = targetLeaderOf(TR.toRoom, m.id) || "";
  if(!toLeader){
    toast("新房间没有队长，先在「新房间队长」里选一位", "bad");
    var selX = $("trLeader");
    if(selX && selX.focus) selX.focus();
    return;
  }
  var reason = ($("trReason") && $("trReason").value || "").trim();
  var isNow = eff <= todayInPeriod();

  var msg = "把孩子「" + m.name + "」从 " + roomKeyLabel(fromKey) + " 换到 " +
    (isNew ? (newHouse + " " + newNo + "（临时新开）") : roomKeyLabel(toKey)) + "，从 " + eff + " 起生效。\n\n" +
    (isNew ? "⚠ 会在「房间与分房」新开一间临时房（不在原名单）。\n" : "") +
    "原房间：" + (fromTeacher || "—") + " / " + fromLeaders + "\n" +
    "新房间：" + (toTeacher || "未指定老师") + " / " + toLeader + "\n\n" +
    "生活老师和队长都会换成新房间的；他之前每一晚的查房记录不删，仍跟着他。\n" +
    (isNewTeacher ? "新老师「" + newTeacher + "」不在原名单，换房后去「账号与权限 → 一键给生活老师建号」给她建账号。\n" : "") +
    (isNow ? "当晚查房起就归 " + toLeader + " 查。" : "还没到生效日，名单房号、老师、队长在 " + md(eff) + " 那天第一次打开系统时自动切过去。");
  if(!window.confirm(msg)) return;

  btn.disabled = true; btn.textContent = "正在写入…";
  var okStays = false;
  try{
    /* 临时新房先建房间行（upsert 幂等，失败重试不会重复建） */
    if(isNew){
      await TB("fy_rooms").upsert([toRoom], { onConflict: "id" });
    }
    /* 从生效日起重排住宿区间：
       - 生效日及之后开始的安排作废（被这次换房覆盖）
       - 跨过生效日的旧区间缩短到前一天
       - 更早的历史区间不动 */
    var closeDay = dayAdd(eff, -1), mine = DB.stays.filter(function(s){ return s.member_id === m.id; });
    for(var i = 0; i < mine.length; i++){
      var s = mine[i], f = dOnly(s.from_date), t = s.to_date ? dOnly(s.to_date) : "";
      if(f >= eff){
        await TB("fy_stays").delete().eq("id", s.id);
      }else if(!t || t >= eff){
        await TB("fy_stays").update({ to_date: closeDay, reason: reason || "换房" }).eq("id", s.id);
      }
    }
    okStays = true;

    await TB("fy_stays").insert([{
      id: "st-" + m.id + "-" + eff + "-" + Math.random().toString(36).slice(2, 6),
      period_id: PERIOD.id, member_id: m.id, room_id: toRoom.id,
      from_date: eff, to_date: null, reason: reason || null
    }]);

    /* 只有生效日已经到了，才改名单房号；未来的换房等到那天由 syncSnapshot 切 */
    if(isNow){
      await TB("fy_members").update({
        room_id: toRoom.id, room_no: String(toRoom.room_no),
        house: toRoom.house || m.house || "", teacher_name: toTeacher, leader_name: toLeader
      }).eq("id", m.id);
    }

    await TB("fy_transfers").insert([{
      id: "tf-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      period_id: PERIOD.id, member_id: m.id, member_name: m.name,
      from_room: fromKey ? roomKeyLabel(fromKey) : null, to_room: roomKeyLabel(toKey),
      from_teacher: fromTeacher, to_teacher: toTeacher,
      from_leaders: fromLeaders === "—" ? null : fromLeaders,
      to_leaders: toLeader,
      reason: reason || null, effective_date: eff,
      by_id: auth.me ? auth.me.id : null, by_name: auth.me ? auth.me.name : null
    }]);

    await audit("transfer.manage", m.id,
      { room: roomKeyLabel(fromKey), teacher: fromTeacher, leaders: fromLeaders },
      { room: roomKeyLabel(toKey), teacher: toTeacher, leader: toLeader, eff: eff, reason: reason, temp: isNew ? true : undefined });

    TR.kid = ""; TR.toRoom = ""; TR.reason = ""; TR.toLeader = ""; TR.q = "";
    TR.newHouse = ""; TR.newNo = ""; TR.newTeacher = "";
    await loadData();
    renderTab();
    toast(m.name + " 已换到 " + roomKeyLabel(toKey) + (isNew ? "（临时房）" : "") + " · 归 " + toLeader + " 查" +
      (isNewTeacher ? " · 新老师记得到账号页建号" : ""), "ok");
  }catch(e){
    if(btn){ btn.disabled = false; btn.textContent = "重试换房"; }
    var tip = okStays ? "住宿记录已改，名单房号 / 老师 / 队长没同步上。点下面的「校准名单房号」就能补好。" : "";
    window.alert("换房没写完：" + (e && e.message ? e.message : "网络异常") + "\n\n" + tip);
    if(okStays){ try{ await loadData(); renderTab(); }catch(e2){} }
  }
}
