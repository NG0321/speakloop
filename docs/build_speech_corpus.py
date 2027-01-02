"""Build the local 100-exemplar speech reference corpus.

Run from the repository root:

    python docs/build_speech_corpus.py

The corpus is a local, offline reference library used by the evaluation and
polishing engines. Every entry pairs one original short speech passage with a
prosody profile (target speech rate, pitch range/variability, stress contrast,
energy range, phrase length, pause rate, sentence-ending rise ratio) derived
from its style and level bands. No copyrighted transcript is copied into the
repository and no network access is required.
"""
from __future__ import annotations

import json
import math
import re
from pathlib import Path

OUTPUT_PATH = Path(__file__).resolve().parents[1] / "data" / "speech_corpus.json"

# (title, level, devices, passage)
PASSAGES: dict[str, list[tuple[str, int, list[str], str]]] = {
    "opening": [
        ("一个问题开场", 2, ["rhetorical_question"], "Good morning, everyone. Before I begin, let me ask you one question: when was the last time you changed your mind because of a single sentence?"),
        ("站上台的想象", 2, ["imagination"], "Imagine standing at the front of this room, holding one idea that could change how we work tomorrow. That is exactly where I want to start today."),
        ("三个数字", 3, ["triple", "numbers"], "Three numbers changed my mind this year: forty hours, twelve strangers, and one honest conversation. Let me explain why they matter to all of us."),
        ("反常识开场", 3, ["contrast"], "Most people think confidence comes before the speech. I have learned it works the other way around: the first sentence creates the confidence."),
        ("假设提问", 2, ["rhetorical_question"], "What if the secret to a memorable talk is not a loud voice, but one clear promise in the first ten seconds?"),
        ("七秒故事", 3, ["story_hook"], "Last spring, I watched a room full of students lean forward when a speaker said only seven words. Here is what she said, and why it worked."),
        ("一个小习惯", 1, ["promise"], "Thank you for being here. Today I want to share one small habit that turned my messy mornings into focused afternoons."),
        ("说出共同的缺口", 3, ["naming_the_gap"], "Every great speech begins with a gap: something the audience feels but has not yet said out loud. Today I want to name that gap."),
        ("画面回想", 2, ["imagination"], "Close your eyes for a second and picture the moment you finally understood a difficult idea. That moment is what we are chasing in the next five minutes."),
        ("不先介绍自己", 2, ["rhetorical_question"], "Hello, everyone. I am not going to start with my name. I am going to start with a question you have probably asked yourself this week."),
    ],
    "persuasive": [
        ("把说话当作写作文来教", 3, ["claim", "reason"], "Schools should teach speaking the way they teach writing: early, often, and with honest feedback. If students can defend an idea in class, they can defend it in a job interview."),
        ("短会才有决定", 3, ["contrast", "numbers"], "We do not need more meetings; we need shorter ones with clear decisions. A fifteen-minute agenda that ends with three owners saves more time than a two-hour discussion without one."),
        ("图书馆不是博物馆", 3, ["metaphor", "claim"], "Public libraries are not quiet museums of old books. They are the last free classroom in every neighborhood, and closing them saves money only on paper."),
        ("街道先给行人", 2, ["claim", "reason"], "If we want healthier cities, we should design streets for people first and cars second. Wider sidewalks cost less than new highways and bring neighbors back outside."),
        ("先开口才会准备好", 2, ["imperative", "contrast"], "Please do not wait until you feel ready to speak. Readiness follows practice; courage follows the first few awkward sentences."),
        ("好团队允许分歧", 3, ["definition"], "A good team does not avoid disagreement. It makes disagreement safe, names the real problem, and writes down the decision before the meeting ends."),
        ("用能做什么衡量学习", 3, ["claim"], "We should measure learning by what students can do with an idea, not by how fast they copy a slide. Understanding shows up in questions, not just answers."),
        ("买得少也可以过得好", 2, ["examples"], "Buying less is not a sacrifice when you choose things you actually use every day. One good coat outlasts five cheap ones and costs the planet far less."),
        ("不问职业问问题", 2, ["reframe"], "Let us stop asking young people what they want to be. Let us ask what problem they want to work on, and then help them build the skills to solve it."),
        ("口音不是障碍", 2, ["three_points"], "You do not need a perfect accent to be understood. You need clear stress, steady pace, and the patience to finish your thought."),
    ],
    "informative": [
        ("上台前三个热身动作", 1, ["three_steps"], "There are three simple ways to calm your voice before a talk: breathe out slowly, hum for ten seconds, and read your first sentence aloud twice."),
        ("演讲的三段结构", 1, ["three_parts"], "A speech usually has three parts: a hook that earns attention, a body that gives evidence, and a closing that asks for one clear action."),
        ("停顿为什么有用", 2, ["cause_effect"], "When you pause, listeners use that moment to catch up. A half-second pause after an important number makes it easier to remember."),
        ("英语里的句子重音", 3, ["example"], "Stress is the music of English. In the sentence 'I never said she stole my money', moving the stress changes who the speaker means."),
        ("结尾先写", 2, ["tip"], "The average listener remembers the last sentence best, so write your ending before you write your introduction."),
        ("站姿与呼吸", 1, ["tip"], "Standing with both feet flat and shoulders relaxed gives your voice more room to breathe than locking your knees or leaning forward."),
        ("短句更有力", 2, ["rule_of_thumb"], "A short sentence lands harder than a long one. When a sentence passes twenty words, your listener starts saving attention for the end instead of following every idea."),
        ("口头禅是哪来的", 3, ["cause_effect"], "Filler words appear when the brain searches for the next word and the mouth keeps moving. Replacing 'um' with a quiet pause sounds more confident and costs nothing."),
        ("重复句式造节奏", 3, ["parallelism"], "Repeating a phrase at the start of several sentences builds rhythm. Listeners can predict the pattern, and prediction keeps them awake."),
        ("面试前的三个故事", 2, ["three_steps"], "Before an interview, write three stories with a beginning, a problem, and a result. Each story should take about ninety seconds to tell."),
    ],
    "story": [
        ("八年级第一次演讲", 2, ["first_person", "detail"], "I remember my first presentation in eighth grade. My hands shook, I read every word, and the class clapped politely; still, I walked home with a strange sense of pride."),
        ("爷爷的录音", 2, ["first_person", "emotion"], "Last winter, my grandfather recorded his own voice reading family stories for us. When he passed away, that recording became the most valuable thing he left behind."),
        ("错过的那班车", 2, ["first_person", "turn"], "When I traveled alone for the first time, I missed my train because I was afraid to ask a question. A stranger noticed, ran to the platform, and waved me through."),
        ("勇敢是什么意思", 1, ["dialogue", "turn"], "One afternoon, my little sister asked what 'brave' meant. The next morning, she walked into a new classroom by herself and sat in the front row."),
        ("指路的小店老板", 2, ["dialogue"], "I still remember the shopkeeper who gave me directions for my first job interview. She said, 'Slow down, dear. The job is not worth running for.'"),
        ("忘了第二句歌词", 2, ["first_person", "turn"], "We had practiced the song hundreds of times, yet on stage the lights made me forget the second line. My teammates kept singing, and I found my way back to the melody."),
        ("番茄里的错误", 3, ["metaphor"], "My father used to say that a good tomato needs sunlight, patience, and one honest mistake each season. The first two were easy for me; the third one taught me how to wait."),
        ("两句话的改变", 2, ["turn", "numbers"], "A student once came back a year after our workshop to tell me she had spoken up in a meeting. It was two sentences long, and it changed her job."),
        ("雨里的橘子", 2, ["scene", "turn"], "The bus broke down in the rain, and nobody spoke until a woman opened a bag of oranges and passed them around. Within ten minutes, strangers were telling jokes."),
        ("写给未来的信", 2, ["first_person", "reflection"], "I started writing letters to my future self at sixteen. Reading one at twenty-two was awkward, honest, and the kindest advice I have ever received."),
    ],
    "ceremony": [
        ("谢谢留下来答疑的老师", 2, ["gratitude"], "Thank you to every teacher who stayed after class to answer one more question. You did not just explain grammar; you showed us that our ideas deserve time."),
        ("毕业班致谢家长", 2, ["gratitude", "triple"], "On behalf of the graduating class, I want to thank our families for the early mornings, the late rides, and the patience they offered without asking for credit."),
        ("今晚庆祝友谊", 2, ["celebration"], "Tonight we celebrate not the end of learning, but the friendships that carried us through deadlines, group projects, and the long walk to the library."),
        ("奖项属于团队", 2, ["credit"], "This award belongs to the team who checked every number and the coach who told us to keep the opening simple."),
        ("任期感言", 2, ["reflection"], "It has been an honor to serve the committee this year. We did not agree every time, and that disagreement made our final plan stronger."),
        ("告别是一扇门", 3, ["metaphor"], "Farewell is a word with a door inside it. As we leave this school, I hope we carry the door with us and open it for the next class."),
        ("欢迎新团队", 2, ["welcome"], "Congratulations to everyone in this room. Whatever brought you here tonight, remember who cheered for you when the audience was much smaller."),
        ("被选中的原因", 2, ["welcome"], "Thank you for inviting me to welcome this new team. Each of you was chosen for what you bring, not for what you already know."),
        ("用耐心衡量成长", 3, ["contrast"], "To our parents and teachers: thank you for measuring our growth with patience instead of speed, and our character with hope instead of a single grade."),
        ("谢谢不在节目单上的人", 2, ["gratitude"], "Before we light the final candle, thank the staff who kept this building safe and warm. Their work is rarely on the program, but it is the reason tonight exists."),
    ],
    "academic": [
        ("短期朗读训练与停顿", 4, ["data", "method"], "Our study asked whether short speaking drills change how learners pause. Over six weeks, the group that practiced with clear pause markers paused less often and kept its pace steadier."),
        ("音高变化与听众记忆", 4, ["data", "caveat"], "The data show a moderate link between pitch variety and listener recall, yet the effect fades when the speaker speed climbs past one hundred and seventy words per minute."),
        ("从词汇量转向断句", 4, ["framing", "gap"], "Previous studies focused on vocabulary size; this project looks at phrasing, the way speakers group words into meaningful units."),
        ("三十名参与者的做法", 4, ["method"], "We selected thirty participants and recorded each of them at the start and the end of the course. The recordings were analyzed with automatic tools, and two judges checked the results independently."),
        ("样本量的局限", 4, ["limitation"], "One limitation of this experiment is the sample size. With ninety recordings, the findings describe this group well, but they should not be treated as a universal law."),
        ("停顿比口音更容易学", 4, ["finding"], "The results suggest that a simple pause is easier to learn than a new accent. Adding one clear pause per idea gave listeners time to follow the argument."),
        ("句尾下落的含义", 3, ["example", "finding"], "When the speaker dropped the final pitch on a list item, listeners understood the list as complete; a rising ending made them expect another item."),
        ("图表怎么读", 3, ["chart"], "The chart compares average sentence length across three school levels. The grey bars show the control group and the blue bars show the group with timed practice."),
        ("每周三次短练习", 3, ["recommendation"], "Based on these findings, we recommend three short drills per week. Each drill should target one skill, so learners can hear their own progress clearly."),
        ("最后的总结", 4, ["summary"], "To summarize, the evidence is promising but early: measured pausing improved, while changes in pitch were smaller and varied between speakers."),
    ],
    "interview": [
        ("为什么应聘这个岗位", 2, ["motivation"], "I am applying for this position because it turns my favorite part of software work, listening to users, into a daily responsibility."),
        ("用结果讲项目", 2, ["star", "numbers"], "In my last project, I improved the checkout page by removing three steps. The team shipped the change in two weeks, and support tickets dropped by a third."),
        ("把技术讲给非技术同事", 2, ["strength"], "My strongest skill is explaining technical limits to non-technical teammates. I do that by writing one clear sentence and checking that it means the same thing to everyone."),
        ("延期时先做什么", 3, ["behavioral"], "When a deadline slips, my first step is to tell the people affected early, then list what will be finished, what will wait, and what I need in return."),
        ("一次有分歧的评审", 3, ["behavioral", "conflict"], "I once disagreed with a senior engineer about a design decision. I asked for five minutes to show the second option, and we chose it together after seeing the numbers."),
        ("好队友让下一个任务更容易", 2, ["definition"], "A good teammate makes the next person's task easier. In practice, that means clear pull requests, short meeting notes, and honest questions early."),
        ("两年自学数据分析", 2, ["growth"], "I have taught myself data analysis over the past two years. I started with small reports, asked for feedback, and now run weekly dashboards for our team."),
        ("最难接受的反馈", 3, ["reflection"], "The hardest feedback I received was that my explanations relied on too much vocabulary my audience did not share. Since then I keep a short list of plain words beside my notes."),
        ("为什么在意这份使命", 3, ["motivation", "values"], "I care about this mission because education shaped my choices long before I knew what a career was. I would like to build tools that make that chance wider."),
        ("第一周会做什么", 2, ["closing"], "Thank you for this conversation. If you ask me what I would do in the first month, my answer is: listen to three users, learn the codebase, and fix one small problem quickly."),
    ],
    "contest": [
        ("如果教室里没人举手", 3, ["imagination", "contrast"], "Imagine a classroom where every student is afraid to raise a hand. Now imagine the same room after one honest question from a teacher. Everything changes with a single voice."),
        ("未来不是等来的", 3, ["reframe", "anaphora"], "For many years, the word 'future' felt like something I had to wait for. Today I want to tell you why it is something we build."),
        ("三把木椅和一盏小灯", 3, ["story_hook"], "Three wooden chairs, one small lamp, and a notebook changed my life. Let me tell you what happened on that stage."),
        ("这一代人会捍卫什么", 4, ["rhetorical_question", "anaphora"], "It is time to ask a harder question: what will our generation defend? Our generation is not waiting for permission to care; our generation is asking for the microphone."),
        ("老师问，谁想分享", 3, ["scene", "turn"], "The teacher asked, 'Who wants to share?' The room went quiet. Then she waited. That silence, uncomfortable as it was, became the most important lesson of my year."),
        ("说大话与先开口", 3, ["contrast", "imperative"], "We are told to think big and keep quiet. I stand here to ask us all to do the opposite: speak first, and let your voice travel farther than your fear."),
        ("从一个词开始", 2, ["word_hook"], "Let me begin with a small word: 'because'. It connects a dream with a reason, and a reason with a decision we can act on."),
        ("把口号变成承诺", 4, ["reframe", "anaphora"], "We have heard the phrase 'voice of a generation' so often that it sounds like a slogan. Tonight, let us make it a promise: we will speak for those who are still learning how."),
        ("记住这一件事", 3, ["call_to_action"], "If you remember one thing from my speech, remember this: progress is not a straight line, and our voices are the only compass we have."),
        ("十一岁的我以为", 3, ["contrast", "reflection"], "When I was eleven, I thought speaking in public meant never making a mistake. Tonight, I stand here knowing it means giving the next sentence every bit of hope you have."),
    ],
    "closing": [
        ("带一个小习惯离开", 2, ["call_to_action"], "So here is my one request before you leave: pick one small habit from today and try it this week. One habit repeated is how a voice becomes a message."),
        ("恐惧不会消失", 3, ["reframe"], "In the end, the fear of speaking does not disappear. It becomes quieter than the reason you stand up, and that is enough to begin."),
        ("钩子、证据和停顿", 2, ["recap"], "Thank you for listening. Remember the hook, the evidence, and the pause, and how you speak will follow how you prepare."),
        ("不要追求完美", 2, ["imperative"], "Next time you face a room, do not aim for perfection. Aim for one clear idea, one slow breath, and one sentence you truly believe."),
        ("从问题到选择", 3, ["callback"], "We started with a question, and we end with a choice: keep quiet about what matters, or speak with the time we have been given."),
        ("停顿、呼吸、开始", 3, ["tricolon"], "As the lights come up, I leave you with three words: pause, breathe, begin. They have carried me through every stage, and they will carry you."),
        ("把它变成动作", 2, ["call_to_action"], "If this talk stays with you, let it stay as an action rather than a feeling. Close one app, open one page, and write the next sentence."),
        ("谢谢怀疑与相信的人", 2, ["gratitude", "contrast"], "Thank you to everyone who doubted us: you made us keep practicing. And thank you to everyone who believed: we did this because of you."),
        ("散场之后继续", 2, ["call_to_action"], "Every speech ends, but the conversation does not have to. Ask someone about their idea today, and the room keeps growing after the applause."),
        ("把问题交给你", 3, ["callback", "call_to_action"], "I began this talk with a question I could not answer alone. I end it by asking you to answer it with your own work, your own words, and your own voice."),
    ],
    "data_story": [
        ("四百人的调查", 3, ["data", "contrast"], "In 2023, our school surveyed four hundred students. Sixty-two percent said they were afraid to speak up in class, yet ninety percent said they had something worth saying."),
        ("差距不在天赋", 3, ["data", "claim"], "The gap is not talent; it is practice. Students who spoke once a week improved their clarity scores twice as fast as those who spoke once a month."),
        ("九成听众记住最后一句", 2, ["data", "tip"], "Nine out of ten listeners remember the last sentence of a talk. That is why I spend more time writing my ending than choosing my shirt."),
        ("三十人对三十人", 4, ["experiment", "data"], "Our experiment used two groups of thirty. The group that paused for one second after each key point scored fourteen percent higher on a recall quiz."),
        ("九十秒乘以一年", 3, ["calculation"], "A tiny number explains the habit: ninety seconds of practice a day is ten hours a year. That is enough to change how a person walks into a room."),
        ("紧张的真相", 2, ["data", "reframe"], "Roughly seventy percent of people report feeling nervous before a speech. Only a small share actually lose control. Nervousness is a signal, not a verdict."),
        ("放慢反而更专注", 3, ["trend", "contrast"], "Look at the trend line: when the speaker slowed from one hundred and seventy to one hundred and forty words per minute, the audience's attention rose, not fell."),
        ("只改一个指标", 3, ["experiment"], "One hour of training changed one metric: filler words fell from twelve per minute to four. Nothing else moved, and that was exactly the goal of the first week."),
        ("被忘掉的演示", 3, ["cost"], "Each year, companies spend billions on presentations that audiences forget. The cost is not the slide deck; it is the idea that never reached a decision."),
        ("停顿的两条边界", 4, ["chart", "bounds"], "The next chart shows why pace matters: as pauses grow longer than two seconds, listeners stop tracking the argument; shorter than a quarter second, they lose the beat."),
    ],
}

