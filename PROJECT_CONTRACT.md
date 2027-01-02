# PROJECT_CONTRACT.md — SpeakLoop 项目总协议（唯一事实来源）

> 本文件是 SpeakLoop（AI 英语演讲宝宝级训练助教，第二十届软创大赛赛道一）的**数据契约唯一标准**。
> 任何代码、接口、提示词与本文件冲突时，以本文件为准。
> 队友不需要读懂全部技术细节，只需要记住：**生成前粘 Prompt，生成后开新对话审，字段一律照本文件抄。**

人员一律使用代号：**Captain / Member A / Member B / Member C**，不得出现真实姓名、学校、指导教师姓名。
示例编号一律使用 `sess-0001` 形式，不得出现真实音频文件名或真实个人信息。

---

## 1. 角色与文档地图

| 文档 | 作用 | 谁会用到 |
|---|---|---|
| `PROJECT_CONTRACT.md`（本文件） | 数据契约、OIS 规范、技术栈冻结、降级预案、验收标准的唯一标准 | 全员 |
| `backend/app/schemas.py` | 本文件第 4 节的 Pydantic v2 代码化，逐字段一致 | Member B / Captain |
| `api.md` | HTTP 层契约（请求/响应/错误码/示例） | 全员 |
| `AI_RULES.md` | 每次让 AI 写代码时的操作手册（Prompt 0—4） | 全员 |
| `ai_prompt_rules.md` | AI 生成代码的通用执行 Prompt 与规矩 | 全员 |
| `docs/verification_checklists.md` | 各模块验收清单，可直接粘进 Prompt 4 | 全员 |
| `docs/team_tasks.md` | 四人任务边界、交付物与依赖 | Captain 排期用 |

阅读顺序建议：先看 `AI_RULES.md` 学会流程，再按本文件第 4 节取字段，最后用 `api.md` 对接口。

---

## 2. 技术栈冻结（v1 不得变更）

| 层 | 冻结选型 | 备注 |
|---|---|---|
| 后端语言 | Python 3.11 | 不得改用其他语言 |
| Web 框架 | FastAPI + uvicorn | 异步 v1，无流式 |
| 数据校验 | Pydantic v2 | 所有入参出参必须过 schema |
| 客户端 | React 18 + Vite，移动端 H5，竖屏优先 | 不引入重型框架 |
| 配置数据 | `data/micro_drills.json`（只读） | 微练习单元唯一来源 |
| 状态存储 | v1 内存态 + 可导出的 JSON 快照 | 不接真实数据库，不落真实音频 |
| ASR | 本地 Whisper（可选组件） | 缺失时走降级，见第 8 节 |
| LLM | OpenAI 兼容接口（可配置） | 缺失时走 OIS 模板降级，见第 5.3 节 |

**偏离技术栈必须先由 AI 输出理由并写进本文件变更记录，否则视为不合规。**

---

## 3. 微练习与掌握状态机（D3）

- 微练习单元从 `data/micro_drills.json` 读取，字段见 `api.md` 的 `GET /drills`。
- 状态迁移：`not_started → practicing`（首次提交）；`practicing → mastered`（通过）；任意状态 → `needs_review`（连续两次不过关）。
- 连续两次不过关必须降级任务并置 `status=needs_review`，同时更新 `last_score`。
- `mastered` 为契约 4.4 的独立布尔字段；当 `status == "mastered"` 时 `mastered` 必须为 `True`（由 4.4.1 校验）。

---

## 4. 数据契约（唯一标准）

**通用约定**：所有 `*_id` 为字符串；示例 `session_id` 一律 `sess-0001`；所有时间字段单位为**秒**（float）；所有布尔语义字段用明确命名，禁止用魔法数字。
本节与 `backend/app/schemas.py` **逐字段一致**；`api.md` 的响应示例必须符合本节。

### 4.1 Word（词级转写单元）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `text` | str | 是 | 词面文本 |
| `start` | float | 是 | 起始秒，>= 0 |
| `end` | float | 是 | 结束秒，>= start |
| `confidence` | float | 是 | ASR 置信度，0—1 |
| `low_confidence` | bool | 是 | 是否低置信度词 |

