/* ============================================================
   迭代 93 · 用餐类 → 用餐统计
   - 单独上传本期「用餐名单」（存 fy_meal_roster，按 period_id 隔离，不影响查房名单）
   - 日期跟着期起止走：第一天晚餐开始、最后一天午餐截止
     （首日只有晚餐；中间每天早 / 午 / 晚；末日只有早 / 午）
   - 从上至下：选日期 → 选餐次 → 多选人名 → 单选用餐地点 → 确认
   - 确认后自动回读刷新：已登记的人在「这一天这一餐」不再出现（避免重复选）
   - 记录存 fy_meal_records；已登记名单可按餐查看、可撤销（撤销后回到待选）
   - 权限点：meal.manage（用餐管理）；往期存档只读，只能看统计与名单
   ============================================================ */
/* 迭代 100：原来的「快餐」拆成「快餐自助」+「快餐充卡」两个地点（放在原来快餐的位置） */
var MEAL_PLACES = ["西餐", "中餐", "小火锅", "龙火锅", "快餐自助", "快餐充卡", "龙宫早餐", "未用餐"];
function mealIsSkipPlace(p){ return String(p || "") === "未用餐"; }
/* 导出 / 已登记标签用的地点列：固定地点 + 历史记录里出现过的旧地点（如拆分前的「快餐」），避免合计对不上 */
function mealPlaceCols(){
  var extra = [];
  (MEAL.records || []).forEach(function(r){
    var p = String(r.place || "").trim();
    if(p && MEAL_PLACES.indexOf(p) < 0 && extra.indexOf(p) < 0) extra.push(p);
  });
  return MEAL_PLACES.concat(extra);
}
var MEAL_KINDS = [
  { k: "breakfast", t: "早餐" },
  { k: "lunch",     t: "午餐" },
  { k: "dinner",    t: "晚餐" }
];
var MEAL_WD = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
var MEAL = {
  period: "", loaded: false, loading: false, err: "",
  roster: [], records: [],
  day: "", meal: "", place: "", q: "", picked: {},
  upOpen: false, pending: null, upErr: "", busy: false,
  sum: null   /* 迭代 97：汇总表点数字弹出的「各餐厅人数与名单」弹窗 { day, meal } */
};
var MEAL_SKIP_WORDS = {
  "姓名": 1, "名字": 1, "序号": 1, "编号": 1, "合计": 1, "总计": 1, "小计": 1, "人数": 1,
  "备注": 1, "营员": 1, "营员姓名": 1, "学生姓名": 1, "学员姓名": 1, "孩子姓名": 1,
  "生活老师": 1, "房号": 1, "房间": 1, "房间号": 1, "楼阁": 1, "餐别": 1, "用餐地点": 1
};
var MEAL_HEAD_DEFS = [
  ["name",         ["姓名", "营员姓名", "学员姓名", "孩子姓名", "学生姓名", "名字", "营员名字"]],
  ["room_no",      ["房号", "房间号", "房间", "营员房间号", "住宿房间"]],
  ["house",        ["楼阁", "楼栋", "所属楼阁", "营员所属楼阁", "楼阁名"]],
  ["teacher_name", ["生活老师", "老师", "辅导员", "营员生活老师", "带班老师"]],
  ["note",         ["备注", "说明", "注意事项"]]
];

function mealKindName(k){
  for(var i = 0; i < MEAL_KINDS.length; i++) if(MEAL_KINDS[i].k === k) return MEAL_KINDS[i].t;
  return String(k || "");
}
function mealDayLabel(d){
  var s = String(d || "").slice(0, 10);
  var p = s.split("-");
  if(p.length === 3) return parseInt(p[1], 10) + "月" + parseInt(p[2], 10) + "日";
  return s;
}
function mealDayWd(d){
  try{
    var t = new Date(String(d || "").slice(0, 10) + "T00:00:00");
    return isNaN(t.getTime()) ? "" : MEAL_WD[t.getDay()];
  }catch(e){ return ""; }
}
/* 这一期每天要统计哪些餐：第一天晚餐开始，最后一天午餐截止 */
function mealKindsOf(day, days){
  days = days || dayList(PERIOD.start, PERIOD.end);
  var d = String(day || "").slice(0, 10);
  var i = days.indexOf(d);
  if(i < 0) return [];
  if(days.length === 1) return ["breakfast", "lunch", "dinner"];
  var out = [];
  if(i >= 1) out.push("breakfast");
  if(i >= 1) out.push("lunch");
  if(i < days.length - 1) out.push("dinner");
  return out;
}
/* 迭代 98：用餐人名按拼音首字母 A→Z 排序（zh-Hans-CN 排序即拼音序） */
var MEAL_NAME_COLL = null;
function mealNameCmp(a, b){
  var x = String(a == null ? "" : a).trim(), y = String(b == null ? "" : b).trim();
  if(x === y) return 0;
  try{
    if(!MEAL_NAME_COLL) MEAL_NAME_COLL = new Intl.Collator("zh-Hans-CN");
    return MEAL_NAME_COLL.compare(x, y);
  }catch(e){
    return x.localeCompare(y, "zh-Hans-CN");
  }
}
function mealSortRoster(list){
  return (list || []).slice().sort(function(a, b){
    return mealNameCmp(a.name, b.name) || ((a.seq || 0) - (b.seq || 0)) ||
      String(a.room_no || "").localeCompare(String(b.room_no || ""), "zh-Hans-CN");
  });
}
function mealSortRecords(list){
  return (list || []).slice().sort(function(a, b){
    return mealNameCmp(a.name, b.name) ||
      String(a.day || "").localeCompare(String(b.day || "")) ||
      String(a.at_time || "").localeCompare(String(b.at_time || ""));
  });
}
function mealResetState(){
  MEAL.period = ""; MEAL.loaded = false; MEAL.loading = false; MEAL.err = "";
  MEAL.roster = []; MEAL.records = [];
  MEAL.day = ""; MEAL.meal = ""; MEAL.place = ""; MEAL.q = ""; MEAL.picked = {};
  MEAL.upOpen = false; MEAL.pending = null; MEAL.upErr = ""; MEAL.busy = false;
  MEAL.sum = null;
}
/* 默认选中：今天在本期内就选今天，否则第一天；餐次默认这一天的第一个可统计餐 */
function mealEnsureSel(){
  var days = dayList(PERIOD.start, PERIOD.end);
  if(!days.length){ MEAL.day = ""; MEAL.meal = ""; return; }
  if(!MEAL.day || days.indexOf(MEAL.day) < 0){
    var today = todayStr();
    MEAL.day = days.indexOf(today) >= 0 ? today : days[0];
  }
  var ks = mealKindsOf(MEAL.day, days);
  if(ks.indexOf(MEAL.meal) < 0) MEAL.meal = ks[0] || "";
}

/* ---------- 读取 / 写库 ---------- */
function mealRecsOf(day, meal){
  return (MEAL.records || []).filter(function(r){
    return String(r.day) === String(day) && String(r.meal) === String(meal);
  });
}
/* 这一餐已经登记过的人：record.roster_id 与当前名单里同 id 的人姓名一致才算按 id 命中；
   若名单重传过（旧 id 已对应到别人 / 不在新名单里）就按姓名兜底，避免串人 */
