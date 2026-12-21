# 营地查房系统 · 工程文档

> 一套给冬令营现场用的查房工具：4 位队长用手机逐房登记，生活老师用手机登记报到，后台实时看全营进度、异常、换房与导出。
> 本文档集是这套系统的**唯一权威说明**，记录它为什么长成现在这样、代码怎么组织、哪些东西可以复用、以及每一轮迭代踩过什么坑。
> 当前基线：**2026-12-21 上午（迭代 83 已上线：页面 1,007,037 字节 md5 `4806dc66…`，`server.py` 17,413 字节不变；队长端「查询」+ 后台「营员查询」结果卡片教练格补教练电话（`leader.js` `ksResHtml`：`tqAttr(m,"coach_phone")` + `a.kstel` `tel:` 可拨号，与生活老师电话同样式，两端共用卡片自动同步；教练搜索仍按姓名）；纯前端改动，库未动，备份 `www/index.html.bak-r82`）；此前迭代 82：页面 1,006,645 字节 md5 `1a27ef42…`，生活老师账号默认带「我的工资」（`accounts.js` `TEACHER_DEF_PERMS = ["wage.own"]` + `teacherDefPerms()` 固定返回常量副本，`createAccount / saveAccount / bulkCreateTeachers` 三处 + `openAccountForm` 默认勾选 / 角色下拉文案 / `applyRole` 切角色重置网格并同步自动带出的登录名；`core.js` `wage.own` 说明改「手机端 / 后台…生活老师账号默认带」）；线上给 29 位生活老师补 `fy_perms(wage.own)` + 29 条 `account.perms` 审计，`许婷婷` `bind_key` 从 王燕淼 改回本人 + 1 条审计（王燕淼 不动），`fy_perms` 58 → 87、审计 934 → 964；备份 `www/index.html.bak-r81`、`chafang.db.bak-20261221-before-r82`；此前迭代 81：页面 1,004,990 字节 md5 `fe639421…`，队长端名下 0 个孩子也能看「工资」页（`leader.js` `leaderBoot` 0 孩子分支放行 `wage`、`renderLeader` 把 `wage` 分派挪到 `!LD.rooms.length` 之前），修许婷婷（27-3 名单 `leader_name` 无她、`fy_wages` 2026-12 夜间 ¥2,750）看不到自己工资，只换前端、库未动；此前迭代 80：页面 1,004,593 字节 md5 `59390bdb…`，后台工资查询「系数」格按内容自动变宽（`leave.js` `wgCoefFit` / `wgCoefFitAll`：中文 13px / 其他 7.2px + 20px，最小 96px、上限 300px；`.wgcoefin` 96px、`.wgcoef` min-width 100px），修兰雨河「10三期开始20」、田文卓「三期开始10」等长备注显示不全，只换前端、库未动；此前迭代 79：页面 1,003,548 字节 md5 `a122a943…`，队长端顶部最前（查房之前）加「查询」页签 + 后台「房间类 → 营员查询」：按营员姓名 / 马甲号 / 教练姓名 / 生活老师姓名 / 房间（楼阁 + 房间号）模糊查本期所有营员，只读；第 30 个权限点 `kid.search`「营员查询」，队长账号默认自动有（`LEAD_DEF_PERMS` + `leaderDefPerms()`），其他账号由管理员在「账号与权限」按人勾；线上给 4 位队长各 2 → 3 项与 `xtt` 28 → 29 项补 `fy_perms(kid.search)` + 5 条 `account.perms` 审计，`fy_perms` 49 → 54、审计 909 → 915；此前迭代 78：页面 989,263 字节 md5 `821b8ed0…`，工资表导入夜间列认「晚上 / 晚班」（`wgDayHead` `/夜|晚/`），线上用原表重导补上 4 位队长 + 10 位 other 共 382 格夜班工资（白天 128 格、夜间 382 格）；此前迭代 77：导入工资表自动给表里没有账号的人建号（`staff` + 仅 `wage.own`，登录名 = 姓名、初始密码 `chafang2026`、首次登录强制改密；预览列明、不合规姓名跳过、权限失败回滚）；只有 `wage.own` 一项权限的账号后台菜单 / 落地页只留「管理类 → 我的工资」，看不到概览 / 营员名单；线上给工资表里 9 个无账号人员补建账号（于文静、宋亮、张文浩、李金健、武博洋、武相旭、王玉婷、赵一含、马博），账号 46、`fy_perms` 49 行、审计 907 条、`fy_staff` 44 行、`fy_wages` 1364 行）；此前迭代 76：后台只读页「我的工资」（第 29 个权限点 `wage.own`，`xtt` 28 项、`张温馨` / `仝海娇` 各 2 项）；迭代 75：工资表「系数」列 + 右上角「导入 Excel」「导出 Excel」；迭代 74 / 73：后台与队长端「不住宿」按生活老师拆组；迭代 72：查房房间头显示生活老师姓名；迭代 71：四页导出 Excel；迭代 70：导师类 4 页权限化；27-3 为 125 人（报名表，`fy_rooms` 0 行、29 位生活老师 `fy_staff.phone` 全有）**

