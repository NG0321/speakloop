# team_tasks.md — 四人任务边界与依赖

Member D 为答辩演示时的统一代号，不设独立人员；其任务已拆分至 Captain / Member A / Member B / Member C。本项目实际分工只有四人：Captain、Member A、Member B、Member C。

> 文件用途：明确四人的任务顺序、交付物与依赖。
> **只写顺序和依赖，不写具体周次**，避免与实际赛程冲突。
> 路径基准：契约第 7 节，仅使用 `backend/app/pipeline/`、`backend/app/main.py`、`client/`、`data/micro_drills.json`、`docs/`。
> 字段与接口基准：`PROJECT_CONTRACT.md` 第 4 节、`api.md`。

---

## 0. 分工总表（固定，四人）

| 角色 | 负责范围 |
|---|---|
| Captain（契约与集成） | 契约与字段清单维护、接口冻结、路由装配、演示材料统筹、合规与验收总审 |
| Member A（客户端三页 + 体验规范） | 录音页、报告页、训练页三页实现；体验设计规范 |
| Member B（内容诊断 + LLM + 宝宝级文案） | 内容诊断、LLM 调用与降级、宝宝级文案与 OIS 三段、演示文案协助 |
| Member C（音频特征 + 微练习 + 全链路测试 + 用户测试） | 音频特征提取、微练习与状态机、端到端测试、用户测试 |

---

## 1. 总原则

1. **先交接口清单再开发**：每人的第 1 项交付物都是"接口或字段清单"，不是完整功能。
2. **接口清单全部交出后并行开发**：四人的清单齐了才开始写代码，不等任何人的功能完成。
3. **每周站会只对齐接口**：站会只确认字段/端点有无变化，不汇报进度、不互相等。
4. 所有字段以 `PROJECT_CONTRACT.md` 第 4 节为准，接口以 `api.md` 为准。
5. 代码按 `AI_RULES.md` 的 Prompt 0 生成、Prompt 1—4 审查，四项 PASS 才算交付。

---

## 2. Captain（契约与集成）

| 顺序 | 任务 | 交付物（路径） | 依赖 | 可讲述的技术点 |
|---|---|---|---|---|
| 1 | 整理第 4 节字段与错误码清单 | `docs/contract_field_checklist.md`、`docs/api_endpoint_checklist.md` | 无 | 数据契约作为唯一事实来源 |
| 2 | 汇总四人接口清单，冻结 v1 字段 | `docs/interface_freeze.md` | 全员顺序 1 | 字段派生一致性（status=mastered → mastered=true） |
| 3 | 在 `backend/app/main.py` 装配路由，调用各 pipeline 模块，统一错误结构 | `backend/app/main.py` | 顺序 2；Member B / C 的 pipeline 模块 | 统一错误结构与路由装配 |
| 4 | 统筹答辩演示材料（Member B 协助文案） | `docs/demo_script.md` | 全员功能完成 | D1—D4 证据可视化叙事 |
| 5 | 汇总验收证据与匿名合规总审查 | `docs/verification_summary.md`、`docs/compliance_check.md` | 各成员 PASS 截图 | Prompt 3 匿名检查项设计 |

---

## 3. Member A（客户端三页 + 体验规范）

| 顺序 | 任务 | 交付物（路径） | 依赖 | 可讲述的技术点 |
|---|---|---|---|---|
| 1 | 列出三页字段映射清单 | `docs/client_field_map.md` | 无 | 契约字段到 UI 的一一映射 |
| 2 | 实现录音页 | `client/` 录音页 | `api.md` 中 `POST /diagnose` 的 multipart 请求字段（file / session_id / reference_text / scenario_params / anxiety_before） | 飞行模式失败重试 |
| 3 | 实现报告页与 OIS 卡片 | `client/` 报告页与卡片组件 | Member B 的诊断响应结构 | OIS 三段卡片与 time_range 跳转 |
| 4 | 实现训练页与掌握矩阵 | `client/` 训练页与矩阵组件 | Member C 的 `data/micro_drills.json` | status 四色与 last_score 进步对比 |
| 5 | 练习前后采集焦虑自评 | `client/` 采集逻辑 | Captain 顺序 2 字段清单 | D1 状态适配数据采集 |
| 6 | 输出三页体验与视觉规范 | `docs/ux_guideline.md` | 顺序 1 | 竖屏单卡阅读动线 |
| 7 | 提交本页验收证据 | `docs/` 验收截图记录 | `docs/verification_summary.md` 模板 | 竖屏可读性验证 |

---

## 4. Member B（内容诊断 + LLM + 宝宝级文案）