function mealTakenMap(day, meal){
  var ids = {}, idName = {}, names = {};
  (MEAL.roster || []).forEach(function(r){ idName[r.id] = String(r.name || "").trim(); });
  mealRecsOf(day, meal).forEach(function(r){
    var rid = r.roster_id, rn = String(r.name || "").trim();
    if(idName[rid] != null && idName[rid] === rn) ids[rid] = 1;
    else if(rn) names[rn] = 1;
  });
  return { ids: ids, names: names };
}
function mealIsTaken(r, taken){
  if(taken.ids[r.id]) return true;
  return !!taken.names[String(r.name || "").trim()];
}
function mealAvailList(){
  var taken = mealTakenMap(MEAL.day, MEAL.meal);
  return (MEAL.roster || []).filter(function(r){ return !mealIsTaken(r, taken); });
}
function mealFilteredAvail(){
  var list = mealAvailList();
  var q = String(MEAL.q || "").trim().toLowerCase();
  if(!q) return list;
  var ws = q.split(/\s+/);
  /* 先按姓名匹配（打一个字就能筛出人）；姓名里一个都没命中时，再退回房号 / 楼阁 / 生活老师 / 备注全字段搜 */
  var byName = list.filter(function(r){
    var nm = String(r.name || "").toLowerCase();
    for(var i = 0; i < ws.length; i++) if(nm.indexOf(ws[i]) < 0) return false;
    return true;
  });
  if(byName.length) return byName;
  return list.filter(function(r){
    var h = [r.name, r.house, r.room_no, r.teacher_name, r.note].join(" ").toLowerCase();
    for(var i = 0; i < ws.length; i++) if(h.indexOf(ws[i]) < 0) return false;
    return true;
  });
}
function mealPickedRows(){
  return mealAvailList().filter(function(r){ return !!MEAL.picked[r.id]; });
}
function mealPickedCount(){ return mealPickedRows().length; }

async function mealLoad(){
  var pid = PERIOD.id;
  if(MEAL.period !== pid){ mealResetState(); MEAL.period = pid; }
  MEAL.loading = true; MEAL.err = "";
  mealPaint();
  try{
    var res = await Promise.all([
      sel("fy_meal_roster", "period_id", pid),
      sel("fy_meal_records", "period_id", pid)
    ]);
    if(MEAL.period !== pid) return;
    MEAL.roster = mealSortRoster(res[0] || []);
    MEAL.records = mealSortRecords(res[1] || []);
    MEAL.loaded = true; MEAL.loading = false; MEAL.err = "";
    mealEnsureSel();
    mealPaint();
  }catch(e){
    if(MEAL.period !== pid) return;
    MEAL.loading = false;
    MEAL.err = (e && e.message) ? e.message : "网络异常";
    mealPaint();
  }
}
async function mealReloadRecords(){
  var rows = await sel("fy_meal_records", "period_id", PERIOD.id);
  MEAL.records = mealSortRecords(rows || []);
  return MEAL.records;
}

/* ============================================================
   页面渲染
   ============================================================ */
function viewMeal(){
  if(!can("meal.manage")) return '<div class="empty"><b>没有权限</b>找管理员在「账号与权限」里开「用餐管理」这一项</div>';
  var days = dayList(PERIOD.start, PERIOD.end);
  /* 迭代 96：上传名单 / 导出 Excel 都收进页头，各一个按钮（上传卡不再占页面，点按钮弹窗上传） */
  var ops = '<div class="mealops" id="mealOps">' +
    (!PERIOD.ro ? '<button type="button" class="btn sm" id="mealUpBtn" data-mupopen="1">上传名单</button>' : '') +
    '<button type="button" class="btn sm" id="mealSumExp" data-mexp="1" title="导出 3 个工作表：用餐汇总 / 地点汇总 / 用餐明细">导出 Excel</button>' +
    '</div>';
  return '<div id="mealRoot"><div class="hd mealhd"><div><h2>用餐统计</h2><p>' + esc(PERIOD.label) + " · " + esc(PERIOD.start) + " 至 " + esc(PERIOD.end) +
    (days.length ? " · 共 " + days.length + " 天" : "") +
    " · 统计第一天晚餐到最后一天午餐（首日仅晚餐、末日仅早午餐，中间每天早 / 午 / 晚）</p>" +
    '<p class="mstat" id="mealRosterInfo"></p></div>' + ops + "</div>" +
    '<div id="mealBox"><div class="card"><p class="sub">正在读取用餐数据…</p></div></div></div>';
}
function wireMeal(){
  if(!can("meal.manage")) return;
  if(MEAL.period !== PERIOD.id){
    mealResetState();
    MEAL.period = PERIOD.id;
  }
  var root = $("mealRoot") || $("mealBox");
  if(root && !root.__wired){
    root.__wired = 1;
    MEAL.upOpen = false; MEAL.pending = null; MEAL.upErr = "";
    mealBind(root);
  }
  if(MEAL.loaded) mealPaint();
  else mealLoad();
}
function mealPaint(){
  var box = $("mealBox");
  if(!box) return;
  if(!can("meal.manage")){
    box.innerHTML = '<div class="empty"><b>没有权限</b>找管理员在「账号与权限」里开「用餐管理」这一项</div>';
    return;
  }
  if(MEAL.loading && !MEAL.loaded){
    box.innerHTML = '<div class="card"><p class="sub">正在读取用餐数据…</p></div>';
    return;
  }
  if(MEAL.err && !MEAL.loaded){
    box.innerHTML = '<div class="note bad">用餐数据读取失败：' + esc(MEAL.err) + '</div>' +
      '<div class="bar"><button type="button" class="btn sm" data-mreload="1">重试</button></div>';
    return;
  }
  mealEnsureSel();
  var h = "";
  if(PERIOD.ro) h += mealArchiveCardHtml();
  else h += mealPickCardHtml() + mealRecCardHtml();
  h += mealSumCardHtml();
  h += '<div id="mealUpWrap"></div><div id="mealSumWrap"></div>';
  box.innerHTML = h;
  if(!PERIOD.ro){
    mealPaintNames();
    mealSyncPlace();
    mealSyncConfirm();
  }
  mealPaintHead();
  mealPaintUpload();
  mealPaintSum();
}

