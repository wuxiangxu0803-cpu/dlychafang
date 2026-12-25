/* ============================================================
   查房系统 · 导出五表
   勾选要哪几张 → 合并成一个文件（多分表）或每张一个文件
   数据每次导出时实时从云端取，不写缓存
   ============================================================ */

var EXP = { picked: {}, saved: [], last: null, wageMonth: "" };

/* 每张导出表都挂一个权限点：1–5 要 export.data；6 工资单独要 wage.export（给谁谁才能看、才能导） */
var EXP_TABLES = [
  { k: 1, sheet: "营员每天状态", name: "1-营员每天状态", sub: "一行一个孩子，六晚并排，格子里是状态和备注", perm: "export.data" },
  { k: 2, sheet: "房间问题",     name: "2-房间问题",     sub: "只记房间本身：设施 / 卫生 / 安全，不挂孩子", perm: "export.data" },
  { k: 3, sheet: "每晚明细",     name: "3-每晚明细",     sub: "一行一条记录，方便筛选和排序", perm: "export.data" },
  { k: 4, sheet: "异常汇总",     name: "4-异常汇总",     sub: "只列有异常的孩子，正常的不要", perm: "export.data" },
  { k: 5, sheet: "换房记录",     name: "5-换房记录",     sub: "带原房间老师/队长、新房间老师/队长", perm: "export.data" },
  { k: 6, sheet: "工资",         name: "6-工资",         sub: "按月导出：每人每天白天 / 夜间工资 + 本月合计（需「导出工资」权限）", perm: "wage.export" }
];
function expTables(){
  return EXP_TABLES.filter(function(t){ return !t.perm || can(t.perm); });
}
function expWageMonth(){
  var el = $("exWageMonth");
  var v = el ? String(el.value || "") : "";
  if(lvMonthOk(v)){ EXP.wageMonth = v; return v; }
  if(lvMonthOk(EXP.wageMonth)) return EXP.wageMonth;
  return (typeof lvMonthOk === "function" && lvMonthOk(LV.wm)) ? LV.wm : (typeof lvThisMonth === "function" ? lvThisMonth() : "");
}

var IS_TXT = { fix: "设施", clean: "卫生", safe: "安全" };
var WK = ["日", "一", "二", "三", "四", "五", "六"];

function expInit(){
  expTables().forEach(function(t){ if(EXP.picked[t.k] === undefined) EXP.picked[t.k] = true; });
}
function expPicked(){ return expTables().filter(function(t){ return EXP.picked[t.k]; }); }

