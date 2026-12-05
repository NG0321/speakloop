# client_field_map.md — Member A 三页字段映射清单



## 0. 一页结论

三页各自只消费自己那部分字段，字段一律照契约抄，客户端**不新增同义字段、不自行推断状态**：

| 页面  | 端点                                                                                       | 请求侧字段            | 响应侧根结构                  |
| --- | ---------------------------------------------------------------------------------------- | ---------------- | ----------------------- |
| 录音页 | `POST /diagnose`                                                                         | 5 个 multipart 字段 | `DiagnosisResult`（仅五字段） |
| 报告页 | `POST /diagnose`                                                                         | 同上               | `DiagnosisResult`（仅五字段） |
| 训练页 | `GET /skills` / `GET /drills` / `POST /drills/{drill_id}/submit` / `GET /training/today` | 见 §5             | 各自 `{ items }` 或聚合结构    |

判断标准：一个没耐心的同学，竖屏不横向滚动，30 秒内录完并看懂第一条建议（OIS 三段）。

---

## 1. 数据来源总览

| 页面  | 端点                               | 客户端传入                                                                           | 客户端读取                                                                               | schema 依据                 |
| --- | -------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------- |
| 录音页 | `POST /diagnose`                 | `file` / `session_id` / `reference_text` / `scenario_params` / `anxiety_before` | 统一错误结构或 `DiagnosisResult`                                                           | §4.5 / §4.7 / `api.md` §2 |
| 报告页 | `POST /diagnose`                 | 不额外传参（复用录音页响应）                                                                  | `session_meta` / `transcript` / `items` / `skill_states` / `overall_scaffold_level` | §4.1—4.7                  |
| 训练页 | `GET /skills`                    | 无                                                                               | `{ items: SkillState[] }`                                                           | §4.4 + §4.4.1             |
| 训练页 | `GET /drills`                    | 无                                                                               | `{ items: DrillUnit[] }`                                                            | `api.md` §4               |
| 训练页 | `POST /drills/{drill_id}/submit` | `drill_id`（路径）＋ `session_id` / `passed` / `metrics`                             | `session_id` / `drill_id` / `skill_state` / `degraded` / `reason`                   | `api.md` §5               |
| 训练页 | `GET /training/today`            | `session_id`（可选） / `anxiety_before`（可选）                                         | `session_id` / `drills` / `integration_task` / `reason`                             | `api.md` §6               |

> 客户端**不传** `transcript` 或 `session_meta`（`api.md` §2 明确由服务端生成）。

---

## 2. 全局字段级硬约束核对（逐条落地）

