# sabha

One prompt, a whole team. sabha (सभा, an assembly that deliberates) brings the AI tools on your computer together on one piece
of work: Claude, Codex, Gemini and any other command line AI. They think first on their own, question each other, vote for a
lead, divide the work, build it, review each other's work and report to you. You see one line per turn, the plan and the
result; everything else is one command away. You speak up whenever you like.

```
 You › a tiny rupees.js that writes amounts in the Indian way, with tests        (a blue band over the whole width)

Discussion
  ● Codex   → Claude: Round decimal text using the third digit, then split it (+2 more)
★ Codex leads: 2 of 3 votes

Plan by ● Codex
  #1  ◆ Claude  changes files: Create a tiny rupees.js and rupees.test.js.

 You › approved the plan

Work
  ◆ Claude  ✓ #1 Wrote both files, 9 tests pass
  ● Codex   checked #1: 1 point to fix

────────────────────────────────────────────────────────────────────────────
⠹ ◆ Claude  0:12  #1 edits rupees.js
Working, 0 of 1 tasks done. You need not do anything; type to join in.
› @claude write the README in Hindi first
```

## Install

It needs [Node](https://nodejs.org) 22 or newer and at least one AI tool, better two or three, already signed in:
[Claude Code](https://claude.com/claude-code), [Codex](https://github.com/openai/codex) or [Gemini through
Antigravity](https://antigravity.google).

```bash
npm install -g github:vipulpurohit/sabha
```

The files under Releases need no Node: one program each for Mac (Apple silicon), Windows and Linux.

## Use

```bash
sabha "an idea, a question, a bug, anything"
```

It asks who takes part, who leads and how hard each should think. Answer in your own words ("codex leads, claude opus on high
and also a sonnet, no gemini") or press Enter: everybody takes part and they vote for the lead. No role is built in.

| While they work | |
|---|---|
| just type | everybody at work stops, reads it and goes on with it in mind; then the lead adjusts the plan |
| `@codex why?` | the same for one member; one that is idle answers at once. If it asks a colleague for something, the lead gives that out as a task |
| paste a long text | it stays one message, shown as `[paste 1: 18 lines]` until you press Enter |
| `ok` | approves the plan. Nothing in your project changes before that, unless you started with `--yes` |
| `/report` | the whole result, and the file it is saved in |
| `/more` | everything the members said to each other since your last request; `/more all` from the beginning |
| `/show claude-2` | one note of a member in full |
| `/set lead=gemini` | also `team`, `rounds`, `talk`, `auto`, `score`, `wishes`; or just tell the team |
| `/rate 4`, `/rate 2 #1` | your score for the result or for one task |
| `/log` | who did what when, with every error; in full: `sabha log lotus-16` |
| `/font +`, `/font -`, `/font 18` | bigger or smaller text, in the Mac's Terminal. Elsewhere use the keys of your terminal, usually Ctrl or Cmd with + and - |
| `/stop`, `/quit` | stop the work (or just type `stop`); or leave and let it go on |

Below the talk, every member has a line of its own while they work: what it does right now and for how long, or what it waits
for. The line under it always says whether you have to do something.

`sabha help` has the few commands you need, `sabha help more` all of them, also the exact form for scripts: `sabha --team claude/opus@high,codex@max --lead codex "..."`.

## The report

After every result sabha writes `report-lotus-16.md` in your project folder: the newest result first, then what only you can
decide, then the earlier results. It is the one file sabha writes there without asking. Its name holds the session's id, so it
never replaces a report of your own. For a session of an older version: `sabha report lotus-16`.

## It checks its own way of working

After each request sabha looks through its log for wasted tokens, waiting and weak results: a task that needed many reviews, a
turn lost to an error or a new message, a tool that was refused, a question nobody answered, a low score. That costs no tokens,
as it is counted and not asked. The members may add one tip each when they give their scores. `sabha insights lotus-16` shows it
with the time and tokens of each member and each kind of work; `sabha insights all` shows every session. The lead gets the three
biggest points before it plans your next request, so that they do not happen again.

## One piece of work, one session

Every session has an id such as `lotus-16`, and lives on your computer instead of in a terminal. Any terminal and any AI tool
can use it: `sabha status lotus-16`, `sabha join lotus-16`, `sabha say lotus-16 "..."`. Starting sabha in a project whose
session is still open joins that session, so the same work is not done twice.

A session goes on in the folder where it began, wherever you join it from. To take it to another folder, stop it, go there and
run `sabha move lotus-16`. The talk, the plan, the report and the files the team made come along. Files that were there before stay,
and so do files made by a shell command, as sabha cannot tell whose they are. Nothing in the new folder is replaced.

Desktop apps that cannot run commands reach it through MCP. Then "what is happening in lotus-16?" works there too. Apps do not
know your terminal's `PATH`, so give them the full paths and the `PATH`:

```bash
claude mcp add --scope user sabha -e PATH="$PATH" -- "$(command -v node)" "$(command -v sabha)" mcp
codex mcp add sabha --env PATH="$PATH" -- "$(command -v node)" "$(command -v sabha)" mcp
agy mcp add -e PATH="$PATH" sabha "$(command -v node)" "$(command -v sabha)" mcp   # also the Gemini app
```

Others take the same in their MCP settings: `{"mcpServers": {"sabha": {"command": "/path/to/node", "args": ["/path/to/sabha",
"mcp"], "env": {"PATH": "..."}}}}`. Restart the app afterwards. A tool speaks as a guest
under its own name; approving a plan is a separate step that it may take only when you said so.

## Who is good at what

At the end of a session the members score each other's tasks from 1 to 5, never their own. Each score is kept with the kind of
work, the exact model and its effort level. The vote and the plan of the next session see these results.

```bash
sabha chart                     # in the terminal
sabha chart --html chart.html   # as a page
```

Read it with care: fewer than five tasks prove little, and members know whose work they score. Your own `/rate` counts instead
of theirs. Name a model and a level if you want them exact; a tool that does not report its model is listed as "default model".

To pool results with other people: `sabha share` writes yours to a file (month, kind of work, model, effort, scores; no prompts,
names or folders) and sends nothing. Files in this repository's `scores/` folder count in everybody's chart, and `sabha import`
adds one to yours.

## Sutra, the team's shorthand

Members never send each other whole conversations. Each gets only the lines it has not seen, in a form that takes few words:

```
12 codex ASK>claude ^9 is $uq safe when two devices sync?
13 claude ANS>codex ^12 yes, last write wins see:claude-2
```

That is: message 12 from Codex asks Claude about message 9; `$uq` is a term somebody coined with `DEF`; the reasoning is in the
note `claude-2`, which others open only if they need it. On your screen terms and numbers are written out.

## Safety

- While they talk, plan and review, members are held to reading: Claude has no tools to write or run, Codex runs in its
  read-only sandbox, Gemini's writing and commands are denied. No member gets your MCP servers.
- Only tasks marked as changing files may write, after your approval, one at a time, and each is reviewed by another member.
  Claude then works in its `auto` permission mode; Codex and Gemini work in their sandboxes.
- Conversations are stored in `~/.sabha`, readable by your user only. Each tool sends what it reads to its own maker, as always.
- A session uses your plans' limits: each step is one turn for each member. `--rounds 0`, fewer members, lower levels and
  `sabha set score=no` make it cheaper.

## Other AI tools

Any command that reads a prompt from its input and prints an answer can take part. In `~/.sabha/config.json`:

```json
{ "agents": { "llama": { "cmd": ["ollama", "run", "llama4"], "mark": "■", "color": 75 } } }
```

It gets no tasks that change files unless you add `"edit": true`; sabha cannot hold such a tool to reading, so choose with care.
The npm `gemini` command is supported from its documentation but has not been tried yet.

## Work on it

`npm test` runs the whole program against fake AI tools in a few seconds. There are no dependencies. The flow is in
`src/team.js`, the language in `src/sutra.js`, each tool in `src/agents.js`.
