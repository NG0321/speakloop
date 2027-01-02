# api.md — SpeakLoop HTTP 层契约

> 数据契约以 `PROJECT_CONTRACT.md` 第 4 节为唯一标准；本文件的响应必须符合 `backend/app/schemas.py`。
> v1 全部为**异步、无流式**接口。所有示例 `session_id` 均为 `sess-0001`，不含真实信息。
> 禁止词定义只认 `PROJECT_CONTRACT.md` 第 5.2 节，本文件不重复定义。

**基础路径**：本文件所列路径即完整路径（如 `/health`）。
**统一错误响应**：`{ "code": str, "message": str, "detail": object | null }`

| code | HTTP | 含义 |
|---|---|---|
| `INVALID_REQUEST` | 400 | 请求字段缺失或取值不合法 |
| `EMPTY_REFERENCE_TEXT` | 400 | `reference_text` 为空或纯空白 |
| `BAD_SCENARIO_PARAMS` | 400 | 场景参数取值不合法（负数、错误枚举等） |
| `AUDIO_TOO_LONG` | 413 | 音频超过时长上限 |
| `UNSUPPORTED_AUDIO_TYPE` | 415 | 音频类型不支持 |
| `DRILL_NOT_FOUND` | 404 | `drill_id` 不存在 |
| `SCHEMA_VALIDATION_ERROR` | 422 | 未通过 Pydantic schema 校验 |
| `PIPELINE_FAILURE` | 500 | pipeline 内部失败 |
400 与 422 的边界：业务层校验失败（如 passed 不是布尔、session_id 格式错、anxiety_before 超出 1—5）用 400 INVALID_REQUEST；Pydantic 层校验失败（字段缺失、类型错、枚举越界）用 422 SCHEMA_VALIDATION_ERROR。

---

## 1. GET /health

**请求**：无参数。

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `status` | str | 固定 `ok` |
| `version` | str | 契约版本，如 `v1.3` |

**示例**

```json
{ "status": "ok", "version": "v1.3" }
```

**错误码**：无（健康检查恒返回 200）。

---

## 2. POST /diagnose

上传一段音频，服务端完成转写与诊断。响应根字段严格等于 `DiagnosisResult` 五字段。

**Content-Type**：`multipart/form-data`

**请求字段**

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `file` | UploadFile | 是 | 音频文件，建议 16kHz，≤120 秒；超长返回 `AUDIO_TOO_LONG`，非音频返回 `UNSUPPORTED_AUDIO_TYPE` |
| `session_id` | str | 是 | 客户端生成，示例 `sess-0001` |
| `reference_text` | str | 是 | 英文参考稿；为空返回 `EMPTY_REFERENCE_TEXT` |
| `scenario_params` | JSON str | 否 | 见契约 4.5，不合法返回 `BAD_SCENARIO_PARAMS` |
| `anxiety_before` | int | 否 | 1—5；超出范围返回 `INVALID_REQUEST` |
| `focus_sub_skills` | JSON str | 否 | 评析维度选择页的已选编号：`["A2","B1",…,"C4"]`，只接受 12 个编号（A2、B1—B7、C1—C4），未知编号忽略、非法 JSON 返回 `INVALID_REQUEST`。省略或为空时维持全量评析；给出时报告只保留所选编号对应的条目（`sub_skill` 命中或属于该编号），所选但本次没产出问题的编号由服务端补 1 条该编号条目（用已实测的 `evaluation` 对照区间或参考稿文本生成，仍经 `build_rule_ois_item` 与 5.2 唯一禁止词表；未启用转写时内容类条目如实写明未逐句核对）；非选项类的视觉镜头项（`skill-visual-*`）与 `skill-evidence-0001` 提示项始终保留；`silent/sparse/unknown` 证据门控优先、不受该字段影响 |
| `visual_metrics` | JSON str | 否 | 聚合视觉指标（`eye_contact_ratio` / `head_down_ratio` / `gesture_activity` / `expression_variety` / `face_visible_ratio` / `frames_sampled` / `duration_sec`），另可带可选 `framing`（`head` / `half` / `full`，缺省或非法时按 `half` 处理；`head` 表示画面只拍到头，后端跳过手势项）；只传数值，不上传原始画面或小视频；视觉诊断复用 `dimension="content"`，`evidence_ref` 用 `frame-ref-0001` 形式；后端按既有 `scenario_params` 对镜头项加权（观众 ≥100 的竞赛演讲更重视眼神对视、手势项降级；10—99 的报告场景更重视手势等肢体语言；1—9 的面试/口语考试更重视眼神、手势降级）；`face_visible_ratio`（0—1，缺省按 1.0）低于 0.25 时只返回 1 条 `skill-visual-face`「请正视摄像头」条目（`severity=high`、`scaffold_level_required=L1`），其余镜头指标不参与评价；非法 JSON 或数值越界时记录 warning 并忽略视觉部分，不返回 500 |