/* ---------- 每张表的行数据 ---------- */
function expRows(k, D){
  var days = D.days;
  if(k === 1){
    var head = ["序号", "营员编号", "姓名", "识别码", "性别", "年龄", "楼阁", "房号", "生活老师", "队长"]
      .concat(days.map(function(d){ return md(d); }));
    var map = {};
    D.checks.forEach(function(c){ map[c.member_id + "|" + dOnly(c.day)] = c; });
    var rows = DB.members.map(function(m, i){
      var t = roomMeta(roomKeyOf(m));
      var row = [i + 1, m.id, m.name, m.code || "", m.gender || "", m.age == null ? "" : m.age,
        m.house || "", m.room_no || "", (t && t.teacher_name) || m.teacher_name || "", m.leader_name || ""];
      days.forEach(function(d){
        var c = map[m.id + "|" + d];
        if(!c){ row.push("未查"); return; }
        var s = stName(c.status);
        row.push(c.note ? s + "·" + c.note : s);
      });
      return row;
    });
    return { rows: [head].concat(rows), widths: [5, 12, 10, 8, 5, 5, 11, 7, 10, 8].concat(days.map(function(){ return 14; })) };
  }

  if(k === 2){
    var head2 = ["日期", "楼阁", "房号", "生活老师", "房间队长", "问题类型", "说明", "上报人", "上报时间"];
    var list = D.issues.slice().sort(function(a, b){
      if(dOnly(a.day) !== dOnly(b.day)) return dOnly(a.day) < dOnly(b.day) ? -1 : 1;
      return roomNoCmp(a.room_no, b.room_no);
    });
    var rows2 = list.map(function(x){
      var ik = issueKey(x);
      var t = roomMeta(ik);
      return [dOnly(x.day), houseNorm(x.house) || (t && houseNorm(t.house)) || "", String(x.room_no),
        (t && t.teacher_name) || "", joinLeaders(leaderSetOf(ik)),
        IS_TXT[x.kind] || x.kind, x.note || "", x.by_name || "", fmtTime(x.at_time)];
    });
    return { rows: [head2].concat(rows2), widths: [12, 11, 7, 10, 12, 9, 30, 9, 13] };
  }

  if(k === 3){
    var head3 = ["日期", "星期", "楼阁", "房号", "生活老师", "队长", "营员编号", "姓名", "识别码", "状态", "备注", "查房人", "记录时间"];
    var list3 = D.checks.slice().sort(function(a, b){
      if(dOnly(a.day) !== dOnly(b.day)) return dOnly(a.day) < dOnly(b.day) ? -1 : 1;
      var rc = roomNoCmp(a.room_no, b.room_no);
      if(rc) return rc;
      return String(a.member_name).localeCompare(String(b.member_name));
    });
    var rows3 = list3.map(function(c){
      var ck = roomKey(c.house, c.room_no);
      var t = roomMeta(ck);
      var m = memberById(c.member_id) || {};
      var w = "";
      try{ w = "周" + WK[new Date(dOnly(c.day) + "T00:00:00").getDay()]; }catch(e){}
      return [dOnly(c.day), w, houseNorm(c.house) || (t && houseNorm(t.house)) || "", String(c.room_no),
        (t && t.teacher_name) || "", joinLeaders(leaderSetOf(ck)),
        c.member_id, c.member_name, m.code || "", stName(c.status),
        c.note || "", c.by_name || "", fmtTime(c.at_time)];
    });
    return { rows: [head3].concat(rows3), widths: [12, 5, 11, 7, 10, 12, 12, 10, 8, 6, 30, 9, 13] };
  }

  if(k === 4){
    var head4 = ["日期", "星期", "楼阁", "房号", "营员编号", "姓名", "识别码", "状态", "备注", "查房人", "记录时间"];
    var list4 = D.checks.filter(function(c){ return isBadCheck(c); })
      .sort(function(a, b){ return dOnly(a.day) < dOnly(b.day) ? -1 : dOnly(a.day) > dOnly(b.day) ? 1 : 0; });
    var rows4 = list4.map(function(c){
      var t = roomMeta(roomKey(c.house, c.room_no)), m = memberById(c.member_id) || {}, w = "";
      try{ w = "周" + WK[new Date(dOnly(c.day) + "T00:00:00").getDay()]; }catch(e){}
      return [dOnly(c.day), w, houseNorm(c.house) || (t && houseNorm(t.house)) || "", String(c.room_no),
        c.member_id, c.member_name, m.code || "", stName(c.status),
        c.note || "", c.by_name || "", fmtTime(c.at_time)];
    });
    return { rows: [head4].concat(rows4), widths: [12, 5, 11, 7, 12, 10, 8, 6, 34, 9, 13] };
  }

  if(k === 6){
    if(!can("wage.export")) throw new Error("没有导出工资权限");
    var ym = D.wageMonth || expWageMonth();
    var wDays = lvMonthDays(ym);
    var staff = D.staff || [];
    var wmap = D.wageMap || lvWageMap(ym, D.wages || []);
    var head6 = ["姓名", "身份", "联系方式", "系数"];
    wDays.forEach(function(d){
      var dt = new Date(d + "T00:00:00");
      var tag = (dt.getMonth() + 1) + "/" + dt.getDate() + " 周" + "日一二三四五六".charAt(dt.getDay());
      head6.push(tag + " 白天", tag + " 夜间");
    });
    head6.push("白天合计", "夜间合计", "本月总计");
    var rows6 = staff.map(function(s){
      var row = [s.name, s.roleName || lvRoleName(s.role), s.phone || "", s.coef || ""];
      var sd = 0, sn = 0;
      wDays.forEach(function(d){
        var r = wmap[s.key + "|" + d] || {};
        var a = lvNum(r.day_amt), b = lvNum(r.night_amt);
        sd += (a || 0); sn += (b || 0);
        row.push(a == null ? "" : a, b == null ? "" : b);
      });
      row.push(sd, sn, sd + sn);
      return row;
    });
    return { rows: [head6].concat(rows6), widths: [10, 9, 14, 8].concat(wDays.map(function(){ return 9; }).concat([9, 9, 9])) };
  }

  /* 换房 */
  var head5 = ["生效日", "营员编号", "姓名", "原房间", "原房间生活老师", "原房间队长",
    "新房间", "新房间生活老师", "新房间队长", "原因", "操作人", "登记时间"];
  var list5 = DB.transfers.slice().sort(function(a, b){ return dOnly(a.effective_date) < dOnly(b.effective_date) ? -1 : 1; });
  var rows5 = list5.map(function(t){
    return [dOnly(t.effective_date), t.member_id || "", t.member_name || "",
      t.from_room || "", t.from_teacher || "", t.from_leaders || "",
      t.to_room || "", t.to_teacher || "", t.to_leaders || "",
      t.reason || "", t.by_name || "", fmtTime(t.at_time)];
  });
  return { rows: [head5].concat(rows5), widths: [12, 12, 10, 8, 13, 13, 8, 13, 13, 22, 9, 13] };
}