/* ---------- ① 上传本期用餐名单（迭代 96：页头一个按钮 + 弹窗，不再占页面） ---------- */
function mealRosterStatText(){
  var n = (MEAL.roster || []).length;
  if(PERIOD.ro) return n ? ("往期用餐名单 " + n + " 人（存档只读）") : "往期没有上传用餐名单";
  if(!n) return "还没有上传本期用餐名单";
  var lastAt = "", lastBy = "";
  (MEAL.roster || []).forEach(function(r){
    if(r.created_at && String(r.created_at) > lastAt){ lastAt = r.created_at; lastBy = r.created_by || ""; }
  });
  return "本期用餐名单 " + n + " 人" + (lastAt ? " · 最近上传 " + fmtTime(lastAt) + (lastBy ? " · " + lastBy : "") : "");
}
function mealPaintHead(){
  var info = $("mealRosterInfo");
  if(info) info.textContent = mealRosterStatText();
  var hb = $("mealUpBtn");
  if(hb) hb.textContent = (MEAL.roster || []).length ? "重传名单" : "上传名单";
}
function mealUpModalHtml(){
  if(PERIOD.ro || !MEAL.upOpen) return "";
  var n = (MEAL.roster || []).length;
  var sub = n
    ? "本期已有名单 " + n + " 人" + ((MEAL.records || []).length ? "、用餐登记 " + MEAL.records.length + " 条" : "") +
      "；重新导入会替换名单，已登记的记录保留（同名的仍算已登记）。"
    : "单独上传，不影响查房名单；支持 Excel / CSV，也可以直接粘贴姓名。";
  return '<div class="mealmodal" id="mealUpModal">' +
    '<div class="mealmodal-bg" data-mupclose="1"></div>' +
    '<div class="mealmodal-card" role="dialog" aria-modal="true" aria-label="上传本期用餐名单">' +
      '<div class="mealmodal-h"><h3>上传本期用餐名单 <span class="tag b">' + n + ' 人</span></h3>' +
      '<button type="button" class="btn sm" data-mupclose="1">关闭</button></div>' +
      '<p class="mealmodal-sub">' + sub + '</p>' +
      '<div id="mealUpBox">' + mealUpBoxHtml() + "</div>" +
    "</div></div>";
}
function mealUpBoxHtml(){
  if(PERIOD.ro) return "";
  var h = MEAL.upErr ? '<div class="note bad" style="margin-bottom:8px">' + esc(MEAL.upErr) + "</div>" : "";
  if(MEAL.pending){
    var p = MEAL.pending;
    var preview = '<div class="note ok mealpv">已解析 <b>' + esc(p.fileName || "粘贴名单") + "</b>：共 <b>" + p.names.length + " 人</b>" +
      (p.skipped ? "（跳过重复 / 无效 " + p.skipped + " 条）" : "") + "</div>" +
      '<div class="mealpv-names">' + p.names.map(function(x){
        var rm = [x.house, x.room_no].filter(Boolean).join(" ");
        return '<span class="mpv-n">' + esc(x.name) + (rm ? "<em>" + esc(rm) + "</em>" : "") + "</span>";
      }).join("") + "</div>" +
      ((MEAL.roster.length || MEAL.records.length)
        ? '<div class="note" style="margin-top:8px">本期已有名单 ' + MEAL.roster.length + " 人" +
          (MEAL.records.length ? "、用餐登记 " + MEAL.records.length + " 条" : "") +
          "；确认导入会<b>替换名单</b>，已登记的用餐记录保留（同名的仍算已登记，不会重复出现）。</div>"
        : "") +
      '<div class="mealup-ops"><button type="button" class="btn primary sm2" data-mupdo="1"' + (MEAL.busy ? " disabled" : "") + ">" +
        (MEAL.busy ? "正在导入…" : "确认导入（" + p.names.length + " 人）") + "</button>" +
        '<button type="button" class="btn sm" data-mupcancel="1"' + (MEAL.busy ? " disabled" : "") + ">取消</button></div>";
    return h + preview;
  }
  h += '<div class="drop meal-drop" id="mealDrop"><b>点这里选文件，或把表格拖进来</b>' +
    '支持 .xlsx / .xls / .csv；会自动识别「姓名」列（有房号 / 楼阁 / 生活老师 / 备注列也一并带出），没有表头就按姓名列读' +
    '<input type="file" id="mealFile" accept=".xlsx,.xls,.csv" style="display:none"></div>' +
    '<details class="meal-paste"><summary>或者直接粘贴姓名导入</summary>' +
      '<textarea id="mealPaste" rows="4" placeholder="每行一个姓名，也可以用逗号、顿号、分号隔开"></textarea>' +
      '<div class="mealup-ops"><button type="button" class="btn sm" data-muppaste="1">解析粘贴的姓名</button></div>' +
    "</details>";
  return h;
}
function mealPaintUpload(){
  var wrap = $("mealUpWrap");
  if(wrap) wrap.innerHTML = mealUpModalHtml();
  var hb = $("mealUpBtn");
  if(hb) hb.textContent = (MEAL.roster || []).length ? "重传名单" : "上传名单";
}

/* ---------- ② 选日期 / 餐次 / 人名 / 地点 / 确认 ---------- */
function mealNameHtml(r){
  var rm = r.house && r.room_no ? (r.house + " " + r.room_no) : (r.room_no || "");
  var sub = [rm, r.teacher_name].filter(Boolean).join(" · ");
  /* 迭代 97：手机端每行 4 人后名字可能省略号，title 里保留全名 + 房号 / 老师 */
  return '<button type="button" class="mname' + (MEAL.picked[r.id] ? " on" : "") + '" data-mkid="' + esc(r.id) +
    '" title="' + esc(r.name + (sub ? " · " + sub : "")) + '">' +
    '<i class="mck"></i><span class="mnm">' + esc(r.name) + "</span>" +
    (sub ? '<em class="msub">' + esc(sub) + "</em>" : "") + "</button>";
}
function mealPickInfoText(){
  var all = mealAvailList();
  var takenN = mealRecsOf(MEAL.day, MEAL.meal).length;
  var t = "待选 " + all.length + " 人 · 本餐已登记 " + takenN + " 人 · 已勾选 " + mealPickedCount() + " 人";
  if(String(MEAL.q || "").trim()) t += " · 搜索到 " + mealFilteredAvail().length + " 人";
  return t;
}
function mealPaintNames(){
  var box = $("mealNames");
  if(!box) return;
  var avail = mealFilteredAvail();
  var all = mealAvailList();
  if(!MEAL.roster.length){
    box.innerHTML = PERIOD.ro
      ? '<div class="empty mnone"><b>这一期没有上传用餐名单</b>往期存档只读</div>'
      : '<div class="empty mnone"><b>还没有本期用餐名单</b>点右上角「上传名单」上传后，下面才会出现人名 ' +
        '<button type="button" class="btn sm" data-mupopen="1">上传名单</button></div>';
  }else if(!all.length){
    box.innerHTML = '<div class="empty mnone"><b>这一餐所有已上传的人都已经选过了</b>可以换一个日期或餐次继续；选错了在下面「已登记」里撤销</div>';
  }else if(!avail.length){
    box.innerHTML = '<div class="empty mnone"><b>没有搜到符合条件的人</b>换个关键词试试，<button type="button" class="btn sm" data-mqclear="1">清空搜索</button></div>';
  }else{
    box.innerHTML = avail.map(mealNameHtml).join("");
  }
  var info = $("mealPickInfo");
  if(info) info.textContent = mealPickInfoText();
  mealSyncConfirm();
}
function mealSyncPickInfo(){
  var info = $("mealPickInfo");
  if(info) info.textContent = mealPickInfoText();
}
function mealSyncPlace(){
  var box = $("mealPlaces");
  if(!box) return;
  Array.prototype.forEach.call(box.querySelectorAll("[data-mplace]"), function(b){
    b.classList.toggle("on", b.getAttribute("data-mplace") === MEAL.place);
  });
}
function mealSyncConfirm(){
  var info = $("mealConfirmInfo"), btn = $("mealOk");
  if(!info || !btn) return;
  var n = mealPickedCount();
  var ok = !!(MEAL.day && MEAL.meal && MEAL.place && n > 0 && !MEAL.busy && !PERIOD.ro && can("meal.manage"));
  info.innerHTML = MEAL.place
    ? ("<b>" + esc(mealDayLabel(MEAL.day)) + " " + esc(mealKindName(MEAL.meal)) + "</b> · " + esc(MEAL.place) + " · 已选 <b>" + n + "</b> 人")
    : "还没有选用餐地点（在下面 " + MEAL_PLACES.length + " 个里点一个）";
  btn.disabled = !ok;
  btn.textContent = MEAL.busy ? "正在登记…" : ("确认" + (n ? "（" + n + " 人）" : ""));
}
function mealPickCardHtml(){
  var days = dayList(PERIOD.start, PERIOD.end);
  if(!days.length) return '<div class="card"><p class="sub">这一期还没设置起止日期，去「期管理」补上后才有日期可选。</p></div>';
  mealEnsureSel();
  var h = '<div class="card mealpick" id="mealPickCard">';
  /* 第一行：日期 */
  h += '<div class="mrow"><span class="mlab">日期</span><div class="mopts" id="mealDays">' + days.map(function(d){
    var cnt = (MEAL.records || []).filter(function(r){ return String(r.day) === d; }).length;
    return '<button type="button" class="mopt' + (d === MEAL.day ? " on" : "") + '" data-mday="' + esc(d) + '">' +
      esc(mealDayLabel(d)) + "<em>" + esc(mealDayWd(d)) + (cnt ? " · 已选" + cnt : "") + "</em></button>";
  }).join("") + "</div></div>";
  /* 第二行：餐次 */
  var ks = mealKindsOf(MEAL.day, days);
  h += '<div class="mrow"><span class="mlab">餐次</span><div class="mopts" id="mealKinds">' + MEAL_KINDS.map(function(k){
    var ok = ks.indexOf(k.k) >= 0;
    var cnt = ok ? mealRecsOf(MEAL.day, k.k).length : 0;
    return '<button type="button" class="mopt' + (MEAL.meal === k.k ? " on" : "") + '" data-mmeal="' + k.k + '"' + (ok ? "" : " disabled") + ">" +
      esc(k.t) + "<em>" + (ok ? (cnt ? "已选" + cnt + "人" : "未选") : "本餐不统计") + "</em></button>";
  }).join("") + "</div></div>";
  /* 大范围：人名多选 */
  h += '<div class="mnameswrap"><div class="mnames-h"><b>选择用餐人员</b><span class="msub2" id="mealPickInfo"></span><span class="sp"></span>' +
    '<input type="search" id="mealQ" class="searchq" placeholder="搜姓名 / 房号 / 老师…" value="' + esc(MEAL.q) + '">' +
    '<button type="button" class="btn sm" data-mall="1">全选当前</button>' +
    '<button type="button" class="btn sm" data-mclear="1">清空已选</button>' +
    '</div><div class="mnames" id="mealNames"></div></div>';
  /* 最下面：用餐地点（单选） */
  h += '<div class="mrow mplace"><span class="mlab">用餐地点</span><div class="mopts" id="mealPlaces">' + MEAL_PLACES.map(function(p){
    return '<button type="button" class="mopt mp' + (MEAL.place === p ? " on" : "") + '" data-mplace="' + esc(p) + '">' + esc(p) + "</button>";
  }).join("") + "</div></div>";
  /* 确认 */
  h += '<div class="mconfirm" id="mealConfirmBar"><span id="mealConfirmInfo"></span>' +
    '<button type="button" class="btn primary sm2" id="mealOk" data-mealok="1">确认</button></div>';
  h += "</div>";
  return h;
}