> `session_meta` 与 `transcript` 由服务端根据音频生成，不作为请求字段。客户端不传转写文本。

> **实测证据门控（HTTP 层行为，不改第 4 节字段）**：服务端用实测波形计算有效发声时长、语速、音高、轻重音、语气与停顿（`backend/app/pipeline/prosody.py`），并判定本次录音是否真的在读稿：
> - `silent`（有效发声 < 0.6 秒，例如对着天花板不出声）：只返回 1 条 `sub_skill="skill-evidence-0001"` 的提示条目，`observation` 写明实测有效发声秒数与占比，`suggestion` 以「请开始朗诵」开头，`scaffold_level_required=L4`，`overall_scaffold_level=L4`，`transcript` 为空（`full_text=""`、`words=[]`），`skill_states=[]`。
> - `sparse`（只读了一点点）：同样只返回 1 条 `skill-evidence-0001` 提示条目，`suggestion` 以「请继续发音」开头，并给出按参考稿长度估算的完整朗读秒数。
> - `unknown`（无法解码为 16-bit PCM WAV 等）：提示条目 `suggestion` 以「请重新录制」开头。
> - `ok`：返回五维实测对照生成的 0—3 条 OIS（`pace→B5/fluency`、`intonation→B6/prosody`、`stress→B2/prosody`、`tone→B7/prosody`、`phrasing→B3/fluency`，对照本地 `data/speech_corpus.json` 100 份演讲参考的区间），全部落在区间内时给 2 条 `severity=low` 的亮点条目；OIS 文本一律经 `build_rule_ois_item` 与 5.2 唯一禁止词表校验。
> - 没有可用语音转写（如未安装 Whisper）时 `transcript.full_text` 为空、`words=[]`，不会把参考稿回显成逐字稿；此时内容类诊断跳过，评析全部来自实测数据。

> **维度范围（`focus_sub_skills`，HTTP 层行为，不改第 4 节字段）**：评析维度选择页把勾选的编号原样放进该字段（`client/src/dimensions/dimensionData.js` 的 12 个编号与 `labels.js` 文案逐字一致）。服务端 `pipeline/focus_scope.py` 负责范围化：未传/为空 → 与原来完全一致；传入 → `items` 只包含所选编号的条目，按选择页顺序（A→B→C）排列，每个所选编号至少 1 条（已实测出问题的保留实测条目；落在区间内或未启用转写/未做音素识别的用实测值或参考稿文本补 1 条，如 A2 查参考稿首句是否套话、C2 查顺序词、C3 查例子/理由、C4 查冗词长句、B1/B4 如实写明未逐词核对），未选编号不出现；`skill-visual-*` 镜头项与 `skill-evidence-0001` 证据提示项始终保留；`overall_scaffold_level` 按范围化后的条目重新取最高台阶。

**响应字段**：`DiagnosisResult`，根对象仅 `session_meta`、`transcript`、`items`、`skill_states`、`overall_scaffold_level` 五字段（契约 4.7）。

**错误码**：`INVALID_REQUEST` / `EMPTY_REFERENCE_TEXT` / `BAD_SCENARIO_PARAMS` / `AUDIO_TOO_LONG` / `UNSUPPORTED_AUDIO_TYPE` / `SCHEMA_VALIDATION_ERROR` / `PIPELINE_FAILURE`

**示例请求**

```bash
curl -X POST "http://127.0.0.1:8000/diagnose" \
  -F "file=@sample-audio-ref.wav;type=audio/wav" \
  -F "session_id=sess-0001" \
  -F "reference_text=I think we should try again." \
  -F 'scenario_params={"time_pressure":8.0,"audience_size":5,"noise_level":"quiet","interruption":false,"qa_pressure":false}' \
  -F "anxiety_before=3"
```

**示例响应**

