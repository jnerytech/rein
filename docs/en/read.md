# Read and hear your project's documents

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/read.md)

`rein read` writes one HTML file with your project's specs, research, notes, task boards, ADRs (decision records) and
the instructions you wrote for its sessions.
Open it in a browser to read them, hear them, and practise saying them.

We have not tried it with a real voice: we tested the page in a browser with a stand-in that makes no sound.

## Make the page

```sh
rein read         # writes the page and says where it is
rein read --pt    # the page's own words in Portuguese
```

In the menu of `rein`, it is **Read the documents**. The command opens no browser. The page is as old as the last
`rein read`: run it again to bring it up to date.

The file goes to rein's own folder, outside the repository, and on Linux and macOS only you can read it. On Windows, the
file mode protects nothing. A browser installed as a snap may not open that hidden folder: copy the file first, with the
`cp` line the command prints.

## Open the page from another machine

Over SSH, `rein read` prints an `scp` line instead. Run it on your own computer and open the file you get.

The page holds your notes, and a copy goes without the protection of the original: whoever gets the file reads them.

## Listen and practise

The page speaks one sentence at a time and marks it. With some voices it marks the word too.

- **Listen** starts and **Pause** stops. A paused sentence starts again from its beginning.
- **Previous sentence**, **Repeat sentence** and **Next sentence** move around. A click on a sentence starts there.
- **Speed** goes from 0.6× to 2×.
- With a button of the player in focus, the left and right arrows change the sentence and R repeats it.

To practise, pick one under **Mode**:

- **Listen, then repeat:** the page pauses after each sentence, long enough for you to say it.
- **Speak along, 3 times:** the page says each sentence three times, and you say it with the voice.

The page remembers nothing: you choose the voice, the speed and the mode again each time you open it.

## Code

By default the page only says the language of a code block and how many lines it has, so you can look at it. Under
**Voice and code** you can have it read line by line (TypeScript and JavaScript only) or skipped.

## Choose a voice

The voices come from your browser and your system, not from rein. Under **Voice and code**, pick one for English and one
for Portuguese. rein guesses the language of each document. If it guesses wrong, as it may with a short one, change
**Language of this document**.

The page starts with a voice the browser declares local. It uses an online voice only when you pick it and confirm,
because **an online voice sends the text to its maker**, such as Microsoft or Google. "Local" is what the browser
declares, not a proof. If every voice for a language is online, the page says nothing until you pick one and confirm.

The confirmation is the page's own. Your browser's read-aloud, such as the one in Edge, does not go through it and may
send the text to the maker of the voice.

For Brazilian Portuguese, this is what other sources say: [Readium's notes on browser
voices](https://readium.org/speech/docs/WebSpeech.html), [its list of Portuguese
voices](https://github.com/readium/speech/blob/main/json/pt.json) and, for Linux, [Chromium's
code](https://github.com/chromium/chromium/blob/main/content/browser/speech/tts_linux.cc). We have not checked it.

| Browser | Portuguese voices |
| --- | --- |
| Microsoft Edge on a computer | Yes. The better ones are online and send the text to Microsoft |
| Chrome on Windows or macOS | Google's voice, which is online, and the ones of your system |
| Chrome on Linux | None by default |
| Firefox, Safari | The ones of your system |

With no voice at all, the page is still there to read.

## What goes into the page

Only Markdown files from your specs, research, session notes, facts of the project's memory (accepted on this machine or
not), task boards and ADRs, and this project's context files and personas. The ones you keep for every project, and
rein's own personas, stay out. Nothing else is opened, and symbolic links are left out.

A file that looks like it holds a key stays out, and the command names it. rein knows only some formats of key: this is
**no promise that the page holds none**. Look before you share it. A file over 1 MB stays out, and so does what passes
500 files or 10 MB in all.

Where rein keeps each of these files is in [Where rein keeps project files](project-files.md#where-rein-keeps-project-files).
