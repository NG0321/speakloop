# Member B｜诊断字段与 OIS 清单

> 依据：`PROJECT_CONTRACT.md` v1.3 第 4、5、8、10 节，`backend/app/schemas.py`，`api.md`。
> 用途：作为 Member B 第 1 项交付，供 Captain 冻结接口、Member A 对接报告页、Member C 接全链路测试。
> 本清单只整理现有契约，不新增、不删除、不改名字段，也不改接口路径和错误码。本阶段只交字段清单，不进入编码；后续写代码前仍须先使用 Prompt 0。

## 1. 接口边界

### 1.1 请求：`POST /diagnose`

- Content-Type：`multipart/form-data`
- 客户端是 React 18 + Vite 移动端 H5。
- 客户端上传音频文件，不传转写文本。

| 请求字段 | 类型 | 必填 | 契约约束 |
|---|---|---|---|
| `file` | UploadFile | 是 | 音频文件；建议 16kHz；时长上限 120 秒 |
| `session_id` | str | 是 | 示例 `sess-0001` |
| `reference_text` | str | 是 | 英文参考稿；空值或纯空白由业务层拒绝 |
| `scenario_params` | JSON str | 否 | 提供时须通过 `ScenarioParams` 校验 |
| `anxiety_before` | int | 否 | 1—5 或 None |

`session_meta` 与 `transcript` 不作为请求字段传入，由服务端根据音频及其处理结果生成。

### 1.2 响应：`DiagnosisResult`

成功响应根对象只有以下五个字段，不增加其他根字段。

| 响应字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `session_meta` | SessionMeta | 是 | 匿名会话信息 |
| `transcript` | Transcript | 是 | 服务端生成的转写结果 |
| `items` | list[DiagnosisItem] | 是 | 诊断列表，可为空列表 |
| `skill_states` | list[SkillState] | 是 | 技能状态列表，可为空列表 |
| `overall_scaffold_level` | enum | 是 | `L1` / `L2` / `L3` / `L4` |

## 2. 字段层级

### 2.1 `DiagnosisItem`：十个扁平字段

OIS 三段是 `DiagnosisItem` 的三个字符串字段，不要再建立 `ois` 嵌套对象。`time_range`、`severity`、`scaffold_level_required` 也都在同一层。

| 字段路径 | 类型 | 必填 | 约束与用途 | 写入方 | 读取方 |
|---|---|---|---|---|---|
| `items[].id` | str | 是 | 非空；格式如 `diag-0001` | 诊断管线 | 报告页、测试 |
| `items[].dimension` | enum | 是 | 仅 `pronunciation` / `fluency` / `prosody` / `content` | 诊断管线 | 报告页分组 |
| `items[].sub_skill` | str | 是 | 非空；关联子技能编号 | 诊断管线 | 训练页关联 |
| `items[].time_range` | `[float, float]` | 是 | 长度 2；均 >= 0；start <= end；单位为秒 | 诊断管线 | 报告页回源、播放器跳转 |
| `items[].observation` | str | 是 | 非空、非空白；可复核的客观事实 | 诊断管线 | 报告页 O 段 |
| `items[].impact` | str | 是 | 非空、非空白；具体、可检查的听众后果 | 诊断管线 | 报告页 I 段 |
| `items[].suggestion` | str | 是 | 非空、非空白；可执行动作与可验证标准 | 诊断管线 | 报告页 S 段 |
| `items[].evidence_ref` | str | 是 | 非空；示例 `audio-ref-0001`；不得使用真实音频文件名 | 诊断管线 | 报告页证据标识 |
| `items[].severity` | enum | 是 | 仅 `low` / `medium` / `high` | 诊断管线 | 报告页严重度样式 |
| `items[].scaffold_level_required` | enum | 是 | 仅 `L1` / `L2` / `L3` / `L4` | 诊断管线 | 训练页支架选择 |

### 2.2 `Word` 与 `Transcript`

| 字段路径 | 类型 | 必填 | 约束 |
|---|---|---|---|
| `transcript.full_text` | str | 是 | 完整转写文本 |
| `transcript.words` | list[Word] | 是 | 可为空列表；按 `start` 升序 |
| `transcript.words[].text` | str | 是 | 词面文本 |
| `transcript.words[].start` | float | 是 | >= 0，单位为秒 |
| `transcript.words[].end` | float | 是 | >= `start`，单位为秒 |
| `transcript.words[].confidence` | float | 是 | 0—1；不得传 None |
| `transcript.words[].low_confidence` | bool | 是 | 由管线按阈值判定 |
| `transcript.language` | str | 否 | 默认 `en` |

`Transcript` 不包含 `session_id` 与 `duration_sec`。

### 2.3 `SessionMeta`

| 字段路径 | 类型 | 必填 | 约束 |
|---|---|---|---|
| `session_meta.session_id` | str | 是 | 示例 `sess-0001` |
| `session_meta.created_at` | str | 是 | ISO 8601；示例数据用固定值 |
| `session_meta.duration_sec` | float | 是 | >= 0，单位为秒 |
| `session_meta.scenario` | str | 是 | 场景描述 |
| `session_meta.anonymized` | bool | 否 | 默认且必须为 `true` |
| `session_meta.anxiety_before` | int \| None | 否 | 1—5 或 None |
| `session_meta.anxiety_after` | int \| None | 否 | 1—5 或 None |