```json
{
  "session_meta": {
    "session_id": "sess-0001",
    "created_at": "2026-01-01T00:00:00Z",
    "duration_sec": 12.5,
    "scenario": "quiet-room",
    "anonymized": true,
    "anxiety_before": 3,
    "anxiety_after": 2
  },
  "transcript": {
    "full_text": "I think, um, we should, uh, try again.",
    "language": "en",
    "words": [
      { "text": "I", "start": 0.0, "end": 0.2, "confidence": 0.9, "low_confidence": false },
      { "text": "um", "start": 1.4, "end": 1.9, "confidence": 0.5, "low_confidence": true }
    ]
  },
  "items": [
    {
      "id": "diag-0001",
      "dimension": "fluency",
      "sub_skill": "skill-0002",
      "time_range": [1.4, 1.9],
      "observation": "A filler word 'um' appears at 1.4s.",
      "impact": "Listeners lose the main clause while waiting for the filler to finish.",
      "suggestion": "Replace 'um' with a 0.5 second pause at 1.4s, then repeat the sentence twice without a filler.",
      "evidence_ref": "audio-ref-0001",
      "severity": "medium",
      "scaffold_level_required": "L2"
    }
  ],
  "skill_states": [
    {
      "skill_id": "skill-0002",
      "mastered": false,
      "attempts": 2,
      "last_practiced": "2026-01-01T00:00:00Z",
      "next_review": "2026-01-02T00:00:00Z",
      "status": "practicing",
      "last_score": 0.68
    }
  ],
  "overall_scaffold_level": "L2"
}
```

---

## 3. GET /skills

返回当前 SkillState 列表，用于掌握矩阵与间隔复习队列。

**请求字段**（query）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `session_id` | str \| None | 否 | 按账号会话隔离技能状态；示例 `sess-0001`（游客默认），登录账号使用 `sess-<user_id>`；省略时等价于 `sess-0001` |

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `items` | list[SkillState] | 每项字段见契约 4.4 + 4.4.1 |

> `status` 驱动四色矩阵；`status == "mastered"` 时 `mastered` 必为 true；`last_score` 用于 D4 前后对比。

**错误码**：`PIPELINE_FAILURE`

**示例响应**

```json
{
  "items": [
    {
      "skill_id": "skill-0001",
      "mastered": false,
      "attempts": 2,
      "last_practiced": "2026-01-01T00:00:00Z",
      "next_review": "2026-01-02T00:00:00Z",
      "status": "practicing",
      "last_score": 0.68
    },
    {
      "skill_id": "skill-0002",
      "mastered": true,
      "attempts": 4,
      "last_practiced": "2026-01-01T00:00:00Z",
      "next_review": "2026-01-05T00:00:00Z",
      "status": "mastered",
      "last_score": 0.91
    }
  ]
}
```

---

## 4. GET /drills

返回微练习单元列表，从 `data/micro_drills.json` 读取。

**请求字段**：无。

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `items` | list[DrillUnit] | 见下表 |

**DrillUnit 结构**

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | str | 单元编号，如 `drill-0001` |
| `name` | str | 单元名称 |
| `duration_sec` | int | 预计时长秒 |
| `pass_criteria` | str | 通过标准（可检查的一句话） |
| `related_sub_skill` | str | 关联子技能编号（原 `subskill_ids`，v1.2 改为单值字段） |
| `scaffold_level` | enum | `L1` \| `L2` \| `L3` \| `L4` |
| `skill_label` | str \| null | 可选：技能标签，如 `B4 · 填充词拦截（减少 um/uh）`；旧配置缺省为 null |
| `focus_description` | str \| null | 可选：一句话说明练什么、怎么练；旧配置缺省为 null |
| `recommend_tags` | list[str] \| null | 可选：问题关键词标签，供历史问题匹配推荐，如 `["filler","um","uh"]`；缺省为 null |
| `recommend_reason` | str \| null | 可选：仅 `GET /training/today` 对推荐卡片填充，`GET /drills` 为 null |

> 以上四个可选字段为 HTTP 层扩展，不属于契约第 4 节 `schemas.py` 核心模型；缺失时按 null 处理，向后兼容旧客户端。

**错误码**：`PIPELINE_FAILURE`

**示例响应**

