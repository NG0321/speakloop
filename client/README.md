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