---

## 1. 一分钟认识这套系统

| 项目 | 内容 |
|---|---|
| 业务 | 100 名营员 / 32 间房 / 16 位生活老师 / 4 位队长，一期 5–6 晚 |
| 形态 | 单页 H5，**一个自包含 HTML 文件**（约 983 KB / 1,007,037 字节（迭代 83 线上），零外部请求），PC 后台 + 手机队长端 + 手机生活老师端在同一文件里按角色分流 |
| 后端 | **自托管**：阿里云轻量服务器 + nginx（HTTP 80 / 32221）+ Python/SQLite 兼容数据服务（`server/server.py`），前端仍按原 `.cloud/database/rest` 接口访问（迭代 34 迁入） |
| 登录 | 姓名 + 密码，PBKDF2-SHA256（10 万次）；HTTP 非安全上下文下用纯 JS 回退实现，结果一致；首次登录强制改密 |
| 数据 | SQLite 19 张在用表（业务 15 + 配置 4），业务表都带 `period_id`，一期一份数据（`fy_statuses` / `fy_status_notes` / `fy_room_kinds` 是全局配置除外；`fy_switches` 按期存开关、刷新时间与导师查询可见字段 `tq_fields`）；`fy_members.extra` 存宽表同步来的扩展列（JSON）；`fy_departures` 存返程方式与离营时间；`fy_pickups` 存来程登记（每个孩子一条 `plan_*`）；`fy_wages` 存每人每天白天/夜间工资（**按月**：`month=YYYY-MM` + `day`）；`fy_staff` 存人员联系方式补充与工资系数（系统抓不到电话的人手填后记住；`coef` 列 = 工资表「系数」列手填，迭代 75） |
| 代码 | `src/` 13 个文件（10 个业务模块 + 外壳 + 样式 + 构建脚本）共约 13,351 行；`python src/build.py` 打成 `index.html`（迭代 83 线上 1,007,037 字节，md5 `4806dc66…`） |
| 线上 | **http://dly.wanlonghuaxue.com/**（80，主；A 记录待改到 `47.92.205.226`）· http://47.92.205.226/（80，IP 直连已通）· http://47.92.205.226:32221/（备，需控制台放行 32221）· 仅 HTTP，不开 443；线上页面为迭代 78 版 989,263 字节（md5 `821b8ed0…`），`server.py` 17,413 字节（md5 `d40ae38e…`） |
| 服务器 | 新轻量应用服务器 `b6919dc298b54a8dabc371e70d632f45`（IP `47.92.205.226`，2C1G/30G，到期 2027-01-17）；旧机 `b6959749…`（`39.98.73.25`）因阿里云活动风控已锁定停用 |

## 2. 文档地图

按「先懂业务、再懂数据、最后动代码」的顺序读。

