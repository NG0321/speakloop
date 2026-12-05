# verification_checklists.md — 模块验收清单

> 每个模块一张表，验收项都是"看一眼就知道对不对"的具体现象，不含"运行正常"。
> 使用方式：把某个模块的表格整段复制，粘进 `AI_RULES.md` 的 **Prompt 4**。
> 契约依据：`PROJECT_CONTRACT.md`；接口依据：`api.md`；字段依据：`backend/app/schemas.py`。
> 禁止词见 `PROJECT_CONTRACT.md` 第 5.2 节，本文件不重复定义。

---

## 模块 1｜录音页

**对应端点：** `POST /diagnose`（multipart 音频上传）

| 验收项 | 判定方法（看一眼就知道对不对） |
|---|---|
| 上传为 multipart/form-data | 请求头 Content-Type 为 multipart/form-data，字段包含 file / session_id / reference_text / scenario_params / anxiety_before，不传 transcript 或 session_meta |
| 飞行模式下点上传，界面出现"重试"按钮 | 断网点上传，屏幕上有可点的"重试"字样，不是空白或一直转圈 |
| 录音中断后可恢复 | 录音中人为打断，回到页面显示"已中断，可重录"，点重录能重新录 |
| 连续 3 次拿到后端返回 | 做 3 次录音上传，页面 3 次都出现 `sess-0001` 形式的返回编号 |
| 录音状态可见 | 录音中有"录音中/停止"明确文案，不是只有一个无声图标 |
| 失败时不清空本地录音 | 飞行模式失败后重试，不需要重新录一遍 |

---

## 模块 2｜报告页

**对应端点：** `POST /diagnose`

| 验收项 | 判定方法（看一眼就知道对不对） |
|---|---|
| 随机点 5 条反馈都能跳到正确时间点 | 抽 5 张卡片点击，播放器跳到该卡 `time_range` 的起点秒数，误差肉眼可见地一致 |
| 每条卡片 OIS 三段齐全 | 每张卡片肉眼能看到：观察、影响、建议三段文字 |
| 竖屏不用横向滚动读完一条 | 手机竖屏下，一张卡片从标题到建议能从上到下读完，没有左右滚动条 |
| suggestion 无禁止词 | 5 条建议里看不到第 5.2 节禁止词 |
| 证据引用可见 | 每张卡片显示 `evidence_ref` 引用 ID，不出现真实音频文件名 |

---

## 模块 3｜流利度特征

**对应端点：** `POST /diagnose`

| 验收项 | 判定方法（看一眼就知道对不对） |
|---|---|
| 已知 150 WPM 录音算出在 140—160 之间 | 用标注 150 WPM 的样例，输出数字落在 140—160 区间内 |
| 填充词位置与人工核对一致 | 输出里填充词出现秒数，与人工标注表的秒数逐条对得上 |
| 空音频或极短音频（<0.5秒）不报 500，返回可读提示 | 上传空文件或 0.3 秒音频，返回 400 `EMPTY_REFERENCE_TEXT` 或 413 `AUDIO_TOO_LONG` 与一句可读提示，不是 500 |
| WPM 有单位显示 | 结果写成 `150 WPM` 之类带单位，不是裸数字 |
| 时长为 0 时不出现负数 | 空音频输入下 `duration_sec` 显示 0，不出现负值 |

---

## 模块 4｜OIS 生成

**对应端点：** `POST /diagnose`

| 验收项 | 判定方法（看一眼就知道对不对） |
|---|---|
| 随机 5 条 suggestion 都能执行 | 抽 5 条建议，照字面念一遍能得到具体动作（如"在 1.4 秒处停顿 0.5 秒"），不是空话 |
| 含禁止词时回退模板 | 草稿里塞入第 5.2 节禁止词，输出变成契约 5.3 模板句，且 `scaffold_level_required=L4` |
| 无 LLM 时仍输出合格 OIS | 断开 LLM 配置后调用 `/diagnose`，返回的三段齐全、无空字段 |
| time_range 合法 | 每条诊断 `time_range` 都是两个数、均 >= 0 且前者不大于后者 |
| severity 为枚举 | 每条诊断 `severity` 只出现 low/medium/high，不出现自由字符串 |
| 三段都不为空或纯空白 | 随机抽 5 条，observation / impact / suggestion 都不是空串或纯空格 |

---

## 模块 5｜训练页

**对应端点：** `GET /skills`、`GET /drills`、`POST /drills/{drill_id}/submit`、`GET /training/today`

| 验收项 | 判定方法（看一眼就知道对不对） |
|---|---|
| 选 5 分紧张时不出现完整演讲任务 | 传 `anxiety_before=5` 调 `GET /training/today`，`integration_task` 为 null 且 `reason` 写明高焦虑；页面没有完整演讲卡片 |
| 微练习数量正确 | `GET /training/today` 的 `drills` 数组有 2—3 个单元，不是 0 个或 10 个 |
| 字段与 /drills 一致 | `GET /training/today` 每个 drill 的 `related_sub_skill` 与 `GET /drills` 返回值逐条相同 |
| scaffold 字段合法 | `/drills` 的 `scaffold_level` 与 `/training/today` 的单元只出现 L1/L2/L3/L4 |
| 过关后状态变绿 | 调 `POST /drills/{drill_id}/submit` 传 `passed=true`，返回的 `skill_state.status=mastered`、`mastered=true`，矩阵格子变绿 |
| mastered 与 status 一致性 | 提交响应 `skill_state` 中 `status=mastered` 时 `mastered` 必为 true，两者矛盾即 FAIL |
| 连续两次不过关降级 | 同一 drill 连交两次 `passed=false`，`skill_state.status` 变黄（`needs_review`），`degraded=true`，任务显示已降级 |
| last_score 可对比 | `GET /skills` 的 `last_score` 前后两次数值不同，能看出进步对比（D4） |

---

## 模块 6｜内容检查

**对应端点：** `POST /diagnose`

| 验收项 | 判定方法（看一眼就知道对不对） |
|---|---|
| 3 篇真实演讲稿各标出至少 2 个内容问题 | 准备 3 篇样例稿，每篇报告里 `dimension=content` 的诊断不少于 2 条 |
| 每条都有"怎么改" | 每条内容的 suggestion 都是一句可执行的改法，不是只指出问题 |
| 无 LLM 时可运行 | 关闭 LLM 后调 `/diagnose`，仍返回 content 类诊断且三段齐全 |
| 问题定位到时间或句子 | 每条内容问题带 `time_range` 或引用原句，能一眼找到对应位置 |
| 错误码正确 | 传入空 `reference_text` 返回 400 `EMPTY_REFERENCE_TEXT`，非法 `scenario_params` 返回 400 `BAD_SCENARIO_PARAMS`，不是 500 |