/* ---------- 已登记名单（当前日期 + 餐次） ---------- */
function mealRecListHtml(){
  var recs = mealRecsOf(MEAL.day, MEAL.meal).slice().sort(function(a, b){ return mealNameCmp(a.name, b.name); });
  var h = '<div class="mreclist">';
  if(!recs.length){
    h += '<div class="empty mnone"><b>这一餐还没有登记</b>' + (PERIOD.ro ? "" : "选好日期、餐次，勾选人名和用餐地点后点「确认」") + "</div>";
    return h + "</div>";
  }
  h += recs.map(function(r){
    return '<div class="mrec"><span class="mrec-n">' + esc(r.name) + "</span>" +
      '<span class="tag' + (mealIsSkipPlace(r.place) ? "" : " b") + '">' + esc(r.place || "—") + "</span>" +
      '<span class="mrec-meta">' + esc(fmtTime(r.at_time)) + (r.by_name ? " · " + esc(r.by_name) : "") + "</span>" +
      (PERIOD.ro ? "" : '<button type="button" class="btn sm mrec-del" data-mundo="' + esc(r.id) + '">撤销</button>') +
      "</div>";
  }).join("");
  return h + "</div>";
}
function mealRecCardHtml(){
  var recs = mealRecsOf(MEAL.day, MEAL.meal);
  var byPlace = {};
  recs.forEach(function(r){ var p = r.place || "—"; byPlace[p] = (byPlace[p] || 0) + 1; });
  var tags = mealPlaceCols().filter(function(p){ return byPlace[p]; }).map(function(p){
    return '<span class="tag">' + esc(p) + " " + byPlace[p] + " 人</span>";
  }).join(" ");
  return '<div class="card mealrecs" id="mealRecCard"><h3>' + esc(mealDayLabel(MEAL.day)) + " " + esc(mealKindName(MEAL.meal)) +
      ' 已登记 <span class="tag ok">' + recs.length + " 人</span> " + tags + "</h3>" +
    '<p class="sub">已登记的人不会出现在上面待选列表里；选错了可以点「撤销」，撤销后回到待选列表</p>' +
    mealRecListHtml() + "</div>";
}

/* ---------- 往期存档只读视图 ---------- */
function mealArchiveCardHtml(){
  var days = dayList(PERIOD.start, PERIOD.end);
  if(!days.length) return '<div class="card"><p class="sub">这一期没有设置起止日期</p></div>';
  mealEnsureSel();
  var h = '<div class="card mealpick" id="mealArcCard"><div class="note" style="margin-bottom:4px">往期存档只读：只能查看这一期每天的用餐统计和已登记名单。</div>';
  h += '<div class="mrow"><span class="mlab">日期</span><div class="mopts">' + days.map(function(d){
    var cnt = (MEAL.records || []).filter(function(r){ return String(r.day) === d; }).length;
    return '<button type="button" class="mopt' + (d === MEAL.day ? " on" : "") + '" data-mday="' + esc(d) + '">' +
      esc(mealDayLabel(d)) + "<em>" + esc(mealDayWd(d)) + (cnt ? " · 已选" + cnt : "") + "</em></button>";
  }).join("") + "</div></div>";
  var ks = mealKindsOf(MEAL.day, days);
  h += '<div class="mrow"><span class="mlab">餐次</span><div class="mopts">' + MEAL_KINDS.map(function(k){
    var ok = ks.indexOf(k.k) >= 0;
    var cnt = ok ? mealRecsOf(MEAL.day, k.k).length : 0;
    return '<button type="button" class="mopt' + (MEAL.meal === k.k ? " on" : "") + '" data-mmeal="' + k.k + '"' + (ok ? "" : " disabled") + ">" +
      esc(k.t) + "<em>" + (ok ? (cnt ? "已选" + cnt + "人" : "未选") : "本餐不统计") + "</em></button>";
  }).join("") + "</div></div>";
  h += '<div class="mnameswrap"><div class="mnames-h"><b>' + esc(mealDayLabel(MEAL.day)) + " " + esc(mealKindName(MEAL.meal)) +
    ' 已登记名单</b><span class="msub2">' + mealRecsOf(MEAL.day, MEAL.meal).length + " 人</span></div>" + mealRecListHtml() + "</div></div>";
  return h;
}

