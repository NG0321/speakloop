# client/ — SpeakLoop 录音页（Member A / A-2）

## 0. 技术栈偏离理由（按契约 §6 / §10.4 与 AI_RULES.md Prompt 0 第 4 条，实施前记录）

`PROJECT_CONTRACT.md` §6 技术栈冻结表把 v1 客户端冻结为「Android Kotlin 或 Flutter（二选一）」。
本次 A-2 任务、团队任务分配、`docs/team_tasks.md` Member A 顺序 2 以及
`docs/client_field_map.md` §2/#4、§7.3 均要求 / 已登记 **React 18 + Vite（移动端 H5）** 录音页。
两者冲突，按「有冲突时以 PROJECT_CONTRACT.md 为准」以及契约 §6
「任何偏离必须先写理由（文件顶部注释或 docs 中记录）再实施」，此处先记录理由再实施：

1. 偏离**仅限客户端形态与构建工具**；契约 §4 数据契约、§4.7 根五字段、枚举取值、
   §5 OIS 规范、§9 匿名合规、§12 验收标准一律不变。本目录不修改
   `PROJECT_CONTRACT.md` / `backend/app/schemas.py` / `api.md` / `backend/` / `data/` / `docs/` 任何文件。
2. 后端冻结方案保持不变：FastAPI + Pydantic v2、numpy conservative trim、
   Whisper small（CPU）、g2p-en、滑动窗口 WPM。本目录只消费 `POST /diagnose`。
3. 选择 Web H5 是为了让 `docs/verification_checklists.md` 模块 1 的验收项
   （飞行模式重试、连续 3 次拿到后端返回、录音中断可恢复、失败时保留本地录音）
   在浏览器里直接观察，且不需要 Android / Flutter SDK。
4. `docs/client_field_map.md` §7.3 写「与契约 §2 冻结表一致、无偏离」，与契约 §6 不符；
   按优先级以 PROJECT_CONTRACT.md §6 为准，故本条如实登记为**有偏离**，不沿用该结论。
5. 若 Captain 要求回到 Kotlin / Flutter，须先改契约 §6 并全员通知后再重写（§13）。

## 1. 版本对齐说明（重要）

本任务附带的 `api.md` 是 v1 早期版本：`POST /diagnose` 只列 3 个请求字段
（`file` / `reference_text` / `scenario_params`）。仓库内已更新的 `api.md`、
`docs/api_endpoint_checklist.md`、`docs/client_field_map.md` §3.1、
`docs/verification_checklists.md` 模块 1 以及 `backend/app/main.py` 的实际签名
一致要求 **5 个 multipart 字段**：

| 字段 | 必填 | 本页行为 |
| --- | --- | --- |
| `file` | 是 | 16kHz 单声道 16-bit PCM WAV，`audio/wav`，占位名 `audio-ref.wav` |
| `session_id` | 是 | 固定 `sess-0001`，匿名，不含个人信息 |
| `reference_text` | 是 | 参考稿输入框，前端先做非空校验 |
| `scenario_params` | 否（本页总是发送） | JSON 字符串，五字段，不含 `reaction_style` |
| `anxiety_before` | 否（本页总是发送） | 1—5 自评，默认 3 |

按优先级 PROJECT_CONTRACT.md 未定义 HTTP 请求字段（§4 只定义响应数据契约），
因此以仓库内 `api.md` + 后端实现 + 模块 1 验收表为准。若只发旧版 3 字段，
后端 `session_id = Form(...)` 会返回 422 `SCHEMA_VALIDATION_ERROR`，
「连续 3 次拿到后端返回」无法通过。本页不发 `transcript` / `session_meta`。

## 2. 启动

```bash
cd client
npm install
npm run dev
```

另开终端启动后端（占位地址 `http://127.0.0.1:8000`）。Vite 把 `/api/*` 代理到后端，
所以浏览器只访问 `http://localhost:5173`，不产生跨域问题。
如需指向其它后端，设置 `VITE_PROXY_TARGET`；生产构建可用 `VITE_API_BASE_URL`
直接指定完整基址（例如 `https://example.invalid/api`），本页不内置任何真实 API Key。

> `getUserMedia` 只在 `localhost` 或 HTTPS 下可用。

## 3. 本页做什么 / 不做什么

做：申请麦克风权限、16kHz 单声道采集、录音计时与状态文案、120 秒上限自动停止、
录完一次性上传 `POST /diagnose`、失败保留本地录音并可点「重试」、
拿到 `DiagnosisResult` 后把完整 JSON 打印到控制台并显示返回编号与成功次数。

