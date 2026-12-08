# FAQ

**English** · [Русский](../ru/faq.md)

<details>
<summary><b>Is it really free?</b></summary>

The editor is open source and free to use. Editing and local AI tools such as captions and voice clean-up run on your Mac. For chat, connect an account with access to ChatGPT or Claude. For cloud generation, you pay the service you connect. [Third-party licences](../../THIRD-PARTY-NOTICES.md) · [Cloud setup and costs](../guide.md#connect-cloud-generation)

Motion-graphics layers are rendered with [Remotion](https://www.remotion.dev/license), which has its own licence: free for individuals, organisations of up to three people and non-profits; larger companies need Remotion's company licence.
</details>

<details>
<summary><b>Is it a CapCut clone?</b></summary>

No. It uses no code, assets or designs of CapCut. One of its keymaps matches CapCut's keys, for people coming from CapCut, and another matches Final Cut Pro. The editor itself grew from the open-source OpenCut.
</details>

<details>
<summary><b>How is it different from OpenCut?</b></summary>

Gaziyav started from OpenCut's earlier codebase ([opencut-classic](https://github.com/opencut-app/opencut-classic)), which is MIT-licensed. Gaziyav added a Mac app with native helpers, lipsync as a full pipeline, AI on your own key with exact prices, frame-exact export, timeline rules checked by automated tests, local captions and models, looks, and a Russian interface. OpenCut itself is being rewritten from scratch: follow it at [opencut-app/opencut](https://github.com/opencut-app/opencut).
</details>

<details>
<summary><b>Is importing from YouTube legal?</b></summary>

The link import is a tool, like a browser's «Save video as». Use it for material you have the right to use: your own videos, footage licensed to you, or what the law where you live allows (quotation, review, parody). You are responsible for what you import and publish, and the platforms' own terms apply too.
</details>

<details>
<summary><b>What is sent to servers?</b></summary>

The editor saves your projects and media locally. When you use a cloud tool it sends the inputs that tool needs to the chosen service. Model and library downloads can also use the network. [Privacy](privacy.md)
</details>

<details>
<summary><b>Why is the Mac app not notarised?</b></summary>

The Mac release uses an ad hoc signature. The install guide explains how to verify the download and handle the first-launch prompt. [Install on Mac](install.md#macos)
</details>

<details>
<summary><b>Windows / Linux?</b></summary>

Use Gaziyav in your browser: [open the editor](https://gamidaliev03.github.io/gaziyav/editor/). Nothing to install. There is no Windows or Linux app; the download is for the Mac. What the browser edition has and what only the Mac app has: [Install](install.md#any-other-computer-the-browser-edition).
</details>

<details>
<summary><b>Intel Macs?</b></summary>

The Mac app is built for Apple silicon (M1 and later). On an Intel Mac, use [Gaziyav in your browser](https://gamidaliev03.github.io/gaziyav/editor/).
</details>

<details>
<summary><b>How much does lipsync really cost?</b></summary>

The price depends on the selected model, the duration sent for processing and whether you generate a new voice line. Gaziyav shows the quote before submitting new work. [Cloud setup and costs](../guide.md#connect-cloud-generation)
</details>

<details>
<summary><b>Can I use another AI provider?</b></summary>

Choose Modal or WaveSpeed under **Settings → Services → AI generation**. Each uses your own account. Modal costs can include compute and other workspace charges. The browser's optional cloud tools use a fal.ai key. [Provider setup and measured examples](../guide.md#connect-cloud-generation)
</details>

<details>
<summary><b>Does the result carry a watermark or an «AI» stamp?</b></summary>

No. Nothing is added to your video. Whether to label AI-made content is your decision and, on some platforms, their rule.
</details>

<details>
<summary><b>Where are my projects?</b></summary>

In `~/Library/Application Support/Gaziyav` on your Mac; in the browser edition, in that browser's storage. Gaziyav has no cloud.
</details>