```json
{
  "items": [
    {
      "id": "drill-0001",
      "name": "One-sentence thesis",
      "duration_sec": 60,
      "pass_criteria": "State one thesis in under 15 seconds with no filler word.",
      "related_sub_skill": "B4",
      "scaffold_level": "L1",
      "skill_label": "B4 · 填充词拦截（减少 um/uh）",
      "focus_description": "练把 um/uh 换成短停顿，录一遍并回听确认没有填充词。",
      "recommend_tags": ["filler", "um", "uh"],
      "recommend_reason": null
    },
    {
      "id": "drill-0002",
      "name": "Pause drill",
      "duration_sec": 45,
      "pass_criteria": "Replace at least two fillers with a 0.5 second pause.",
      "related_sub_skill": "B3",
      "scaffold_level": "L2",
      "skill_label": "B3 · 停顿插入与时长控制",
      "focus_description": "练在标记处插入 0.3—0.8 秒短停顿并回听确认。",
      "recommend_tags": ["pause", "pausing", "prosody"],
      "recommend_reason": null
    }
  ]
}
```

---

## 5. POST /drills/{drill_id}/submit

提交一次微练习结果，返回更新后的 SkillState。支持手动模式与自动测评模式；D3 状态机对两种模式一致。

**路径参数**

| 字段 | 类型 | 说明 |
|---|---|---|
| `drill_id` | str | 微练习单元编号 |

**请求字段**

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `session_id` | str | 是 | 示例 `sess-0001` |
| `passed` | bool \| None | 条件 | 手动模式必填（本次是否通过）；自动模式省略 |
| `metrics` | object \| None | 否 | 指标字典，如 {"wpm": 150, "anxiety_after": 3}；不含真实音频。若客户端传入 anxiety_after（int，1—5），后端需提取并写入对应 SessionMeta 的 anxiety_after 字段 |
| `auto_judge` | bool | 否 | 默认 `false`；为 `true` 时后端根据音频特征与 benchmark 自动判定，忽略客户端 `passed` |
| `benchmark_id` | str \| None | 否 | 指定标准样例编号（如 `benchmark-ref-0001`）；不传则按 drill 子技能自动选类目 |

> 约束：`auto_judge=false` 时必须提供 `passed`，否则 400/422；`auto_judge=true` 时不传 `passed`，后端从 `POST /diagnose` 缓存的数值特征判定（未上传音频返回 `INVALID_REQUEST`）。缓存中只有计算后的指标，从不保存原始音频。

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `session_id` | str | 回显 |
| `drill_id` | str | 回显 |
| `skill_state` | SkillState | 更新后的状态，字段见契约 4.4 + 4.4.1 |
| `degraded` | bool | 本次是否触发降级（连续两次不过关） |
| `reason` | str | 聚合理由；自动模式附标准样例对比说明 |
| `auto_judge` | bool | 是否走了自动测评模式 |
| `score` | float \| None | 自动模式得分 0—1；手动模式为 null |
| `passed` | bool \| None | 自动模式后端判定结果；手动模式为 null |
| `reasons` | list[str] \| None | 自动模式对比理由列表（OIS suggestion 在服务端按 5.2/5.3 校验后拼入） |
| `benchmark_id` | str \| None | 本次采用的标准样例编号；证据门控未计分时为 `evidence-gate` |
| `prompt` | str \| None | 证据门控提示语：`请开始朗诵` / `请继续发音` / `请重新录制`；`evidence_state=ok` 时为 `null` |
| `evidence_state` | str \| None | 本次实测证据状态：`ok` / `silent` / `sparse` / `unknown`；手动模式为 `null` |
| `prosody` | object \| None | 仅 `ok` 时返回：`{style, style_label, references[], aspects[5], measured{}}`，即五维语速/语调/轻重音/语气/断句的实测值、参考区间、状态与 OIS 文案；`silent/sparse/unknown` 时为 `null` |

> **证据门控与评分（HTTP 层行为，不改第 4 节字段）**：`auto_judge=true` 时先看 `POST /diagnose` 缓存的证据状态。`silent/sparse/unknown` 一律 `passed=false`、`score=0.0`、`reasons` 首条为提示语（如「请开始朗诵」），`skill_state` 仍按 D3 状态机记录本次尝试（不视为过关）。`ok` 时语速只取实测值（有声转写时用实测词数 ÷ 有效发声秒数；无转写时用实测音节峰估算的发音语速 WPM）；语速 ≤ 0 直接 0 分不过关；内容覆盖、填充词、低置信度规则仅在确实完成语音转写核对时参与扣分，未核验时 `reasons` 追加「本次未启用语音转写，内容与参考稿是否一致未核验；以上判定只依据实测发声、语速和停顿。」。

**错误码**：`DRILL_NOT_FOUND` / `INVALID_REQUEST` / `SCHEMA_VALIDATION_ERROR` / `PIPELINE_FAILURE`