/* ---------- 本期用餐汇总（日期 × 餐次） ---------- */
function mealSumCardHtml(){
  var days = dayList(PERIOD.start, PERIOD.end);
  if(!days.length) return "";
  var h = '<div class="card mealsum" id="mealSumCard"><h3>本期用餐汇总</h3>' +
    '<p class="sub">按「日期 × 餐次」统计已登记人数；点数字看这一餐拆分到每个用餐地点各多少人、都是谁，弹窗里可跳到那一餐继续登记（导出在上方「导出 Excel」）</p>' +
    '<div class="tblwrap"><table class="mealtbl"><thead><tr><th>日期</th>' +
    MEAL_KINDS.map(function(k){ return "<th>" + esc(k.t) + "</th>"; }).join("") + "<th>当日合计</th></tr></thead><tbody>";
  var totals = { breakfast: 0, lunch: 0, dinner: 0 };
  days.forEach(function(d){
    var ks = mealKindsOf(d, days), rowSum = 0;
    h += '<tr><td class="mdaycell">' + esc(mealDayLabel(d)) + " <em>" + esc(mealDayWd(d)) + "</em></td>";
    MEAL_KINDS.forEach(function(k){
      if(ks.indexOf(k.k) < 0){ h += '<td class="moff">—</td>'; return; }
      var n = mealRecsOf(d, k.k).length;
      rowSum += n; totals[k.k] += n;
      h += '<td><button type="button" class="msum' + (n ? " has" : "") + (d === MEAL.day && k.k === MEAL.meal ? " on" : "") +
        '" data-mrecday="' + esc(d) + '" data-mrecmeal="' + k.k + '"><b>' + n + "</b><em>人</em></button></td>";
    });
    h += '<td class="msumtot">' + rowSum + " 人</td></tr>";
  });
  var grand = totals.breakfast + totals.lunch + totals.dinner;
  h += "</tbody><tfoot><tr><td>合计</td>" + MEAL_KINDS.map(function(k){ return "<td>" + totals[k.k] + " 人</td>"; }).join("") +
    "<td>" + grand + " 人</td></tr></tfoot></table></div></div>";
  return h;
}

/* ---------- 迭代 97：汇总表点数字 → 这一餐按用餐地点拆分（各餐厅多少人 + 名单） ---------- */
function mealPlaceSplit(day, meal){
  var recs = mealRecsOf(day, meal).slice().sort(function(a, b){ return mealNameCmp(a.name, b.name); }), map = {}, extra = [];
  recs.forEach(function(r){
    var p = String(r.place || "").trim() || "未填地点";
    if(!map[p]){ map[p] = []; if(MEAL_PLACES.indexOf(p) < 0) extra.push(p); }
    map[p].push(r);
  });
  /* 固定地点在前（0 人也列出来），历史 / 未知地点排在后面 */
  return { total: recs.length, places: MEAL_PLACES.concat(extra), map: map };
}
function mealSumModalHtml(){
  if(!MEAL.sum) return "";
  var day = MEAL.sum.day, meal = MEAL.sum.meal;
  var sp = mealPlaceSplit(day, meal);
  var body = "";
  if(sp.total){
    body = '<div class="msumgrid">' + sp.places.map(function(p){
      var list = sp.map[p] || [];
      var inn = list.length
        ? '<div class="msp-names">' + list.map(function(r){
            var mi = mealRosterInfoOf(r) || {};
            var sub = [mi.house, mi.room_no].filter(Boolean).join(" ");
            return '<span class="msn" title="' + esc(r.name + (sub ? " · " + sub : "")) + '">' + esc(r.name) + "</span>";
          }).join("") + "</div>"
        : '<div class="msp-none">没有登记</div>';
      return '<div class="msp' + (list.length ? " has" : "") + (mealIsSkipPlace(p) ? " skip" : "") + '"><div class="msp-h"><b>' + esc(p) + "</b>" +
        '<span class="msp-c">' + list.length + " 人</span></div>" + inn + "</div>";
    }).join("") + "</div>";
  }else{
    body = '<div class="empty mnone"><b>这一餐还没有登记</b>' +
      (PERIOD.ro ? "往期存档只读，只能查看已有登记" : "点下面按钮去这一餐登记") + "</div>";
  }
  return '<div class="mealmodal mealsummodal" id="mealSumModal">' +
    '<div class="mealmodal-bg" data-msumclose="1"></div>' +
    '<div class="mealmodal-card" role="dialog" aria-modal="true" aria-label="用餐地点拆分">' +
      '<div class="mealmodal-h"><h3>' + esc(mealDayLabel(day)) + ' <em class="mwd">' + esc(mealDayWd(day)) + "</em> · " +
        esc(mealKindName(meal)) + ' <span class="tag ' + (sp.total ? "ok" : "") + '">' + sp.total + " 人</span></h3>" +
      '<button type="button" class="btn sm" data-msumclose="1">关闭</button></div>' +
      '<p class="mealmodal-sub">' + (sp.total
        ? "按用餐地点拆分：共 " + sp.total + " 人，各地点人数和名单如下（点数字看这里）"
        : "按用餐地点拆分") + "</p>" +
      body +
      '<div class="msumfoot"><button type="button" class="btn primary sm2" data-msumgo="1">' +
        (PERIOD.ro ? "查看这一餐名单" : "去这一餐登记 / 查看已登记") + "</button></div>" +
    "</div></div>";
}
function mealPaintSum(){
  var w = $("mealSumWrap");
  if(w) w.innerHTML = mealSumModalHtml();
}
function mealSumGo(){
  if(!MEAL.sum) return;
  var sd = MEAL.sum.day, sm = MEAL.sum.meal;
  MEAL.sum = null;
  MEAL.day = sd; MEAL.meal = sm; MEAL.picked = {};
  mealEnsureSel();
  mealPaint();
  var card = $("mealPickCard") || $("mealArcCard");
  if(card && card.scrollIntoView){ try{ card.scrollIntoView({ behavior: "smooth", block: "start" }); }catch(e2){} }
}