| #   | 约束                                                                                                | 出处                      | 客户端处理 / 本清单位置                    |
| --- | ------------------------------------------------------------------------------------------------- | ----------------------- | -------------------------------- |
| 1   | 字段名、层级、必填项、类型逐字段一致，不得改名、不得新增同义字段                                                                  | 本次指令 1；契约 §4；Prompt G 1 | 全文表格按 `schemas.py` 逐字抄写；§6 列出禁止项 |
| 2   | OIS 三段完整，`observation` 带 `time_range`（长度 2、`start <= end`），三段非空                                   | 本次指令 2；契约 §5.1          | §4.4 十个字段逐行登记；§4.7 卡片交互          |
| 3   | `suggestion` 命中禁止词则回退模板：`observation` 标注模板来源、`scaffold_level_required=L4`                         | 本次指令 3；契约 §5.3          | §4.4 / §6；本文不重复定义禁止词             |
| 4   | 技术栈 React 18 + Vite（移动端 H5）、FastAPI + Pydantic v2                                                 | 本次指令 4；契约 §2            | 文件头声明；本次无偏离                      |
| 5   | 无真实学校名/姓名/API Key/音频；人员 Captain / Member A / Member B / Member C；会话 `sess-0001`                   | 本次指令 5；契约 §9            | §6；示例编号见 §3—§5                   |
| 6   | `Word.confidence` 必填 float；`Transcript.words` 按 `start` 升序；`DiagnosisResult` 根仅五字段；时间单位全是秒（float） | 本次指令 6                  | §2 a—j、§4.1 / §4.3 / §4.4        |
| a   | `Word.confidence` 拿不到时显式给 `1.0`，不得传 `None`                                                        | Prompt 0 第 10.a         | §4.3                             |
| b   | `Word.low_confidence` 由 pipeline 按阈值判定，客户端不编造                                                     | Prompt 0 第 10.b         | §4.3                             |
| c   | `DiagnosisResult.items` 与 `skill_states` 是必填 list，空时传 `[]`，不能省略                                   | Prompt 0 第 10.c         | §4.1 / §4.6                      |
| d   | `Transcript.words` 必须按 `start` 升序                                                                 | Prompt 0 第 10.d         | §4.3                             |
| e   | 所有时间字段单位是秒（float），不是毫秒                                                                            | Prompt 0 第 10.e         | §4.1 / §4.3 / §4.4；冲突说明见 §7      |
| f   | `evidence_ref` 用 `audio-ref-0001` 格式；诊断 `id` 用 `diag-0001` 格式；不得写真实音频文件名                          | Prompt 0 第 10.f         | §4.4 / §6                        |
| g   | `SessionMeta.anonymized` 显式写 `True`，不依赖默认值                                                        | Prompt 0 第 10.g         | §4.2                             |
| h   | `SessionMeta.created_at` 用 ISO 8601，示例固定值 `"2026-01-01T00:00:00Z"`                                | Prompt 0 第 10.h         | §4.2                             |
| i   | 禁止词命中时内部日志至少记录：命中的词、原始 `suggestion`、替换后的模板 `suggestion`                                           | Prompt 0 第 10.i         | §6（属后端日志，客户端不生成诊断）               |
| j   | 降级模板生成的 `suggestion` 必须在 `observation` 注明「（模板生成）」，并置 `scaffold_level_required=L4`                 | Prompt 0 第 10.j         | §4.4 / §6                        |

---

## 3. 录音页字段映射（`POST /diagnose` 请求）

### 3.1 请求五字段（`multipart/form-data`）

| 字段                | 类型         | 必填  | UI 控件     | 客户端动作                   | 约束                                                                   |
| ----------------- | ---------- | --- | --------- | ----------------------- | -------------------------------------------------------------------- |
| `file`            | UploadFile | 是   | 录音按钮 + 计时 | 录完一次性上传，不做实时分析          | 建议 16kHz、≤120 秒；超长 → `AUDIO_TOO_LONG`；非音频 → `UNSUPPORTED_AUDIO_TYPE` |
| `session_id`      | str        | 是   | 无（客户端生成）  | 生成 `sess-0001` 形式并随表单发送 | 匿名，不含个人信息                                                            |
| `reference_text`  | str        | 是   | 参考稿输入框    | 非空校验后发送                 | 空或纯空白 → `EMPTY_REFERENCE_TEXT`                                       |
| `scenario_params` | JSON str   | 否   | 场景设置（可折叠） | 序列化为 JSON 字符串           | 结构见 §3.2；不合法 → `BAD_SCENARIO_PARAMS`                                 |
| `anxiety_before`  | int        | 否   | 1—5 自评    | 练习前采集并随请求发送             | 1—5；越界 → `INVALID_REQUEST`                                           |

> `session_meta` / `transcript` **不是请求字段**，客户端不传转写文本（`api.md` §2）。

### 3.2 `scenario_params` 子结构（`ScenarioParams`，契约 §4.5，五字段均必填）

| 字段              | 类型 / 枚举                          | UI 控件  | 约束                     |
| --------------- | -------------------------------- | ------ | ---------------------- |
| `time_pressure` | float                            | 限时秒数输入 | ≥ 0，**单位是秒，不是 0—1 比例** |
| `audience_size` | int                              | 观众人数   | ≥ 0                    |
| `noise_level`   | `quiet` \| `moderate` \| `noisy` | 单选     | 仅三值                    |
| `interruption`  | bool                             | 开关     | —                      |
| `qa_pressure`   | bool                             | 开关     | —                      |

> `reaction_style` 是 v1.1 扩展，**v1 不实现**，客户端不得出现该字段（契约 §4.5）。

### 3.3 统一错误结构与错误码 → UI

响应错误统一为 `{ "code": str, "message": str, "detail": object | null }`（`api.md` 头部 / 契约 §10）。