/* ---------- 取数 ---------- */
async function expLoad(needWage){
  var ch = [], is = [];
  if(can("export.data")){
    ch = await sel("fy_checks", "period_id", PERIOD.id);
    is = await sel("fy_room_issues", "period_id", PERIOD.id);
  }
  await loadData();
  var D = {
    checks: ch.filter(function(c){ return !c.deleted; }),
    issues: is.filter(function(x){ return !x.deleted; }),
    days: dayList(PERIOD.start, PERIOD.end)
  };
  if(needWage){
    var wg = await sel("fy_wages");
    var st = [];
    try{ st = await sel("fy_staff"); }catch(e){ st = []; }
    LV.staff = st || []; LV.staffReady = true;
    D.wages = wg || [];
    D.wageMonth = expWageMonth();
    D.staff = lvStaffList();
    D.wageMap = lvWageMap(D.wageMonth, D.wages);
  }
  return D;
}

/* ---------- 拼工作簿 ---------- */
function expBook(tables, D){
  var wb = XLSX.utils.book_new();
  tables.forEach(function(t){
    var pack = expRows(t.k, D);
    var ws = XLSX.utils.aoa_to_sheet(pack.rows);
    ws["!cols"] = pack.widths.map(function(w){ return { wch: w }; });
    XLSX.utils.book_append_sheet(wb, ws, t.sheet);
  });
  return wb;
}
function expFileName(part){
  var d = new Date();
  return PERIOD.id + "期-" + part + "-" + d.getFullYear() +
    ("0" + (d.getMonth() + 1)).slice(-2) + ("0" + d.getDate()).slice(-2) + ".xlsx";
}
var MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/* 能不能让用户自己挑保存位置（Chrome / Edge 桌面版支持，手机与 Safari 不支持） */
function expCanPickFile(){ try{ return typeof window.showSaveFilePicker === "function"; }catch(e){ return false; } }
function expCanPickDir(){ try{ return typeof window.showDirectoryPicker === "function"; }catch(e){ return false; } }

/* 让用户先选位置：合并→选一个文件；单独→选一个文件夹 */
async function expPickDest(merge){
  if(merge){
    if(!expCanPickFile()) return { kind: "download" };
    try{
      var fh = await window.showSaveFilePicker({
        suggestedName: expFileName("查房台账"),
        types: [{ description: "Excel 工作簿", accept: { [MIME_XLSX]: [".xlsx"] } }]
      });
      return { kind: "file", handle: fh };
    }catch(e){
      if(e && (e.name === "AbortError" || e.name === "NotAllowedError")) return null;
      return { kind: "download" };
    }
  }
  if(!expCanPickDir()){
    return { kind: expCanPickFile() ? "file-each" : "download" };
  }
  try{
    var dh = await window.showDirectoryPicker({ mode: "readwrite", id: "chafang-export", startIn: "downloads" });
    return { kind: "dir", handle: dh };
  }catch(e){
    if(e && (e.name === "AbortError" || e.name === "NotAllowedError")) return null;
    return { kind: expCanPickFile() ? "file-each" : "download" };
  }
}

function expRecord(buf, name){
  EXP.last = { buf: buf, name: name };
  EXP.saved.push({ buf: buf, name: name });
}

/* 写进用户选的文件 */
async function expWriteFile(handle, buf){
  var w = await handle.createWritable();
  await w.write(new Blob([buf], { type: MIME_XLSX }));
  await w.close();
}

/* 写进用户选的文件夹 */
async function expWriteDir(dir, name, buf){
  var fh = await dir.getFileHandle(name, { create: true });
  await expWriteFile(fh, buf);
}

