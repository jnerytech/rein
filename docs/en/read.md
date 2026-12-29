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

## Read in Portuguese

The agents work from one source, and you may prefer to read in your language. When your language in rein is
Portuguese, `rein read` translates the English documents for you to read. The original stays as it is, and it is what the
agents read. No other language has this yet.

1. The page is written at once, with the translations there are. A document without one says so.
2. The command then says how many documents and words it translates and **where the text goes**: your Claude account, by
   its e-mail, or the host of your gateway. The first time in a project it waits five seconds before it sends anything.
3. At the end, reload the page. The next `rein read` translates only the parts that changed.

`Esc` or `Ctrl+C` stops it. What was translated is kept.

rein asks first, with the answer on **Not now**, when the text would go somewhere new for this project (a gateway, a cloud
provider, an API key, a login that may be billed by use, such as one of the Claude Console or Claude Enterprise, or another claude.ai account), and when there are
more than 20,000 words. **Never in this project** turns the translation off here. The translation uses your plan or your
key: 5,500 words took us under a minute with Claude Sonnet, which at the list price is about 20 cents of a dollar.

```sh
rein read --no-translate   # not in this project any more
rein read --translate      # again
```

The menu of `rein` has the same switch, under **Project settings**.

- **A model translates, and it can be wrong.** rein checks the headings, the code, the links and the numbers, and leaves a
  part that fails in English, with a note there. No check finds a wrong meaning. **See the original** is above each
  translated document.
- Code blocks are not sent. A file that looks like it holds a key is not sent either, with the limits said below.
- Task boards and ADRs are not translated.
- The translations are in rein's own folder, outside the repository. Do not edit them: change the original. If you do,
  rein moves yours aside and says where.
- Nothing is translated from inside a session, in a script, with `CI` set, or while a team of the project is stopped at
  its usage limit.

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