| code                      | HTTP | 录音页 UI 处理                     |
| ------------------------- | ---- | ----------------------------- |
| `INVALID_REQUEST`         | 400  | 提示检查表单（含 `anxiety_before` 越界） |
| `EMPTY_REFERENCE_TEXT`    | 400  | 定位到参考稿输入框，提示补一句英文             |
| `BAD_SCENARIO_PARAMS`     | 400  | 展开场景设置，提示参数取值不合法              |
| `AUDIO_TOO_LONG`          | 413  | 提示录短一点，保留本地录音                 |
| `UNSUPPORTED_AUDIO_TYPE`  | 415  | 提示重录，保留本地录音                   |
| `SCHEMA_VALIDATION_ERROR` | 422  | 提示重试                          |
| `PIPELINE_FAILURE`        | 500  | 提示稍等重试，保留本地录音                 |

> 飞行模式 / 上传失败：展示可点的「重试」按钮，**保留本地录音状态**，不静默失败（契约 §8、`verification_checklists.md` 模块 1）。

### 3.4 客户端本地态（非契约字段，隔离说明）

录音计时秒数、录音状态（录音中 / 停止 / 上传中 / 失败）、待重试的本地音频引用、重试次数等，**属于客户端本地 UI 态，不写入请求/响应，不构成数据契约字段，不得与契约字段同名或作为其别名**。

---

## 4. 报告页字段映射（`POST /diagnose` 响应 `DiagnosisResult`）

### 4.1 根对象（**仅五字段**，契约 §4.7）

| 字段                       | 类型                           | UI 位置       | 客户端动作     |
| ------------------------ | ---------------------------- | ----------- | --------- |
| `session_meta`           | SessionMeta                  | 顶部小字条       | 见 §4.2    |
| `transcript`             | Transcript                   | 「查看逐字稿」折叠区  | 见 §4.3    |
| `items`                  | list[DiagnosisItem]          | OIS 卡片列表主体  | 见 §4.4    |
| `skill_states`           | list[SkillState]             | 报告页不展开，交训练页 | 见 §4.5    |
| `overall_scaffold_level` | `L1` \| `L2` \| `L3` \| `L4` | 顶部台阶横幅      | 决定训练页难度入口 |

> 根对象**不得出现** `overall_score` / `diagnoses` / `generated_at` / `fallback_used`（契约 §4.7）。`items` 与 `skill_states` 必填，空时是 `[]`，不能省略（Prompt 0 第 10.c）。

### 4.2 `SessionMeta`（§4.6 五字段 + §4.6.1 扩展字段）

| 字段               | 类型 / 约束                                    | UI 位置           | 客户端动作                                |
| ---------------- | ------------------------------------------ | --------------- | ------------------------------------ |
| `session_id`     | str，示例 `sess-0001`                         | 不进 UI，仅日志 / 回链  | 匿名，不展示                               |
| `created_at`     | str，ISO 8601 固定示例 `"2026-01-01T00:00:00Z"` | 顶部小字 / 历史列表     | 只格式化显示，不改值                           |
| `duration_sec`   | float，≥ 0，**秒**                            | 顶部小字「本次 12.5 秒」 | 显示带单位，不做毫秒换算                         |
| `scenario`       | str                                        | 顶部小字            | 只读展示                                 |
| `anonymized`     | bool，**必须为 True**                          | 不进 UI           | 客户端断言为 `true`；后端 validator 已拦截 False |
| `anxiety_before` | int \| None，1—5                            | 训练页自评回显         | 见 §5.6                               |
| `anxiety_after`  | int \| None，1—5                            | 训练页自评回显         | 见 §5.6；写入端点待确认（§7）                   |

### 4.3 `Transcript` / `Word`（§4.1—4.2）

