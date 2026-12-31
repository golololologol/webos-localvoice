# Local Voice

Speech recognition that runs on a rooted LG webOS TV. The remote's microphone button, and apps with their own such as YouTube, get their text from a model on the TV instead of LG's cloud service, with no changes to the apps. Audio is never saved or sent anywhere.

This fork adds TinyASR language packs, Phonon 2.5, support for newer Magic Remote audio services and faster microphone startup. It is based on [the original Local Voice](https://github.com/haywirephoenix/webos-localvoice), which was developed on an LG BX with webOS 5.4. The microphone updates were tested on LG C3 and C4 TVs.

- Hold the remote's microphone button and speak: the words go into the selected text box, Kodi's keyboard, or a YouTube search.
- Apps with their own microphone button get the words as their speech result.
- In **On screen**, turn on **Live captions** to see words above the orb. TinyASR previews speech while you talk. All engines show the final phrase. **Toasts** controls status and error notifications independently.
- Rest the pointer or remote focus on either display setting for a short preview. The silent clips and their still-image fallbacks are included in the app.
- Speech models are downloaded in the app, from a fixed list, each checked against a pinned checksum.
- Nothing about what you say or do is logged unless you turn on the debug log.
- The destination app or search service receives your dictated text. Model downloads contact the listed host. The app does not collect compatibility reports.

## Install

Needs root and the Homebrew Channel. The [Homebrew repository](https://raw.githubusercontent.com/golololologol/webos-localvoice/main/docs/apps.json) lists the current release.

1. Download the IPK from [this fork's releases](https://github.com/golololologol/webos-localvoice/releases) and install it on the TV with `ares-install -d <tv> <file.ipk>`. The fork uses the original app ID and reads the existing settings and downloaded models.
2. Open **Local Voice**, choose **Turn on**, then download a model in **Speech models**. We recommend TinyASR. Choose the pack for your languages.

After an update, turn Local Voice off and on again. With lifesgoodwithoutspying's **Voice** switch on, enable the Local Voice entries in its **Exceptions** tab and apply. TVs with a separate `voiceinput_hidraw` service also need a build that offers the [Magic Remote HID audio capture exception](https://github.com/lewisdoesstuff/lifesgoodwithoutspying/pull/72). See the upstream [installation notes](https://github.com/haywirephoenix/webos-localvoice/wiki/Installing).

Local Voice starts in the background as soon as the Homebrew Channel runs its startup scripts. When lifesgoodwithoutspying is enabled, early startup checks both the saved and applied voice permissions. A second hook checks again after the privacy app runs. Turning Local Voice off removes both hooks. The TV can still handle the remote itself before the Homebrew Channel starts.

## Web browser

When webOS reports the on-screen keyboard, the orb and captions move together just above it. Closing the keyboard moves them back without changing where the phrase goes. On webOS 25 and newer, Local Voice requests a TopUI window only while needed. It clears the words after each phrase and closes the window after a short pause. Older versions prepare a transparent floating window before typing because opening one later can dismiss the keyboard. If the window is unavailable, dictation still works with toast feedback.

Select the site's search box and speak. If the box keeps focus when you dismiss the keyboard, voice still works. You can also speak first. When **Select search box** appears, click the site's search box within ten seconds. Local Voice enters the phrase and presses Enter. Tap the mic to cancel, hold it to start over, or switch apps to discard the phrase.

The browser reports ordinary text and search fields alike. Select only the field you want to submit to. Local Voice skips password fields, and a pending search excludes URL fields and unknown field types. It doesn't inspect the page or guess its search address. A website with its own speech request receives the result directly.

## Speech models

[TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) offers 38 separately downloadable packs covering 74 language codes. Open **Speech models**, choose a language pack on the **TinyASR** card, then choose **Download**. Choose **Use** to activate an installed pack. **Delete** removes only the pack displayed in the dropdown. Removing the active pack selects another installed model if available.

For an installed multilingual pack, use **Recognition languages** to turn individual languages on or off. Keep at least one enabled. With one language selected, TinyASR skips automatic language detection. Choices apply to both captions and final results and stay with the pack until you delete it. Turning a language off excludes it from detection. Names and borrowed words can still appear in another language.

The English, Russian and Ukrainian pack downloads 33 MB and uses 37 MiB on disk. TinyASR detects the dominant language of each phrase and uses full-context recognition with beam width 4. In this pack, Russian recognition gives English spellings a small boost and checks for speech in gaps between recognized words. That can recover English names, though the spelling can still be wrong. When a pack has multiple writing systems for the same spoken language, automatic detection uses its first matching variant.

TinyASR also checks for voice pitch below the configured speech level. This can pick up quieter speech as you move the remote farther away. If the level changes substantially during a phrase, the final pass gradually raises the quieter sections. **Set up microphone** and the level meter still use the recorded levels.

When TinyASR detects speech in a recording of up to two seconds but returns no words, it tries once more with silence added around the captured audio. The mic stays closed. If the first pass returns text, Local Voice uses it immediately.

If the selected model fails to load, Local Voice can use another complete installed model. Open **Speech models** and choose **Retry** to load the selected model again.

Live captions start off by default. Local Voice holds back uncertain endings to reduce rewrites, so short commands may show only the final result. The card receives previews directly from the service. Only the final text goes to the requesting app, with quotation marks removed. Focused text fields and microphone calibration skip the floating overlay.

Local Voice checks complete Russian names against a [small spelling list](app/service/names.js) before displaying or sending the text. For example, “Егор Крит” becomes “Егор Крид” while “остров Крит” stays as spoken. The check runs locally for every engine. Names outside the list keep the recognizer's spelling.

The TinyASR engine runs on ARM64 and ARMv7 with NEON. It selects CPU kernels at runtime and uses up to four inference threads. Releasing the microphone button interrupts unfinished previews so the final pass can start sooner. The final pass still uses the entire captured phrase, sharing speech detection with language identification. Local Voice checks for 228 MiB of available memory before loading a pack, including 100 MiB of headroom for webOS.

[Phonon 2.5](https://huggingface.co/FermionResearch/Phonon-2.5) recognizes 25 European languages, including English, Russian and Ukrainian. Accuracy can drop when you switch languages within a phrase. The TV downloads the [converted C weights](https://huggingface.co/eschmidbauer/phonon-2.5-c) separately. They take 183 MB to download and 244 MiB on disk.

Phonon uses the faster int8 path on 64-bit ARM CPUs with dot-product instructions and a float32 path on other 64-bit ARM CPUs and ARMv7 CPUs with NEON and VFPv4. It needs about 600 MiB of available memory to start, including headroom for the TV. Moonshine tiny-en is the smallest model. Open a model's language badge with the Magic Remote or hover over it to see the supported languages.

## YouTube

Local Voice returns speech to YouTube's microphone button through webOS. With the remote's button it sends the search to the foreground app. Foxtended and recognized YouTube AdFree installations can navigate within the existing page. A different starting URL can cause an initial reload. Stock YouTube uses the webOS voice search intent. All routing lives in Local Voice.

## Documentation

The [wiki](https://github.com/haywirephoenix/webos-localvoice/wiki) covers [using Local Voice](https://github.com/haywirephoenix/webos-localvoice/wiki/Using-Local-Voice), [speech models](https://github.com/haywirephoenix/webos-localvoice/wiki/Speech-models), [privacy and logging](https://github.com/haywirephoenix/webos-localvoice/wiki/Privacy-and-logging), [troubleshooting](https://github.com/haywirephoenix/webos-localvoice/wiki/Troubleshooting), [how it works](https://github.com/haywirephoenix/webos-localvoice/wiki/How-it-works), and [building it or using it from another app](https://github.com/haywirephoenix/webos-localvoice/wiki/For-developers).

## Build

```sh
pip install ziglang
rustup target add aarch64-unknown-linux-musl armv7-unknown-linux-musleabihf
python tools/build.py
```

Install Git, `patch` and a Rust toolchain supporting edition 2024 before building. Pass `--no-tinyasr` or `--no-phonon` to omit the respective backend. For distribution, `python tools/build.py --sources` also creates the corresponding source archives under `dist/sources`.

The build applies [the TinyASR changes](native/tinyasr/search.patch) to a separate copy of the pinned source. Run the build before running `cargo test --manifest-path native/tinyasr/Cargo.toml`.

Run the tests on Linux or WSL with the following commands.

```sh
for test in tests/*.test.js; do node "$test" || exit 1; done
```

See the [compatibility checks](COMPATIBILITY.md) for tested hardware, browser versions and limits.

## Licence

MIT, see [LICENSE](LICENSE). The package includes third-party libraries, listed in [THIRD-PARTY.md](THIRD-PARTY.md). Speech models are downloaded separately.

## Thanks

The voice orb is based on the work of [AI-Orb](https://github.com/weeeha/AI-Orb) by Nick Vyhouski (weeeha), under the MIT licence, with many changes for Local Voice: one finish with an adjustable ring, a look for each state that reacts to how loud you are, error and no-input states, a see-through body, a grow and shrink animation, and a plain-JavaScript build that runs on webOS 5. The changes are on the [`local-voice` branch](https://github.com/haywirephoenix/AI-Orb/tree/local-voice) of a fork.

Speech recognition runs on [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), with [Parakeet](https://huggingface.co/nvidia/parakeet-tdt_ctc-110m) by NVIDIA and [Moonshine](https://github.com/moonshine-ai/moonshine) by Moonshine AI.
