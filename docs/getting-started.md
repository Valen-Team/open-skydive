# Your first session with Open Skydive

[简体中文](getting-started.zh-CN.md) · [Download the app](../README.md#download) · [Run from source](../README.md#build)

## 1. Edit a poster offline

**No account, key, speech pack or desktop permissions needed.** Launch 0.6.0 and choose **Open practice canvas**. The [standalone HTML](open-skydive.html?raw=true) supports in-page exercises only.

Open **♫ Moon Beat → Poster**, paste this command and press Enter.

```text
Make the poster butter yellow, move the date to August 24, and put the sticker on the record
```

Check the yellow background, **08.24** and the sticker. **Export** saves an editable `.excalidraw` file. Click **×** to return. This exercise uses local rules. [Watch the first-run recording](media/first-run-en.mp4?raw=true)

## 2. Find a departure time without an API key

1. Download the [sample field guide](field-guide.html?raw=true). Open it in a browser on your primary display.
2. In the desktop app, choose **Control desktop → Select area** and drag around the page. Choose **Local commands**, turn off **Guide only** and click **Enable desktop**.
3. Click the page to focus it. Enter `find then type "Sunset Ridge"` in the floating bar. Press Enter.
4. Check the target window. **Approve** the Find shortcut and text separately. Look for “Sunset Ridge” highlighted beside **17:40**.

**The selection limits screenshots and pointer targets. Keystrokes go to the focused window.** Choose **Cancel** for a wrong target. Move the mouse to pause, then click **Resume**. Press **Esc twice within one second** to exit. One **Esc** stops the task and mutes the mic. Completed actions stay in effect.

With desktop control and local shortcuts enabled, a direct request such as `Open https://example.com in Edge` sends that address to the installed browser. Model-proposed clicks and typing still follow the review settings.

## 3. Let a model see your screen

<a id="model-setup"></a>

### Configure your vision model

From the practice canvas, click **Home** to return to the launch screen. The launch screen keeps **DeepSeek**, **OpenAI** and **Custom endpoint** available after you connect a model. Open **More settings → Model connection** to see all providers.

- **DeepSeek Vision** is the default at first launch. The app selects DeepSeek V4.1 Flash (`deepseek-flash`) automatically. Click **Create a DeepSeek API key**, paste the key itself and click **Test connection**. You can also choose **DeepSeek Vision** in **Model connection**. [DeepSeek API keys](https://platform.deepseek.com/api_keys)
- For **OpenAI**, click **OpenAI** at launch or select **OpenAI** in **Model connection**. Choose `gpt-6.1-terra` (default), `gpt-6-luna`, `gpt-6.2-sol`, or **Enter model ID**. Custom models need image input and JSON output on the Responses API. Paste the API key itself, usually beginning with `sk-`. Use a project with access to that model. Usage is billed through the API platform. [OpenAI API keys](https://platform.openai.com/api-keys)
- For a third-party service, choose **Custom endpoint**. Enter its **Base URL** (for example, `https://api.example.com/v1`), exact **Model ID** and **API key**. Select the **API protocol** documented by the service. **Responses** uses `/v1/responses` for vision and **Chat Completions** uses `/v1/chat/completions`. The model must accept images and return JSON for desktop vision. Use HTTPS for public endpoints. HTTP is allowed on localhost and private IP addresses, but it sends the API key and request data unencrypted.
- **Anthropic Claude**, **OpenRouter**, **Ollama** and **LM Studio** each have their own provider option. Start Ollama or LM Studio locally, enter the installed vision model ID and use the prefilled local URL. Leave the key blank if your local server allows it.

**Upgrading from 0.5.0?** Check any OpenAI model ID you entered manually. If the model is unavailable, choose **OpenAI** at launch, select a model you can access, run **Test connection**, then choose **Apply connection**.

### Test the connection and choose what to share

1. In **Model connection**, click **Test connection**, then **Use connection** when the test passes. Official DeepSeek and OpenAI connections and custom **Chat Completions** endpoints are tested with a built-in image and a fixed text prompt. Other connection tests use text.
2. Set **Target** to **Primary display**. Use **Select area** to limit screenshots to an area or leave the full primary display selected. Review the sharing scope, then click **Allow screenshots & control**. To share the full primary display from the DeepSeek launch form, click **Allow screenshots and desktop control** after the image test.
3. With the field guide visible, try `Circle the start time`. Review each proposed click before approving.

Keys last until you quit by default. If system encryption is available, you can choose to remember the key. Applying a new connection replaces any saved one. [Launch-time configuration](../.env.example)

**Privacy** — Vision tasks share screenshots, commands, partial transcripts and recent actions with your provider. Enabling early location sends DeepSeek a screenshot when the mic opens. On macOS in Single vision mode, opting into **Share visible control metadata (Accessibility)** for the current session also sends visible control names, parent context, roles, states and normalized geometry within the active workspace to the selected model endpoint; input values and password fields stay local, and each control click requires confirmation. Turning the toggle off, changing scope/model/connection, or setting `SKYDIVE_AX_TREE=0` stops accessibility collection. API fees may apply.

<img src="media/launch-en.png" width="560" alt="Launch screen with Single, Dual, speech download and practice canvas">

### Choose Single or Dual

Start with **Single** to let one vision model plan the next step. Set the mode on the launch screen or under **Execution mode** in the controls.

**Group keyboard approvals** is off by default. You can turn it on under **Speech and action options** for typed requests in Single and Dual desktop modes. Choose **Allow typing** or **Confirm click and allow typing** to approve consecutive text entry, Select All and navigation keys such as Tab or the arrow keys while the same app stays focused. Each click, Enter and any flagged action has its own prompt. A new instruction, a focus change or taking over resets approval.

**Dual** also sends workspace screenshots and speech transcripts to Valen 4B by default. It checks intent, targets, risk and visible results. A disagreement blocks the click. Desktop clicks still require your approval. Extra requests can add latency and cost.

For Jev, set `SKYDIVE_DUAL_DECIDER=jev` and your own `TYPESAFE_API_KEY` in the launch environment. Restart and check that the displayed recipient is `https://api.typesafe.ai`. Installers contain neither an API key nor the internal decision proxy adapter. See [decision providers](performance.md#decision-providers) for custom models. The text planner has its own `SKYDIVE_GOAL_DECIDER` setting.

During a task, say “Revise: keep the title but use the evening slot.” A recognized revision invalidates pending approvals and starts a new plan from the current screen. To use the original planner for the second click check, set `SKYDIVE_DUAL_DECIDER=planner` in `.env` and restart.

**Upgrading from 0.4.0?** Speech recognition now runs locally. Install the speech pack to use the microphone. Direct audio connections to Gemini Live and OpenAI Realtime have been removed. If you saved a Gemini connection, choose a supported provider in **More settings → Model connection** and test the new connection.

<details>
<summary>Optional goal checks for DeepSeek Flash text mode</summary>

Under **Custom endpoint**, the **Responses** option keeps the existing OCR text route for `deepseek-v4.1-flash` and its four-digit suffix variants. Choose **Chat Completions** to use image input with a compatible deployment of these models.

When goal checks are enabled, the app can verify favorite, unfavorite and reset actions locally on the practice canvas. For other tasks the verifier evaluates the goal against current OCR text or canvas state while the planner prepares the next step. The planner continues on timeout or insufficient evidence. Checks are off by default. Enabling them uses Valen unless you configure `SKYDIVE_GOAL_DECIDER=jev` and `TYPESAFE_API_KEY`. In the original window, start a correction with `Revise:` while a task is active or paused.

</details>

## 4. Optional English and Mandarin speech

Choose **Set up speech → Download speech pack** on the canvas or **Download · 134 MB** on the launch screen. Click the mic, allow access and speak. Click the waveform to stop. Audio stays local. Scrolling can start as you finish saying “Scroll down, then circle the start time.”

<a id="demos"></a>

## 5. Repeat the voice demos

[View the timestamped commands and action counts](examples/voice-commands.md). For the first two recordings, use the [current source](../README.md#build), English menus and Tesseract with English data. Select the app as in section 2. Under **Speech and action options**, enable **Find labels with local OCR** and turn off **Guide only**. Drag the bar to the bottom right and start the microphone. Check each target before approval and let each command finish.

**[Edit a PPTX](media/impress-voice.mp4?raw=true)**　Open a copy of the [original deck](examples/Studio.pptx?raw=true) in LibreOffice Impress. Focus the first slide.

1. Say `Press tab, then press enter, then select all`. With the title selected, say `Type chasing light, then page down`.
2. Use **Slide → Move → Slide Down** to put the hiker after the lake. Check the highlighted item as menu order varies by version.
3. Edit the remaining titles, save and start the slide show from the beginning. Say `Page down` to advance. Compare with the [saved presentation](examples/Chasing-light.pptx?raw=true).

**[Export a JupyterLab report](media/jupyter-voice.mp4?raw=true)**　Download [Study.ipynb](examples/Study.ipynb?raw=true) into an empty directory. Use pandas and Matplotlib. The recording uses `Stocks.csv` from Matplotlib 3.10.1.

1. The download includes the helpers in the first code cell. Expand and review it, then run it if you trust the code. Click the left margin of cell `# 01`.
2. Say `Press up then press enter then select all`, followed by `Type market review, then click run, then press down, then press enter`.
3. Say `Click Run, then click Run Selected Cell` to load the data. In the empty cell, say `Press enter, then type prices, then click run, then press down, then press enter`. Check that the variable is lowercase `prices`.
4. Run the remaining cells one at a time. Look for two charts and **Saved**. Open `Report.html` and compare it with the [recorded export](examples/Report.html?raw=true).

**[Calculate averages in LibreOffice Calc](media/calc-averages.mp4?raw=true)**　Choose DeepSeek in Single mode. Open the [workbook](examples/browser-timings.xlsx?raw=true) and select **B12**. The recording uses three Mandarin requests. In English, try `Calculate the average time for Single in the selected cell`, `Press Right once and finish the task`, then `Calculate the average time for Dual in the selected cell`. Check that **C12** is selected before the last request. Look for `=AVERAGE(B6:B11)` and `=AVERAGE(C6:C11)`. For [these 12 trials](benchmarks/native-browser.json), the averages are **5665.33** and **5650.67** ms.

## Troubleshooting

- **Window won't respond.** macOS requires Accessibility and Screen Recording under Privacy & Security. Use a non-elevated window on Windows. Linux needs X11, libX11 and libXtst. Use the canvas on Wayland.
- **Connection fails.** Check network access, the API key, quota and model permissions. If a compatible provider passes its text test but vision tasks fail, check image input and JSON output on the selected API route.
- **Wrong target.** Narrow the selection while keeping nearby labels visible.
- **Speech download fails.** Downloads use GitHub directly. If it is slow, [enable mirror selection or install offline](packaging.md#optional-speech-pack).