| 字段                       | 类型 / 约束                     | UI 位置   | 客户端动作                                      |
| ------------------------ | --------------------------- | ------- | ------------------------------------------ |
| `transcript.full_text`   | str                         | 逐字稿折叠区  | 只读展示                                       |
| `transcript.words`       | list[Word]，**按 `start` 升序** | 逐字稿内可点词 | 客户端按 `start` 升序渲染；点击词 → seek 到该词 `start` 秒 |
| `transcript.language`    | str，默认 `en`                 | 不展示     | v1 仅英语                                     |
| `words[].text`           | str，`min_length=1`          | 逐字稿词面   | 只读展示                                       |
| `words[].start`          | float，≥ 0，**秒**             | 不可见     | 词级 seek 定位                                 |
| `words[].end`            | float，≥ `start`，**秒**       | 不可见     | 与 `start` 成对                               |
| `words[].confidence`     | float，**必填，0—1**            | 不展示数值   | 拿不到时后端显式给 `1.0`，客户端不得传 `None`、不得自行编造       |
| `words[].low_confidence` | bool                        | 不展示     | 由 pipeline 按阈值判定；客户端不得把低置信词标红（§6）          |

> `Transcript` **不含** `session_id` 与 `duration_sec`（契约 §4.2）。

### 4.4 `DiagnosisItem`（§4.3，**十字段**，顺序即契约顺序）

| 字段                        | 类型 / 枚举                                                     | UI 位置        | 客户端动作 / 约束                           |
| ------------------------- | ----------------------------------------------------------- | ------------ | ------------------------------------ |
| `id`                      | str，示例 `diag-0001`                                          | 不展示          | 卡片唯一键 / 回链锚点 / 日志                    |
| `dimension`               | `pronunciation` \| `fluency` \| `prosody` \| `content`（仅四值） | 分区标题（四区）     | 分区：发音 / 流利度 / 韵律 / 内容                |
| `sub_skill`               | str，示例 `skill-0002`                                         | 卡片展开区        | 关联技能编号，只读                            |
| `time_range`              | `[float, float]`，长度 2、均 ≥ 0、`start <= end`，**秒**            | 不可见          | 点击整卡 → 播放器跳到 `time_range[0]` 秒重听     |
| `observation`             | str，非空非空白（O）                                                | 卡片第①段，显眼     | 必须带 `time_range`；降级条目标注「（模板生成）」并如实展示 |
| `impact`                  | str，非空非空白（I）                                                | 卡片第②段        | 可检查的具体后果，客户端不改写                      |
| `suggestion`              | str，非空非空白（S）                                                | 卡片第③段，显眼     | 可执行；不得命中 §5.2 禁止词（本文不重复定义）           |
| `evidence_ref`            | str，示例 `audio-ref-0001`                                     | 卡片上可见引用 ID   | **不得显示真实音频文件名**                      |
| `severity`                | `low` \| `medium` \| `high`                                 | 不显文字         | 排序依据，每次只高亮 1 条最高优先级                  |
| `scaffold_level_required` | `L1` \| `L2` \| `L3` \| `L4`                                | 展开区 / 「去练」带参 | 降级模板条目固定为 `L4`                       |

> 三段缺一、任一为空、或 `suggestion` 命中禁止词 → 该诊断不合格（契约 §5.1）。客户端**不生成、不补全、不改写**任何 OIS 文本。
> 降级模板（契约 §5.3）：`observation` 标注模板来源「（模板生成）」，`scaffold_level_required=L4`；报告页需把该标注显示出来，不隐藏。

### 4.5 `SkillState`（§4.4 五字段 + §4.4.1 扩展字段）

| 字段               | 类型 / 约束                                                       | 报告页 | 训练页（见 §5）                       |
| ---------------- | ------------------------------------------------------------- | --- | ------------------------------- |
| `skill_id`       | str                                                           | 不展示 | 矩阵格子标签                          |
| `mastered`       | bool（**独立布尔字段**）                                              | 不展示 | 与 `status` 一致性校验，不由 `status` 派生 |
| `attempts`       | int，≥ 0                                                       | 不展示 | 格子角标次数                          |
| `last_practiced` | str                                                           | 不展示 | 格子展开详情                          |
| `next_review`    | str                                                           | 不展示 | 复习排序                            |
| `status`         | `not_started` \| `practicing` \| `mastered` \| `needs_review` | 不展示 | **驱动四色矩阵**（§5.5）                |
| `last_score`     | float \| None，0—1                                             | 不展示 | 驱动 D4 前后数值对比                    |

