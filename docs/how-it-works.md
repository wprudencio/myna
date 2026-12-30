# How Myna works

Myna is deliberately small. The menu bar app is a native Swift host; the speech
work happens in a bundled Node process; the recognizer runs in a second process so
a slow model never blocks the interface.

```
microphone
  └─ Swift helper (AVFoundation)
      └─ s16le, 16 kHz, mono on stdout
          └─ Node daemon (bundled)
              ├─ ring buffer and silence trimming
              ├─ clipboard and history
              └─ recognizer service (separate process)
                  ├─ tinylid + Silero VAD   → spoken language
                  ├─ language pack (.tzf)   → tinyasr WebAssembly
                  └─ file API               → full-context beam search
                      └─ clipboard or cursor
```

## The app bundle

There are two DMGs, one for Apple Silicon and one for Intel. Each contains a
thin `Myna.app` for that architecture:

```
Myna.app/Contents/
  MacOS/Myna                     Swift menu bar host (arm64 or x86_64)
  Resources/runtime/node         Node.js for the same architecture
  Resources/app/                 JavaScript daemon and tinyasr WebAssembly
  Resources/bin/myna-recorder    Swift microphone helper (same architecture)
  Resources/Myna.icns
  Resources/licenses/
```

The build slices the universal Node binary with `lipo` and copies the daemon
source plus the architecture-independent `tinyasr.wasm` (and its relaxed-SIMD
variant) into the app. Nothing is compiled or installed on the user's Mac.

The app is ad-hoc signed. A Developer ID signature and notarization can be added
later without changing the bundle layout.

## Why two processes

Loading a language pack into the WebAssembly module takes a moment, and a long
transcription would freeze a single-process UI. The menu bar host talks JSON
lines to the daemon over stdin/stdout. The daemon starts a separate recognizer
process for tinyasr.

If a recording is cancelled or the app quits, the recognizer can be killed
without taking the menu bar UI with it. The menu bar app itself only owns the
status item, the Carbon global hotkey, and the child process.

## The shortcut

Myna uses a Carbon `RegisterEventHotKey` shortcut. It works in every app. The
shortcut itself does not need Accessibility permission; it only receives the
registered combination and cannot read other keys.

The default is **⌃⌥Space**. At launch, the combo is parsed from `config.json` by
the bundled runtime and passed to the Swift host as a Carbon key code and modifier
mask.

The menu's **Shortcut…** picker records a new combination, writes `config.json`,
and re-registers the Carbon hotkey immediately. It pauses the old shortcut while
the picker is open, so pressing the current combination does not start a
dictation.

## Output modes

The output mode decides where the transcript goes:

- **Copy to clipboard** — the transcript is written to the pasteboard. You
  paste with ⌘V.
- **Type at cursor** — the text is sent as Unicode keystrokes (`CGEvent` with
  `keyboardSetUnicodeString`, in ~20-unit chunks) to the app that was in front
  when recording started, or the current frontmost app. The clipboard is
  never touched.

Sending synthetic keystrokes to another app requires Accessibility permission.
Without it, Myna keeps the transcript in its menu and explains how to enable
it. It never reads your keystrokes or other apps' contents.

## The model

[TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) is a collection of
quantized INT4 Zipformer/Zapformer speech recognition models from
[dkaraush/tinyasr](https://github.com/dkaraush/tinyasr), covering 75 languages
at roughly 30–38 MB download per model pack.

Myna downloads the twelve files that make up its European language support
(about 358 MB gzip-compressed):

| File | Languages |
| --- | --- |
| `en-ru-uk.tzf.gz` | English, Russian, Ukrainian |
| `en-es-it-pt.tzf.gz` | English, Spanish, Italian, Portuguese |
| `fr-de.tzf.gz` | French, German |
| `nl-sv-no-da-is-af.tzf.gz` | Dutch, Swedish, Norwegian, Danish, Icelandic, Afrikaans |
| `pl-cs-sk.tzf.gz` | Polish, Czech, Slovak |
| `bg-sr-hr-bs-sl-mk.tzf.gz` | Bulgarian, Serbian, Croatian, Bosnian, Slovenian, Macedonian |
| `hu-fi-et.tzf.gz` | Hungarian, Finnish, Estonian |
| `lt-lv.tzf.gz` | Lithuanian, Latvian |
| `ro-sq.tzf.gz` | Romanian, Albanian |
| `el.tzf.gz` | Greek |
| `silero_vad.onnx.gz` | Voice activity detection |
| `tinylid.bin.gz` | Spoken language identification |

Recognition works like this:

1. The recording is trimmed and normalised, then handed to `tinylid_detect`.
   TinyASR's built-in Silero VAD strips silence and music and the language
   identifier picks one language from the supported set.
2. The matching `.tzf.gz` pack is decompressed and loaded into the tinyasr
   WebAssembly module. Pack loading is lazy, and at most two packs stay loaded
   in memory at once.
3. TinyASR's file API runs the full-context pass (beam width 4) over the
   recording in 5-second chunks. It cuts pieces at pauses, keeps a bounded
   sliding window for long recordings, and returns words with punctuation and
   capitalization already in place.

The WebAssembly module in `assets/tinyasr*.wasm` is the project's official web
build of the tinyasr C API. Myna uses the relaxed-SIMD build when Node
supports it and falls back to the baseline SIMD build otherwise.

## First-run download

The models are not in the repository or the app bundle. On first launch Myna
asks the Hugging Face Hub for the file list and downloads the twelve files into
`~/.myna/models`.

Files are fetched in 8 MB ranges over several connections. Completed ranges are
recorded, so a failed download resumes instead of starting over. The menu bar
shows progress.

After the models are cached, no network request is needed for dictation.

## Audio preparation

The Swift helper converts the default input to **16 kHz mono signed 16-bit PCM**.
The daemon:

- keeps a short ring buffer so a press does not clip the first word
- trims leading and trailing silence with an adaptive gate
- lifts very quiet recordings toward full scale
- limits a single recording to 5 minutes

Long recordings are fed to tinyasr's file API in chunks; its sliding window
keeps memory bounded and cuts sentence pieces automatically.

## Performance

On the Intel Mac used for development, a 5–6 second clip transcribes in roughly
1.5–2.5 seconds including language identification and beamed decoding, and
language detection adds a fraction of a second. Apple Silicon is faster because
the WebAssembly SIMD kernels run there with more headroom. The recognizer uses
about 100–180 MB of memory while one or two language packs are loaded.

The app starts with the microphone cold. After a dictation it stays warm for two
minutes by default, which removes most of the next start latency.

## Privacy boundary

Audio, model files, transcripts, and clipboard contents stay on the Mac. The only
network request is the model download. See [Privacy](privacy.md).