| 文档 | 回答什么问题 | 谁该读 |
|---|---|---|
| [01-业务架构.md](01-业务架构.md) | 这个系统替谁解决什么问题？角色怎么分工？一期从开到结有哪些流程和规则？后台菜单怎么分组？系统边界与部署形态？ | 所有人，尤其产品/运营 |
| [02-数据模型.md](02-数据模型.md) | 数据存在哪 19 张表里？谁是事实、谁是快照？为什么换房不会丢记录？报到为什么单独一张表？开关和刷新时间为什么同表？ | 后端/数据/接手开发 |
| [03-代码工程.md](03-代码工程.md) | 工程拓扑与分层？为什么不用框架？构建、测试、发布怎么做？加一个功能、加一个手机端角色、加一个可配置项要改哪几个文件？ | 接手开发 |
| [04-抽象与复用.md](04-抽象与复用.md) | 这套东西哪些部分可以搬到下一个项目？45 个可复用模式各自的契约和代价（含派生枚举变体、兼容层迁移、可配链式轮询、分组导航、能力回退、无 SSH 远程部署、临时资源注入、字段白名单、宽表安全增量同步、不可撤回的一次性确认、人员×日期成本矩阵、按月成本台账 + 表级导出权限、状态机守卫 + 清空旁路、统计卡可点下钻 + 独立权限点授权、按权限清除已填状态（草稿可删、事实只补）、按权限编辑档案（全字段宽表 + 弹窗表单 + 房间联动 + 差异审计）） | 架构/技术负责人 |
| [05-迭代沉淀.md](05-迭代沉淀.md) | 每一轮需求是怎么落地的？踩了哪些坑？为什么做了这些取舍？ | 所有人，尤其下次改需求前 |
| [06-运维与交接.md](06-运维与交接.md) | 服务器在哪、怎么发版、怎么回滚、开营前查什么、出故障怎么定位？ | 运维/值班/接手人 |
| [README_自托管部署.md](../README_自托管部署.md) | 上线后的地址、服务器目录结构、日常操作命令速查 | 当班管理员 |

> 只想快速上手改代码：读 `03` 的「扩展指南」一节即可。
> 只想判断这套东西能不能复用到别的营地：读 `04` 的「复用检查清单」。
> 只想看今天线上长什么样、怎么重启/备份：读 `06` 和 `README_自托管部署.md`。

## 3. 三分钟跑起来

```bash
# 1. 改源码（src/ 下按模块改，不要直接改 index.html）
# 2. 打包成单文件（产物 index.html + publish/index.html）
cd "E:/wordbuddy产物/2026-12-16-13-14-24/chafang" && python src/build.py
# 3. 本地冒烟（不碰线上库）：复制一份 data/chafang.db 到临时目录，
#    CHAFANG_DB=<副本> CHAFANG_PORT=8788 python server/server.py 起测试服务，再打开 index.html
# 4. 发布：把 publish/index.html 上传覆盖服务器 /opt/chafang/www/index.html（见 06 第 3 节）
```

**自托管发布铁律**：只改 `src/` → 重新构建 → 备份服务器旧 `index.html` → 上传 → 核对 IP:32221 与域名 80 的 md5，并请求一次数据接口确认 `chafang-api` 正常。细节见 `06-运维与交接.md`。

## 4. 关键事实速查