**示例请求（手动模式）**

```json
{
  "session_id": "sess-0001",
  "passed": true,
  "metrics": { "wpm": 150, "filler_count": 0 }
}
```

**示例请求（自动测评模式）**

```json
{
  "session_id": "sess-0001",
  "auto_judge": true
}
```

**示例响应**

```json
{
  "session_id": "sess-0001",
  "drill_id": "drill-0002",
  "skill_state": {
    "skill_id": "skill-0002",
    "mastered": true,
    "attempts": 5,
    "last_practiced": "2026-01-01T00:00:00Z",
    "next_review": "2026-01-05T00:00:00Z",
    "status": "mastered",
    "last_score": 0.86
  },
  "degraded": false,
  "reason": "Passed the drill; skill marked mastered."
}
```

---

## 6. GET /training/today

返回"今日训练"聚合：2—3 个微练习 + 可选整合任务。聚合规则由 `backend/app/pipeline/` 的调度逻辑决定，本契约只定义响应结构。

**请求字段**（query）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `session_id` | str | 否 | 示例 `sess-0001` |
| `anxiety_before` | int \| None | 否 | 1—5；4—5 时调度应降低难度（规则由训练系统实现） |

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `session_id` | str | 示例 `sess-0001` |
| `drills` | list[DrillUnit] | 2—3 个微练习，结构同第 4 节 |
| `integration_task` | DrillUnit \| null | 可选整合任务；高焦虑（4—5）时为 null |
| `reason` | str | 整体推荐依据；有历史问题时说明命中的常见问题，无历史时为「暂无历史常见问题，按当前掌握状态与复习队列推荐」 |
| `drills[].recommend_reason` | str \| null | 单卡推荐理由（DrillUnit 可选字段），如「根据近期常见问题：填充词密集、长停顿，优先推荐」；未被历史问题命中的卡片为 null |

**调度规则**（由管线实现）：高焦虑（4—5）时仅从 `L1`/`L2` 中选择且 `integration_task=null`；其余按「历史高频问题匹配 `recommend_tags`/`related_sub_skill` → `SkillState` 状态优先级（needs_review > not_started > practicing > mastered）与最近失败/低分」排序，取前 2—3 个。历史问题来自 `/diagnose` 成功后在内存记录的诊断关键词，不保存原始音频。

**错误码**：`BAD_SCENARIO_PARAMS` / `SCHEMA_VALIDATION_ERROR` / `PIPELINE_FAILURE`

**示例响应（高焦虑，整合任务为 null）**

```json
{
  "session_id": "sess-0001",
  "drills": [
    {
      "id": "drill-0001",
      "name": "One-sentence thesis",
      "duration_sec": 60,
      "pass_criteria": "State one thesis in under 15 seconds with no filler word.",
      "related_sub_skill": "B4",
      "scaffold_level": "L1",
      "skill_label": "B4 · 填充词拦截（减少 um/uh）",
      "focus_description": "练把 um/uh 换成短停顿并回听确认。",
      "recommend_tags": ["filler", "um", "uh"],
      "recommend_reason": "根据近期常见问题：填充词密集，优先推荐"
    },
    {
      "id": "drill-0002",
      "name": "Pause drill",
      "duration_sec": 45,
      "pass_criteria": "Replace at least two fillers with a 0.5 second pause.",
      "related_sub_skill": "B3",
      "scaffold_level": "L2",
      "skill_label": "B3 · 停顿插入与时长控制",
      "focus_description": "练在标记处插入短停顿并回听确认。",
      "recommend_tags": ["pause", "pausing", "prosody"],
      "recommend_reason": "根据近期常见问题：长停顿，优先推荐"
    }
  ],
  "integration_task": null,
  "reason": "高焦虑（5），仅选 L1/L2 微练习并移除完整演讲任务；近期常见问题：填充词密集、长停顿。"
}
```

---

## 7. 手机号登录（HTTP 层扩展，不改变契约第 4 节数据结构）

> 目的：让每位用户拥有自己的账号，并把录音、镜头抓拍与诊断报告保存在本机账号下。
> 后端不保存完整手机号，只保留脱敏号码（`138****5678`）与由手机号加盐哈希得到的账号编号；v1 不接真实短信网关，默认演示模式（`SPEAKLOOP_SMS_MODE=demo`）下验证码直接放在响应里返回，**不会真实发送短信**。
> 登录后客户端用 `sess-<user_id>` 作为 `session_id` 调用 `/diagnose`、`/skills`、`/training/today`、`/drills/{id}/submit`，使后端内存中的技能状态与诊断历史按账号隔离；未登录仍使用 `sess-0001`。登录令牌为 HMAC 签名（服务重启后仍有效），账号会话内的练习数据在后端仍为内存态。

