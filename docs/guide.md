# The sabha guide

Everything beyond the [README](../README.md). `lotus-16` stands for the name of your own task.

- [Choose your team](#choose-your-team)
- [While they work](#while-they-work)
- [The report](#the-report)
- [One task, one session](#one-task-one-session)
- [Use it from desktop apps](#use-it-from-desktop-apps)
- [Who is good at what](#who-is-good-at-what)
- [What went wrong](#what-went-wrong)
- [Safety in detail](#safety-in-detail)
- [Add another AI](#add-another-ai)
- [How they talk](#how-they-talk)
- [Work on sabha](#work-on-sabha)

## Choose your team

sabha asks at the start who takes part, who leads and how hard each should think. Answer in your own words:

> codex leads, claude opus on high and also a sonnet, no gemini

Press Enter instead, and everybody takes part and they vote for the lead. No role is built in.

To use the same team every time:

```bash
sabha team                                      # the AI tools found on this computer
sabha set "codex leads, claude opus on high"
```

For scripts there is an exact form:

```bash
sabha "what you want" --team claude/opus@high,codex@max --lead codex --yes
```

| Option | |
|---|---|
| `--team claude/opus@high,codex` | members, each with model and effort if you like: `low`, `medium`, `high`, `xhigh`, `max` |
| `--lead codex` | who leads; `vote` lets them choose |
| `--rounds 2` | how often they question each other |
| `--talk` | only discuss, change no files |
| `--yes` | start without asking you to approve the plan |

`sabha set lead=codex` keeps one of them for every time: `team`, `lead`, `rounds`, `talk`, `auto`, `score`, and `wishes` for how the team should work.

**To make it cheaper:** fewer members, lower effort, `--rounds 0`, and `sabha set score=no`. Each step is one turn for each member, from the limits of your own plans.

## While they work

| Type | What happens |
|---|---|
| any text | everybody at work stops, reads it and goes on with it in mind; then the lead adjusts the plan |
| `@codex why?` | the same for one member. One that is idle answers at once. If it asks a colleague for something, the lead gives that out as a task |
| a long text, pasted | stays one message, shown as `[paste 1: 18 lines]` until you press Enter |
| `ok` | approves the plan |
| `stop` or `/stop` | stops the work |
| `/quit` | leaves; the team goes on |
| `/report` | the whole result, and the file it is saved in |
| `/more` | everything they said to each other since your last request; `/more all` from the beginning |
| `/show claude-2` | one note of a member in full |
| `/set lead=gemini` | changes a setting of this task; or just tell the team |
| `/rate 4`, `/rate 2 #1` | your score for the result, or for one task |
| `/insights` | what went wrong in the teamwork |
| `/log` | who did what and when, with every error |
| `/font +`, `/font -`, `/font 18` | text size in the Mac's Terminal. Elsewhere use the keys of your terminal, usually Ctrl or Cmd with + and - |

Every member has a line of its own at the bottom: what it does right now and for how long, or what it waits for. The line below them always says whether you have to do something.

## The report

After every result sabha writes `report-lotus-16.md` in your project folder: the newest result first, then what only you can decide, then the earlier results. It is the one file sabha writes there without asking. Its name holds the name of the task, so it never replaces a file of your own.

`sabha report lotus-16` writes it again at any time.

## One task, one session

A task lives on your computer and not in a terminal window. Any terminal and any AI tool can use it:

```bash
sabha status lotus-16         # how it stands, in short
sabha join lotus-16           # open it
sabha say lotus-16 "..."      # send a message without opening it
sabha new                     # start another task in the same folder
```

Starting sabha in a project whose task is still open joins that task, so the same work is not done twice.

**Another folder.** A task goes on in the folder where it began, wherever you join it from. To take it along, stop it, go to the new folder and run `sabha move lotus-16`. The talk, the plan, the report and the files the team made come with it, and nothing in the new folder is replaced. Files that were there before stay, and so do files made by a shell command, as sabha cannot tell whose they are.

## Use it from desktop apps

Apps that cannot run commands reach sabha through MCP. Then you can ask "what is happening in lotus-16?" there too. Run the line for your app and restart it:

```bash
claude mcp add --scope user sabha -e PATH="$PATH" -- "$(command -v node)" "$(command -v sabha)" mcp
```

```bash
codex mcp add sabha --env PATH="$PATH" -- "$(command -v node)" "$(command -v sabha)" mcp
```

```bash
agy mcp add -e PATH="$PATH" sabha "$(command -v node)" "$(command -v sabha)" mcp   # also the Gemini app
```

Other apps take the same in their MCP settings. They do not know your terminal's `PATH`, so they need it and the full paths:

```json
{
  "mcpServers": {
    "sabha": { "command": "/path/to/node", "args": ["/path/to/sabha", "mcp"], "env": { "PATH": "..." } }
  }
}
```

An app speaks as a guest under its own name. Approving a plan is a separate step that it may take only when you said so.

## Who is good at what

At the end the members score each other's tasks from 1 to 5, never their own. Each score is kept with the kind of work, the exact model and its effort. The next vote and the next plan take these results into account.

```bash
sabha chart                     # in the terminal
sabha chart --html chart.html   # as a page
```

Read it with care: fewer than five tasks prove little, and members know whose work they score. Your own `/rate` counts instead of theirs. Name a model and an effort if you want them exact; a tool that does not report its model is listed as "default model".

**Pool results with others.** `sabha share` writes yours to a file and sends nothing: month, kind of work, model, effort and scores; no prompts, names or folders. `sabha import` adds a file to your chart, and files in this repository's `scores/` folder count in everybody's.

## What went wrong

After each request sabha looks through its own log for wasted tokens, waiting and weak results: a task that needed many reviews, a turn lost to an error, a tool that was refused, a question nobody answered, a low score. This costs no tokens, as it is counted and not asked.

```bash
sabha insights lotus-16   # this task, with the time and tokens of each member
sabha insights all        # every task
```

The lead gets the three biggest points before it plans your next request, so that they do not happen again.

## Safety in detail

- While they talk, plan and review, members are held to reading: Claude has no tools to write or run, Codex runs in its read-only sandbox, and Gemini's writing and commands are denied. No member gets your MCP servers.
- Only tasks marked "changes files" may write, one at a time, after your `ok`, and another member reviews each. With `--yes` they start without your `ok`. Claude then works in its `auto` permission mode, Codex and Gemini in their sandboxes.
- The talk is stored in `~/.sabha`, readable by your user only. Each tool sends what it reads to its own maker, as always.

## Add another AI

Any command that reads a prompt from its input and prints an answer can take part. In `~/.sabha/config.json`:

```json
{ "agents": { "llama": { "cmd": ["ollama", "run", "llama4"], "mark": "■", "color": 75 } } }
```

It gets no tasks that change files unless you add `"edit": true`. sabha cannot hold such a tool to reading, so choose with care.

Gemini takes part through Antigravity's `agy`. The npm `gemini` command is supported from its documentation but has not been tried yet.

## How they talk

Members never send each other whole conversations. Each gets only the lines it has not seen, in a shorthand called Sutra:

```
12 codex ASK>claude ^9 is $uq safe when two devices sync?
13 claude ANS>codex ^12 yes, last write wins see:claude-2
```

Message 12 from Codex asks Claude about message 9. `$uq` is a term somebody defined earlier. The reasoning is in the note `claude-2`, which others open only if they need it. On your screen, terms and numbers are written out.

## Work on sabha

`npm test` runs the whole program against stand-ins for the AI tools, in a few seconds. There are no dependencies. The flow is in `src/team.js`, the shorthand in `src/sutra.js`, the AI tools in `src/agents.js`. Problems found in real use are in [NOTES.md](../NOTES.md).

The programs under Releases need no Node, but they are still version 0.1.1 and lack most of what is described here.
