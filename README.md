> [!NOTE]
> I built sabha for myself, to get several AIs to work together as one team. It does that well for me, and I hope it will for you too. It is still young, so you may run into an issue now and then. Please use it, and [tell me](https://github.com/vipulpurohit/sabha/issues) about anything that could make it better: problems, ideas and fixes are all welcome.

<div align="center">

<img src="docs/images/logo.svg" width="180" alt="The logo: a kolam, one unbroken line that loops around a diamond, a circle, a triangle and a prompt sign.">

<h1>sabha &nbsp;सभा</h1>

**One prompt. A whole team of AIs.**

Claude, Codex and Gemini plan it together, build it,<br>
check the result and bring it to you.

[Install](#install) &nbsp;•&nbsp; [Start](#start) &nbsp;•&nbsp; [Join in](#join-in-at-any-time) &nbsp;•&nbsp; [Come back later](#come-back-later) &nbsp;•&nbsp; [Safety](#safety) &nbsp;•&nbsp; [Guide](docs/guide.md)

<br>

<a href="docs/images/demo.mp4"><img src="docs/images/demo.gif" width="440" alt="The demo: one prompt, then Codex drafts the plan, Gemini improves it, all three vote on every idea, the person types ok, Claude builds, all three check, and the finished kite game is played on a phone."></a>

<sub>A real session, shortened: one prompt, one ok, about 12 minutes of work, one game. <b><a href="https://vipulpurohit.github.io/sabha/kite/">Play the game</a></b> &nbsp;•&nbsp; <a href="docs/images/demo.mp4">Watch it larger</a></sub>

<br>

<img src="docs/images/team.png" width="820" alt="sabha in a terminal: the request on a blue band, the level, the plan that Gemini drafted, and the plan as Claude improved it, with what it dropped and why.">

<sub>A real session. The blue band is you, everything below it is the team.</sub>

</div>

## Why a team?

- **Three heads on one plan.** One AI drafts the plan, a second improves it, a third corrects it and builds.
- **All ideas are weighed.** Each AI gives every idea a weight and a priority, and the sum decides what stays. No single AI can drop a good one.
- **You decide.** If your request can mean two things, they ask first. Then they show you a plan, and your files stay as they are until you type `ok`.
- **One check, one fix.** They all look at the finished result, with real pictures of a web page. The first one fixes it, and it is yours. No endless rounds.
- **No fixed boss.** You say who takes part, who does which part and how hard they think. Or their scores so far decide.
- **You see only what matters.** One line for each step, then the result. The rest is there when you ask for it.

## Install

You need [Node](https://nodejs.org) 22 or newer, and at least one of these, installed and signed in. Two or three make a better team.

| ◆ Claude | ● Codex | ▲ Gemini |
|:---:|:---:|:---:|
| [Claude Code](https://claude.com/claude-code) | [Codex CLI](https://github.com/openai/codex) | [Antigravity](https://antigravity.google) |

```bash
npm install -g github:vipulpurohit/sabha
```

It works on Mac, Windows and Linux. Run the same command again to update.

## Start

Go to your project folder and say what you want:

```bash
sabha "a one-page website for my tea stall"
```

1. **Choose the team.** One level sets model and effort of everybody: `low`, `mid`, `high`, `xhigh`, or `auto`, which picks one for the task and asks you before `high` or `xhigh`. You can also set each AI by itself, or say it in your own words. Or just press Enter.
2. **Read the plan** and what was decided. Type `ok` to start it, or say what should change.
3. **Get the result**, and a report in your project folder.

<div align="center">

<p><img src="docs/images/level.png" width="580" alt="The team screen: a row for all together with the levels own, auto, low, mid, high and xhigh, and below it the model and effort of Claude, Codex and Gemini."></p>

<p><img src="docs/images/result.png" width="820" alt="All three check the page and name points to fix. Then they weigh all points: four stay, three go. The result is reported."></p>

<p><img src="docs/images/page.png" width="260" alt="The page they built, on a phone: the name of the stall, a badge that says open now, three things to order with plus and minus buttons, and a bar with the total and a button to order on WhatsApp."></p>

<sub>The team screen, the check at the end, and the page they built in four minutes at level low.</sub>

</div>

## Join in at any time

Just type and press Enter. Whoever is at work stops, reads it and goes on with it in mind.

| Type | What happens |
|---|---|
| `make the buttons bigger` | everybody reads it |
| `@codex why did you do that?` | only Codex answers |
| `ok` | the plan starts |
| `stop` | the work stops |
| `/more` | shows everything they said to each other |
| `/report` | shows the whole result |

## Come back later

The team goes on when you close the window. Every task has a name, such as `lotus-16`, and any terminal can open it again:

```bash
sabha ls               # all your tasks
sabha join lotus-16    # open one again
```

`sabha help` shows the few commands you need every day.

## Safety

- While they talk and plan, they can only read.
- After your `ok`, only the tasks marked "changes files" may write, one at a time.
- The talk is kept on your computer. Each AI sends what it reads to its own maker, as it always does.
- It uses the limits of the plans you already have. Fewer members and lower effort cost less.

## More in the guide

- **[Choose your team](docs/guide.md#choose-your-team)**: models, effort, and settings for every time
- **[Ask from a desktop app](docs/guide.md#use-it-from-desktop-apps)**: "what is happening in lotus-16?" in Claude, Codex or Gemini
- **[Who is good at what](docs/guide.md#who-is-good-at-what)**: they score each other's work, and `sabha chart` shows it
- **[What went wrong](docs/guide.md#what-went-wrong)**: wasted tokens, waiting and errors, found by sabha itself
- **[Add another AI](docs/guide.md#add-another-ai)**: any command that answers a prompt can join

<br>

<div align="center"><sub><b>सभा</b> (sabha) is Sanskrit for an assembly that talks things through before it decides.<br>Free to use and change under the <a href="LICENSE">MIT license</a>.</sub></div>