/* ---------- 导出本期用餐汇总（迭代 94） ---------- */
function mealRosterInfoOf(rec){
  var nm = String(rec.name || "").trim();
  var list = MEAL.roster || [];
  for(var i = 0; i < list.length; i++) if(list[i].id === rec.roster_id && String(list[i].name || "").trim() === nm) return list[i];
  for(var j = 0; j < list.length; j++) if(String(list[j].name || "").trim() === nm) return list[j];
  return null;
}
function mealExportSheets(){
  var days = dayList(PERIOD.start, PERIOD.end);
  var cols = mealPlaceCols();
  var sumRows = [["日期", "星期", "早餐（人）", "午餐（人）", "晚餐（人）", "当日合计（人）"]];
  var placeRows = [["日期", "星期", "餐次"].concat(cols).concat(["合计（人）"])];
  var totals = { breakfast: 0, lunch: 0, dinner: 0 }, placeTotals = {};
  cols.forEach(function(p){ placeTotals[p] = 0; });
  days.forEach(function(d){
    var ks = mealKindsOf(d, days), rowSum = 0;
    var sr = [d, mealDayWd(d)];
    MEAL_KINDS.forEach(function(k){
      if(ks.indexOf(k.k) < 0){ sr.push("—"); return; }
      var n = mealRecsOf(d, k.k).length;
      rowSum += n; totals[k.k] += n;
      sr.push(n);
    });
    sr.push(rowSum);
    sumRows.push(sr);
    MEAL_KINDS.forEach(function(k){
      if(ks.indexOf(k.k) < 0) return;
      var recs = mealRecsOf(d, k.k), cnt = {};
      recs.forEach(function(r){
        var p = r.place || "—";
        cnt[p] = (cnt[p] || 0) + 1;
        if(placeTotals[p] != null) placeTotals[p]++;
      });
      placeRows.push([d, mealDayWd(d), k.t].concat(cols.map(function(p){ return cnt[p] || 0; })).concat([recs.length]));
    });
  });
  var grand = totals.breakfast + totals.lunch + totals.dinner;
  sumRows.push(["合计", "", totals.breakfast, totals.lunch, totals.dinner, grand]);
  placeRows.push(["合计", "", ""].concat(cols.map(function(p){ return placeTotals[p]; })).concat([grand]));

  var kindOrder = { breakfast: 1, lunch: 2, dinner: 3 };
  var dayOrder = {};
  days.forEach(function(d, i){ dayOrder[d] = i + 1; });
  var recs = (MEAL.records || []).slice().sort(function(a, b){
    return (dayOrder[a.day] || 99) - (dayOrder[b.day] || 99) ||
      (kindOrder[a.meal] || 9) - (kindOrder[b.meal] || 9) ||
      ((cols.indexOf(a.place) < 0 ? 99 : cols.indexOf(a.place)) - (cols.indexOf(b.place) < 0 ? 99 : cols.indexOf(b.place))) ||
      mealNameCmp(a.name, b.name);
  });
  var detRows = [["日期", "星期", "餐次", "姓名", "楼阁", "房号", "生活老师", "用餐地点", "登记人", "登记时间"]];
  recs.forEach(function(r){
    var m = mealRosterInfoOf(r) || {};
    detRows.push([String(r.day || ""), mealDayWd(r.day), mealKindName(r.meal), r.name || "",
      m.house || "", m.room_no || "", m.teacher_name || "", r.place || "", r.by_name || "", expDT(r.at_time)]);
  });
  return [
    { sheet: "用餐汇总", rows: sumRows, widths: [12, 8, 12, 12, 12, 14] },
    { sheet: "地点汇总", rows: placeRows, widths: [12, 8, 8].concat(cols.map(function(p){ return String(p).length >= 4 ? 10 : 8; })).concat([12]) },
    { sheet: "用餐明细", rows: detRows, widths: [12, 8, 8, 10, 8, 8, 10, 10, 10, 18] }
  ];
}
function mealExport(){
  if(!can("meal.manage")) return toast("没有权限", "bad");
  if(MEAL.loading && !MEAL.loaded) return toast("用餐数据还在读取，稍等一下", "bad");
  var days = dayList(PERIOD.start, PERIOD.end);
  if(!days.length) return toast("这一期还没有设置起止日期，去「期管理」补上后再导出", "bad");
  return expSheetsXlsx("用餐汇总", mealExportSheets());
}

/* ============================================================
   上传解析
   ============================================================ */
function mealClean(v){ return String(v == null ? "" : v).replace(/[\r\n]+/g, " ").replace(/[\s\u3000]+/g, " ").trim(); }
function mealNormHead(s){ return String(s == null ? "" : s).replace(/[\s\u3000]/g, "").replace(/[（）()：:]/g, ""); }
function mealNameOk(s){
  if(!s) return false;
  var t = String(s).replace(/\s/g, "");
  if(!t) return false;
  if(MEAL_SKIP_WORDS[t]) return false;
  if(/^[\d\.\-_]+$/.test(t)) return false;
  if(t.length > 24) return false;
  if(/名单|用餐|合计|总计|小计|人数|统计/.test(t)) return false;
  return true;
}
function mealHeadMap(row){
  var map = {}, cells = (row || []).map(mealNormHead);
  MEAL_HEAD_DEFS.forEach(function(d){
    var k = d[0], al = d[1];
    for(var i = 0; i < cells.length; i++){
      if(!cells[i]) continue;
      for(var j = 0; j < al.length; j++){
        if(cells[i] === al[j]){ map[k] = i; return; }
      }
    }
  });
  if(map.name == null){
    for(var i = 0; i < cells.length; i++) if(cells[i] && (cells[i].indexOf("姓名") >= 0 || cells[i].indexOf("名字") >= 0)){ map.name = i; break; }
  }
  if(map.room_no == null){
    for(var i = 0; i < cells.length; i++) if(cells[i] && cells[i].indexOf("房号") >= 0){ map.room_no = i; break; }
  }
  if(map.house == null){
    for(var i = 0; i < cells.length; i++) if(cells[i] && cells[i].indexOf("楼阁") >= 0){ map.house = i; break; }
  }
  if(map.teacher_name == null){
    for(var i = 0; i < cells.length; i++) if(cells[i] && (cells[i].indexOf("生活老师") >= 0 || cells[i].indexOf("辅导员") >= 0)){ map.teacher_name = i; break; }
  }
  if(map.note == null){
    for(var i = 0; i < cells.length; i++) if(cells[i] && cells[i].indexOf("备注") >= 0){ map.note = i; break; }
  }
  return map;
}
function mealParseRows(arr){
  var rows = (arr || []).filter(function(r){ return Array.isArray(r); });
  var hi = -1, hm = null;
  for(var i = 0; i < Math.min(rows.length, 20); i++){
    var m = mealHeadMap(rows[i]);
    if(m.name != null){ hi = i; hm = m; break; }
  }
  var out = [], seen = {}, skipped = 0;
  function push(x){
    var key = x.name + "|" + (x.room_no || "") + "|" + (x.house || "");
    if(seen[key]){ skipped++; return; }
    seen[key] = 1;
    out.push(x);
  }
  if(hi >= 0){
    for(var r = hi + 1; r < rows.length; r++){
      var row = rows[r];
      var nm = mealClean(row[hm.name]);
      if(!mealNameOk(nm)) continue;
      push({
        name: nm,
        room_no: hm.room_no != null ? mealClean(row[hm.room_no]) : "",
        house: hm.house != null ? mealClean(row[hm.house]) : "",
        teacher_name: hm.teacher_name != null ? mealClean(row[hm.teacher_name]) : "",
        note: hm.note != null ? mealClean(row[hm.note]) : ""
      });
    }
  }else{
    rows.forEach(function(row){
      var nm = "";
      for(var c = 0; c < row.length; c++){
        var v = mealClean(row[c]);
        if(mealNameOk(v)){ nm = v; break; }
      }
      if(nm) push({ name: nm, room_no: "", house: "", teacher_name: "", note: "" });
    });
  }
  out.sort(function(a, b){ return mealNameCmp(a.name, b.name); });
  return { names: out, skipped: skipped };
}
function mealParseText(txt){
  var parts = String(txt || "").split(/[\r\n,，、;；\t]+/);
  var out = [], seen = {}, skipped = 0;
  parts.forEach(function(p){
    var nm = mealClean(p);
    if(!nm) return;
    if(!mealNameOk(nm)){ skipped++; return; }
    if(seen[nm]){ skipped++; return; }
    seen[nm] = 1;
    out.push({ name: nm, room_no: "", house: "", teacher_name: "", note: "" });
  });
  out.sort(function(a, b){ return mealNameCmp(a.name, b.name); });
  return { names: out, skipped: skipped };
}
function mealHandleFile(f){
  if(!f) return;
  MEAL.upErr = "";
  MEAL.pending = null;
  mealPaintUpload();
  var fr = new FileReader();
  fr.onload = function(){
    try{
      var wb = XLSX.read(new Uint8Array(fr.result), { type: "array" });
      var best = null, bestRes = null;
      for(var i = 0; i < wb.SheetNames.length; i++){
        var ws = wb.Sheets[wb.SheetNames[i]];
        if(!ws) continue;
        var arr = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false, blankrows: false });
        var res = mealParseRows(arr);
        if(res.names.length && (!bestRes || res.names.length > bestRes.names.length)){
          best = wb.SheetNames[i]; bestRes = res;
        }
      }
      if(!bestRes || !bestRes.names.length) throw new Error("没有读到姓名，请确认表里有「姓名」列，或第一列是姓名");
      MEAL.pending = { names: bestRes.names, fileName: f.name + (best ? "" : ""), skipped: bestRes.skipped };
      MEAL.upOpen = true;
      mealPaintUpload();
    }catch(e){
      MEAL.upErr = "文件读不了：" + ((e && e.message) || "格式不支持") + "（建议用 Excel 另存为 .xlsx 再试）";
      MEAL.pending = null; MEAL.upOpen = true;
      mealPaintUpload();
    }
  };
  fr.onerror = function(){
    MEAL.upErr = "文件读取出错，换一个再试";
    MEAL.pending = null; MEAL.upOpen = true;
    mealPaintUpload();
  };
  fr.readAsArrayBuffer(f);
}
function mealPasteImport(){
  var ta = $("mealPaste");
  var txt = ta ? String(ta.value || "") : "";
  if(!txt.trim()) return toast("先粘贴姓名（每行一个，或用逗号、顿号隔开）", "bad");
  var res = mealParseText(txt);
  if(!res.names.length) return toast("没有读到有效的姓名", "bad");
  MEAL.pending = { names: res.names, fileName: "粘贴名单", skipped: res.skipped };
  MEAL.upOpen = true; MEAL.upErr = "";
  mealPaintUpload();
}