不做：实时流式分析（契约 §3.2 / api.md）、报告页 OIS 卡片、训练页、
任何诊断文本的生成 / 补全 / 改写、任何真实用户音频文件名的写入。

## 4. 请求与响应边界

- 响应根对象只读契约 §4.7 五字段：`session_meta` / `transcript` / `items` /
  `skill_states` / `overall_scaffold_level`；本页原样打印，不新增同义字段、不推断状态。
- 统一错误结构 `{ code, message, detail }` 按 `docs/client_field_map.md` §3.3 映射为可读提示；
  `AUDIO_TOO_LONG` / `UNSUPPORTED_AUDIO_TYPE` / `PIPELINE_FAILURE` / 网络中断均保留本地录音。
- 客户端本地态（`elapsedSec` / `phase` / `retryCount` / `pendingBlob`）
  不与契约字段同名，也不写入请求或响应（`client_field_map.md` §3.4）。

## 5. 对应验收（verification_checklists.md 模块 1）

| 验收项 | 本页落点 |
| --- | --- |
| multipart 五字段 | `src/api/diagnose.js` 的 `FormData` |
| 飞行模式出现可点「重试」 | 上传失败进入 `failed` 态，按钮常驻且可点 |
| 录音中断可恢复 | `MediaStreamTrack` 的 `ended` → `已中断，可重录` + 重录按钮 |
| 连续 3 次拿到返回 | 页面「连续拿到后端返回 N 次」计数 + 每次显示 `sess-0001` 形式编号 |
| 录音状态可见 | 状态条明确文案：`录音中` / `已停止` / `上传中` / `上传失败` 等 |
| 失败不清空本地录音 | `pendingBlob` 在失败与重试之间保持不变 |

## 6. 自检

SELF-CHECK: fields=OK | ois=OK | banwords=OK | stack=DEVIATION-DOCUMENTED | anonymous=OK | scope=single-unit

- fields：请求五字段逐字照仓库 `api.md`；响应只读五字段，未改名 / 增删 / 改枚举。
- ois：本页不生成、不改写任何诊断文本，只日志打印后端返回的 DiagnosisResult。
- banwords：禁止词清单只认 PROJECT_CONTRACT.md §5.2，本页不重复定义、不生成建议。
- stack：React 18 + Vite 偏离已按 §6 在本文第 0 节先写理由；后端冻结方案未动。
- anonymous：无真实学校名 / 姓名 / API Key / 个人信息 / 真实音频文件名；
  会话 `sess-0001`，上传占位名 `audio-ref.wav`，人员仅 Member A / Captain。
- scope：只实现录音页一个页面（模块 1），未生成报告页 / 训练页 / 后端模块。

---

## 7. 报告页（Member A 顺序 2 / verification_checklists.md 模块 2）

### 7.1 交付文件
- `src/report/ReportPage.jsx`：纯展示组件，只读渲染 `DiagnosisResult`。
- `src/report/ReportPage.css`：竖屏优先、圆角 + 轻阴影；全部选择器用 `rp-` 前缀并在 `.rp-page` 作用域内重置按钮，不覆盖录音页样式。
- `src/report/mockDiagnosisResult.js`：**DEV-ONLY 静态夹具**。
- `src/App.jsx` / `src/main.jsx`：增量接入（见 7.4）。

### 7.2 mock 数据与「客户端不生成 OIS」的边界（契约 §5、client_field_map.md §4.4）
`docs/client_field_map.md` §4.4 规定客户端不生成、不补全、不改写任何 OIS 文本，报告页只读展示。
本次任务要求写死 2—3 条 mock 用于开发预览，按以下方式隔离，不违反该规则：

1. mock 是**静态字面量**，独立文件、文件头标注 DEV-ONLY；不参与真实响应渲染。
2. 真实路径只读 `App.jsx` 里的 `lastResult`（后端返回的 `DiagnosisResult`），原样传给报告页。
3. mock 仅通过页面上显式的「用演示数据预览报告」按钮注入，且有「演示数据」横幅标识；
   绝不自动混入、覆盖或补全真实结果，不会在无真实数据时伪装成诊断结论。
4. `ReportPage.jsx` 不含任何 OIS 生成 / 补全 / 改写 / 排序推断逻辑，不重复定义禁止词表；
   `items` 严格按后端返回顺序渲染，OIS 三段、`evidence_ref`、`scaffold_level_required` 原样输出。
   降级条目的「（模板生成）」标注随 `observation` 原文自然呈现，`L4` 台阶随原字段呈现，不隐藏、不加工。
