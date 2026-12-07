---
name: script
description: Write the script of a short or a long video — the hook, the promise, the proof, the payoff and the exit, timed beats with what is seen, said and written on screen — including told stories and humour, and the shot list the user can film on a phone so it cuts well. Use when the user asks for a script, a text for a voice-over, a sketch, a story, a joke, «напиши сценарий», «что говорить в ролике», «что снять на телефон».
---

# Script

A script is a list of beats back to back: `from–to` seconds, **visual** (what is seen), **line** (what is said or
sung; empty for nothing), **on screen** (words on the picture; empty for none). The last beat ends at the planned
length, within 10 %.

## Every script
- **Hook first** (0 – 2 s): the strongest part of the promise, shown or said. One concrete thing — a number, a
  question, a result — never a greeting, the author's name or «в этом видео». Name the hook pattern used: the question
  in the viewer's words · the surprising answer first, then «here is why» · the common mistake in five words · the
  result first · before / after · a confession · «Когда ты …».
- Then **promise → proof → payoff → exit**. In a voiced short a shot lasts 1.5–6 s and something changes on the
  picture every 2.5–4 s (a new shot or a new word); no beat repeats the picture of the one before; cut a beat that only
  restates.
- A spoken line fits its beat at 1.8–3.2 words a second; captions at most 2 lines of about 19 characters (8 words).
- **Facts**: every number, name, date, place and quotation comes from a source found for the piece and is copied
  exactly; a fact no source carries is left out, not guessed or rounded.
- **Exit**: the answer in one line, the line that sticks, or a hook to the next part. No plea to like, follow,
  subscribe or gift (TikTok keeps such content out of For You, 2026-08-25).
- A character speaking never claims to be human or a doctor, lawyer, financial adviser or politician; on health,
  money, law or politics it says it is an AI character (YouTube, July 2026: AI personas as human experts are not
  monetised).

## A short (15–60 s)
| Kind | Beats |
|---|---|
| Explainer (30–90 s) | the question or the surprising answer → why it matters (one sentence) → 3–5 steps, one idea and one picture each → the answer in one line, what next |
| Facts list (30–60 s) | «5 фактов о …, последний …» → one fact a step, a number on screen, rising → the strongest fact's meaning |
| Talking take (20–45 s) | the opinion or surprising line first, face to camera → 2–3 reasons, each with a cutaway or new framing → the line that sticks, a question |
| Podcast / long-video moment (20–60 s) | the sharpest sentence, mid-thought → the moment as said, pauses and false starts cut → the closing line or a laugh |
| From the user's footage (25–60 s) | the finished result first → the steps as filmed, one a shot, the voice says what and why → the result again, closer |

## A long video (6–12 min, 16:9)
The promise of the title and cover is proved in the first 30 s → why it matters and what the viewer will know by the
end → 3–6 chapters, each with its own question and payoff, a turn every minute → the answer and the next video.
Chapters become YouTube chapters (`scenes {action:"youtube"}`).

## Told stories
Start at the tensest second → who it is about and what they want → 2–3 turns, each raising the stakes → the twist or
the answer, then one line that stays. Fiction is told as a story («история», «представим») and marked as invented; a
real case only from its sources, nothing about a living person a source doesn't say. A reading of someone else's text
(a post read aloud) is reused content (YPP, 2025-07-15). A small AI story: one striking shot of the world and the hero
→ what they want and what stands in the way → the turn → an image that stays.

## Humour
Set-up → turn: a situation everyone knows in two lines → it escalates once → the punchline, unexpected but logical,
before the viewer would swipe → a short tag or reaction that loops. The jokes are written, the pictures can be AI:
comedians who use AI for parodies write the jokes themselves (AP, 2025-12). A meme (6–15 s): «Когда …» on top, one shot
that answers it, ending on the reaction. Parody of a real person in realistic AI needs the AI label; pranks that make
someone fear serious danger are banned.

## A shot list for a phone (the user films)
5–7 shots, one line each the user can film at once: what is in frame, how close, how long (3–6 s each), and the native
sound to keep. So it cuts well:
- the finished result on camera first, then each step as one shot; the result again, closer, last;
- vertical 9:16 for Reels / TikTok / Shorts; the face or the object in the middle band — captions and buttons cover the
  top and bottom (9:16 safe zone in `gaziyav-editing`);
- hold each shot a second before and after the action, so there is room to cut on a word or a motion;
- keep the real sound (it goes under the voice, ducked); film the real result — a generated result is never shown as a
  tested one.
Then: `import_media {paths}` → `analyze_material {brief}` → `apply_plan` or `edit`.