/* 兜底：浏览器默认下载（存到系统「下载」文件夹，无法指定路径） */
function expDownload(buf, name){
  try{
    var blob = new Blob([buf], { type: MIME_XLSX });
    if(window.navigator && window.navigator.msSaveBlob){ window.navigator.msSaveBlob(blob, name); return true; }
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = name; a.style.display = "none";
    try{ document.body.appendChild(a); }catch(e){}
    if(a.click) a.click();
    setTimeout(function(){
      try{ document.body.removeChild(a); }catch(e){}
      try{ URL.revokeObjectURL(url); }catch(e){}
    }, 1200);
    return true;
  }catch(e){
    toast("文件生成失败：" + (e.message || "浏览器不支持"), "bad");
    return false;
  }
}

/* ---------- 执行导出 ---------- */
async function expRun(merge){
  expInit();
  var tables = expPicked();
  if(!tables.length){ toast("先勾选要导出的表", "bad"); return; }

  // 第一步：先让用户挑保存位置（必须在点击后的这几秒内，取完数再弹会被浏览器拒绝）
  var dest = await expPickDest(merge);
  if(!dest) return;                     // 用户点了取消，什么也不做

  var needWage = tables.some(function(t){ return t.k === 6; });
  var b1 = $("exMerge"), b2 = $("exSingle");
  var t1 = b1 ? b1.textContent : "", t2 = b2 ? b2.textContent : "";
  if(b1){ b1.disabled = true; b1.textContent = "正在取数…"; }
  if(b2){ b2.disabled = true; }
  var where = "";
  if($("exInfo")) $("exInfo").innerHTML = '<p class="hint">正在从云端取数，稍等…</p>';
  try{
    var D = await expLoad(needWage);
    var infoParts = [];
    if(can("export.data")) infoParts.push("查房记录 " + D.checks.length + " 条", "房间问题 " + D.issues.length + " 条", "换房 " + DB.transfers.length + " 条", "营员 " + DB.members.length + " 人");
    if(needWage) infoParts.push("工资 " + D.wageMonth + " · " + D.staff.length + " 人");
    var info = infoParts.join(" · ");

    if(merge){
      var wb = expBook(tables, D);
      var buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
      var name = dest.kind === "file" && dest.handle.name ? dest.handle.name : expFileName("查房台账");
      expRecord(buf, name);
      if(dest.kind === "file"){
        await expWriteFile(dest.handle, buf);
        where = "已保存到你选的位置：" + name;
      }else{
        expDownload(buf, name);
        where = "已下载到浏览器的「下载」文件夹：" + name;
      }
      toast("已导出 1 个文件，" + tables.length + " 张表", "ok");
      if($("exInfo")) $("exInfo").innerHTML = '<div class="note ok"><b>合并导出完成</b><br>' +
        esc(where) + "<br>" + esc(tables.map(function(t){ return t.sheet; }).join(" · ")) +
        "<br>" + esc(info) + "</div>";
    }else{
      var placed = [];
      for(var i = 0; i < tables.length; i++){
        var one = expBook([tables[i]], D);
        var b2i = XLSX.write(one, { bookType: "xlsx", type: "array" });
        var nm = expFileName(tables[i].k === 6 && D.wageMonth ? tables[i].name + "-" + D.wageMonth : tables[i].name);
        expRecord(b2i, nm);
        if(dest.kind === "dir"){
          await expWriteDir(dest.handle, nm, b2i);
        }else if(dest.kind === "file-each"){
          // 逐张让用户选（只有第一张还在点击激活期内，后续失败就退成下载）
          try{
            var fh = await window.showSaveFilePicker({
              suggestedName: nm,
              types: [{ description: "Excel 工作簿", accept: { [MIME_XLSX]: [".xlsx"] } }]
            });
            await expWriteFile(fh, b2i);
            nm = fh.name || nm;
          }catch(e2){
            if(e2 && e2.name === "AbortError"){ placed.push("（跳过一张）"); continue; }
            expDownload(b2i, nm);
          }
        }else{
          expDownload(b2i, nm);
        }
        placed.push(nm);
        if(i < tables.length - 1) await new Promise(function(r){ setTimeout(r, 420); });
      }
      if(dest.kind === "dir") where = "已保存到文件夹「" + (dest.handle.name || "所选文件夹") + "」，共 " + placed.length + " 个文件";
      else if(dest.kind === "download") where = "已下载 " + placed.length + " 个文件到浏览器的「下载」文件夹";
      else where = "已导出 " + placed.length + " 个文件";
      toast("已导出 " + placed.length + " 个文件", "ok");
      if($("exInfo")) $("exInfo").innerHTML = '<div class="note ok"><b>单独导出完成</b><br>' +
        esc(where) + "<br>" + esc(placed.join("、")) + "<br>" + esc(info) +
        (dest.kind === "download"
          ? '<br><span class="hint">想在导出前自己挑文件夹，请用电脑上的 Chrome / Edge 打开本页；手机上浏览器只能存到默认下载目录。</span>'
          : "") + "</div>";
    }
  }catch(e){
    if($("exInfo")) $("exInfo").innerHTML = '<div class="note bad"><b>导出失败</b><br>' +
      esc(e && e.message ? e.message : "网络异常，检查后重试") + "</div>";
  }
  if(b1){ b1.disabled = false; b1.textContent = t1 || "合并导出（一个文件）"; }
  if(b2){ b2.disabled = false; b2.textContent = t2 || "单独导出（每表一个文件）"; }
}