### 2.4 `SkillState`

| 字段路径 | 类型 | 必填 | 约束与默认值 |
|---|---|---|---|
| `skill_states[].skill_id` | str | 是 | 非空；与微练习的 `related_sub_skill` 对应 |
| `skill_states[].mastered` | bool | 是 | 独立布尔字段 |
| `skill_states[].attempts` | int | 是 | >= 0 |
| `skill_states[].last_practiced` | str | 是 | 最近练习时间串 |
| `skill_states[].next_review` | str | 是 | 下次复习时间串 |
| `skill_states[].status` | enum | 否 | 默认 `not_started`；仅四值见契约 4.4.1 |
| `skill_states[].last_score` | float \| None | 否 | 0—1 或 None |

约束：`status == "mastered"` 时，`mastered` 必须为 `true`。

### 2.5 请求中的 `ScenarioParams`

| 字段路径 | 类型 | 必填 | 约束 |
|---|---|---|---|
| `scenario_params.time_pressure` | float | 是 | >= 0；单位为秒 |
| `scenario_params.audience_size` | int | 是 | >= 0 |
| `scenario_params.noise_level` | enum | 是 | `quiet` / `moderate` / `noisy` |
| `scenario_params.interruption` | bool | 是 | 明确布尔值 |
| `scenario_params.qa_pressure` | bool | 是 | 明确布尔值 |

## 3. OIS 交付判定清单

| 检查项 | PASS 标准 |
|---|---|
| 三段齐全 | 每条 `items[]` 都有非空、非空白的 `observation`、`impact`、`suggestion` |
| 回源时间 | `time_range` 恰好两个数，均为秒，start <= end |
| Observation | 只写可由转写或指标复核的事实，并能用同一项的 `time_range` 定位 |
| Impact | 写明听众理解、流畅度或结构上的具体后果，不使用含糊后果 |
| Suggestion | 给出具体动作、目标位置和可验证结果 |
| 禁止词 | 按 `PROJECT_CONTRACT.md` 5.2 扫描 `suggestion`；本清单不复制词表 |
| LLM 降级 | LLM 不可用或命中禁止词时，按 5.3 使用模板；`observation` 标注模板来源，`scaffold_level_required` 为 `L4` |
| 证据引用 | `evidence_ref` 使用 `audio-ref-####` 形式，不使用真实音频文件名 |
| 诊断编号 | `id` 使用 `diag-####` 形式 |
| 维度 | `dimension` 只使用四种冻结枚举值 |
| 严重度 | `severity` 只使用三种冻结枚举值 |

### 合格结构示例

```json
{
  "id": "diag-0001",
  "dimension": "fluency",
  "sub_skill": "skill-0002",
  "time_range": [1.4, 1.9],
  "observation": "1.4—1.9 秒出现 1 个填充词 um，主句在它之后继续。",
  "impact": "听众要多等 0.5 秒才听到主句谓语，句子推进被切断。",
  "suggestion": "只在 1.4 秒处停 0.5 秒，再完整说出后面的主句；连续录 2 遍，每遍保留停顿且不出现填充词。",
  "evidence_ref": "audio-ref-0001",
  "severity": "medium",
  "scaffold_level_required": "L2"
}
```

## 4. 相关错误码

| HTTP | code | 诊断接口中的场景 |
|---|---|---|
| 400 | `INVALID_REQUEST` | 字段缺失或业务取值不合法 |
| 400 | `EMPTY_REFERENCE_TEXT` | `reference_text` 为空或纯空白 |
| 400 | `BAD_SCENARIO_PARAMS` | 场景参数不是合法 JSON 或字段取值不合法 |
| 413 | `AUDIO_TOO_LONG` | 音频超过时长上限 |
| 415 | `UNSUPPORTED_AUDIO_TYPE` | 非支持的音频类型 |
| 422 | `SCHEMA_VALIDATION_ERROR` | Pydantic 层字段缺失、类型或枚举错误 |
| 500 | `PIPELINE_FAILURE` | 管线内部失败 |

统一错误响应结构：`{ "code": str, "message": str, "detail": object | null }`。

## 5. 交付确认

- [ ] Captain 确认本清单与 `PROJECT_CONTRACT.md` 第 4 节及 `schemas.py` 逐字段一致。
- [ ] Member A 确认报告页按 `items[]` 十字段渲染，OIS 使用三个字符串字段。
- [ ] Member A 确认播放器跳转读取 `time_range[0]`，证据标签读取 `evidence_ref`。
- [ ] Member B 的内容诊断只产出 `dimension=content` 的 `DiagnosisItem`，不扩展字段。
- [ ] Member C 的测试覆盖 `time_range` 逆序、错误枚举、空 OIS 和禁止词回退。