```
期（当前）      27-3 · 2026-12-20 ~ 2026-12-25 · active（27-2 · 2026-12-13 ~ 12-18 · archived）
线上现有        27-3：125 人（报名表，27-3-001 起连续；`fy_rooms` 0 行、房号待补；查房 / 报到 / 来程 / 返程 / 离营 / 换房记录 0）
                27-2：35 人 / 19 间房 / 27 条住宿 / 175 条查房记录 / 2 条房间问题；报到 / 来程 / 返程离营 / 工资四表已清零（12/17 21:51）；fy_staff 15 行；线上库 524,288 字节（迭代 53 迁移后）
                27-3 的 62 间房 teacher_name / teacher_phone 全有值（迁移时从同老师旧房间 / fy_staff 补齐）；extra.coach_phone 待重导带教练电话列的表；飞龙 802 混挂陈通达 / 张腾乐
账号            37 个（管理员 1 + 管理账号 xtt + 队长 4：李波 / 董伟佳 / 王燕淼 / 许婷婷 + 生活老师 29 + 新增 2）/ 权限行 37 条（xtt 27 项，除 `perm.assign` 外全有）
后台菜单        概览 ｜ 管理类（期管理·导入名单·账号与权限·状态与提示词·开关控制·工资查询·导出表格）｜ 导师类（导师房间查询·来程登记·报到登记·返程方式·离营登记）｜ 队长类（空组）｜ 房间类（房间与分房·营员名单·查房进度·换房）｜ 操作日志
权限点          28 个（期管理、导入名单、房间与分房、登记换房、账号与权限、分配权限 `perm.assign`、状态与提示词、工资查询、开关控制、导出表格、导出工资、全营进度、清空重来、修改记录、删除记录、撤销登记、操作日志、本队查房、报到总览、登记报到、清空离营 `leave.clear`、清除登记状态 `status.clear`、修改营员名单 `member.edit`、报到处导师查询 `mentor.lookup`、导师房间查询 `mentor.rooms`、来程登记 `mentor.pickup`、返程方式 `mentor.return`、离营登记 `mentor.leave`）；生活老师不占权限点，数据范围靠 `bind_key`；`perm.assign` 只有 admin 有（`xtt` 缺此项），`mentor.lookup` / 导师类 4 项 / `status.clear` / `member.edit` 等默认不授、由管理员在账号弹窗按人勾选
房间唯一键      楼阁 + 房号：前端业务键 `楼阁|房号`（`roomKey` / `roomKeyOf`），库主键 `期-楼阁-房号`（`fy_rooms.id`，`roomIdOf`），显示「楼阁 房号」（`roomKeyLabel` / `roomDisplay`）；`DB.roomMap` / `DB.roomByNo` 兜底老数据；迁移脚本 `deploy/migrate_r53_roomkey.py`
开关            表 fy_switches（每期每个 key 一行）：check 查房（查房开启/查房完毕）、arrive 报到（开始报到/报到完毕）；默认完毕
刷新时间        fy_switches 同表 key=rt_admin(后台 60) / rt_leader(队长 60) / rt_teacher(老师 90)，秒，范围 5–3600，按当前期保存
导师可见字段    fy_switches key=tq_fields（JSON 数组，34 项可选，默认 5 项：姓名/性别/年龄/楼阁/房号；5 项敏感：证件号、营员手机号、监护人有效证件号、教练联系方式、订单号）
导出表          6 张（①营员每天状态 / ②房间问题 / ③每晚明细 / ④异常汇总 / ⑤换房记录 需 `export.data`；⑥工资 需 `wage.export`，按月导出，导出页可选月份）
数据服务        systemd chafang-api（127.0.0.1:8787）→ SQLite /opt/chafang/data/chafang.db；server.py 17,413 字节 md5 d40ae38e…（迭代 48 起未变）
访问地址        http://dly.wanlonghuaxue.com/（80）· http://47.92.205.226/（80）· http://47.92.205.226:32221/（备）
线上产物        1,007,037 字节 md5 4806dc66b7fae0f84af43a6938c506e2（迭代 83，12/21 11:40 上线；server.py 无改动）
备份            www/index.html.bak-r82（迭代 83 前）；www/index.html.bak-r81 / chafang.db.bak-20261221-before-r82（迭代 82 前）；www/index.html.bak-r80（迭代 81 前）；www/index.html.bak-r79（迭代 80 前）；www/index.html.bak-r78 / chafang.db.bak-20261221-before-r79（迭代 79 前）；www/index.html.bak-r77 / chafang.db.bak-20261221-before-r78（迭代 78 前）；www/index.html.bak-r76 / chafang.db.bak-20261221-before-r77（迭代 77 前）；www/index.html.bak-r75 / chafang.db.bak-20261221-before-r76（迭代 76 前）；www/index.html.bak-r74 / chafang.db.bak-20261221-before-r75（迭代 75 前）；www/index.html.bak-r73 / chafang.db.bak-20261220-before-r74（迭代 74 前）；www/index.html.bak-r72 / chafang.db.bak-20261220-before-r73（迭代 73 前）；www/index.html.bak-r71 / chafang.db.bak-20261220-before-r72（迭代 72 前）；www/index.html.bak-r70 / chafang.db.bak-20261220-before-r71（迭代 71 前）；www/index.html.bak-r69 / chafang.db.bak-20261220-before-r70（迭代 70 前）；www/index.html.bak-r68 / chafang.db.bak-20261220-before-r69（迭代 69 前）；www/index.html.bak-r67 / chafang.db.bak-20261220-before-r68（迭代 68 前）；www/index.html.bak-r66 / chafang.db.bak-20261220-before-r67（迭代 67 前）；www/index.html.bak-r65 / chafang.db.bak-20261220-before-r66（迭代 66 前）；www/index.html.bak-r64 / chafang.db.bak-20261220-before-r65（迭代 65 前）；www/index.html.bak-r63（迭代 64 前）；chafang.db.bak-20261220-before-r63 / www/index.html.bak-r62（迭代 63 前，含清空 27-3 + 重置密码前整库）；before-r62 / bak-r61（迭代 62 前）；before-r61 / bak-r60（迭代 61 前）；before-r60 / bak-r59（迭代 60 前）；before-r59 / bak-r58（迭代 59 前）；before-r58 / bak-r57（迭代 58 前）；before-r57 / bak-r56（迭代 57 前）；before-r56 / bak-r55（迭代 56 前）；before-r55 / bak-r54（迭代 55 前）；before-r54 / bak-r53（迭代 54 前）；before-r53 / bak-r52（迭代 53 前）；before-r52 / bak-r51；before-r51 / bak-r50；before-r50 / bak-r49；before-r49 / bak-r48；before-r48 / bak-r47 / server.py.bak-r47；before-r47 / bak-r46；before-r46 / bak-r45；before-r44 / before-r42 / before-extra / before-okfill-1216 / before-backfill-1216 / before-col；/opt/chafang/deploy/migrate_r53_roomkey.py；本机 backup_cloud_20261216/
```