| 顺序 | 任务 | 交付物（路径） | 依赖 | 可讲述的技术点 |
|---|---|---|---|---|
| 1 | 列出诊断字段与 OIS 清单 | `docs/diagnosis_field_checklist.md` | 无 | DiagnosisItem 十字段层级设计 |
| 2 | 实现内容诊断与 prosody 归因 | `backend/app/pipeline/` 内容诊断模块 | Captain 顺序 2 | dimension 四值约束 |
| 3 | 接入 LLM 并实现降级 | `backend/app/pipeline/` LLM 封装 | 契约第 5.3 节 | 禁止词命中回退策略 |
| 4 | 生成宝宝级文案与 OIS 三段 | `backend/app/pipeline/` 文案模块 | 顺序 3 | suggestion 可执行性校验 |
| 5 | 协助 Captain 撰写演示文案 | `docs/demo_script.md` 文案部分 | Captain 顺序 4 | 证据叙事的通俗化表达 |
| 6 | 提交诊断侧验收证据 | `docs/` 验收截图记录 | `docs/verification_summary.md` 模板 | 无 LLM 降级验证 |

---

## 5. Member C（音频特征 + 微练习 + 全链路测试 + 用户测试）

| 顺序 | 任务 | 交付物（路径） | 依赖 | 可讲述的技术点 |
|---|---|---|---|---|
| 1 | 列出音频特征与微练习接口清单 | `docs/audio_drill_interface.md` | 无 | 特征指标到诊断字段的映射 |
| 2 | 实现音频特征提取 | `backend/app/pipeline/` 音频特征模块 | 顺序 1；音频输入来自 POST /diagnose 的 file 字段 | WPM 计算与填充词定位 |
| 3 | 建立微练习单元数据 | `data/micro_drills.json` | Captain 顺序 2 | 只读配置驱动 |
| 4 | 实现微练习状态机 | `backend/app/pipeline/` 微练习模块 | 顺序 3 | 连续两次不过关降级 |
| 5 | 执行全链路测试 | `docs/e2e_test_record.md` | A / B 的功能完成 | 端到端证据链 |
| 6 | 组织用户测试并记录 | `docs/user_test_record.md` | Member A 顺序 2—5 | 焦虑自评采集的体验验证 |
| 7 | 提交音频与训练侧验收证据 | `docs/` 验收截图记录 | `docs/verification_summary.md` 模板 | 状态机边界条件 |

---

## 6. 并行规则

1. 四人的第 1 项交付物（接口/字段清单）**全部交出后**，才进入并行开发。
2. 每周站会**只对齐接口**：确认 `docs/interface_freeze.md` 中的字段与端点是否变化；有变则先更新清单再继续。
3. 任何人不得因"等别人的功能"停工；缺接口时先用 `docs/interface_freeze.md` 的示例结构对接。
4. 跨角色依赖只认清单，不认口头约定；清单未冻结的部分不写代码。

---

## 7. 路径合规自检（对照契约第 7 节基准结构）

| 本文件出现的路径 | 是否在契约第 7 节基准结构内 |
|---|---|
| `backend/app/main.py` | 是（基准路径） |
| `backend/app/pipeline/` | 是（基准路径） |
| `client/` | 是（基准路径） |
| `data/micro_drills.json` | 是（基准路径） |
| `docs/` | 是（基准路径） |
| `docs/contract_field_checklist.md` | 是（位于 `docs/` 下） |
| `docs/api_endpoint_checklist.md` | 是（位于 `docs/` 下） |
| `docs/interface_freeze.md` | 是（位于 `docs/` 下） |
| `docs/demo_script.md` | 是（位于 `docs/` 下） |
| `docs/verification_summary.md` | 是（位于 `docs/` 下） |
| `docs/compliance_check.md` | 是（位于 `docs/` 下） |
| `docs/client_field_map.md` | 是（位于 `docs/` 下） |
| `docs/ux_guideline.md` | 是（位于 `docs/` 下） |
| `docs/diagnosis_field_checklist.md` | 是（位于 `docs/` 下） |
| `docs/audio_drill_interface.md` | 是（位于 `docs/` 下） |
| `docs/e2e_test_record.md` | 是（位于 `docs/` 下） |
| `docs/user_test_record.md` | 是（位于 `docs/` 下） |

> `docs/` 下的 field checklist、interface_freeze、verification_summary、compliance_check、client_field_map、diagnosis_field_checklist、audio_drill_interface、e2e_test_record、ux_guideline、user_test_record、demo_script 均为**协作过程文档**，按契约第 7 节说明，不改变基准结构。
> 本文件没有出现契约第 7 节以外的路径。