> 当 `status == "mastered"` 时 `mastered` 必须为 `True`（`schemas.py` 的 `model_validator` 拦截）。客户端不自行推断、不自行修正。

### 4.6 字段对照类型片段（仅用于对齐，不是页面实现）

```ts
// Read-only mirror of contract section 4. UI must not add or rename fields.
type Dimension = 'pronunciation' | 'fluency' | 'prosody' | 'content';
type Severity = 'low' | 'medium' | 'high';
type ScaffoldLevel = 'L1' | 'L2' | 'L3' | 'L4';
type SkillStatus = 'not_started' | 'practicing' | 'mastered' | 'needs_review';

interface Word {
  text: string;
  start: number;       // seconds
  end: number;         // seconds, >= start
  confidence: number;  // required float 0-1, never null
  low_confidence: boolean;
}

interface Transcript { full_text: string; words: Word[]; language: string; }

interface DiagnosisItem {
  id: string;
  dimension: Dimension;
  sub_skill: string;
  time_range: [number, number];
  observation: string;   // O, pairs with time_range
  impact: string;        // I, checkable
  suggestion: string;    // S, executable, no banned words
  evidence_ref: string;  // e.g. audio-ref-0001
  severity: Severity;
  scaffold_level_required: ScaffoldLevel;
}

interface SkillState {
  skill_id: string;
  mastered: boolean;     // independent boolean, not derived from status
  attempts: number;
  last_practiced: string;
  next_review: string;
  status: SkillStatus;
  last_score: number | null;
}

interface SessionMeta {
  session_id: string;
  created_at: string;    // ISO 8601
  duration_sec: number;  // seconds
  scenario: string;
  anonymized: boolean;   // always true
  anxiety_before: number | null;
  anxiety_after: number | null;
}

// Root object has exactly five fields.
interface DiagnosisResult {
  session_meta: SessionMeta;
  transcript: Transcript;
  items: DiagnosisItem[];
  skill_states: SkillState[];
  overall_scaffold_level: ScaffoldLevel;
}
```

### 4.7 卡片交互映射（对应 `verification_checklists.md` 模块 2）

| 验收现象            | 依赖字段                                      | 客户端规则                                            |
| --------------- | ----------------------------------------- | ------------------------------------------------ |
| 点 5 条反馈都跳到正确时间点 | `time_range`                              | 播放器 seek 到 `time_range[0]` 秒；竖屏卡片从上到下读完，无横向滚动    |
| 每张卡片 OIS 三段齐全   | `observation` / `impact` / `suggestion`   | 固定三段顺序，缺一不渲染该条并按不合格上报                            |
| 证据引用可见          | `evidence_ref`                            | 显示 `audio-ref-0001` 形式 ID，不显示真实音频文件名             |
| suggestion 无禁止词 | `suggestion`                              | 客户端只读；禁止词清单一律引用 `PROJECT_CONTRACT.md` §5.2，本文不定义 |
| 降级条目可辨识         | `observation` / `scaffold_level_required` | 展示「（模板生成）」标注，台阶显示 `L4`                           |

---

## 5. 训练页字段映射（四端点）

### 5.1 `GET /skills` → `{ items: list[SkillState] }`

每项字段见 §4.5。客户端按 `skill_id` 渲染掌握矩阵，`status` 决定颜色、`last_score` 用于前后对比；不传请求参数。错误码：`PIPELINE_FAILURE`。

### 5.2 `GET /drills` → `{ items: list[DrillUnit] }`（`api.md` §4）

| 字段                  | 类型 / 枚举                      | UI 位置          | 约束                                                                |
| ------------------- | ---------------------------- | -------------- | ----------------------------------------------------------------- |
| `id`                | str，示例 `drill-0001`          | 卡片唯一键 / 提交路径参数 | 只读                                                                |
| `name`              | str                          | 卡片标题           | 只读                                                                |
| `duration_sec`      | int                          | 卡片「预计 60 秒」    | **单位秒**；类型按 `api.md` 逐字抄（见 §7）                                    |
| `pass_criteria`     | str                          | 卡片通过标准         | 可检查的一句话，只读                                                        |
| `related_sub_skill` | str，示例 `skill-0001`          | 关联技能           | 与 `GET /training/today` 单元逐条一致；**不是** `subskill_ids`（v1.2 改为单值字段） |
| `scaffold_level`    | `L1` \| `L2` \| `L3` \| `L4` | 卡片台阶标签         | 仅四值                                                               |