### 7.1 POST /auth/send-code

**请求字段**（JSON）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `phone` | str | 是 | 11 位大陆手机号（允许空格/短横线与 `+86` 前缀）；格式错误返回 400 `INVALID_REQUEST` |

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `phone_masked` | str | 脱敏手机号，如 `138****5678` |
| `expires_in` | int | 验证码有效期（秒，300） |
| `demo_mode` | bool | 是否演示模式 |
| `demo_code` | str \| None | 演示模式下为 6 位验证码；真实短信模式下为 null |

**错误码**：`INVALID_REQUEST` / `SCHEMA_VALIDATION_ERROR` / `PIPELINE_FAILURE`

### 7.2 POST /auth/login

**请求字段**（JSON）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `phone` | str | 是 | 手机号 |
| `code` | str | 是 | 验证码；错误或过期返回 400 `INVALID_REQUEST` |
| `nickname` | str \| None | 否 | 昵称，最长 20 字，默认「演讲练习者」 |

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `token` | str | Bearer 令牌（30 天有效） |
| `user.user_id` | str | 账号编号，形如 `u-1a2b3c4d5e` |
| `user.phone_masked` | str | 脱敏手机号 |
| `user.nickname` | str | 昵称 |
| `user.created_at` | str | 账号创建时间（UTC ISO 字符串） |

**示例响应**

```json
{
  "token": "v1.eyJ1aWQiOiJ1LTFhMmIzYzRkNWUiLCJleHAiOjE3OTk5OTk5OTl9.0f3a...",
  "user": { "user_id": "u-1a2b3c4d5e", "phone_masked": "138****5678", "nickname": "小明", "created_at": "2026-01-01T00:00:00Z" }
}
```

### 7.3 GET /auth/me

**请求头**：`Authorization: Bearer <token>`

**响应字段**：`{ "user": { user_id, phone_masked, nickname, created_at } }`

**错误码**：`INVALID_REQUEST`（401，令牌缺失/无效/过期） / `PIPELINE_FAILURE`

> 客户端本地（IndexedDB，按 `user_id` 分区）保存该账号的诊断报告、录音 WAV、镜头抓拍与培养方案；退出登录不会删除本机数据，重新登录同一手机号即可看到。

> 离线兜底（客户端行为，不新增接口）：当 `/auth/send-code` 返回 404/405/5xx 或网络不可达时，客户端改用本机演示验证码在本机创建账号（`user_id` 形如 `u-local-xxxxxxxx`，令牌形如 `local.<user_id>`），该账号的录音、抓拍与报告只保存在本机 IndexedDB；后端可用时仍优先走服务端接口。

---

## 8. 影子跟读（HTTP 层扩展，不改变契约第 4 节数据结构）

> 目的：对导入视频的原声逐句跟读并给分。**原始音频/视频不上传**：客户端在本机解码、切句并提取声学特征（音高轮廓、能量轮廓、停顿、清晰度代理量），只上传数值；后端用确定性规则计算五维得分、与原声的差距句、契约合法的 OIS 卡片和整段「总结经验」。
> `schemas.py` 未改动；`DiagnosisItem` 仍使用第 4 节字段与枚举，`dimension` 只取 `prosody/pronunciation/fluency/content`，所有 OIS 文本经 `oise_generator` 同一禁止词表与 5.3 回退模板生成。
> 五个评分维度（HTTP 层专用）：`intonation`（语调→prosody/B2）、`pronunciation`（发音清晰→pronunciation/B1）、`rhythm`（节奏→prosody/B3）、`fluency`（流利→fluency/B5）、`completeness`（完整度→content/C5）。

### 8.1 POST /shadow/score