## 5. 改动纪律

这套系统没有编译期类型检查、没有服务端业务校验，所以每次改动都必须走完这五步，缺一步就可能线上白屏：

1. **只改 `src/`**，绝不手改 `index.html`（下次构建会被覆盖，且容易漏改）
2. **语法自检**：`node -e` 逐个 `new Function(fs.readFileSync(...))` 加载改过的模块
3. **本地冒烟**：副本库起 `server.py` + 无头 Edge CDP 端到端（测试产生的临时数据要清理）
4. **备份 → 上传 → 核对**：备份服务器旧页 → 上传 → 核对 md5 与数据接口
5. **回填文档**：按第 6 节更新受影响的文档与记忆日志

## 6. 文档维护约定（每轮迭代必须执行）

用户明确要求：**从业务架构、代码工程、抽象与复用的角度，所有迭代都要沉淀到文档**。因此每轮改动完成后，除代码外必须回填：

| 文档 | 什么时候必须改 | 改什么 |
|---|---|---|
| `05-迭代沉淀.md` | **每轮必改** | 总览表加一行；关键迭代加卡片（需求原话 → 判断 → 改法 → 坑 → 验证）；新坑进「踩坑手册」顺延编号；改变取舍的进「设计决策记录」 |
| `01-业务架构.md` | 业务流程、角色、权限点、业务规则、菜单分组、系统边界/部署形态有变 | 对应规则表（R 编号顺延）、用例清单、菜单树、非功能/取舍 |
| `02-数据模型.md` | 表结构、字段、索引、权限点清单、只读范围、线上数据状态有变 | 对应表定义、权限点数量、RO_BLOCK 列表、第 8 节真实状态 |
| `03-代码工程.md` | 新增/改名模块、文件行数、构建/发布/测试方式、扩展步骤、技术债有变 | 拓扑与行数、模块职责、全局状态、扩展指南、技术债表 |
| `04-抽象与复用.md` | 出现新的可复用结构或既有模式契约变化 | 新增模式（问题→抽象→契约→代价→复用步骤）、成熟度自评、迁移必答问题 |
| `06-运维与交接.md` | 地址、服务器、服务、发布/回滚/备份流程、故障排查项有变 | 环境表、SOP、风险表、排查表、检查清单 |
| `README.md`（本文） | 速查事实有变 | 第 1、4 节数字与入口；文档地图里的模式数量 |
| `README_自托管部署.md` | 线上地址/结构/日常操作有变 | 对应段落 + 「3.1 功能更新记录」 |
| `.workbuddy/memory/YYYY-MM-DD.md` | 每轮实质改动 | 追加一条：需求、改法、验证、部署结果 |

纪律：

- **文档与代码冲突时以代码为准**，并立刻回来修文档；不允许「代码改完、文档停在旧口径」
- 新增可复用模式时，同步补「契约 / 代价 / 复用步骤」三栏，不要只贴代码
- 发现新坑，先写进 `05` 的「踩坑手册」并编号，再修代码
- 每轮交付时在回复里明确说明「本轮更新了哪几份文档」，接受用户抽查