/* ---------- 页面 ---------- */
function viewExport(){
  if(!can("export.data") && !can("wage.export")) return '<div class="empty"><b>没有导出权限</b>找管理员开「导出表格」或「导出工资」这一项</div>';
  expInit();
  var tables = expTables();
  var days = dayList(PERIOD.start, PERIOD.end);
  var n = expPicked().length;
  var marks = ["①","②","③","④","⑤","⑥"];
  var rows = tables.map(function(t){
    return '<label class="exrow"><input type="checkbox" id="exC' + t.k + '" data-ex="' + t.k + '"' +
      (EXP.picked[t.k] ? " checked" : "") + '><span><b>' + esc(marks[t.k-1] || (t.k + ".")) + " " + esc(t.sheet) +
      "</b><em>" + esc(t.sub) + "</em></span></label>";
  }).join("");
  var wm = (typeof expWageMonth === "function" && lvMonthOk(LV.wm)) ? LV.wm : (typeof lvThisMonth === "function" ? lvThisMonth() : "");
  var wageOpt = can("wage.export")
    ? '<div class="wgbar" style="margin-top:10px"><label for="exWageMonth"><b>工资月份</b></label>' +
      '<input type="month" id="exWageMonth" class="wgmon" value="' + esc(EXP.wageMonth || wm) + '">' +
      '<span class="hint">工资按整月导出（选中月份 1 号到月底，每天白天 / 夜间 + 本月合计）；改月份后再点导出</span></div>'
    : "";
  return '<div class="hd"><div><h2>导出表格</h2><p>' + esc(PERIOD.label) + " · " + days.length +
      " 晚 · 营员 " + DB.members.length + " 人 · 房间 " + DB.rooms.length + " 间</p></div></div>" +
    '<div class="card"><h3>第一步 · 选要哪几张</h3>' +
      '<p class="sub">勾上的才会导出。可以多张全要，也可以只要一两张。</p>' +
      '<div class="exlist" id="exList">' + rows + "</div>" + wageOpt +
      '<div class="bar" style="margin-top:10px"><button class="btn sm" id="exAll">全选</button>' +
        '<button class="btn sm" id="exNone">全不选</button>' +
        '<span class="excnt" id="exCnt">已选 ' + n + " 张</span></div>" +
    "</div>" +
    '<div class="card"><h3>第二步 · 存到哪里、怎么导</h3>' +
      '<p class="sub">合并适合存档和发给园长；单独适合分头发给不同的人，比如只把换房表发给生活老师。</p>' +
      '<div class="bar" style="margin-top:2px">' +
        '<button class="btn primary" id="exMerge" style="flex:1">合并导出（一个文件）</button>' +
        '<button class="btn" id="exSingle" style="flex:1">单独导出（每表一个文件）</button>' +
      "</div>" +
      '<p class="hint" style="margin-top:10px">' +
        (expCanPickFile()
          ? "<b>点按钮会先弹出系统的保存窗口，位置自己挑。</b>合并导出选一个文件存哪；单独导出选一个文件夹，几个文件都放进去。点取消就什么都不导。"
          : "<b>这个浏览器不支持自己选位置</b>，文件会存到系统的「下载」文件夹。想在导出前自己挑文件夹，请用电脑上的 Chrome 或 Edge 打开本页。") +
      "</p>" +
      '<p class="hint">导出时实时从云端取最新数据。手机微信里可能不给下载文件，建议用手机浏览器打开，或在电脑上导。</p>' +
      '<div id="exInfo" style="margin-top:10px"></div>' +
    "</div>";
}