5. mock 内 3 条文本自身按契约 §5.1 / §5.2 写合格：三段齐全、`observation` 可由 `time_range`
   回源、`impact` 可检查、`suggestion` 可执行且无 §5.2 禁止词。

### 7.3 与 docs/client_field_map.md 的 UI 差异登记（按契约 §6 先写理由再实施）
| 项 | docs §4.4 建议 | 本次实现 | 理由 |
| --- | --- | --- | --- |
| `severity` | 「不显文字」，作排序依据、每次只高亮 1 条 | 卡片右上角彩色徽章，显示原始枚举值 + 中文等级 | 任务书明确要求按 low/medium/high 分色展示；契约 §4.3 只定义枚举、未禁止展示，docs 优先级低于契约。**未实现排序 / 高亮推断**（契约禁止客户端自行推断状态），保持后端顺序 |
| `dimension` | 四区分组标题 | 卡片头部显示维度标签，单一列表按后端顺序遍历 | 任务书要求「遍历 items 渲染卡片列表」；分组与排序均属客户端推断，不做 |
| `anxiety_before` | 列为训练页自评回显 | 报告页概览卡只读展示，`null` 显示「未填写」 | 任务书明确要求顶部展示；它是 `schemas.py` 的 `SessionMeta` 扩展字段（int 或 None，1—5），非个人信息；docs §6 只禁止展示 `session_id` |
| `session_id` | 不展示 | 不展示（仅控制台日志） | 契约 §9 匿名合规 |

本页未展开 `skill_states`（docs §4.5 明确交训练页），未新增任何契约字段或同义字段。

### 7.4 接入方式（当前无 react-router）
现有 `App.jsx` 是单页条件渲染，并未引入 react-router。为避免新增依赖（本机 Rollup 原生模块被应用控制策略拦截，加依赖无法构建验证），用最小 `view` 状态切换实现等价两页路由：

- `src/main.jsx` 追加 `import './report/ReportPage.css';`（样式统一在入口引入，组件不 import CSS，便于测试渲染）。
- `src/App.jsx` 新增 `view` / `reportData` / `reportIsDemo` 三个本地 UI 态（不与契约字段同名，§3.4）、
  `openReport(payload, isDemo)` 与 `backToRecorder()`，以及所有 hooks 之后的条件 `return <ReportPage .../>`。
- 录音页「后端返回」卡片新增两个按钮：`查看诊断报告`（传 `lastResult`，真实数据）与
  `用演示数据预览报告`（传 `MOCK_DIAGNOSIS_RESULT`，显式 DEMO）。
- 录音页原有录音 / 上传 / 重试 / 计数 / JSON 打印逻辑**一行未改**，模块 1 六项验收不受影响。

若后续要改成真路由：装 `react-router-dom`，拆成 `<Routes>` 下 `/` 与 `/report` 两条 Route，
用 `navigate('/report', { state: lastResult })` 传数据。需 Captain 先冻结路由约定（§13），
且本机需先解除构建策略限制。

### 7.5 对应验收（verification_checklists.md 模块 2）
| 验收项 | 本页落点 |
| --- | --- |
| 点反馈跳到正确时间点 | 「重听此处」按钮 → `console.log` 输出 `seek_to_sec = time_range[0]`，页面显示「已定位到 X.X 秒」 |
| 每条卡片 OIS 三段齐全 | `rp-ois-row` 固定 观察 / 影响 / 建议 三段，原样渲染 |
| 竖屏不用横向滚动读完一条 | `.rp-page` max-width 480px、`overflow-x: hidden`、`overflow-wrap: anywhere`、概览两列自动换行 |
| suggestion 无禁止词 | 客户端只读；mock 3 条已按 §5.2 自检，禁止词清单只引用契约、不重复定义 |
| 证据引用可见 | `证据 audio-ref-0001` 标签，不显示真实音频文件名 |

### 7.6 空 items 降级
`items.length === 0`（当前本地后端即如此）→ 显示「未检测到明显的发音或流利度问题，请继续保持！」，不渲染任何卡片。
该句是 UI 提示，不是 OIS 文本，不含 §5.2 禁止词。

### 7.7 自检
SELF-CHECK: fields=OK | ois=OK | banwords=OK | stack=DEVIATION-DOCUMENTED | anonymous=OK | scope=single-unit

---

## 8. 训练页（Member A 顺序 4 / verification_checklists.md 模块 5）