### 5.3 `POST /drills/{drill_id}/submit`（`api.md` §5）

| 方向  | 字段            | 类型 / 必填            | UI 动作                                 |
| --- | ------------- | ------------------ | ------------------------------------- |
| 路径  | `drill_id`    | str                | 取当前卡片 `id`                            |
| 请求  | `session_id`  | str / 是            | 传 `sess-0001`                         |
| 请求  | `passed`      | bool / 是           | 「过关 / 没过」按钮产出，非布尔 → `INVALID_REQUEST` |
| 请求  | `metrics`     | object \| None / 否 | 指标字典（如 `{"wpm": 150}`），不含真实音频         |
| 响应  | `session_id`  | str                | 回显                                    |
| 响应  | `drill_id`    | str                | 回显                                    |
| 响应  | `skill_state` | SkillState         | 刷新矩阵格子（§4.5）                          |
| 响应  | `degraded`    | bool               | 为 `true` 时显示「已降级，降一级再试」               |
| 响应  | `reason`      | str                | 聚合理由，只读展示                             |

错误码：`DRILL_NOT_FOUND` / `INVALID_REQUEST` / `SCHEMA_VALIDATION_ERROR` / `PIPELINE_FAILURE`。

### 5.4 `GET /training/today`（`api.md` §6，D1 状态适配）

| 方向    | 字段                 | 类型 / 必填               | UI 动作                             |
| ----- | ------------------ | --------------------- | --------------------------------- |
| query | `session_id`       | str / 否               | 传 `sess-0001`                     |
| query | `anxiety_before`   | int \| None，1—5 / 否   | 练习前自评，4—5 触发降难度                   |
| 响应    | `session_id`       | str                   | 回显                                |
| 响应    | `drills`           | list[DrillUnit]，2—3 个 | 今日训练卡片列表，结构同 §5.2                 |
| 响应    | `integration_task` | DrillUnit \| null     | **高焦虑（4—5）时为 `null`，页面不渲染完整演讲任务** |
| 响应    | `reason`           | str                   | 聚合理由，只读展示                         |

错误码：`BAD_SCENARIO_PARAMS` / `SCHEMA_VALIDATION_ERROR` / `PIPELINE_FAILURE`。

### 5.5 `status` 四色矩阵（不自行推断）

契约 §12.7：`status` 驱动掌握矩阵四色，客户端**不得自行推断**。`verification_checklists.md` 模块 5 已明确两色：

| `status`       | 颜色           | 依据                 |
| -------------- | ------------ | ------------------ |
| `mastered`     | 绿            | 模块 5「过关后状态变绿」      |
| `needs_review` | 黄            | 模块 5「连续两次不过关降级…变黄」 |
| `not_started`  | 待 Captain 冻结 | 契约未指定配色，不推断        |
| `practicing`   | 待 Captain 冻结 | 契约未指定配色，不推断        |

> 剩余两色由 Member A 顺序 6 的 `docs/ux_guideline.md` 提出、Captain 在 `docs/interface_freeze.md` 冻结后再实现（见 §8 确认项）。

### 5.6 焦虑自评与进步对比（D1 / D4）

| 字段               | 采集时机    | 写入位置                                                                   | 证据点                                               |
| ---------------- | ------- | ---------------------------------------------------------------------- | ------------------------------------------------- |
| `anxiety_before` | 练习前，1—5 | `POST /diagnose` 请求 ＋ `GET /training/today` query ＋ `SessionMeta` 扩展字段 | D1：`>= 4` 时今日训练不出现完整演讲任务（`integration_task=null`） |
| `anxiety_after`  | 练习后，1—5 | `SessionMeta` 扩展字段（§4.2）                                               | D1 / D4                                           |
| `last_score`     | 由后端返回   | `SkillState` 扩展字段                                                      | D4：前后两次数值对比，客户端只展示不计算                             |

---

## 6. 跨页共用与禁止项

