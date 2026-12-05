# 接口速查表

> 唯一依据：`api.md`（数据契约以 `PROJECT_CONTRACT.md` 第 4 节为准）。供前后端联调逐项核对。
> 基础路径：下表所列路径即完整路径。v1 全部为异步、无流式接口。示例会话编号一律 `sess-0001`。
> 统一错误响应结构：`{ "code": 字符串, "message": 字符串, "detail": 对象或空值 }`。

---

## 一、端点总览

| 端点 | 请求方式 | 必填字段 | 可选字段 | 响应根字段 |
|---|---|---|---|---|
| `/health` | GET | 无 | 无 | `status`、`version` |
| `/diagnose` | POST（multipart/form-data） | `file`、`session_id`、`reference_text` | `scenario_params`、`anxiety_before` | `session_meta`、`transcript`、`items`、`skill_states`、`overall_scaffold_level` |
| `/skills` | GET | 无 | 无 | `items`（SkillState 列表） |
| `/drills` | GET | 无 | 无 | `items`（微练习单元列表） |
| `/drills/{drill_id}/submit` | POST | 路径参数 `drill_id`；请求体 `session_id`、`passed` | `metrics` | `session_id`、`drill_id`、`skill_state`、`degraded`、`reason` |
| `/training/today` | GET | 无 | 查询参数 `session_id`、`anxiety_before` | `session_id`、`drills`、`integration_task`、`reason` |

---

## 二、端点明细

### 1. GET /health

- 请求：无参数。
- 响应根字段：`status`（固定为 `ok`）、`version`（契约版本，如 `v1.3`）。
- 错误码：无，健康检查恒返回正常状态。

### 2. POST /diagnose

- 请求格式：`multipart/form-data`。服务端完成转写与诊断，响应根字段严格等于诊断结果的五个字段。
- 五个上传字段：

| 字段名 | 类型 | 必填 | 约束与错误 |
|---|---|---|---|
| `file` | 上传文件 | 是 | 音频文件，建议 16kHz、时长不超过 120 秒；超长返回 `AUDIO_TOO_LONG`，非音频返回 `UNSUPPORTED_AUDIO_TYPE` |
| `session_id` | str | 是 | 客户端生成，示例 `sess-0001` |
| `reference_text` | str | 是 | 英文参考稿；为空或纯空白返回 `EMPTY_REFERENCE_TEXT` |
| `scenario_params` | JSON 字符串 | 否 | 见契约第 4.5 节；不合法返回 `BAD_SCENARIO_PARAMS` |
| `anxiety_before` | int | 否 | 取值 1—5；超出范围返回 `INVALID_REQUEST` |

- 响应根字段：`session_meta`、`transcript`、`items`、`skill_states`、`overall_scaffold_level`。
- **根对象绝对不能有 `overall_score` 或 `fallback_used`。**
- `session_meta` 与 `transcript` 由服务端根据音频生成，不作为请求字段；客户端不传转写文本。
- 可能错误码：`INVALID_REQUEST`、`EMPTY_REFERENCE_TEXT`、`BAD_SCENARIO_PARAMS`、`AUDIO_TOO_LONG`、`UNSUPPORTED_AUDIO_TYPE`、`SCHEMA_VALIDATION_ERROR`、`PIPELINE_FAILURE`。

### 3. GET /skills

- 请求：无。
- 响应根字段：`items`（SkillState 列表，字段见契约第 4.4 与 4.4.1 节）。
- 注意：状态驱动四色掌握矩阵；状态为已掌握时掌握标志必须为 true；最近得分用于前后对比。
- 可能错误码：`PIPELINE_FAILURE`。

### 4. GET /drills

- 请求：无。
- 响应根字段：`items`（微练习单元列表，从只读配置读取）。
- 单元字段：`id`（编号）、`name`（名称）、`duration_sec`（预计时长秒）、`pass_criteria`（通过标准）、`related_sub_skill`（关联子技能编号）、`scaffold_level`（`L1` \| `L2` \| `L3` \| `L4`）。
- 可能错误码：`PIPELINE_FAILURE`。

### 5. POST /drills/{drill_id}/submit

- 路径参数：`drill_id`（微练习单元编号）。
- 必填字段：`session_id`（示例 `sess-0001`）、`passed`（布尔，本次是否通过）。
- 可选字段：`metrics`（对象或空值，如 `{"wpm": 150}`，不含真实音频）。
- 响应根字段：`session_id`（回显）、`drill_id`（回显）、`skill_state`（更新后的 SkillState）、`degraded`（是否触发降级）、`reason`（聚合理由）。
- 可能错误码：`DRILL_NOT_FOUND`、`INVALID_REQUEST`、`SCHEMA_VALIDATION_ERROR`、`PIPELINE_FAILURE`。

### 6. GET /training/today

- 必填字段：无。
- 可选查询参数：`session_id`（示例 `sess-0001`）、`anxiety_before`（1—5 或空值；4—5 时调度应降低难度，规则由训练系统实现）。
- 响应根字段：`session_id`、`drills`（2—3 个微练习）、`integration_task`（可选整合任务，高焦虑时为 null）、`reason`（聚合理由）。
- 可能错误码：`BAD_SCENARIO_PARAMS`、`SCHEMA_VALIDATION_ERROR`、`PIPELINE_FAILURE`。

---

## 三、统一错误码表

| code | HTTP 状态码 | 触发场景 |
|---|---|---|
| `INVALID_REQUEST` | 400 | 请求字段缺失或取值不合法（业务层）：如通过标志不是布尔、会话编号格式错、焦虑自评超出 1—5 |
| `EMPTY_REFERENCE_TEXT` | 400 | `reference_text` 为空或纯空白 |
| `BAD_SCENARIO_PARAMS` | 400 | 场景参数取值不合法（负数、错误枚举等） |
| `AUDIO_TOO_LONG` | 413 | 音频超过时长上限 |
| `UNSUPPORTED_AUDIO_TYPE` | 415 | 音频类型不支持 |
| `DRILL_NOT_FOUND` | 404 | `drill_id` 不存在 |
| `SCHEMA_VALIDATION_ERROR` | 422 | 未通过 Pydantic 校验：字段缺失、类型错、枚举越界 |
| `PIPELINE_FAILURE` | 500 | 流水线内部失败 |

---

## 四、400 与 422 的边界

- **400（业务层错误）**：业务层显式校验失败，如 `passed` 不是布尔、`session_id` 格式错、`anxiety_before` 超出 1—5，以及参考稿为空、场景参数取值不合法，统一返回 `INVALID_REQUEST` / `EMPTY_REFERENCE_TEXT` / `BAD_SCENARIO_PARAMS`。
- **422（Pydantic 校验错误）**：**字段缺失、类型错误、枚举越界**等结构层校验失败，统一返回 `SCHEMA_VALIDATION_ERROR`。
- 判定顺序：先过 Pydantic 结构校验，再进业务层校验；同一问题若先被结构层拦截，按 422 处理，不得混用两个状态码。
- 其余状态码按错误码表对号入座：404 为资源不存在，413 为音频过长，415 为音频类型不支持，500 为流水线内部失败。
