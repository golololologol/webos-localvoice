# Local Voice

**Search and type by voice on a rooted LG webOS TV.** Open YouTube, hold the mic button on your Magic Remote and say “live jazz in Paris”. Let go and YouTube opens the results.

[**Download IPK**](https://github.com/golololologol/webos-localvoice/releases/latest) · [Install](https://github.com/golololologol/webos-localvoice/wiki/Installation) · [Compatibility](COMPATIBILITY.md) · [Wiki](https://github.com/golololologol/webos-localvoice/wiki)

<p align="center">
  <img src="app/hints/captions-on.png" width="48%" alt="A live caption appears above the listening orb as you speak">
  <img src="app/hints/toasts-on.png" width="48%" alt="The finished phrase fills the search box">
</p>

**Your audio stays on the TV.** Local Voice takes over from LG’s speech service while it’s on. Once you’ve downloaded a model, recognition works offline. The receiving app can still send the text to its search provider.

## Where can I use it?

- **YouTube, Foxtended and YouTube AdFree** — Search straight from a video or use the on-screen mic.
- **Web browser** — Select a search box and speak, even with the keyboard hidden. Or speak first and pick the box within 10 seconds.
- **Other apps** — Dictate into a webOS text field, [type in Kodi](https://github.com/golololologol/webos-localvoice/wiki/Apps-and-keyboards#kodi) or use a compatible app’s own mic button.

## How fast is it?

On an **LG C4 with webOS 25**, TinyASR finished transcribing a three-second search about **0.4 seconds** after the audio ended. The browser submitted it at about **0.6 seconds**.

| What we measured | LG C4 |
| --- | ---: |
| Listening orb appears | 236 ms · 124 ms on a quick follow-up |
| First live caption | ~1.65 s into the recording |
| Text reaches the browser | 405–469 ms after the audio ends |
| Idle speech engine with model loaded | 57 MiB RAM |
| English, Russian and Ukrainian pack | 33.4 MB download · 37 MiB installed |

We replayed one recording with English and Russian enabled. Timings exclude remote wake-up and search results loading. [See how we measured it](https://github.com/golololologol/webos-localvoice/wiki/Performance).

## Give it a try

1. In [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel), open **Settings → Add repository**, enter [this feed URL](https://raw.githubusercontent.com/golololologol/webos-localvoice/main/docs/apps.json) and install **Local Voice**.
2. Choose **Turn on**, then **Speech models**. Pick one of [38 TinyASR language packs](https://github.com/golololologol/webos-localvoice/wiki/Language-packs) and select **Download**.
3. Say a few words in **Try it**. Want to see them as you speak? Turn on **Live captions**.

[Compare models](https://github.com/golololologol/webos-localvoice/wiki/Speech-models) · [Set up the mic](https://github.com/golololologol/webos-localvoice/wiki/Using-Local-Voice#microphone-setup) · [Life’s Good Without Spying](https://github.com/golololologol/webos-localvoice/wiki/Installation#privacy-app-exceptions) · [Troubleshooting](https://github.com/golololologol/webos-localvoice/wiki/Troubleshooting)

---

Based on [Local Voice by haywirephoenix](https://github.com/haywirephoenix/webos-localvoice) · [Privacy](https://github.com/golololologol/webos-localvoice/wiki/Privacy) · [Build guide](https://github.com/golololologol/webos-localvoice/wiki/Development) · [MIT licence](LICENSE) · [Third-party credits](THIRD-PARTY.md)