function wireExport(){
  expInit();
  expTables().forEach(function(t){
    var cb = $("exC" + t.k);
    if(cb) cb.onchange = function(){ EXP.picked[t.k] = !!cb.checked; expCount(); };
  });
  var wm = $("exWageMonth");
  if(wm) wm.onchange = function(){ if(lvMonthOk(wm.value)){ EXP.wageMonth = wm.value; LV.wm = wm.value; } else { wm.value = expWageMonth(); } };
  var all = $("exAll"), none = $("exNone"), m = $("exMerge"), s = $("exSingle");
  if(all) all.onclick = function(){
    expTables().forEach(function(t){
      EXP.picked[t.k] = true;
      var c = $("exC" + t.k); if(c) c.checked = true;
    });
    expCount();
  };
  if(none) none.onclick = function(){
    expTables().forEach(function(t){
      EXP.picked[t.k] = false;
      var c = $("exC" + t.k); if(c) c.checked = false;
    });
    expCount();
  };
  if(m) m.onclick = function(){ expRun(true); };
  if(s) s.onclick = function(){ expRun(false); };
}
function expCount(){
  var n = expPicked().length;
  if($("exCnt")) $("exCnt").textContent = "已选 " + n + " 张";
  var m = $("exMerge"), s = $("exSingle");
  if(m) m.textContent = n > 1 ? "合并导出（一个文件 " + n + " 张表）" : "合并导出（一个文件）";
  if(s) s.textContent = n > 1 ? "单独导出（" + n + " 个文件）" : "单独导出（一个文件）";
}

/* ============================================================
   单表快捷导出（迭代 71）：来程 / 报到 / 返程 / 离营四个后台页右上角「导出 Excel」
   只导出当前这一页的全量名单（和页面表格同一口径、同一排序），不走「导出表格」页的勾选流程。
   rows：二维数组（第一行是表头）；widths：列宽；sheet / part：工作表名与文件名片段
   ============================================================ */
function expDT(iso){
  if(!iso) return "";
  var d = new Date(iso);
  if(isNaN(d.getTime())) return String(iso).replace("T", " ").slice(0, 16);
  return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2) +
    " " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
}
function expSafeSheet(s){
  return String(s || "导出").replace(/[\\\/\?\*\[\]:]/g, "").slice(0, 31) || "导出";
}
function expQuickXlsx(sheet, part, rows, widths){
  if(typeof XLSX === "undefined" || !XLSX.utils){
    toast("导出组件没加载出来，刷新页面再试", "bad");
    return false;
  }
  try{
    var wb = XLSX.utils.book_new();
    var ws = XLSX.utils.aoa_to_sheet(rows);
    if(widths && widths.length) ws["!cols"] = widths.map(function(w){ return { wch: w }; });
    XLSX.utils.book_append_sheet(wb, ws, expSafeSheet(sheet));
    var buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    var name = expFileName(part || sheet || "导出");
    expDownload(buf, name);
    toast("已导出 " + Math.max(0, rows.length - 1) + " 行：" + name, "ok");
    return true;
  }catch(e){
    toast("导出失败：" + (e && e.message ? e.message : "浏览器不支持"), "bad");
    return false;
  }
}

/* ============================================================
   多表快捷导出（迭代 94）：一次导出多个工作表（用餐汇总等）
   sheets：[{ sheet: 工作表名, rows: 二维数组（第一行表头）, widths: 列宽 }]
   文件名与下载复用 expFileName / expDownload，工作表名走 expSafeSheet
   ============================================================ */
function expSheetsXlsx(part, sheets){
  if(typeof XLSX === "undefined" || !XLSX.utils){
    toast("导出组件没加载出来，刷新页面再试", "bad");
    return false;
  }
  var list = (sheets || []).filter(function(s){ return s && s.rows && s.rows.length; });
  if(!list.length){ toast("没有可导出的数据", "bad"); return false; }
  try{
    var wb = XLSX.utils.book_new();
    list.forEach(function(s){
      var ws = XLSX.utils.aoa_to_sheet(s.rows);
      if(s.widths && s.widths.length) ws["!cols"] = s.widths.map(function(w){ return { wch: w }; });
      XLSX.utils.book_append_sheet(wb, ws, expSafeSheet(s.sheet));
    });
    var buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    var name = expFileName(part || "导出");
    expDownload(buf, name);
    var n = 0;
    list.forEach(function(s){ n += Math.max(0, s.rows.length - 1); });
    toast("已导出 " + list.length + " 个工作表（共 " + n + " 行）：" + name, "ok");
    return true;
  }catch(e){
    toast("导出失败：" + (e && e.message ? e.message : "浏览器不支持"), "bad");
    return false;
  }
}
