# Local Voice

**Search and type by voice on a rooted LG webOS TV.** Open YouTube, hold the mic button on your Magic Remote and say “live jazz in Paris”. Let go and YouTube opens the results.

[**Download IPK**](https://github.com/golololologol/webos-localvoice/releases/latest) · [Install](https://github.com/golololologol/webos-localvoice/wiki/Installation) · [Accuracy](#how-accurate-is-it) · [Compatibility](COMPATIBILITY.md) · [Wiki](https://github.com/golololologol/webos-localvoice/wiki)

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

## How accurate is it?

We tested all 38 TinyASR packs, Phonon, Parakeet and both Moonshine models in [0.7.1](https://github.com/golololologol/webos-localvoice/releases/tag/v0.7.1) on a PC with **7,031 human recordings**. Within each test, the models heard exactly the same audio.

**Word error rate (WER)** counts missed, extra and incorrect words per 100 reference words. Lower is better. **Bold** marks the lowest WER in each English and Russian column. Small differences can come down to the sample.

### English

| Model | Speech | With noise | Commands | Media | One word |
| --- | ---: | ---: | ---: | ---: | ---: |
| Phonon 2.5 | **5.69%** | **6.52%** | 22.70% | 27.55% | 31.67% |
| Parakeet TDT 110M | 7.53% | 9.28% | **21.22%** | **21.59%** | 27.50% |
| Moonshine Base | 11.54% | 13.71% | 41.46% | 45.81% | 35.00% |
| Moonshine Tiny | 13.04% | 16.89% | 56.76% | 53.88% | 46.67% |
| TinyASR EN/RU/UK | 8.36% | 9.70% | 25.07% | 27.35% | 38.33% |
| TinyASR EN/ES/IT/PT | 9.11% | 11.62% | 34.25% | 29.87% | 34.17% |
| TinyASR EN/FA | 8.61% | 10.70% | 39.29% | 34.51% | 35.00% |
| TinyASR EN/KM | 10.03% | 10.12% | 33.86% | 27.95% | **24.17%** |

We tested 67 read sentences with and without added noise, 150 assistant requests, 154 media requests and 120 one-word controls such as “stop” and “up”.

### Russian

| Model | Speech | With noise | Commands | Media | Film and TV |
| --- | ---: | ---: | ---: | ---: | ---: |
| Phonon 2.5 | **3.42%** | 7.55% | **8.78%** | **7.91%** | **12.38%** |
| TinyASR EN/RU/UK | 4.50% | **6.29%** | 9.37% | 15.66% | 14.29% |

We tested 41 read sentences with and without added noise, 150 assistant requests, 111 media requests and 18 requests naming a film or show.

**Did it get the title right?** Phonon made fewer errors across the full requests. TinyASR kept the exact title in **16 of 18** and Phonon in **12 of 18**. Both wrote “Кукла 2” for “Кукла два”, which counted as a mismatch. This is a small sample of 17 distinct titles.

### Switching languages in one phrase

Each row uses 100 recordings that mix two languages in one phrase. The Russian examples come from everyday speech. The Spanish, Italian and Portuguese examples each have one reader, so compare models within a row.

| Languages spoken | TinyASR pack | TinyASR WER | Phonon WER |
| --- | --- | ---: | ---: |
| Russian + English | EN/RU/UK | 25.35% | 26.03% |
| Russian + English, noisy | EN/RU/UK | 27.14% | 27.39% |
| Spanish + English | EN/ES/IT/PT | 18.37% | 6.65% |
| Italian + English | EN/ES/IT/PT | 26.52% | 11.07% |
| Portuguese + English | EN/ES/IT/PT | 25.86% | 12.26% |

In the Russian–English recordings without added noise, TinyASR preserved the spelling of **59 of 129** English terms and Phonon kept **46 of 129**. A name written phonetically in Cyrillic counted as a miss.

On a separate set of 100 Persian–English recordings, TinyASR EN/FA scored **34.28% WER**.

<details>
<summary><strong>All 38 TinyASR packs</strong> · general speech by language</summary>

This separate test includes longer recordings and enables every language in the pack. A shared pack can cover more languages than we tested. Select a pack to see its full language list and download size.

| Pack | Language tested | Clips | WER |
| --- | --- | ---: | ---: |
| [AM](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-AM) | Amharic | 110 | 16.94% |
| [AR](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-AR) | Arabic | 110 | 10.97% |
| [BE](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-BE) | Belarusian | 100 | 8.76% |
| [BG/SR/HR/BS/SL/MK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-BG-SR-HR-BS-SL-MK) | Bulgarian | 125 | 8.81% |
| [BG/SR/HR/BS/SL/MK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-BG-SR-HR-BS-SL-MK) | Croatian | 125 | 20.33% |
| [BG/SR/HR/BS/SL/MK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-BG-SR-HR-BS-SL-MK) | Slovenian | 125 | 14.34% |
| [BN](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-BN) | Bengali | 100 | 13.88% |
| [EL](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EL) | Greek | 125 | 9.88% |
| [EN/ES/IT/PT](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-ES-IT-PT) | English | 125 | 9.38% |
| [EN/ES/IT/PT](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-ES-IT-PT) | Spanish | 125 | 5.34% |
| [EN/ES/IT/PT](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-ES-IT-PT) | Italian | 125 | 5.81% |
| [EN/ES/IT/PT](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-ES-IT-PT) | Portuguese | 125 | 6.59% |
| [EN/FA](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-FA) | English | 125 | 10.66% |
| [EN/FA](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-FA) | Persian | 100 | 9.41% |
| [EN/KM](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-KM) | English | 125 | 10.36% |
| [EN/KM](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-KM) | Khmer | 100 | 29.55% |
| [EN/RU/UK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-RU-UK) | English | 125 | 7.87% |
| [EN/RU/UK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-RU-UK) | Russian | 125 | 7.42% |
| [EN/RU/UK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-EN-RU-UK) | Ukrainian | 125 | 7.37% |
| [FA](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-FA) | Persian | 100 | 8.91% |
| [FR/DE](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-FR-DE) | German | 125 | 7.93% |
| [FR/DE](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-FR-DE) | French | 125 | 10.45% |
| [GU/BN/PA/SI/OR/AS](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-GU-BN-PA-SI-OR-AS) | Bengali | 100 | 15.89% |
| [GU/BN/PA/SI/OR/AS](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-GU-BN-PA-SI-OR-AS) | Gujarati | 100 | 17.28% |
| [HE](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-HE) | Hebrew | 100 | 18.02% |
| [HI/MR/UR](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-HI-MR-UR) | Hindi | 100 | 17.52% |
| [HU/FI/ET](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-HU-FI-ET) | Estonian | 125 | 9.46% |
| [HU/FI/ET](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-HU-FI-ET) | Finnish | 125 | 8.53% |
| [HU/FI/ET](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-HU-FI-ET) | Hungarian | 125 | 12.90% |
| [ID/MS](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-ID-MS) | Indonesian | 100 | 5.07% |
| [JA](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-JA) | Japanese | 100 | 10.08% |
| [KA/HY](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-KA-HY) | Georgian | 100 | 14.44% |
| [KK/KY](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-KK-KY) | Kazakh | 100 | 8.89% |
| [KO](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-KO) | Korean | 100 | 14.13% |
| [KU](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-KU) | Sorani Kurdish | 100 | 31.74% |
| [LT/LV](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-LT-LV) | Lithuanian | 125 | 11.49% |
| [LT/LV](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-LT-LV) | Latvian | 125 | 6.07% |
| [MN](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-MN) | Mongolian | 100 | 13.67% |
| [MY](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-MY) | Burmese | 100 | 17.11% |
| [NL/SV/NO/DA/IS/AF](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-NL-SV-NO-DA-IS-AF) | Danish | 125 | 16.44% |
| [NL/SV/NO/DA/IS/AF](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-NL-SV-NO-DA-IS-AF) | Dutch | 125 | 11.36% |
| [NL/SV/NO/DA/IS/AF](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-NL-SV-NO-DA-IS-AF) | Swedish | 125 | 16.77% |
| [PL/CS/SK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-PL-CS-SK) | Czech | 125 | 19.59% |
| [PL/CS/SK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-PL-CS-SK) | Polish | 125 | 7.53% |
| [PL/CS/SK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-PL-CS-SK) | Slovak | 125 | 5.08% |
| [RO/SQ](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-RO-SQ) | Romanian | 125 | 10.50% |
| [TA/TE/KN/ML](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-TA-TE-KN-ML) | Tamil | 100 | 24.04% |
| [TG](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-TG) | Tajik | 100 | 10.29% |
| [TH/LO](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-TH-LO) | Thai | 100 | 20.19% |
| [TR/AZ](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-TR-AZ) | Turkish | 100 | 5.99% |
| [TT/BA](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-TT-BA) | Tatar | 100 | 9.39% |
| [UZ](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-UZ) | Uzbek | 100 | 38.40% |
| [VI](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-VI) | Vietnamese | 100 | 5.34% |
| [YUE](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-YUE) | Cantonese | 100 | 20.70% |
| [ZH](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-ZH) | Mandarin | 100 | 10.32% |

For Turkmen, we could only check 100 clips from a training split. [TinyASR TK](https://github.com/golololologol/webos-localvoice/wiki/TinyASR-TK) scored **32.81% WER** against those transcripts. Their accuracy and possible training overlap are unknown, so treat this as a diagnostic.

We used dictionary-based word boundaries for languages such as Japanese and Thai. The results file also gives character error rates for these languages.

</details>

For the English, Russian and mixed-phrase comparisons we enabled English and Russian in TinyASR EN/RU/UK. Some command clips were used during development. These scores measure final transcripts on a PC. Your room, microphone and search app also affect the result on your TV.

[How we tested](https://github.com/golololologol/webos-localvoice/wiki/Recognition-benchmarks) · [Error counts and uncertainty ranges](docs/benchmarks/0.7.1.csv)

---

Based on [Local Voice by haywirephoenix](https://github.com/haywirephoenix/webos-localvoice) · [Privacy](https://github.com/golololologol/webos-localvoice/wiki/Privacy) · [Build guide](https://github.com/golololologol/webos-localvoice/wiki/Development) · [MIT licence](LICENSE) · [Third-party credits](THIRD-PARTY.md)