### 4.2 Transcript（一次练习的转写）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `full_text` | str | 是 | 完整转写文本 |
| `words` | list[Word] | 是 | 词级列表，按 start 升序 |
| `language` | str | 否 | 默认 `en` |

> 本节**不含** `session_id` 与 `duration_sec`；会话编号与时长由 `SessionMeta`（4.6）承载。

### 4.3 DiagnosisItem（单条诊断，OIS 三段）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | str | 是 | 诊断项编号，如 `diag-0001` |
| `dimension` | enum | 是 | `pronunciation` \| `fluency` \| `prosody` \| `content`（仅四值） |
| `sub_skill` | str | 是 | 关联子技能编号 |
| `time_range` | [float, float] | 是 | 长度 2，均 >= 0，start <= end，单位秒 |
| `observation` | str | 是 | 观察段，非空非空白，只陈述可复核事实 |
| `impact` | str | 是 | 影响段，非空非空白，必须是可检查的具体后果 |
| `suggestion` | str | 是 | 建议段，非空非空白，必须可执行，不得命中第 5.2 节禁止词 |
| `evidence_ref` | str | 是 | 证据引用 ID，如 `audio-ref-0001`，不得为真实音频文件名 |
| `severity` | enum | 是 | `low` \| `medium` \| `high` |
| `scaffold_level_required` | enum | 是 | `L1` \| `L2` \| `L3` \| `L4` |

> `observation` 与 `time_range` 成对出现：**每一条 observation 都必须带 time_range**，否则 Prompt 2 直接判 FAIL。

### 4.4 SkillState（子技能掌握状态，契约核心字段）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `skill_id` | str | 是 | 子技能编号，与 `data/micro_drills.json` 的 sub_skill 对应 |
| `mastered` | bool | 是 | 是否已掌握；独立布尔字段，不由 status 派生 |
| `attempts` | int | 是 | 练习次数，>= 0 |
| `last_practiced` | str | 是 | 最近练习时间串 |
| `next_review` | str | 是 | 下次复习时间串 |

### 4.4.1 SkillState 扩展字段（v1 允许）

在 4.4 表基础上，允许以下扩展字段，但不得替代 4.4 已有字段：

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `status` | enum | `not_started` \| `practicing` \| `mastered` \| `needs_review` | 驱动前端四色掌握矩阵；当 `status=="mastered"` 时 `mastered` 必须为 True |
| `last_score` | float \| None | 0 <= x <= 1 | 最近一次得分，用于 D4 进步证据的前后对比；未练习时为 None |

### 4.5 ScenarioParams（场景压力参数）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `time_pressure` | float | 是 | 时间压力秒数，>= 0（不是 0—1 比例） |
| `audience_size` | int | 是 | 观众人数，>= 0 |
| `noise_level` | enum | 是 | `quiet` \| `moderate` \| `noisy` |
| `interruption` | bool | 是 | 是否发生打断 |
| `qa_pressure` | bool | 是 | 是否存在问答压力 |

> `reaction_style`（听众反应风格）列为 **v1.1 扩展，v1 不实现**；v1 的压力维度为 `time_pressure` / `audience_size` / `noise_level` / `interruption` / `qa_pressure`。
> 现有字段一律保留，不删除，仅在后续版本追加扩展字段。DrillUnit.duration_sec 在 HTTP 层（api.md）为 int 类型，单位仍为秒；与本节数据契约中的 float 时间字段不冲突，因为 DrillUnit 是 API 层结构，不属于本节数据契约表的字段。

### 4.6 SessionMeta（一次练习的元数据）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `session_id` | str | 是 | 示例 `sess-0001` |
| `created_at` | str | 是 | ISO 8601 时间串，示例数据用固定值 |
| `duration_sec` | float | 是 | 音频时长秒，>= 0 |
| `scenario` | str | 是 | 场景描述字符串 |
| `anonymized` | bool | 否 | 默认 `True`，且必须为 `True`（schema 用 validator 拦截） |

### 4.6.1 SessionMeta 扩展字段（v1 允许）

在 4.6 表基础上，允许以下扩展字段：

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `anxiety_before` | int \| None | 1—5，未采集为 None | 练习前焦虑自评，对应 D1 |
| `anxiety_after` | int \| None | 1—5，未采集为 None | 练习后焦虑自评，对应 D1 |