| 项              | 规则                                                                               | 出处                      |
| -------------- | -------------------------------------------------------------------------------- | ----------------------- |
| 根对象禁字段         | 不得出现 `overall_score` / `diagnoses` / `generated_at` / `fallback_used`            | 契约 §4.7                 |
| 不得增改字段         | 不新增同义字段、不改名、不改枚举取值、不改嵌套层级                                                        | 本次指令 1；Prompt G 1       |
| 禁止词            | **只引用 `PROJECT_CONTRACT.md` §5.2，本文不重复定义**；命中回退模板见 §5.3                          | 契约 §5.2                 |
| 降级模板标记         | `observation` 注明「（模板生成）」，`scaffold_level_required=L4`                            | 契约 §5.3；Prompt 0 第 10.j |
| 内部日志           | 命中时记录：命中的词、原始 `suggestion`、替换后模板 `suggestion`（**后端日志职责**，客户端不生成诊断）               | Prompt 0 第 10.i         |
| 引用 ID 格式       | `id` → `diag-0001`；`evidence_ref` → `audio-ref-0001`；会话 → `sess-0001`；不得写真实音频文件名 | Prompt 0 第 10.f；契约 §9   |
| 低置信词           | `low_confidence=true` 的词客户端不标红、不参与发音评分展示                                         | 契约 §4.1；`schemas.py`    |
| `mastered` 一致性 | `status=="mastered"` 时 `mastered` 必为 `True`；客户端不推断、不修正                           | 契约 §4.4.1；`schemas.py`  |
| 匿名             | 不展示 `session_id`；`anonymized` 断言为 `True`；无真实学校 / 姓名 / 指导教师 / API Key / 个人信息 / 音频 | 契约 §9                   |
| 时间单位           | §4 数据契约内所有时间字段为**秒（float）**，不得按毫秒渲染                                              | 本次指令 6；Prompt 0 第 10.e  |



## 7. 冲突与对齐（以 `PROJECT_CONTRACT.md` 为准）

| #   | 现象                                                                                    | 处理                                                                                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7.1 | `DrillUnit.duration_sec` 在 `api.md` §4 是 **int**，而本次指令 6 / 契约 §4 通用约定「时间字段单位秒（float）」 | **单位一致（秒）**；类型按 `api.md` 逐字抄 `int`，不擅自改。原因：`DrillUnit` 是 `api.md` 的 HTTP 层结构，不在契约 §4 数据契约表内（§4 的 `SessionMeta.duration_sec` / `Word.start` / `end` / `time_range` 一律 float 秒）。若 Captain 要统一为 float，须先改契约并全员通知。 |
| 7.2 | 契约 §6 要求前端采集 `anxiety_after` 写入 `SessionMeta`，但 `api.md` 未定义承载该回传的端点 / 请求字段           | 客户端**不自行发明端点或字段**；`anxiety_after` 仅在 `POST /diagnose` 响应的 `session_meta` 中被读取展示。回传方式列为 §8 待 Captain 冻结项。                                                                                                       |
| 7.3 | 本次任务指定技术栈 React 18 + Vite                                                             | 与契约 §2 冻结表一致，**无偏离，无需输出偏离理由**。                                                                                                                                                                                 |
| 7.4 | 禁止词清单                                                                                 | 契约 §5.2 明确「只在此处定义一次，其他文档只引用」，故本文只引用，不复制词表。                                                                                                                                                                     |

---

---

## 8. 自检说明

本文件为 Member A 顺序 1 的唯一交付单元，只做字段映射、未生成任何页面实现、组件、函数或模块；字段全部按 `PROJECT_CONTRACT.md` §4 与 `backend/app/schemas.py` 逐字登记，未改名、未增删、未改枚举；OIS 三段与降级规则完整引用，禁止词清单按契约要求只引用 §5.2 而未重复定义；技术栈与契约 §2 一致、无偏离；全文无真实学校名、成员姓名、指导教师姓名、真实 API Key、真实个人信息或真实音频文件名，人员只用 Captain / Member A / Member B / Member C，会话示例 `sess-0001`；代码片段注释为英文、自然语言说明为中文。

SELF-CHECK: fields=OK | ois=OK | banwords=OK | stack=OK | anonymous=OK | scope=single-unit