### 8.1 交付文件
- `src/training/TrainingPage.jsx`：微练习列表、四色掌握矩阵、今日训练聚合，纯读取四端点响应。
- `src/training/TrainingPage.css`：`tp-` 前缀、竖屏优先，作用域 `.tp-page`，不影响录音页 / 报告页样式。
- `src/training/mockTrainingData.js`：**DEV-ONLY 静态夹具**（高焦虑 / 低焦虑两个显式对照 bundle + 两个 submit 响应夹具）。
- `src/api/training.js`：`api.md` §3—§6 四端点封装，统一错误码 → 可读提示。
- `src/App.jsx` / `src/main.jsx`：增量接入（见 8.5）。

### 8.2 四端点与字段边界
| 端点 | 客户端函数 | 请求 | 响应字段（原样读取，不改名 / 不增删） |
| --- | --- | --- | --- |
| `GET /skills` | `fetchSkills` | 无 | `items`（SkillState 列表，含 `status` / `last_score`） |
| `GET /drills` | `fetchDrills` | 无 | `items`（DrillUnit 六字段） |
| `POST /drills/{drill_id}/submit` | `submitDrill` | 路径 `drill_id`；body `session_id`、`passed`（布尔，由「过关 / 没过」按钮产出） | `session_id`、`drill_id`、`skill_state`、`degraded`、`reason` |
| `GET /training/today` | `fetchTrainingToday` | 可选 query `session_id`、`anxiety_before`（取录音页已采集的 1—5 自评） | `session_id`、`drills`、`integration_task`、`reason` |

- `metrics` 为可选字段：仅在调用方显式提供时才发送，客户端不发明指标键；`api.md` §5 注释提到可带 `anxiety_after`，但契约 §7.2 / `client_field_map.md` §7.2 未冻结承载方式，**本次不传**，列为待 Captain 冻结项。
- `duration_sec` 按 `api.md` §4 逐字抄 `int`，单位秒；不按毫秒渲染，不强转 float（§7.1）。
- `session_id` 只作为请求字段 / query 使用，页面**不展示**（契约 §9、`client_field_map.md` §6 匿名合规）。
- 错误码只取 `api.md` 统一表：`INVALID_REQUEST` / `BAD_SCENARIO_PARAMS` / `SCHEMA_VALIDATION_ERROR` / `DRILL_NOT_FOUND` / `PIPELINE_FAILURE`；网络失败归 `NETWORK_FAILURE` 本地提示。

### 8.3 mock 策略（沿用 Captain 已验收的 A-3 策略）
1. 静态字面量，独立文件、文件头 DEV-ONLY 标注；不参与真实响应渲染。
2. 真实路径由 `openLiveTraining()` 并发读三个 GET 端点，把原始响应包装成 `{ skills, drills, today }` 这一**纯 UI 容器**（不是契约对象，不写入任何请求）。
3. 三个演示入口都显式标注 DEV-ONLY，页面顶部有「演示数据」横幅；`MOCK_TRAINING_DATA`（高焦虑，`integration_task=null`）与 `MOCK_TRAINING_DATA_LOW`（低焦虑，有整合任务）是两个**显式对照夹具**，不从 UI 推断焦虑等级、不猜调度规则。
4. demo 下提交直接返回 `MOCK_SUBMIT_PASSED` / `MOCK_SUBMIT_DEGRADED` 两个写死夹具，仅用于刷新矩阵格子与展示 `degraded`；**客户端不模拟状态机**，连续两次不过关的降级由后端 `backend/app/pipeline/` 实现。
5. `DrillUnit` 夹具字段逐字对齐 `data/micro_drills.json`（Member C 只读配置），`related_sub_skill` 在 `/drills` 与 `/training/today` 中逐条一致。
6. `MOCK_SKILLS_AFTER` 是**二次读取 `/skills` 的显式对照夹具**，逐字写出四个 SkillState，仅 `attempts` / `last_score` 数值不同，`status` 与 `mastered` 不动；用于让 D4 前后数值同时可见，客户端不计算差值、不模拟状态机。

### 8.4 四色掌握矩阵边界（关键，不自行推断）
`client_field_map.md` §5.5 / 契约 §12.7 规定 `status` 驱动四色、客户端不得自行推断；`verification_checklists.md` 模块 5 只冻结两色：

| `status` | 本次实现 | 依据 |
| --- | --- | --- |
| `mastered` | 绿（`--tp-mastered`） | 模块 5「过关后状态变绿」 |
| `needs_review` | 黄（`--tp-needs-review`） | 模块 5「连续两次不过关降级…变黄」 |
| `not_started` | 中性占位 A（`--tp-neutral-a`） | 契约未指定配色，**不标语义名** |
| `practicing` | 中性占位 B（`--tp-neutral-b`） | 契约未指定配色，**不标语义名** |