### 4.7 DiagnosisResult（一次诊断的完整返回，根对象仅五字段）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `session_meta` | SessionMeta | 是 | 见 4.6 |
| `transcript` | Transcript | 是 | 见 4.2 |
| `items` | list[DiagnosisItem] | 是 | 诊断列表，见 4.3 |
| `skill_states` | list[SkillState] | 是 | 技能状态列表，见 4.4 |
| `overall_scaffold_level` | enum | 是 | `L1` \| `L2` \| `L3` \| `L4` |

> 根对象**不含** `overall_score`、`diagnoses`、`generated_at`、`fallback_used`；这些名称不得出现在响应根部。

---

## 5. OIS 规范与禁止词

### 5.1 OIS 三段定义

- **O — Observation（观察）**：可定位（配 time_range）、可复核（基于转写或指标），只陈述事实，不做评价。
- **I — Impact（影响）**：可检查，说明该现象对听众理解、流畅度或结构的具体后果，不能用"可能影响"这类含糊句。
- **S — Suggestion（建议）**：可执行，给出一个具体动作 + 可验证标准，且不得命中 5.2 禁止词。

三段缺一、任一为空、或 suggestion 命中禁止词，均判该诊断不合格。

### 5.2 禁止词清单（全项目唯一定义，其他文档只引用本节）

> 本清单**仅在此处定义一次**。`AI_RULES.md` 与 `ai_prompt_rules.md` 只引用"见 PROJECT_CONTRACT.md 第 5.2 节"，不得另写版本。

| 类别 | 禁止词/短语 |
|---|---|
| A 空泛动词 | 注意、加强、提高、提升、改善、优化、注重、强调 |
| B 模糊程度 | 尽量、尽可能、适当、多、少、基本上、大概、差不多 |
| C 无信息鼓励 | 加油、继续保持、不错、很好、做得好 |
| D 不可执行心理词 | 想想、体会、感受一下、自己琢磨、找感觉 |

命中规则：suggestion 中出现上表任一完整词或短语即视为命中；命中则按 5.3 回退模板。

### 5.3 降级模板

当 LLM 不可用、或 suggestion 命中禁止词时，使用内置模板生成 suggestion：
`在 <time_range 起点> 秒处，把 <原句> 改写为 <具体替代表达>，并朗读 3 遍达到 <可验证标准>。`
降级产生的诊断应在 `observation` 中标注模板来源，并把 `scaffold_level_required` 置为 `L4`。

---

## 6. 焦虑自评与状态适配（D1）

- 前端在练习前采集 `anxiety_before`，练习后采集 `anxiety_after`，写入 `SessionMeta`。
- 高焦虑（4—5）时训练系统应降低任务难度（如缩短时长、去掉完整演讲任务）；**算法由训练系统自行实现，本契约只承载数据**。
- D1 证据：`anxiety_before >= 4` 的会话中，今日训练不出现完整演讲任务。

---

## 7. 仓库目录结构基准

以下为基准路径，**不得在任务文件中引用基准以外的路径**（如旧的 diagnosis / training / frontend 目录）：

```
/workspace
├── PROJECT_CONTRACT.md          # 本文件
├── AI_RULES.md                  # 操作手册（Prompt 0—4）
├── ai_prompt_rules.md           # 通用执行 Prompt
├── api.md                       # HTTP 契约
├── backend/
│   └── app/
│       ├── main.py              # FastAPI 入口，路由装配
│       ├── schemas.py           # 第 4 节的代码化
│       └── pipeline/            # 内容诊断、LLM、音频特征、微练习等流水线模块
├── client/                      # 客户端三页：录音页、报告页、训练页
├── data/
│   └── micro_drills.json        # 微练习单元唯一来源（只读）
└── docs/
    ├── verification_checklists.md
    └── team_tasks.md
```

**`docs/` 下的过程文档（field checklist、interface_freeze、verification_summary、compliance_check、client_field_map、diagnosis_field_checklist、audio_drill_interface、e2e_test_record、ux_guideline、user_test_record、demo_script）为协作过程文档，不改变本节基准结构。**

---

## 8. 降级预案

