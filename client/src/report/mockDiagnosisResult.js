/**
* DEV-ONLY FIXTURE - NOT part of the data contract implementation.
* Static object solely to preview the report page while local backend returns empty items.
* Never merged into a real DiagnosisResult response.
*/
export const MOCK_DIAGNOSIS_RESULT = Object.freeze({
session_meta: {
session_id: 'sess-0001',
created_at: '2026-01-01T00:00:00Z',
duration_sec: 12.6,
scenario: 'baseline',
anonymized: true,
anxiety_before: 3,
anxiety_after: null,
},
transcript: {
full_text: 'Good morning. Today I will talk about um three small steps.',
language: 'en',
words: [],
},
items: [
{
id: 'diag-0001',
dimension: 'fluency',
sub_skill: 'skill-0002',
time_range: [1.4, 1.9],
observation: '在 1.4—1.9 秒出现 1 个填充词 um，主句在它之后继续。',
impact: '听众要多等 0.5 秒才听到主句谓语，句子推进被切断。',
suggestion: '只在 1.4 秒处停 0.5 秒，再完整说出后面的主句；连续录 2 遍，每遍保留停顿且不出现填充词。',
evidence_ref: 'audio-ref-0001',
severity: 'medium',
scaffold_level_required: 'L2',
},
{
id: 'diag-0002',
dimension: 'pronunciation',
sub_skill: 'skill-0001',
time_range: [3.2, 3.6],
observation: '在 3.2—3.6 秒，参考稿中 think 的词首被读成以 /s/ 开头的音，与 /θ/ 不一致。',
impact: 'think 与 sink 在该句里听感接近，听众要多靠上下文才能确定说的是哪一个词。',
suggestion: '把舌尖轻放在上齿之间送气，先单独跟读 think 5 遍，再录一句含 think 的完整句；回听时确认句首有持续摩擦声。',
evidence_ref: 'audio-ref-0001',
severity: 'high',
scaffold_level_required: 'L3',
},
{
id: 'diag-0003',
dimension: 'prosody',
sub_skill: 'skill-0003',
time_range: [6.8, 7.5],
observation: '在 6.8—7.5 秒，句末陈述句的音高停在句中高度，没有下降。',
impact: '这句听起来像还没说完，听众会等下一句而漏掉段落之间的停顿。',
suggestion: '在最后一个重读音节后把音高降下来，留 0.4 秒静音再开始下一句；录 1 遍并回听确认句尾有收束感。',
evidence_ref: 'audio-ref-0001',
severity: 'low',
scaffold_level_required: 'L1',
},
],
skill_states: [],
overall_scaffold_level: 'L2',
});
