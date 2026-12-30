# Using Myna

Myna lives in the menu bar. There is no main window and no Dock icon.

## Dictate

1. Put the cursor where you want the text.
2. Press **⌃⌥Space** (Control–Option–Space).
3. Speak normally.
4. Press **⌃⌥Space** again.

When you stop, Myna transcribes locally and flashes the bird green.

You can also start and stop from the menu with **Start Recording** / **Stop
Recording**. The menu item is useful if the shortcut conflicts with another app.

A single recording is limited to **5 minutes**. Myna stops automatically at the
limit and transcribes what it has.

## Choose where the text goes

Open the Myna menu and look at **After dictation**:

- **Copy to clipboard** — the transcript is copied and you paste it with **⌘V**.
  This is the default and needs no special permission.
- **Type at cursor** — Myna types the transcript where your cursor is, as if
  you pressed the keys yourself. Your clipboard is left untouched. This
  requires **Accessibility** permission.

The choice is remembered. To use **Type at cursor**:

1. Choose **After dictation → Type at cursor**.
2. macOS asks for Accessibility access. Allow Myna.
3. If the prompt does not appear, choose **After dictation → Open Accessibility
   Settings…** and enable **Myna** in
   **System Settings → Privacy & Security → Accessibility**.

If permission is missing, Myna shows a reminder and keeps the transcript in its
menu — choose **Copy Last Transcript** to put it on the clipboard yourself.

Myna never reads the clipboard. It writes the transcript to it only in
**Copy to clipboard** mode; **Type at cursor** never touches it.

## Menu bar states

| Bird | Meaning |
| --- | --- |
| Outline bird | Idle, ready |
| Bird with a timer | Recording |
| Animated coral crest | Transcribing |
| Green flash | Transcript delivered |
| Orange bird / warning | Needs attention; open the menu for the reason |
| Grey or hidden | The app is starting, or a menu bar manager is hiding it |

During recording the menu bar also shows a timer.

## The menu

- **Start / Stop Recording** — the same as the shortcut
- **Copy Last Transcript** — put the latest transcript back on the clipboard
- The latest transcript preview
- **Microphone: cold / warm** and **Release Microphone**
- **Sounds** — the start and finish sounds
- **Open Microphone Settings…**
- **Restart Daemon** if the background process stopped
- **Shortcut: ⌃⌥Space…** — opens the shortcut picker
- **Quit Myna**

## Change the shortcut

1. Open the Myna menu.
2. Choose **Shortcut: ⌃⌥Space…**.
3. Press the new combination.
4. Click **Save**.

The shortcut must use **Control**, **Option**, or **Command** plus a key. It takes
effect immediately; no restart is needed. Myna pauses the current shortcut while
the picker is open, so you can press the same combination without starting a
dictation.

Some combinations are reserved by macOS or another app. If Myna cannot register
one, it keeps the previous shortcut and shows a message.

## Microphone warm mode

Myna starts with the microphone **cold**. After a dictation it keeps the input
open for **two minutes**, so the next recording starts instantly. The orange
microphone indicator in the menu bar stays visible while it is warm.

Choose **Release Microphone** to close it immediately. The warm time is
configurable in [Configuration](configuration.md).

## Clipboard and history

In **Copy to clipboard** mode, the transcript is written to the clipboard. In
**Type at cursor** mode, Myna types it at the cursor and leaves the clipboard
alone. In both modes it keeps the **last 100 transcripts** in
`~/.myna/history.json`; the menu shows the most recent one and can copy it
again.

Myna does not read the clipboard. It only writes a transcript to it in **Copy to
clipboard** mode.

## Language

TinyASR's European packs understand **31 languages**:

English, Russian, Ukrainian, Spanish, Italian, Portuguese, French, German,
Dutch, Swedish, Norwegian, Danish, Icelandic, Afrikaans, Polish, Czech, Slovak,
Bulgarian, Serbian, Croatian, Bosnian, Slovenian, Macedonian, Hungarian,
Finnish, Estonian, Lithuanian, Latvian, Romanian, Albanian, and Greek.

There is no language switch. Myna identifies the spoken language automatically,
then runs the matching pack. Maltese was covered by the previous Parakeet model
and is not part of TinyASR yet. Very short or ambiguous recordings can be
misidentified; speaking a full sentence or two gives the detector more to work
with.

## Start at login (optional)

Myna deliberately does not install a login item by itself.

1. Open **System Settings → General → Login Items**.
2. Add **Myna** from Applications.

Myna starts in the menu bar and reads the same configuration.

## Sounds

The start and finish sounds are on by default. Turn them off from the menu. The
choice is remembered per user.

## Multiple displays and Spaces

The menu bar item follows the active display. The global shortcut works in every
app, Space, and full-screen window.

## Quitting

Choose **Quit Myna** in the menu. The background recognizer and microphone are
stopped with it.
