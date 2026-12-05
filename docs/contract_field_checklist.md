# 数据契约字段速查表

> 唯一依据：`PROJECT_CONTRACT.md` 第 4 节（含 4.4.1、4.6.1 扩展字段）。本表供前端与后端开发人员逐字段核对，不得与本表之外的内容混用。

## 通用约定

- 所有 `*_id` 均为字符串；示例会话编号一律 `sess-0001`。
- 所有时间字段单位为**秒**（浮点数），不是毫秒。
- 所有布尔语义字段使用明确命名，禁止使用魔法数字。
- 本表与 `backend/app/schemas.py` 逐字段一致；响应示例必须符合本契约。

---

## 一、Word（词级转写单元）

| 字段名 | 类型 | 必填 | 核心约束／枚举 |
|---|---|---|---|
| `text` | str | 是 | 词面文本 |
| `start` | float | 是 | 起始秒，>= 0 |
| `end` | float | 是 | 结束秒，>= start |
| `confidence` | float | 是 | **必填**；ASR 置信度 0—1，拿不到时显式给 1.0，**不得传空值** |
| `low_confidence` | bool | 是 | 是否低置信度词（由流水线按阈值判定，不自行编造） |

---

## 二、Transcript（一次练习的转写）

| 字段名 | 类型 | 必填 | 核心约束／枚举 |
|---|---|---|---|
| `full_text` | str | 是 | 完整转写文本 |
| `words` | list[Word] | 是 | 词级列表，**必须按 start 升序排列** |
| `language` | str | 否 | 默认 `en` |

> 本节**不含** `session_id` 与 `duration_sec`；会话编号与时长由 SessionMeta（第六节）承载。

---

## 三、DiagnosisItem（单条诊断，三段式）

| 字段名 | 类型 | 必填 | 核心约束／枚举 |
|---|---|---|---|
| `id` | str | 是 | 诊断项编号，如 `diag-0001` |
| `dimension` | enum | 是 | 仅四值：`pronunciation` \| `fluency` \| `prosody` \| `content` |
| `sub_skill` | str | 是 | 关联子技能编号 |
| `time_range` | [float, float] | 是 | **长度必须为 2，两端均 >= 0，且 start <= end**，单位为秒；每条观察都必须携带 |
| `observation` | str | 是 | 观察段，非空非空白，只陈述可复核事实 |
| `impact` | str | 是 | 影响段，非空非空白，必须是可检查的具体后果 |
| `suggestion` | str | 是 | 建议段，非空非空白，必须可执行，不得命中第 5.2 节禁止词 |
| `evidence_ref` | str | 是 | 证据引用编号，如 `audio-ref-0001`，不得为真实音频文件名 |
| `severity` | enum | 是 | `low` \| `medium` \| `high` |
| `scaffold_level_required` | enum | 是 | `L1` \| `L2` \| `L3` \| `L4` |

> 观察段与 `time_range` 成对出现：每一条观察都必须带 `time_range`，否则契约审查直接判不通过。

---

## 四、SkillState（子技能掌握状态，含 4.4.1 扩展字段）

| 字段名 | 类型 | 必填 | 核心约束／枚举 |
|---|---|---|---|
| `skill_id` | str | 是 | 子技能编号，与微练习配置中的 `sub_skill` 对应 |
| `mastered` | bool | 是 | 独立布尔字段，不由状态派生；**当 status == "mastered" 时 mastered 必须为 true** |
| `attempts` | int | 是 | 练习次数，>= 0 |
| `last_practiced` | str | 是 | 最近练习时间串 |
| `next_review` | str | 是 | 下次复习时间串 |
| `status` | enum | 否（扩展） | `not_started` \| `practicing` \| `mastered` \| `needs_review`；**当 status == "mastered" 时 mastered 必须为 true** |
| `last_score` | float \| None | 否（扩展） | 0 <= 得分 <= 1；未练习时为空值，用于进步前后对比 |

> 状态迁移：未开始 → 练习中（首次提交）；练习中 → 已掌握（通过）；任意状态 → 需复习（连续两次不过关）。连续两次不过关必须降级并置 `status=needs_review`，同时更新 `last_score`。

---

## 五、ScenarioParams（场景压力参数）

| 字段名 | 类型 | 必填 | 核心约束／枚举 |
|---|---|---|---|
| `time_pressure` | float | 是 | 时间压力秒数，>= 0（**不是 0—1 的比例**） |
| `audience_size` | int | 是 | 观众人数，>= 0 |
| `noise_level` | enum | 是 | `quiet` \| `moderate` \| `noisy` |
| `interruption` | bool | 是 | 是否发生打断 |
| `qa_pressure` | bool | 是 | 是否存在问答压力 |

> `reaction_style`（听众反应风格）属于 v1.1 扩展说明，**v1 不实现**；v1 压力维度仅上述五项。现有字段一律保留，仅在后续版本追加。

---

## 六、SessionMeta（一次练习的元数据，含 4.6.1 扩展字段）

| 字段名 | 类型 | 必填 | 核心约束／枚举 |
|---|---|---|---|
| `session_id` | str | 是 | 示例 `sess-0001` |
| `created_at` | str | 是 | ISO 8601 时间串，示例数据用固定值 |
| `duration_sec` | float | 是 | 音频时长秒，>= 0 |
| `scenario` | str | 是 | 场景描述字符串 |
| `anonymized` | bool | 否 | 默认 `True`，且**必须为 True**（由校验器拦截），生成时显式写入，不依赖默认值 |
| `anxiety_before` | int \| None | 否（扩展） | 1—5，未采集为空值；练习前焦虑自评，对应证据点一 |
| `anxiety_after` | int \| None | 否（扩展） | 1—5，未采集为空值；练习后焦虑自评，对应证据点一 |

---

## 七、DiagnosisResult（一次诊断的完整返回，根对象仅五字段）

| 字段名 | 类型 | 必填 | 核心约束／枚举 |
|---|---|---|---|
| `session_meta` | SessionMeta | 是 | 见第六节 |
| `transcript` | Transcript | 是 | 见第二节 |
| `items` | list[DiagnosisItem] | 是 | 诊断列表，见第三节；为空时传空列表，**不得省略字段** |
| `skill_states` | list[SkillState] | 是 | 技能状态列表，见第四节；为空时传空列表，**不得省略字段** |
| `overall_scaffold_level` | enum | 是 | `L1` \| `L2` \| `L3` \| `L4` |

> **根对象只能有上述五个字段，绝对不能有 `overall_score` 或 `fallback_used`；`diagnoses`、`generated_at` 同样禁止出现在响应根部。**
> 根字段严格等于 `DiagnosisResult` 五字段，服务端生成 `session_meta` 与 `transcript`，客户端不传转写文本。

---

## 八、易错硬约束速记

1. **Word.confidence 必填：浮点数、取值 0—1，拿不到时显式给 1.0，不得为 None。**
2. **Transcript.words 必须按 start 升序排列。**
3. **DiagnosisItem.time_range 长度为 2，两端均 >= 0，且 start <= end。**
4. **SkillState 中 status=mastered 时，mastered 必须为 true。**
5. **SessionMeta.anonymized 必须为 True，生成时显式写入，不依赖默认值。**
6. **DiagnosisResult 根对象只能有五个字段，绝对不能有 overall_score 或 fallback_used。**

## 九、逐字段自检

- 空字符串、错误枚举、`time_range` 逆序、`anonymized=false`、自由字符串形式的严重程度、`status=mastered` 但 `mastered=false`，均必须被拒。
- 所有示例不得出现真实姓名、学校名、指导教师姓名、真实音频文件名或个人敏感信息。