| 场景 | 行为 |
|---|---|
| LLM 不可用 | OIS 走 5.3 模板，`scaffold_level_required=L4`，仍返回三段齐全 |
| suggestion 命中禁止词 | 回退模板，记录命中原因（内部日志） |
| ASR / 语音输入不可用 | 不崩溃，返回明确提示；流利度特征允许用手动指标，不报错 |
| 空音频或极短音频（<0.5 秒） | 不返回 500，返回可读提示（对应 `EMPTY_REFERENCE_TEXT`） |
| 飞行模式 / 上传失败 | 客户端展示"重试"按钮，保留本地录音状态，不静默失败 |

---

## 9. 人员统一指代

人员一律使用 Captain / Member A / Member B / Member C；会话一律 `sess-0001`。
**本项目为四人团队，Member D 仅作为答辩演示时的备用代号，不设独立人员；实际分工见 `docs/team_tasks.md`。**

匿名与合规：任何文件、日志、示例、答辩材料不得出现真实学校名、成员姓名、指导教师姓名、真实 API Key、真实个人信息或真实音频。Prompt 3 专门审查此项，结论只有 PASS / FAIL。

---

## 10. API 层约定

HTTP 契约全部定义在 `api.md`。v1 全部为**异步、无流式**接口。所有响应错误使用统一结构：
`{ "code": str, "message": str, "detail": object | null }`。
POST /diagnose 采用 multipart/form-data 上传音频，服务端负责转写并生成 session_meta 与 transcript；客户端只传 file / session_id / reference_text / scenario_params / anxiety_before 五个字段。

---

## 11. 设计证据点 D1—D4

| 编号 | 证据点 | 依赖字段 |
|---|---|---|
| D1 | 练习前状态适配（高焦虑降难度） | `anxiety_before` / `anxiety_after` |
| D2 | 即时可执行反馈（OIS 三段齐全、建议可执行） | `DiagnosisItem` |
| D3 | 掌握矩阵与间隔复习（四色显示） | `SkillState.status` |
| D4 | 进步证据（前后数值对比） | `SkillState.last_score`、`anxiety_before/after` |

---

## 12. 验收标准

1. 所有 schema 与第 4 节逐字段一致，Pydantic v2 校验生效（空串、错误枚举、time_range 逆序、anonymized=False、severity 自由字符串、status=mastered 时 mastered=False 均必须被拒）。
2. 每条诊断 OIS 三段齐全，suggestion 不命中 5.2 禁止词。
3. 无 LLM 时仍能产出合格 OIS（降级模板，`scaffold_level_required=L4`）。
4. 所有示例无真实学校、姓名、API Key、个人信息、音频。
5. `docs/verification_checklists.md` 中六个模块的验收项逐条可判定，不出现"运行正常"。
6. `api.md` 中 `GET /skills`、`GET /drills`、`POST /drills/{drill_id}/submit`、`GET /training/today` 四端点必须可被客户端调用，且响应符合 `schemas.py` 对应 schema。
7. `status` 驱动掌握矩阵四色、`last_score` 驱动进步前后对比，客户端不得自行推断。
8. 高焦虑（4—5）会话不出现完整演讲任务；连续两次不过关降级并置 `needs_review`。
9. 本项目为四人团队，人员指代只出现 Captain / Member A / Member B / Member C。

---

## 13. 变更记录