**请求字段**（JSON，`extra="forbid"`）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `session_id` | str | 是 | 同其他接口，形如 `sess-0001` |
| `sentence_index` | int | 是 | 句子序号，≥0 |
| `sentence_text` | str | 否 | 该句文本（文稿模式使用），≤500 字 |
| `mode` | `"audio" \| "text"` | 否 | 默认 `audio`；`audio` 必须带 `reference` |
| `rubric.weights.intonation/pronunciation/rhythm/fluency/completeness` | float | 否 | 权重 0—5，默认 1；`0` 表示该维不计分；至少一维 > 0 |
| `rubric.pass_score` | float | 否 | 过关线 0.30—0.95，默认 0.70 |
| `reference` | ShadowFeatures \| null | audio 必填 | 原声句子特征；text 模式忽略 |
| `user` | ShadowFeatures | 是 | 用户该句朗读特征 |

`ShadowFeatures` 数值字段：`duration_sec`（0—120）、`speech_sec`（0—120）、`active_sec`（0—120）、`voiced_ratio`（0—1）、`f0_median_hz`（0—500）、`pitch_range_st`（0—40）、`pitch_contour`（8—48 个半音值，±30）、`end_slope_st`（±24）、`energy_contour`（8—48 个归一值，±10）、`energy_dynamics_db`（0—80）、`hf_ratio`（0—1）、`centroid_hz`（0—8000）、`harmonicity`（0—1）、`pause_ratio`（0—1）、`max_pause_sec`（0—60）、`pause_count`（0—80）、`syllable_rate`（0—15）、`word_count`（0—400，默认 0；文稿模式必填实际词数）。

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `sentence_index` | int | 原样返回 |
| `mode` | `"audio" \| "text"` | 实际计分模式 |
| `total` | float | 0—1，按 `rubric` 加权平均（仅 `used=true` 的维度）；所有加权维度都不可测时对可测维度等权回退 |
| `passed` | bool | `total >= pass_score` |
| `pass_score` | float | 本次使用的过关线 |
| `dimensions[]` | `{key, label, score, weight, used, detail}` | 恒按 `intonation → pronunciation → rhythm → fluency → completeness` 顺序返回 5 项；`used=false` 时 `score` 为占位值（不参与总分），`detail` 说明原因（如权重为 0 或文稿模式无原声） |
| `gaps[]` | str[] | 与原声（或文稿目标）的差距句，中文；无差距时为空数组 |
| `items[]` | DiagnosisItem[] | 0—2 条：分数低于 0.72 的最弱维度生成 OIS（`<0.5` 为 `high`，否则 `medium`）；无弱项且有可用维度时给 1 条 `low` 夸奖项；`evidence_ref` 形如 `shadow-ref-0001` |
| `summary_line` | str | 一句话总结（含最强项与最需补的维度） |

**说明**：`mode=text` 时语调维度恒为 `used=false`（无原声可对比），发音清晰/节奏/完整度改用文稿目标（清晰度目标、135 WPM/4.2 音节每秒、词数估算时长），差距文案改为「和目标的差距」，不出现「原声」措辞。

**错误码**：`INVALID_REQUEST`（400：session_id 非法、audio 模式缺 `reference`） / `SCHEMA_VALIDATION_ERROR`（422：字段越界、权重全 0、特征非有限值等）

### 8.2 POST /shadow/summary

**请求字段**（JSON，`extra="forbid"`）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `session_id` | str | 是 | 形如 `sess-0001` |
| `results[]` | 对象数组 | 是 | 1—300 条已评分句子 |
| `results[].sentence_index` | int | 是 | ≥0 |
| `results[].total` | float | 是 | 0—1 |
| `results[].passed` | bool | 是 | 是否过线 |
| `results[].mode` | `"audio" \| "text"` | 否 | 默认 `audio` |
| `results[].dimensions` | `{维度key: 0—1}` | 否 | 只允许五个维度 key（传 `used=true` 的维度） |

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `sentences_practiced` | int | 练过的句数 |
| `sentences_passed` | int | 过线句数 |
| `average_total` | float | 平均总分 0—1 |
| `dimensions[]` | `{key, label, score, weight, used, detail}` | 各维度平均分（无数据的维度 `used=false`） |
| `strongest` / `weakest` | str \| null | 平均分最高 / 最低的维度 key |
| `summary` | str | 中文经验总结（含「本次包含文稿模式，未对比原声语调。」条件句） |
| `next_steps[]` | str[] | 2—3 条可执行的下一步练习建议 |
| `items[]` | DiagnosisItem[] | 1 条针对最弱维度的汇总 OIS（无可用维度时为空数组） |

**错误码**：`INVALID_REQUEST`（400：session_id 非法） / `SCHEMA_VALIDATION_ERROR`（422：空 results、维度 key 未知、分数越界等）

---

