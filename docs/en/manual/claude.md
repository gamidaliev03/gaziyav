# AI Assistant in Gaziyav (Browser & Mac)

[← Manual](README.md)

Gaziyav supports chat-driven editing in both the browser and the Mac app:

- **In the browser:** the draggable floating **AI Editor** chat (`⌃⌘K`) runs on your own **WaveSpeed** API key (WaveSpeed LLM), editing the timeline, adding titles/effects/transitions, grading color, writing scripts, and triggering generations. Drag either the collapsed pill or expanded chat window anywhere on screen.
- **On Mac:** in addition to WaveSpeed, you can connect your local **Claude Code / Claude Desktop** or **Codex** in the right sidebar (toggled from the top-right icon or <kbd>⌃⌘K</kbd>; closed by default).

Every edit goes through Gaziyav's normal undo stack and reverts cleanly with <kbd>⌘Z</kbd>.

## The chat in the editor

**Connect**

1. Open a project in Gaziyav and go to **Settings → Claude / Codex**.
2. For ChatGPT, use **Connect Codex through ChatGPT** and sign in. Once connected, **Open Codex in the sidebar** takes you to the project chat.
3. For Claude, install Claude Code and sign in. Open the editing assistant, choose Claude and use **Connect** if prompted.

**Use it**

- Open or hide the chat with the assistant icon at the top right or **View → Editing assistant** (<kbd>⌃⌘K</kbd>). On a narrow window, opening the assistant uses the full panel. **Back** returns to the editor.
- Conversation history is shared across projects on this Mac. Start a new one, or go back to an earlier one, from the chat's top bar.
- Pick the model and the effort for each conversation.
- Select the assistant below the composer. Attach files or type <kbd>@</kbd> to refer to a file or a skill.
- On an empty chat, starter cards give you a first request in one click.

**Skills.** The **Skills** button on the chat's top bar shows the skills available to both assistants, including motion design, editing and SMM. You can toggle individual skills and add your own from a GitHub link or folder. The base editing skill stays enabled.

**Posting from the chat.** Ask for it, and one message edits, exports and posts to YouTube Shorts, TikTok and Reels through Zernio (your own Zernio key, formerly Late). Claude writes the title, description and hashtags for each site and puts the links in the chat. It posts only when your message asks for posting.

**Gaziyav AI.** The app's text tools for scripts, titles, caption styling and translation, and post descriptions use the selected assistant. A task keeps the same assistant through a retry. Switching assistants applies to the next task.

## The Claude app

1. Install the Claude app for Mac (or Claude Code). Anthropic's help pages say desktop extensions are available to all users of Claude Desktop.
2. In Gaziyav, open **Settings → Claude / Codex** and choose **Connect Claude**. Claude for Mac opens the Gaziyav extension. For Claude Code, Gaziyav adds the editing skill and connector. **Connect again** repairs the connection.
3. Open a project in Gaziyav and talk to Claude in its own window. If Gaziyav is closed, Claude starts it in the background.

When Gaziyav updates, Claude's skill is updated on the next start.

## What it costs

The built-in chat uses your connected ChatGPT or Claude account and its usage limits. Paid media generation (voice, images, video and lipsync) uses your provider key when you request it. [Paid AI](extras.md)

## What to ask

- «Remove the pauses and the ums in the first clip.»
- «Captions in a bold style, two lines at most.»
- «A title "Day one" at 0:02, and make it bigger.»
- «Make it vertical for Reels and keep it under 30 seconds.»
- «Lower my music under the voice and fade it out at the end.»
- «Put this YouTube piece after the second clip: <link>, from 1:10 to 1:25.»
- «Find the scenes of this film; move scene 4 before scene 2; give me YouTube chapters.»
- «Look at the cut at 0:05 and 0:12 and tell me what's off.»
- «Export it for TikTok.» · «Cut a 30-second Reel, export it and post it to TikTok and Shorts.»

What Claude can work with: projects; import (your files, a YouTube piece, web pictures); music and sound effects from the library; cutting by words and times; trims, moves, speed, freeze, reverse; captions, titles and text designs; transitions, effects, filters, auto colour; keyframes and camera moves; sound levels and voice clean-up; scenes and chapters; looking at frames; export per platform; posting when you ask for it; paid generation on your key.

## Undo

Every call is ordinary editing: one <kbd>⌘Z</kbd> per step in Gaziyav, or ask Claude to undo. You can also change anything it did by hand. Claude sees your changes on its next call and keeps them.

## What it cannot do

- Work without an open editor. In the browser, use the built-in floating **AI Editor** chat powered by WaveSpeed LLM; the local Claude / Codex connector runs in the Mac app.
- Post without explicit UI confirmation, or spend on paid models beyond the limit you set.
- In the Claude app: see pictures you paste there. Save them to a folder and ask Claude to import them, or attach them in Gaziyav's chat.