| 版本 | 变更 |
|---|---|
| v1.0 | 初始契约 |
| v1.1 | 补齐四个缺口：(1) SkillState 扩展 status/last_score；(2) SessionMeta 扩展 anxiety_before/after；(3) api.md 新增四个训练端点；(4) ScenarioParams 增加 reaction_style 为 v1.1 扩展说明。 |
| v1.2 | 按第 4 节统一重构：DiagnosisResult 五字段、DiagnosisItem 十字段、dimension 四值、severity 枚举、Word/Transcript/SkillState/SessionMeta 字段对齐；目录结构基准改为 pipeline/main/client/data/docs；明确四人团队。 |
| v1.3 | POST /diagnose 统一为音频上传方案；错误码 400/422 边界明确；字段名 scenario 统一为 scenario_params。 |
| v1.4 | APK 内嵌离线诊断引擎（Chaquopy）：后端源码、FastAPI/uvicorn/Pydantic v2、全部契约字段与 OIS 规则完全不变，仅将手机内嵌 Python 运行时从 3.11 调整为 3.13。理由：Android 平台可用的 pydantic-core 预编译原生 wheel 为 cp313（cp311 无现成 Android wheel，本机亦无 NDK/Rust 工具链交叉编译）；兼容方案：云端/本机独立部署仍用 Python 3.11，两端共用同一份 `backend/app` 源码，API 与 schema 零改动。 |
| v1.5 | HTTP 层扩展（不改变第 4 节任何核心字段/枚举，`schemas.py` 零改动）：`POST /diagnose` 的 `visual_metrics` 可选增加 `framing`（`head`/`half`/`full`），`framing=head` 时视觉诊断跳过手势项；后端按既有 `scenario_params` 对镜头类 OIS 做场景加权（竞赛演讲重眼神、轻手势；报告重肢体语言；面试/口语考试重眼神、轻手势）；客户端每次抓拍改为约 1 秒多帧小视频，仅保存在本机，上传的仍只有聚合数值。 |
| v1.6 | HTTP 层扩展「影子跟读」（不改变第 4 节任何核心字段/枚举，`schemas.py` 零改动）：新增 `POST /shadow/score` 与 `POST /shadow/summary`（详见 api.md 第 8 节）；客户端在本机解码导入视频音轨、按停顿切句并提取声学特征，只上传数值；五维评分（语调/发音清晰/节奏/流利/完整度）的权重 0—5 与过关线 0.30—0.95 由用户在客户端自定义；OIS 与汇总文本仍经 `build_rule_ois_item` 与 5.2 唯一禁止词表生成；B 站等网页链接视频读不到网页声音，降级为文稿切句文本模式（不做原声语调对比，前端如实标注）。报告页新增「本场设定：场合与紧张度怎么影响判定」说明区块（只展示既有规则，不改判定）；同时明确既有差异范围：场合仅通过 `audience_size` 调整镜头参考线（≥100 眼神×1.08、手势×0.7 且手势严重度上限 low；10—99 手势×1.25、表情×1.1；1—9 眼神×1.05、手势×0.85 上限 low；其余四个场合参数与 `anxiety_before` 不改变任何诊断/评分，`anxiety_before≥4` 仅使 `/training/today` 只排 L1/L2 微练习并移除整合任务）。 |
| v1.7 | 仅客户端交互与本机存储调整（不改变第 4 节任何字段/枚举，`schemas.py` 与后端零改动，无新增端点）：(1) 场景选择可取消（再点已选预设或点「取消选择」回默认参数），自定义场景面板可稳定展开，并支持自定义命名保存（本机 `localStorage` 键 `speakloop.scenarios.v1`，最多 12 个、名称 ≤16 字、同名保存视为更新），已存场景以磁贴直接点击套用，可两步确认删除；(2) 开始前确认弹层底部文字替换为「开始录音」按钮，点击后直接进入录音/提词状态（不再有 ready 中间态，模式与取景在点击瞬间确定）；(3) 摄像头镜头录像仍只存本机：单次总时长 ≤120s 时全录，超过则随机保留总长 120s 的多段（每段 ≥30s，约 200kbps），录像随报告存于本机 IndexedDB（仅客户端记录字段 `videos`，不属于第 4 节契约对象），报告页「镜头表现」内可播放并两步确认删除（附空间提示），整份报告亦可两步确认删除并同步清理录音/录像；(4) 视频库条目、本机数据页报告均改为两步内联确认删除，视频库删除文件类条目时一并清除本机保存的文件并给出提示；(5) 我的 / 视频库 / 本机数据页顶部增加返回按钮（本机数据顶栏吸顶）。 |
| v1.8 | HTTP 层与测评引擎增强（不改变第 4 节任何字段/枚举，`schemas.py` 零改动；`/diagnose` 响应仍严格为五字段）：(1) 新增本地演讲参考库 `data/speech_corpus.json`（100 条原创英文演讲段落，10 种文体 × 10，每条带 8 项节奏/语调参考区间与朗读要点，生成脚本 `docs/build_speech_corpus.py`），评析不再只对 5 条通用 benchmark，而是用实测波形计算语速、语调起伏、轻重音对比、语气（句尾上扬比例/下倾）、断句（每口气时长/停顿频率）五维数值，对照对应文体参考区间生成 OIS（`pace→B5/fluency`、`intonation→B6/prosody`、`stress→B2/prosody`、`tone→B7/prosody`、`phrasing→B3/fluency`，全在区间内给 2 条 `low` 亮点；全部经 `build_rule_ois_item` 与 5.2 唯一禁止词表）；(2) 实测证据门控：有效发声 < 0.6 秒（`silent`）→ 只返回 1 条「请开始朗诵」提示条目、`transcript` 为空、`overall_scaffold_level=L4`；只读少量（`sparse`）→「请继续发音」；无法解码（`unknown`）→「请重新录制」；`/drills/{id}/submit` 在这些状态下 `passed=false`、`score=0.0`、`prompt` 为提示语、`evidence_state` 为状态值，不再对静音给高分；`ok` 时语速只取实测值，语速 ≤0 直接 0 分，未启用转写不再把参考稿回显成逐字稿、内容类规则不参与扣分并在 `reasons` 如实标注；(3) 视觉新增 `face_visible_ratio`（画面中能检测到人脸/皮肤区域的帧占比，客户端本地采样），低于 0.25 只返回 1 条 `skill-visual-face`「请正视摄像头」条目（`L1/high`），其余镜头指标不计入；(4) 新增 `POST /polish/script`（api.md 第 9 节）演讲稿润色：逐句删套话/冗词/口头词、拆超 22 词长句、标重读词与断句、可带实测数值出朗读建议；客户端以可选开关展示（本机 `localStorage` 键 `speakloop.polish.on.v1`，默认关），替代并删除了原「在 X 秒处把…改写为…」模板改写卡片（`real_diagnosis.py` 不再无条件产出模板卡）；(5) 新增「从相册导入视频/音频」入口（首页），本机解码为 16k 单声道 WAV 后走同一 `/diagnose` 流程，导入视频会本地抽帧计算 `face_visible_ratio`。 |
| v1.9 | 评析维度选择页升级与报告维度范围（不改变第 4 节任何核心字段/枚举，`schemas.py` 零改动；`/diagnose` 响应仍严格为五字段）：(1) 新增客户端「评析维度选择」一屏（`client/src/dimensions/`），选项文案沿用 `labels.js` 原文逐字不改，12 个编号 A2、B1—B7、C1—C4 原样保留并按 A/B/C 分为三张圆角分组卡（分组标题+一行浅色说明、分组头滚动吸顶、细分割线、字号收一档且每条完整显示不超过两行）；右侧改为方形复选框（选中青绿色填充加勾 `#0d9488`，未选灰色，整行可点，轻微动效），顶部可横滑标签栏展示已选并可点 × 取消，右上角实时「已选 X / 12 项」，另有「推荐组合 / 全选 / 重置」（推荐组合仅默认勾选 A2、B3、B5、B6、C2，不改写任何条目）；列表区独立滚动、主按钮「开始评析」吸底常驻，未选任何一项时置灰并提示「至少选 1 项」，按 `visualViewport` 规避软键盘遮挡；支持浅/深色（`prefers-color-scheme`），青绿色为唯一强调色；选择保存在本机 `localStorage` 键 `speakloop.dimensions.v1`，首页仅把「开始演讲测试」的流程指向该页，首页与报告页的界面本身未改。(2) `POST /diagnose` 新增可选表单字段 `focus_sub_skills`（JSON 数组或逗号分隔的上述编号，api.md 第 2 节）：省略/为空时行为完全不变；传入时 `pipeline/focus_scope.py` 只保留所选编号的条目并按选择页顺序排列，所选但本次无问题的编号用已实测的 `evaluation` 对照区间或参考稿文本补 1 条（A2 查首句套话、B1/B4 如实标注未逐词核对、C1 查首句类型、C2 查顺序词、C3 查例子理由、C4 查冗词长句），全部经 `build_rule_ois_item` 与 5.2 唯一禁止词表；未选编号不出现，视觉镜头项与 `skill-evidence-0001` 始终保留，静音/少量证据门控不受影响；非法 JSON 返回 `INVALID_REQUEST`；评析算法本身与既有诊断模块未改动。 |