/* ============================================================
   动作：导入名单 / 确认登记 / 撤销
   ============================================================ */
/* 迭代 95：名单重传后，把已登记记录的 roster_id 按姓名对齐到新名单的 id；
   对不上新名单的加 old- 前缀，避免旧 id 撞到新名单里的别人（uq_meal_records 唯一索引） */
async function mealRealignRecords(){
  var pid = PERIOD.id;
  var recs = await sel("fy_meal_records", "period_id", pid);
  if(!recs || !recs.length) return 0;
  var byName = {};
  (MEAL.roster || []).forEach(function(r){
    var nm = String(r.name || "").trim();
    if(nm && !byName[nm]) byName[nm] = r.id;
  });
  var changed = 0;
  for(var i = 0; i < recs.length; i++){
    var rec = recs[i];
    var nm = String(rec.name || "").trim();
    var want = byName[nm] || ("old-" + rec.roster_id);
    if(want === rec.roster_id) continue;
    try{
      await TB("fy_meal_records").update({ roster_id: want }).eq("id", rec.id);
      changed++;
    }catch(e){
      try{ await TB("fy_meal_records").update({ roster_id: "old-" + rec.id }).eq("id", rec.id); changed++; }catch(e2){}
    }
  }
  return changed;
}

async function mealDoImport(){
  if(!can("meal.manage")) return toast("没有权限", "bad");
  if(PERIOD.ro) return toast("往期存档只读，不能导入", "bad");
  var p = MEAL.pending;
  if(!p || !p.names.length) return;
  if(MEAL.busy) return;
  MEAL.busy = true; MEAL.upErr = "";
  mealPaintUpload();
  var pid = PERIOD.id, now = new Date().toISOString(), by = auth.me ? auth.me.name : "管理员";
  var rows = p.names.map(function(x, i){
    return {
      id: "mr-" + pid + "-" + pad3(i + 1),
      period_id: pid, seq: i + 1, name: x.name,
      room_no: x.room_no || "", house: x.house || "", teacher_name: x.teacher_name || "",
      note: x.note || "", extra: null, created_at: now, created_by: by
    };
  });
  var before = { roster: (MEAL.roster || []).length, records: (MEAL.records || []).length };
  try{
    await TB("fy_meal_roster").delete().eq("period_id", pid);
    await insertRows("fy_meal_roster", rows);
    var got = await sel("fy_meal_roster", "period_id", pid);
    if((got || []).length !== rows.length){
      throw new Error("写入后核对不一致（应有 " + rows.length + " 行，实际 " + ((got || []).length) + " 行）");
    }
    MEAL.roster = mealSortRoster(got);
    var aligned = 0;
    try{ aligned = await mealRealignRecords(); }catch(e0){}
    await mealReloadRecords();
    MEAL.pending = null; MEAL.upOpen = false; MEAL.busy = false; MEAL.upErr = ""; MEAL.loaded = true;
    MEAL.picked = {};
    mealEnsureSel();
    audit("meal.roster", "用餐名单 · " + pid, before, {
      roster: rows.length, records: (MEAL.records || []).length, fileName: p.fileName || "",
      aligned: aligned,
      names: rows.slice(0, 200).map(function(r){ return r.name; })
    });
    mealPaint();
    toast("已导入本期用餐名单 " + rows.length + " 人", "ok");
  }catch(e){
    MEAL.busy = false;
    MEAL.upOpen = true;
    MEAL.upErr = "导入失败：" + ((e && e.message) || "网络异常");
    try{ MEAL.roster = mealSortRoster(await sel("fy_meal_roster", "period_id", pid)); }catch(e2){}
    try{ await mealReloadRecords(); }catch(e3){}
    mealPaint();
    toast(MEAL.upErr, "bad");
  }
}
async function mealConfirm(){
  if(!can("meal.manage")) return toast("没有权限", "bad");
  if(PERIOD.ro) return toast("往期存档只读，不能登记", "bad");
  if(MEAL.busy) return;
  mealEnsureSel();
  var day = MEAL.day, meal = MEAL.meal, place = MEAL.place;
  if(!day || !meal) return toast("先选日期和餐次", "bad");
  if(!place) return toast("请选一个用餐地点", "bad");
  var picks = mealPickedRows();
  if(!picks.length) return toast("请至少勾选一个人名", "bad");
  var now = new Date().toISOString(), ts = Date.now();
  var byId = auth.me ? auth.me.id : "system", byName = auth.me ? auth.me.name : "管理员";
  var rows = picks.map(function(r, i){
    return {
      id: "meal-" + PERIOD.id + "-" + ts + "-" + i + "-" + Math.random().toString(36).slice(2, 6),
      period_id: PERIOD.id, day: day, meal: meal, roster_id: r.id, name: r.name, place: place,
      by_id: byId, by_name: byName, at_time: now
    };
  });
  MEAL.busy = true;
  mealSyncConfirm();
  try{
    await insertRows("fy_meal_records", rows);
    await mealReloadRecords();
    var check = mealTakenMap(day, meal);
    var bad = picks.filter(function(r){ return !mealIsTaken(r, check); });
    MEAL.picked = {};
    MEAL.busy = false;
    if(bad.length) throw new Error("有 " + bad.length + " 人没有保存成功，请重试");
    audit("meal.confirm", "用餐登记 · " + PERIOD.id + " " + day + " " + mealKindName(meal), null, {
      day: day, meal: meal, mealName: mealKindName(meal), place: place, count: rows.length,
      names: rows.map(function(r){ return r.name; })
    });
    mealPaint();
    toast("已登记 " + rows.length + " 人 · " + mealDayLabel(day) + " " + mealKindName(meal) + " · " + place, "ok");
  }catch(e){
    MEAL.busy = false;
    try{ await mealReloadRecords(); }catch(e2){}
    mealPaint();
    var em = (e && e.message) ? e.message : "网络异常";
    /* 迭代 95：唯一索引冲突（同一人同一日同一餐已被别的设备登记）→ 刷新后让用户重选，不直接抛英文报错 */
    if(em.indexOf("UNIQUE constraint failed") >= 0) toast("这几个人里有人刚被别的设备登记过了，已刷新列表，请重新勾选剩下的人", "bad");
    else toast("登记失败：" + em, "bad");
  }
}
async function mealUndo(id){
  if(!can("meal.manage")) return toast("没有权限", "bad");
  if(PERIOD.ro) return toast("往期存档只读，不能撤销", "bad");
  if(MEAL.busy) return;
  var rec = (MEAL.records || []).filter(function(r){ return r.id === id; })[0];
  if(!rec) return;
  if(!window.confirm("撤销「" + rec.name + "」" + mealDayLabel(rec.day) + " " + mealKindName(rec.meal) + "（" + (rec.place || "—") + "）的用餐登记？\n\n撤销后这个人会回到待选列表，可以重新登记。")) return;
  MEAL.busy = true;
  try{
    await TB("fy_meal_records").delete().eq("id", id);
    await mealReloadRecords();
    if((MEAL.records || []).some(function(r){ return r.id === id; })) throw new Error("撤销没有生效，请刷新后重试");
    MEAL.busy = false;
    audit("meal.undo", "用餐登记撤销 · " + PERIOD.id, {
      day: rec.day, meal: rec.meal, mealName: mealKindName(rec.meal), place: rec.place, name: rec.name, roster_id: rec.roster_id
    }, null);
    mealPaint();
    toast("已撤销「" + rec.name + "」的登记", "ok");
  }catch(e){
    MEAL.busy = false;
    try{ await mealReloadRecords(); }catch(e2){}
    mealPaint();
    toast("撤销失败：" + ((e && e.message) || "网络异常"), "bad");
  }
}

