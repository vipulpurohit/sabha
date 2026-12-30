# The sabha guide

Everything beyond the [README](../README.md). `lotus-16` stands for the name of your own task.

- [Choose your team](#choose-your-team)
- [How they work](#how-they-work)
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

Press Enter instead, and everybody takes part. Their scores so far decide who does which part; without scores it is drawn by lot. No role is built in.

To use the same team every time:

```bash
sabha team                                      # choose the AIs, models and effort; shows how much of each limit is used
sabha set "codex leads, claude opus on high"
```

For scripts there is an exact form:

```bash
sabha "what you want" --team claude/opus@high,codex@max --lead codex --yes
```

| Option | |
|---|---|
| `--team claude/opus@high,codex` | members, each with model and effort if you like: `low`, `medium`, `high`, `xhigh`, `max`, and what else a tool offers |
| `--lead codex` | who drafts the plan, and at the end fixes and reports |
| `--level auto` | one level for all: `low`, `mid`, `high`, `xhigh`, `auto` or `own` |
| `--order codex,gemini,claude,codex` | who drafts, improves, builds, and has the last word |
| `--folder ~/my-project` | where the team works and puts its files |
| `--talk` | only discuss, change no files |
| `--yes` | ask you nothing: no questions and no approval |

`sabha set lead=codex` keeps one of them for every time: `team`, `lead`, `order`, `level`, `talk`, `auto`, `score`, and `wishes` for how the team should work.

**Choosing the team.** Before a new piece of work, and with `sabha team`, you see one row for each AI. `↑↓` picks the AI, `←→` sets how much it thinks, `M` opens the list of its models, `Space` takes it in or out, and `W` lets you say it in your own words. You see the real names, such as Opus 5.6 or gpt-6.2-sol, older ones too, and each model shows only the efforts it has, up to `max`, or `ultra` where a tool offers it. "Default" leaves the choice to the tool itself; the name beside it is what the tool uses now. sabha asks the tools for their lists each time, which costs no tokens. Two members of the same tool, such as opus and sonnet, are written: `sabha set team=claude/opus,claude/sonnet`.

**The folder.** The team works in the folder you are in and puts its files there. `--folder ~/my-project`, or `-C`, names another one, for every command. In your home folder, Desktop, Documents or Downloads sabha warns you before new work starts, as the members could read everything in it.

**One level for all.** The first row of that screen, "All together", sets model and effort of everybody in one go with `←→`:

| Level | Model of each AI | Effort |
|---|---|---|
| `own` | as each tool is set | as each tool is set |
| `low` | its small one | low |
| `mid` | its usual one | medium |
| `high` | its usual one | high |
| `xhigh` | its largest one | xhigh |
| `auto` | by the task | by the task |

With `auto` the member that drafts starts at `mid`, says how hard the task is and why, and from then on everybody works at that level. It costs no extra turn. `high` and `xhigh` use your limits much faster, so they need your yes: until then all stay at `mid`, and the plan comes with a warning that names the models. Type `ok` to start at that level, or `mid` to start at `mid`. With `--yes` nobody asks you, so `auto` never goes above `mid`; for more, name the level yourself: `--level high`. A new request is judged anew. A member with a model or effort of its own keeps it.

sabha finds the size of a model in the tool's own description of it, so new models are found by themselves. Gemini gives no descriptions: there the level changes only the effort. In a script it is `--level auto`; for every time, `sabha set level=auto`.

**Which AI tools it finds.** Claude, Codex and Gemini take part by themselves. Qwen Code and GitHub Copilot are in the list too, but switched off: they are connected from their documentation and were never tried, so they plan and check but change no files. Others, such as OpenCode, Cursor or Ollama, are named if they are on your computer; [Add another AI](#add-another-ai) says how to connect them.

**What it is doing right now.** Above the line where you type there is always one coloured label, and above it the way from plan to fix:

| Label | What it means |
|---|---|
| `● RUNNING` | the team works; you need not do anything |
| `▲ YOUR APPROVAL IS NEEDED` | a plan is ready and nothing is built yet; the frame says what to type |
| `? YOUR ANSWER IS NEEDED` | one of them asks you something |
| `‖ PAUSED` | you stopped it; type `continue` |
| `■ STOPPED` | it ended in the middle, for example because the computer went off; type `continue` |
| `✗ ERROR` | nobody could go on, for example because of a limit |
| `✓ COMPLETED` | the result is there |

The title of the terminal window says the same, and it beeps once when it stops running.

**Your tasks.** `sabha ls` shows them with the last news first: ▲ needs you, ● running, ‖ paused, ■ stopped, ✗ error, ✓ completed. Choose with `↑↓`, type to search, `Enter` opens. `join`, `stop`, `approve` and `move` show the same list when you give no name; the others take the latest task in the folder.

**Limits.** sabha asks each tool how much of its 5 hours and its week is used. That costs no tokens. Claude needs version 2.1.358 or newer for this.

**To make it cheaper:** fewer members and lower effort. With three members a new piece of work takes 13 turns, six of them only a few numbers, from the limits of your own plans.

## How they work

One after the other, on one thing:

1. **Ask.** If your request can mean two things that lead to different results, they ask you before anything else. Each question is asked once.
2. **Draft.** The first member looks up what matters and writes a short spec with the parts it wants in it.
3. **Improve.** The second checks it, adds what is missing and writes it again, better.
4. **Weigh.** Everybody weighs every part at the same moment, see below.
5. **Your `ok`.** You see the plan, the decisions and the weights. Nothing has been built yet. Say `keep the slider` and it stays.
6. **Correct and build.** The third reads the spec once more, corrects it and makes everything: material, text and code.
7. **Check.** Everybody looks at the result at the same time, with at most three points each. For a web page sabha takes pictures of it, desktop and phone, and measures broken images, sideways scrolling and script errors.
8. **Weigh, fix and report.** The points are weighed in the same way. One member, the first unless you name another, does what stays and reports. That is the end: there is no second check, and the report says what is not checked.

**How ideas are weighed.** Each member gives each idea a weight from 0 to 5 (how much better the result gets) and a priority from 1 to 3 (could, should, must), without seeing the others' numbers and in an order of its own. sabha makes one number of it, 10 at most, in which the weight counts twice as much as the priority. The average decides: from 5 on, the idea stays. An idea close to 5 is marked as a close call; those are the ones worth a look from you. The numbers are on the screen and in the report.

**Who does what.** `--order codex,gemini,claude,claude` names who drafts, improves, builds, and has the last word: fixes and reports. A member may be named twice.

A question is answered at once. A small change goes from the draft to the building, and one colleague checks it. With two members the second corrects and builds. In a team of four or more, the others only check.

What you say afterwards goes to the first member. It answers, gives out a small task, or takes a big wish through all the steps again.

If you left something open, the team uses a believable sample and tells you what is made up. The final decisions are in the result, in the report and in `sabha status`.

The pictures need Chrome, Edge or Chromium on your computer. Without one the check goes by the files, and the report says so.

## While they work

Nobody holds up the others for long. One step may take 4 minutes, and all fetching of a turn (searches, pages, downloads) 3 minutes together. Then sabha stops the member and sends it back to the same conversation to go on with what it has. After the third time in one turn it is out, and a colleague takes over. Only a research task may fetch for longer.

A one-line heading shows the current goal and who is taking over. For example, `Codex → Claude · work on #1` means Claude is building what Codex asked for. When one single step takes longer than a minute, its own time stands beside it, so you see what everybody waits for. Use `/more` for the full exchange and `/log` for failure details.

Reviewers get a short list of observed paths. `+` marks additions, `~` metadata changes and `-` removals. These hints can include concurrent changes. For home directories, filesystem roots and projects over 500 listed files, Sabha relies on reported creations. The list can be incomplete.

The live panel updates after each run and includes earlier requests when you rejoin. On small screens it shows fewer columns or just the session total. Use `/usage` for exact figures. Input excludes cache. Total tokens include input, cached input and output. A dash means unknown and an asterisk marks incomplete figures or usage shared across runs.

Each completed, failed or interrupted turn counts as one run. Extra calls for a search or retry stay in that run. Durations add up across agents working in parallel.

| Type | What happens |
|---|---|
| any text | everybody at work stops, reads it and goes on with it in mind; then the lead adjusts the plan |
| `@codex why?` | the same for one member. One that is idle answers at once. If it asks a colleague for something, the lead gives that out as a task |
| a long text, pasted | stays one message, shown as `[paste 1: 18 lines]` until you press Enter |
| `ok`, `continue`, `done`, `looks good`, … | approves the plan. The lead also understands a yes in other words or languages; a question or a wish never counts as one. A costly level needs a plain yes or its name |
| `stop` or `/stop` | stops the work |
| `/quit` | leaves; the team goes on |
| `/report` | the whole result, and the file it is saved in |
| `/more` | everything they said to each other since your last request; `/more all` from the beginning |
| `/show claude-2` | one note of a member in full |
| `/set lead=gemini` | changes a setting of this task; or just tell the team |
| `/rate 4`, `/rate 2 #1` | your score for the result, or for one task |
| `/usage` | totals and run history for this session, or `/usage codex` for one member |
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

While they check, the members score the work from 1 to 5, never their own. Each score is kept with the kind of work, the exact model and its effort. Who gets which part next time depends on these results.

```bash
sabha chart                     # in the terminal
sabha chart --html chart.html   # as a page
```

Read it with care: fewer than five tasks prove little, and members know whose work they score. Your own `/rate` counts instead of theirs. Name a model and an effort if you want them exact; a tool that does not report its model is listed as "default model".

**Pool results with others.** `sabha share` writes yours to a file and sends nothing: month, kind of work, model, effort and scores; no prompts, names or folders. `sabha import` adds a file to your chart, and files in this repository's `scores/` folder count in everybody's.

## What went wrong

After each request sabha looks through its own log for wasted tokens, waiting and weak results: work that had to be made again, a turn lost to an error, a tool that was refused, a question nobody answered, a low score. This costs no tokens, as it is counted and not asked.

```bash
sabha usage lotus-16      # exact totals and history, optionally followed by a member name
sabha insights lotus-16   # this task, with the time and tokens of each member
sabha insights all        # every task
sabha metrics lotus-16    # the last request in numbers, as JSON; "all" gives one line for each task
```

The lead gets the three biggest points before it plans your next request, so that they do not happen again.

## Safety in detail

- While they plan and check, members are held to reading: Claude has no tools to write or run, Codex runs in its read-only sandbox, and Gemini's writing and commands are denied. No member gets your MCP servers.
- For the pictures sabha opens the page the team made in a browser of its own, without your profile, cookies or sign-ins, and closes it again.
- `sabha files [subdir]` and `sabha grep <pattern> [subdir]` provide scoped, pure-Node read-only search inside the session's project and notes folders (ignoring `.git`, `node_modules`, binary files, and symlinks that leave the scope). When a member runs them, `SABHA_IN` locks the search to that session.
- For agents without native search (currently Gemini/`agy`, where `run_command(*)` remains denied until per-CLI rules are verified separately), sabha adds a capped project file list to the first prompt (skipped for the home folder) and handles read-only `SEARCH>sabha files|grep` requests directly in-protocol (up to 4 rounds) without relaxing any CLI write restrictions.
- Only tasks marked "changes files" may write, one at a time, after your `ok`. A colleague checks the result once; the fixes after that check are not checked again. With `--yes` they start without your `ok`. Claude then works in its `auto` permission mode, Codex and Gemini in their sandboxes.
- The talk is stored in `~/.sabha`, readable by your user only. Each tool sends what it reads to its own maker, as always.

## Add another AI

Any command that reads a prompt from its input and prints an answer can take part. Add it under `agents` in `~/.sabha/config.json` (ids must use lowercase letters, digits, `_`, or `-`, and cannot replace `claude`, `codex`, `gemini`, `you`, `all`, `sabha`, or `guest`):

```json
{
  "agents": {
    "llama": { "cmd": ["ollama", "run", "llama4"], "mark": "■", "color": 75 }
  }
}
```

For CLIs that emit JSON or line-by-line JSON (JSONL), map the fields and optional token counters so `sabha insights` tracks them cleanly:

```json
{
  "agents": {
    "local-json": {
      "cmd": ["my-cli", "--format", "json"],
      "format": "json",
      "edit": false,
      "readOnlyArgs": ["--mode", "read-only"],
      "editArgs": ["--mode", "write"],
      "modelArgs": ["--model", "{model}"],
      "levelArgs": ["--effort", "{level}"],
      "resumeArgs": ["--resume", "{thread}"],
      "defaults": { "model": "fast", "level": "medium" },
      "models": ["fast", "smart"],
      "env": { "MY_API_URL": "http://localhost:8080" },
      "running": false,
      "search": false,
      "extract": {
        "text": "response.text",
        "thread": "session.id",
        "model": "model",
        "error": "error.message",
        "denied": "stats.denied",
        "made": "files.created",
        "tokens": { "in": "usage.input", "cached": "usage.cached", "out": "usage.output", "inIncludesCached": false }
      }
    }
  }
}
```

| Field | Default | Meaning |
|---|---|---|
| `cmd` | required | Non-empty array `[binary, ...args]`; the prompt is always sent on stdin |
| `format` | `"plain"` | `"plain"`, `"json"` (one JSON object), or `"jsonl"` (streamed events) |
| `edit` | `false` | Strict boolean; `true` lets this agent take `+edit` tasks. sabha cannot enforce read-only mode on arbitrary commands, so enable with care |
| `readOnlyArgs` / `editArgs` | `[]` | Extra args appended based on whether the task may change files |
| `modelArgs` / `levelArgs` / `resumeArgs` | `[]` | Appended only when `model`, `level`, or `thread` is set; supports `{model}`, `{level}`, `{cwd}`, `{notes}`, `{thread}`, `{mode}` |
| `env` | `{}` | Extra string environment variables; cannot override `SABHA_MEMBER`, `SABHA_IN`, or `SABHA_RUNNER` |
| `defaults` / `models` | none | Optional default `{ model, level }` and model list |
| `running` | `false` | `true` when token readings are cumulative totals for the conversation |
| `search` | `false` | `true` if the tool has native file search; otherwise sabha includes a capped file list in its first prompt |
| `extract` | `{}` | Dot-paths for `json`/`jsonl` (`match` filters `jsonl` events; `textMode`: `"replace"` or `"append"` for streamed fragments; `thread` requires `resumeArgs`; missing/invalid token paths stay unmetered, never `0`) |

Run `sabha team` to verify setup: invalid entries and missing commands are listed with the reason instead of failing silently.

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
