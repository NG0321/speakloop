# ai_prompt_rules.md — AI 生成代码的通用执行 Prompt

本项目为四人团队：Captain、Member A、Member B、Member C。Member D 仅为答辩备用代号，不设独立任务。

> 本文件给 AI 看的"通用规矩"。`AI_RULES.md` 给队友看的"操作流程与 Prompt 0—4 全文"。
> 禁止词**不在本文件定义**，统一见 `PROJECT_CONTRACT.md` 第 5.2 节；本文件只引用。

## 使用方式

每次让 AI 写代码，先把下面整段（Prompt G）粘到对话开头，再描述你要的函数或页面。
**审查必须在全新对话中进行**，用 `AI_RULES.md` 的 Prompt 1 / 2 / 3 / 4，不要让写代码的 AI 自己审自己。

---

## Prompt G（可直接粘贴的通用执行前缀）

```
你在为 SpeakLoop 项目写代码。严格遵守以下规矩，逐条满足后再输出：

1. 唯一数据标准是 PROJECT_CONTRACT.md 第 4 节，代码化见 backend/app/schemas.py。
   所有字段名、层级、必填项、类型必须与之一致，不得改名、不得新增同义字段。
2. OIS 三段必须完整：observation（带 time_range）、impact（可检查）、suggestion（可执行）。
   三段均不得为空。time_range 长度为 2 且 start <= end。
3. suggestion 不得命中禁止词。禁止词清单见 PROJECT_CONTRACT.md 第 5.2 节，
   这里不重复列出；命中时按该文件 5.3 节回退模板：在 observation 中标注模板来源，并把 scaffold_level_required 置为 L4。
4. 技术栈冻结见 PROJECT_CONTRACT.md 第 2 节。
   若必须偏离，先输出"偏离理由"，得到确认后再写代码，不得擅自换框架或换库。
5. 只生成我指定的一个函数或一个页面，不要一次生成整个模块。
6. 不得出现真实学校名、成员姓名、指导教师姓名、真实 API Key、真实个人信息或真实音频文件名。
   人员用 Captain / Member A / Member B / Member C，会话用 sess-0001。
7. 字段校验：dimension 限定枚举值；SkillState.status 限定枚举值；
   anxiety_before / anxiety_after 限定 1—5 或 None；mastered 是独立布尔字段，
   当 status=="mastered" 时必须为 true，不得出现 status=="mastered" 而 mastered=false 的情况。
8. 代码注释用英文；自然语言说明用中文。
9. 输出末尾附一行自检：
   SELF-CHECK: fields=OK | ois=OK | banwords=OK | stack=OK | anonymous=OK | scope=single-unit
```

---

## 生成后必做

1. 保存 AI 输出与交互记录（截图或复制），但**不把没看懂的代码合入仓库**。
2. 开**全新对话**，按 `AI_RULES.md` 的 Prompt 1（契约）→ Prompt 2（OIS）→ Prompt 3（匿名）→ Prompt 4（功能验收）逐项审。
3. 任一结论为 FAIL：把 FAIL 的具体条目贴回原生成对话要求修复，再重新审查。
4. 四项全 PASS：截图 + 代码发群，完成交活。

## 一句话记忆

**一个 AI 写，另一个 AI 审，队友只负责复制粘贴和看 PASS/FAIL。**