/* ============================================================
   事件绑定（委托在 #mealBox 上，重绘不丢）
   ============================================================ */
function mealPickAll(){
  var list = mealFilteredAvail();
  if(!list.length) return;
  list.forEach(function(r){ MEAL.picked[r.id] = 1; });
  mealPaintNames();
}
function mealBind(box){
  box.onclick = function(e){
    var t = e.target;
    if(!t) return;
    if(t.id === "mealFile" || (t.tagName === "INPUT" && t.type === "file")) return;
    var v;
    if(upAttr(t, box, "data-mupopen") != null){
      if(MEAL.busy || PERIOD.ro) return;
      MEAL.upOpen = true; MEAL.upErr = "";
      mealPaintUpload();
      return;
    }
    if(upAttr(t, box, "data-mupclose") != null){
      if(MEAL.busy) return;
      MEAL.upOpen = false; MEAL.upErr = "";
      mealPaintUpload();
      return;
    }
    if(upAttr(t, box, "data-mupcancel") != null){
      if(MEAL.busy) return;
      MEAL.pending = null; MEAL.upErr = "";
      mealPaintUpload();
      return;
    }
    if(upAttr(t, box, "data-muppaste") != null){ if(!MEAL.busy) mealPasteImport(); return; }
    if(upAttr(t, box, "data-mupdo") != null){ mealDoImport(); return; }
    if(upAttr(t, box, "data-mreload") != null){ MEAL.loaded = false; mealLoad(); return; }
    if(upAttr(t, box, "data-mexp") != null){ mealExport(); return; }
    /* 迭代 97：汇总弹窗（各餐厅人数与名单）关闭 / 跳到那一餐 */
    if(upAttr(t, box, "data-msumclose") != null){
      if(MEAL.sum){ MEAL.sum = null; mealPaintSum(); }
      return;
    }
    if(upAttr(t, box, "data-msumgo") != null){ mealSumGo(); return; }
    var dropEl = t;
    while(dropEl && dropEl !== box && !(dropEl.id === "mealDrop")) dropEl = dropEl.parentNode;
    if(dropEl && dropEl !== box){
      var fi = $("mealFile");
      if(fi) fi.click();
      return;
    }
    if((v = upAttr(t, box, "data-mday")) != null){
      if(MEAL.busy) return;
      MEAL.day = v; MEAL.picked = {}; MEAL.sum = null;
      mealEnsureSel();
      mealPaint();
      return;
    }
    if((v = upAttr(t, box, "data-mmeal")) != null){
      if(MEAL.busy) return;
      if(mealKindsOf(MEAL.day).indexOf(v) < 0) return;
      MEAL.meal = v; MEAL.picked = {}; MEAL.sum = null;
      mealPaint();
      return;
    }
    if((v = upAttr(t, box, "data-mplace")) != null){
      MEAL.place = v;
      mealSyncPlace();
      mealSyncConfirm();
      return;
    }
    if((v = upAttr(t, box, "data-mkid")) != null){
      if(MEAL.busy) return;
      if(MEAL.picked[v]) delete MEAL.picked[v]; else MEAL.picked[v] = 1;
      var btn = t;
      while(btn && btn !== box && !(btn.getAttribute && btn.getAttribute("data-mkid") != null)) btn = btn.parentNode;
      if(btn && btn !== box) btn.classList.toggle("on", !!MEAL.picked[v]);
      mealSyncPickInfo();
      mealSyncConfirm();
      return;
    }
    if(upAttr(t, box, "data-mall") != null){ mealPickAll(); return; }
    if(upAttr(t, box, "data-mclear") != null){ MEAL.picked = {}; mealPaintNames(); return; }
    if(upAttr(t, box, "data-mqclear") != null){
      MEAL.q = "";
      var q = $("mealQ"); if(q) q.value = "";
      mealPaintNames();
      return;
    }
    if(upAttr(t, box, "data-mealok") != null){ mealConfirm(); return; }
    if((v = upAttr(t, box, "data-mundo")) != null){ mealUndo(v); return; }
    var rd = upAttr(t, box, "data-mrecday"), rm = upAttr(t, box, "data-mrecmeal");
    if(rd != null && rm != null){
      /* 迭代 97：不再直接跳走，先弹窗看这一餐拆分到每个用餐地点多少人、都是谁 */
      MEAL.sum = { day: rd, meal: rm };
      mealPaintSum();
      return;
    }
  };
  box.oninput = function(e){
    if(e.target && e.target.id === "mealQ"){
      MEAL.q = e.target.value || "";
      mealPaintNames();
    }
  };
  box.onchange = function(e){
    if(e.target && e.target.id === "mealFile"){
      var f = e.target.files && e.target.files[0];
      if(f) mealHandleFile(f);
      try{ e.target.value = ""; }catch(e2){}
    }
  };
  box.addEventListener("dragover", function(e){
    var t = e.target;
    while(t && t !== box && !(t.id === "mealDrop")) t = t.parentNode;
    if(t && t !== box){
      e.preventDefault();
      try{ e.dataTransfer.dropEffect = "copy"; }catch(e2){}
    }
  });
  box.addEventListener("drop", function(e){
    var t = e.target;
    while(t && t !== box && !(t.id === "mealDrop")) t = t.parentNode;
    if(t && t !== box){
      e.preventDefault();
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if(f) mealHandleFile(f);
    }
  });
}