STYLE_LABEL = {
    "opening": "开场",
    "persuasive": "说服",
    "informative": "说明",
    "story": "叙事",
    "ceremony": "致辞",
    "academic": "学术报告",
    "interview": "面试陈述",
    "contest": "比赛演讲",
    "closing": "收束",
    "data_story": "数据论证",
}

# (min, max) target bands per style, derived from speech-pedagogy ranges.
STYLE_BANDS: dict[str, dict[str, tuple[float, float]]] = {
    "opening": {
        "target_wpm": (125, 155), "pitch_range_st": (6.5, 9.5), "pitch_std_st": (2.0, 2.8),
        "stress_contrast_db": (7.0, 10.5), "energy_range_db": (15.0, 22.0),
        "mean_phrase_sec": (1.8, 2.9), "pause_rate_per_min": (6.0, 11.0), "end_rise_ratio": (0.05, 0.30),
    },
    "persuasive": {
        "target_wpm": (135, 165), "pitch_range_st": (7.0, 10.5), "pitch_std_st": (2.1, 3.0),
        "stress_contrast_db": (8.0, 12.0), "energy_range_db": (16.0, 24.0),
        "mean_phrase_sec": (1.8, 3.0), "pause_rate_per_min": (6.0, 11.0), "end_rise_ratio": (0.05, 0.28),
    },
    "informative": {
        "target_wpm": (120, 150), "pitch_range_st": (5.5, 8.5), "pitch_std_st": (1.8, 2.5),
        "stress_contrast_db": (6.5, 10.0), "energy_range_db": (14.0, 20.0),
        "mean_phrase_sec": (2.2, 3.4), "pause_rate_per_min": (5.0, 9.0), "end_rise_ratio": (0.0, 0.20),
    },
    "story": {
        "target_wpm": (120, 150), "pitch_range_st": (7.0, 11.0), "pitch_std_st": (2.2, 3.2),
        "stress_contrast_db": (7.5, 11.5), "energy_range_db": (15.0, 23.0),
        "mean_phrase_sec": (1.6, 2.8), "pause_rate_per_min": (7.0, 13.0), "end_rise_ratio": (0.08, 0.35),
    },
    "ceremony": {
        "target_wpm": (105, 135), "pitch_range_st": (5.0, 8.0), "pitch_std_st": (1.7, 2.4),
        "stress_contrast_db": (6.0, 9.5), "energy_range_db": (13.0, 19.0),
        "mean_phrase_sec": (2.2, 3.6), "pause_rate_per_min": (5.0, 9.0), "end_rise_ratio": (0.0, 0.15),
    },
    "academic": {
        "target_wpm": (115, 145), "pitch_range_st": (4.8, 7.5), "pitch_std_st": (1.6, 2.3),
        "stress_contrast_db": (6.0, 9.0), "energy_range_db": (13.0, 19.0),
        "mean_phrase_sec": (2.4, 3.8), "pause_rate_per_min": (5.0, 8.0), "end_rise_ratio": (0.0, 0.12),
    },
    "interview": {
        "target_wpm": (125, 155), "pitch_range_st": (5.5, 8.5), "pitch_std_st": (1.8, 2.6),
        "stress_contrast_db": (6.5, 10.0), "energy_range_db": (14.0, 20.0),
        "mean_phrase_sec": (1.8, 3.0), "pause_rate_per_min": (5.0, 10.0), "end_rise_ratio": (0.05, 0.25),
    },
    "contest": {
        "target_wpm": (135, 170), "pitch_range_st": (8.0, 12.0), "pitch_std_st": (2.4, 3.5),
        "stress_contrast_db": (8.5, 12.5), "energy_range_db": (17.0, 25.0),
        "mean_phrase_sec": (1.4, 2.6), "pause_rate_per_min": (7.0, 12.0), "end_rise_ratio": (0.06, 0.30),
    },
    "closing": {
        "target_wpm": (110, 140), "pitch_range_st": (5.5, 9.0), "pitch_std_st": (1.8, 2.6),
        "stress_contrast_db": (6.5, 10.0), "energy_range_db": (14.0, 20.0),
        "mean_phrase_sec": (2.0, 3.2), "pause_rate_per_min": (6.0, 11.0), "end_rise_ratio": (0.0, 0.15),
    },
    "data_story": {
        "target_wpm": (125, 155), "pitch_range_st": (5.8, 9.0), "pitch_std_st": (1.8, 2.6),
        "stress_contrast_db": (7.5, 11.0), "energy_range_db": (14.0, 21.0),
        "mean_phrase_sec": (2.0, 3.2), "pause_rate_per_min": (6.0, 10.0), "end_rise_ratio": (0.02, 0.20),
    },
}