## 9. 演讲稿润色（HTTP 层扩展，不改变契约第 4 节数据结构）

### 9.1 POST /polish/script

对用户自己的英文演讲稿做逐句润色：删除套话开头与冗词/口头词、拆分过长句、标出重读词与断句位置，并可在带实测数据时给出针对性朗读建议。

**请求字段**（JSON，`extra="forbid"`）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `script` | str | 是 | 英文演讲稿，1—12000 字；为空或超长返回 400/422 |
| `style` | str \| None | 否 | 指定文体（`opening` / `persuasive` / `informative` / `story` / `ceremony` / `academic` / `interview` / `contest` / `closing` / `data_story`）；不传则按稿子自动推断 |
| `measured` | object \| None | 否 | 本次实测数值（来自 `/drills/{id}/submit` 的 `prosody.measured`，含 `speech_sec` / `articulation_wpm` / `pitch_range_st` / `stress_contrast_db` / `end_rise_ratio` / `mean_phrase_sec` / `pause_rate_per_min` 等）；传入时朗读建议结合真实数值，不传时只给文稿层面的建议 |

**响应字段**

| 字段 | 类型 | 说明 |
|---|---|---|
| `script` | str | 润色后的整篇稿子（同 `full_rewrite`） |
| `style` / `style_label` | str | 使用的文体 key 与中文名 |
| `summary` | str | 一句话总结（句数、词数、改写句数、拆句/精简处数） |
| `sentences[]` | 对象数组 | 逐句结果：`{index, original, revised, changed, issues[], actions[], phrases[], stress_words[]}`；`index` 从 0 开始；`issues` 是问题说明，`actions` 是可执行的修改动作，`phrases` 是建议断句分组，`stress_words` 是建议重读的词（≤3 个） |
| `full_rewrite` | str | 润色后的整篇稿子 |
| `delivery_notes[]` | str[] | 结合实测数值（或纯文稿）的朗读建议，逐条对应语速/语调/轻重音/语气/断句 |
| `references[]` | 对象数组 | 对照的本地演讲参考：`{id, title, style, style_label, delivery_hint}`（来自 `data/speech_corpus.json`） |
| `stats` | object | `{sentence_count, word_count_before, word_count_after, average_sentence_words, long_sentence_count, changed_count, split_count, trim_count, weak_opener}` |

**错误码**：`INVALID_REQUEST`（400：script 为空） / `SCHEMA_VALIDATION_ERROR`（422：字段缺失或超长） / `PIPELINE_FAILURE`（500）

**示例请求**

```json
{
  "script": "Today I want to talk about public speaking. Basically, in order to make a good impression, we need a lot of practice.",
  "measured": { "speech_sec": 6.8, "articulation_wpm": 285, "pitch_range_st": 12.8 }
}
```

**示例响应（节选）**

```json
{
  "style": "persuasive",
  "style_label": "说服类",
  "summary": "共 2 句、22 词…改写 1 句：拆句 0 处、精简用词/口头词 2 处；第 1 句开头偏套话，已给出改写动作。",
  "sentences": [
    {
      "index": 0,
      "original": "Today I want to talk about public speaking.",
      "revised": "Today I want to talk about public speaking.",
      "changed": false,
      "issues": ["第 1 句用「Today I want to talk about」开头，前 3 秒没有给听众继续听的理由"],
      "actions": ["删掉「Today I want to talk about」，把「public speaking」直接写成第一句：可以给一个数字或抛一个问题，让听众在第 1 句就知道你要讲什么"],
      "phrases": ["Today I want to talk about public speaking"],
      "stress_words": ["Today", "talk"]
    }
  ],
  "full_rewrite": "Today I want to talk about public speaking. To make a good impression, we need much practice.",
  "delivery_notes": ["语速 285 词/分偏快：参考区间 128—152 词/分…"],
  "references": [{ "id": "corpus-0012", "title": "…", "style": "persuasive", "style_label": "说服类", "delivery_hint": "…" }],
  "stats": { "sentence_count": 2, "word_count_before": 22, "word_count_after": 18, "average_sentence_words": 11.0, "long_sentence_count": 0, "changed_count": 1, "split_count": 0, "trim_count": 2, "weak_opener": true }
}
```

> 说明：客户端仅在用户打开「演讲稿润色」开关后才调用本端点；返回文本原样展示，客户端不自行改写或补全。原「下一步这样做：在 0.02 秒处，把 Good morning 改写为…」这类模板改写建议已从后端移除。