- 四个格子按 `skill_id` 渲染，`status` 原始枚举值只读展示；颜色映射由 CSS class 完成，不含任何「由 mastered / attempts 推断 status」的逻辑。
- `status == "mastered"` 时 `mastered` 必为 true 的一致性由后端保证，客户端不推断、不修正。
- `last_score` 只展示（`toFixed(2)` 仅格式化显示，不计算、不比较、不生成结论），用于 D4 前后对比由人眼读取；`attempts` / `next_review` / `last_practiced` 原样展示。
- **`docs/ux_guideline.md` 与 `docs/interface_freeze.md` 目前不存在**（Member A 顺序 6 / Captain 顺序 2 尚未产出），剩余两色语义名与配色列为**待 Captain 冻结项**；冻结后只需替换两个 CSS 变量与文案，不改任何字段。

### 8.5 接入方式（维持 Captain 拍板：零依赖、view 切换）
- `src/main.jsx` 追加 `import './training/TrainingPage.css';`。
- `src/App.jsx` 新增 `trainingData` / `trainingIsDemo` / `previousSkills` 三个本地 UI 态（§3.4 隔离），`openTraining` / `openLiveTraining` / `refreshTrainingSkills` / `handleSubmitDrill`，以及 hooks 之后的条件 `return <TrainingPage .../>`（多传 `onRefresh` 与 `previousSkills` 两个纯 UI props）。
- 录音页新增一个「训练页」卡片放三个入口按钮；录音 / 上传 / 重试 / 报告页逻辑**一行未改**，模块 1、2 验收不受影响。
- 未引入 `react-router` 或任何新包；未改 `package.json`。

### 8.6 对应验收（verification_checklists.md 模块 5）
| 验收项 | 本页落点 |
| --- | --- |
| 选 5 分紧张时不出现完整演讲任务 | `MOCK_TRAINING_DATA` 的 `integration_task=null`，页面显示「本次未安排完整演讲任务」且不渲染整合任务卡；真实路径 `anxiety_before` 传给 query，是否降难度由后端决定 |
| 微练习数量正确 | 今日训练区显示 `today.drills.length`，高焦虑夹具 3 个、低焦虑夹具 2 个 |
| 字段与 /drills 一致 | 夹具用同一 `DRILL_UNITS` 常量构造 `/drills` 与 `/training/today`，`related_sub_skill` 逐条同源 |
| scaffold 字段合法 | 夹具只出现 `L1` / `L2` / `L3`，卡片标签原样显示 |
| 过关后状态变绿 | 「过关」→ submit 响应 `skill_state` 覆盖同 `skill_id` 格子，`status=mastered` 映射到绿 |
| mastered 与 status 一致性 | 客户端不改这两个字段，夹具中 `status=mastered` 与 `mastered=true` 一致 |
| 连续两次不过关降级 | `degraded===true` 时显示「已降级，降一级再试」；`MOCK_SUBMIT_DEGRADED` 返回 `needs_review` 黄格 |
| last_score 可对比 | 矩阵每格显示「上次得分 X.XX」；「重新读取 /skills」再次调用 `GET /skills`（demo 用 `MOCK_SKILLS_AFTER`），旧值以只读 UI 快照 `previousSkills` 同时显示为「上次读取得分 X.XX」，前后两次数值并排可见；提交后还会用新 `skill_state.last_score` 刷新。客户端不算差值、不生成结论 |

### 8.7 差异与待冻结登记
| 项 | 处理 |
| --- | --- |
| 四色矩阵另两色 | 中性占位，语义名待 `docs/ux_guideline.md` + `docs/interface_freeze.md` 冻结 |
| `anxiety_after` 回传 | `api.md` §5 允许 `metrics` 携带，但契约未冻结承载端点；本次不传，不发明字段 |
| 真 URL 路由 | 沿用 `view` 切换；升级路由需 Captain 先冻结（§13）且本机解除构建策略限制 |
| 本机构建限制 | `npm run build` / `dev` 被应用控制策略拦截（Rollup 原生 `.node`）；改用 `@babel/parser` 语法校验 + `esbuild` + `react-dom/server` 真实渲染验证 |

### 8.8 自检
SELF-CHECK: fields=OK | ois=OK | banwords=OK | stack=DEVIATION-DOCUMENTED | anonymous=OK | scope=single-unit
