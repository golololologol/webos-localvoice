# Compatibility

Local Voice targets rooted LG webOS TVs with the Homebrew Channel. The app chooses an audio service, a window type and a recognition engine separately. A TV can run Local Voice even when a particular model is unavailable.

## Microphone changes in 0.7.2

The [C6 report](https://github.com/haywirephoenix/webos-localvoice/issues/3) and [C4 report](https://github.com/haywirephoenix/webos-localvoice/issues/4) describe TVs that reject the older way of registering a voice service. Local Voice now recognises that error and registers once on those TVs. Older TVs keep their two bus connections.

On a TV with a separate HID microphone service, Local Voice can try either route. It tries HID first on the single-connection system and the standard service first on the older one. If the first service stays silent, Local Voice stops that attempt before trying the other. The first request can take longer. Once audio arrives, Local Voice remembers which route worked until the service restarts.

If you use Life’s Good Without Spying on a split-service TV, use 0.12.4 or later. Enable the Local Voice exceptions for both microphone services and the voice service name, then apply the changes. Local Voice respects blocked services and leaves your privacy settings alone.

We tested the packaged app with simulated webOS calls and prerecorded speech over a local socket. The ARM64 engine ran under emulation with Node 20.12.2, and the ARMv7 engine with Node 8.12. Both returned the expected phrase. The single-connection test also covered consecutive app microphone requests. **A physical C6 test is still needed.**

If an app rejects Web Speech with `not-allowed` before it sends a recognition request, try the remote microphone button instead. That permission is controlled by the app and webOS. See [the YouTube Extended discussion](https://github.com/NicholasBly/youtube-webos/issues/243).

## Checks for 0.7.1

- **LG C3, webOS 24.** The app and its floating window updated in place. TinyASR loaded with the same model, enabled languages and microphone settings. This was an installation check.
- **LG C4, webOS 25.** We compared 20 recordings using the English, Russian and Ukrainian pack with English and Russian enabled. The first word shown and the final text matched 0.7.0 on every recording. Seven had a correct first word in under a second on both builds. A long first word or a pause before speaking can still take longer.
- **Older hardware.** Both TinyASR binaries passed a live caption, reset, speech and silence check on the five emulated CPU profiles below. The service tests passed on Node 8.12 and 12.0. Older physical TVs still need testing.

## Device and browser checks from 0.7.0

| Platform | Checks | Scope |
| --- | --- | --- |
| LG C4, webOS 25 | Installed the IPK, opened the settings and speech models, exercised a cold and a repeat search with the keyboard open, and checked that the overlay process exited after use. | Physical TV. Recorded speech replayed at the microphone socket boundary. |
| webOS 5.x and 6.x | Chromium 68 and 79 exercised settings, pack selection, delayed hints, captions, keyboard changes and cleanup. | Desktop browser engines with simulated TV APIs. |
| webOS 22, 23 and 24 | The installer chose the floating window on OS releases 7, 8 and 9. Legacy and split microphone paths passed the service tests. | Mocked system calls. |
| webOS 26 | The installer requested TopUI and retried with a floating window when installation failed. | Mocked installer only. |

Browser versions follow [LG’s web engine table](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine). Desktop checks cannot establish whether a specific firmware supports a system service, video plane or window layer. Performance on older physical TVs remains unmeasured.

## Recognition engines

| Component | Check | Result |
| --- | --- | --- |
| TinyASR | QEMU on Cortex-A7 and A9 in 32-bit mode, Cortex-A53, A55 and QEMU max in 64-bit mode | The same English, Russian and Ukrainian pack transcribed a recording of “Следующий эпизод” on all five. |
| Phonon | CPU feature probes under QEMU | Standard builds accepted A7, A53 and A55. The 32-bit build rejected A9 without VFPv4. The dot-product build rejected A53 and accepted A55. |
| Parakeet and Moonshine runtime | ARM hard-float loader and library checks on A7, A9 and A15 | The executable started. This check did not run either model. |
| Voice service | Node 8.12 and 12.0 with test-only filesystem and URL adapters | Session, input, delivery, privacy, model and startup tests passed. |

The app checks CPU support and available memory before loading a model. Prefer a TinyASR pack for the languages you speak. Switch off unused languages in that pack if automatic detection chooses the wrong one. Language switches within one phrase can still be missed.

## Checking a TV

1. Choose a model and use **Try it** with the remote microphone button.
2. With **Live captions** enabled, dictate into a browser search field with its keyboard open. Check the text arrives once.
3. Repeat with the keyboard dismissed. If the field lost focus, choose the search box when prompted.
4. Check the next cold start separately from a standby wake. The voice service can start only once Homebrew runs its startup scripts.

The app does not send compatibility reports. If you describe a problem publicly, include the TV model, webOS and app versions, the selected pack and the affected app. Omit serial numbers, account details and private speech.
