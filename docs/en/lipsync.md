# Lipsync

**English** · [Русский](../ru/lipsync.md)

## Give a clip a new line

1. Select a video clip on the timeline. Open **Lipsync…** from its context menu.
2. Choose **Words** to enter a line and select a voice. To use an existing performance, choose **Recording** and select audio from the project, the timeline under the clip, or a file. Play it to check the line.
3. Review the price on the **Lipsync** or **Voice and lipsync** button. When Gaziyav asks for approval, review the amount before confirming. **More settings** contains the voice model, lip-sync model, timing, and where to place the result.
4. Open the finished take to play it. **In place** replaces the selected take. **Above the clip** keeps a separate layer. **Only Media** saves the video to the project for later. Use **Show the original take** on a replacement or undo the edit with ⌘Z.

If the speech is longer than the shot, open **More settings → Length**. Check the clip and voice durations and the length Gaziyav will send. This affects both timing and the quote.

## Price and waiting time

Select **Modal** or **WaveSpeed** in **Settings → Services**. Models and prices depend on the service. Modal can spend time tracking the face on CPU and loading the model before it processes frames on GPU. On a measured 12-second 1080p edit, the Modal job took 4 min 51 s and recorded $0.0993. The result in the project was 12.01 seconds including sound. This example covers the lip-sync task. A newly generated voice has its own cost.

In a separate trial with the same 4.48-second input on both services, Modal TBDub Student recorded $0.052 in 225 seconds and WaveSpeed Sync Lipsync 2 charged $0.25 in 55 seconds. These are different models. [Cloud setup and measured examples](../guide.md#connect-cloud-generation)

The running tool shows progress and **Stop**. A connection warning can appear while a job is still running. Check its status before starting another take. Use **Another take** when you want to order a new version.