DEVICE_HINT = {
    "rhetorical_question": "句首发问后留半拍再接回答",
    "imagination": "把听众带进具体画面，语速放慢",
    "triple": "三项并列逐项抬高或放慢，最后一项最重",
    "numbers": "数字前后各留一小段停顿",
    "contrast": "转折词前的部分压低，转折后抬起",
    "promise": "承诺句落在重读词上，收尾下落",
    "story_hook": "故事开头用平缓叙述，转折处提速",
    "detail": "细节词重读，避免整句一样响",
    "method": "方法和数据句放稳，关键数字重读",
    "data": "数据读清，读完停半秒再给结论",
    "call_to_action": "行动句放慢，句尾落稳",
    "anaphora": "重复句头保持同一节奏，句尾略有变化",
}


def _word_count(text: str) -> int:
    return len(re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?|\d+(?:\.\d+)?", text))


def _spread(position: int) -> float:
    """Low-discrepancy fill in [0, 1] so one style covers its whole band."""
    return ((position * 0.61803398875 + 0.11) % 1.0)


def _metric_value(low: float, high: float, level: int, frac: float, *, digits: int = 2) -> float:
    # Keep 8% margin from the band edges, then nudge slightly by level.
    level_shift = (level - 3) * 0.03
    position = max(0.0, min(1.0, 0.08 + 0.84 * frac + level_shift))
    value = low + (high - low) * position
    return round(max(low, min(high, value)), digits)


def build_entries() -> list[dict[str, object]]:
    entries: list[dict[str, object]] = []
    index = 0
    for style, passages in PASSAGES.items():
        bands = STYLE_BANDS[style]
        for position, (title, level, devices, text) in enumerate(passages):
            index += 1
            frac = _spread(position)
            metrics = {
                key: _metric_value(low, high, level, frac, digits=1 if key == "target_wpm" else 2)
                for key, (low, high) in bands.items()
            }
            metrics["target_wpm"] = int(round(metrics["target_wpm"]))
            hint_key = next((device for device in devices if device in DEVICE_HINT), None)
            entries.append(
                {
                    "id": f"corpus-{index:04d}",
                    "title": title,
                    "style": style,
                    "style_label": STYLE_LABEL[style],
                    "level": level,
                    "devices": list(devices),
                    "word_count": _word_count(text),
                    "text": text,
                    "metrics": metrics,
                    "delivery_hint": DEVICE_HINT.get(hint_key, "按意群断句，重读每句的信息词"),
                    "source": "original",
                }
            )
    return entries


def main() -> None:
    entries = build_entries()
    if len(entries) != 100:
        raise SystemExit(f"Expected 100 entries, got {len(entries)}")
    ids = {entry["id"] for entry in entries}
    if len(ids) != 100:
        raise SystemExit("Corpus ids must be unique")
    payload = {
        "version": "v1",
        "note": "本地演讲参考库：100 份原创训练段落与声学指标画像，用于本机评测与润色对照，不含任何受版权保护的原文。",
        "entries": entries,
    }
    OUTPUT_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Wrote {len(entries)} entries to {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
