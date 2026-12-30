# Notes from real use

Problems found while using sabha for real work, most important first. `sabha insights all` shows what sabha finds itself. When one is fixed, move it to "Fixed" with its version.

## Open

| # | Problem | What should happen |
|---|---|---|
| 2 | **An open window keeps running the old version after an update.** | Say in the window that a newer version is installed and how to reopen it. |
| 3 | **`/font` is forgotten** when the window closes. | Remember the size, if the person wants that. |
| 5 | **Files made by a shell command are not known as the team's,** so `sabha move` leaves them behind. Only files made with the tools' own editing are recorded. | Compare the folder before and after a turn, if this happens in real use. |
| 6 | **A member does not know the numbers of its own messages,** so it cannot tell what a colleague means by `^13` when 13 is its own. Found by a tip in `sabha insights`. | Tell it the numbers of its lines in its next turn. |
| 7 | **The last fixes are not checked by anybody.** That is on purpose: one check, one fix. | Only change it if real work shows that the fixes break things. |
| 8 | **Pictures are taken only of a plain HTML page,** not of a project that needs a server first. | Start the server of the project, if this is needed. |

Not tested yet: pasting in a real Windows or Linux terminal, and the MCP connection inside the reopened desktop apps.

## Fixed

| Version | Problem |
|---|---|
| 0.5.0 | Asked for a "bike dealer", the team made a page for bicycles; the person meant motorbikes. What can mean two things is asked first |
| 0.5.0 | One member fetched photos for five minutes in many short steps while the others waited; the limits counted only single commands, and Claude moved a command that ran out of time to the background and waited on. sabha times it itself for every member: 4 minutes for a step, 3 for all fetching of a turn, then it goes on with what it has |
| next | A plan that waits for its approval looked like a team that had stopped, twice in real use. A frame asks for the approval now and says what to type, one label always tells the condition (running, your approval, your answer, paused, stopped, error, completed), a line shows how far the work is, and it beeps once |
| next | sabha knew only four models of Claude, written into the code, and hid efforts it did not know (`ultra`). It asks every tool now, shows real names and what the default is, and `npm test` first brings `src/models.js` up to date and then checks every model with every effort |
| next | Only a few exact words approved a plan. Many plain ones do now, and the lead understands the rest |
| next | Gemini could be set to `max`, which none of its models knows, and was then out for the whole request. The team screen offers only what its models know, and `max` from the command line becomes `xhigh` |
| next | "continue" at a plan was not taken as a yes: the lead planned again, gave the same work out a second time and waited again. It approves now, a changed plan replaces the old tasks, and the line at the bottom says that nothing runs yet |
| next | A question of the team was sometimes shown without the line that says how to answer it, when the window looked just before the team's process ended |
| 0.5.1 | A small model that was to build said after four seconds that it cannot edit, without trying: its earlier turns had only let it read. It is told once that it can write now, before somebody else gets the work |
| 0.5.1 | `auto` could go to the largest models by itself. High and xhigh wait for the person's yes, with a warning at the plan; with `--yes` it never goes above mid |
| 0.5.0 | Model and effort had to be set for each AI one by one, and only three tools were known. One level for all, `auto` by how hard the task is, Qwen and Copilot in the list, other tools named |
| 0.5.0 | A session started in any folder, even the home folder, where the members could look through all the person's files. sabha warns and asks for a project folder; `--folder` names one |
| 0.5.0 | Weight times priority made good ideas with a low priority disappear, and "the team is split" pointed at the wrong ideas. The two are added now, and what is near the limit is a close call |
| 0.5.0 | Codex counted as used up at 1% of its limit: 1 was read as "all of it". Its percent are percent now |
| 0.5.0 | The limits were what an old run had left in the log, and Claude's 5 hours were missing. All three tools are asked directly, which costs no tokens |
| 0.5.0 | `sabha ls` was a wall of text: nobody could see what runs and what waits. It is a table with mark, word and colour, to choose from with the arrow keys; other commands offer the same list when no name is given |
| 0.5.0 | Model and effort could only be typed. They are chosen from a list, with the efforts each model has |
| 0.5.0 | A stopped Claude turn counted as no tokens, as Claude gives the sum only at the end: 1.5 of 1.7 million were missing. Each call is counted as it comes |
| 0.5.0 | The screen kept showing the last step while a member was thinking or writing, so it looked stuck |
| 0.5.0 | The best idea of the check, photos of the bikes, was dropped by the one member with the last word. All members weigh all ideas now, and the average decides |
| 0.4.0 | A team took 32 minutes and nine times the tokens of Claude alone, without a better page. Research, proposals, votes, plan checks, repeated reviews and a round of scores are gone. Now one drafts, one improves, one corrects and builds, all check once, the first fixes and reports |
| 0.4.0 | One member fetched pictures for 17 minutes while the others waited for its material, and the person saw only that it worked. One member makes everything, a command ends after 3 minutes at most (Claude), and a long step shows its own time |
| 0.4.0 | Nobody saw the finished page, as browsers crash in the sandboxes. sabha takes the pictures and measures what is broken |
| 0.4.0 | Every idea went in, so the page was crowded. The spec is at most 600 words, the second cuts it, and a check brings at most 3 points |
| 0.3.0 | The team divided the work after 75 seconds of talk and then hardly spoke. Nobody looked anything up, only the lead decided, and one page had three makers. Now they research and propose, weigh, vote, and check the plan before work; one piece has one maker |
| 0.3.0 | Good ideas were only ever removed, because sabha asked for faults. A member that objects now looks for a way to make it work first |
| 0.3.0 | A page was finished with `[Dealer name]` on it. What the person left open gets a believable sample, and the result says so |
| 0.3.0 | Nobody could see what was decided in the end, or whether it still held. Decisions are kept in a short list that can change, with what they replaced |
| 0.3.0 | Too little was measured to compare teams: `sabha metrics` gives time and tokens for thinking, making, checking and rework, lookups, decisions and scores |
| 0.2.7 | Limits sat on a line of their own and only Claude's weekly limit showed. Limit, Weekly, Reset and Status are now columns of the usage table. Antigravity's come from `agy usage --json` (no model turn), Codex's from the newest real reading in its session files; members with no source show "no data" |
| 0.2.7 | A Codex window at 100% showed "ok" next to a full red bar. A full window now counts as limited until its reset |
| 0.2.6 | The usage panel did not show how close a member was to its limit. It now has coloured Limit (5-hour) and Weekly bars, the next reset and a status (ok, limited until a time, unknown). Codex reports these in its rollout file, Claude in its rate-limit events; others show "unknown" |
| 0.2.6 | A member out of its limit filled the screen with the tool's long sales text. It now says "Codex: Usage limit reached. Next reset at 16:54." |
| 0.2.5 | Token counts missed most turns and mixed up "new" and cached tokens. Every run now records its reading, partial and missing ones are marked, and the report says how many turns were measured. A live panel shows tokens and runs for the session and each member (`/usage`, `sabha usage`) |
| 0.2.5 | Members that cannot run commands could not search the project, and a review read whole notes again. They can ask sabha to search (`SEARCH>sabha`), and a review gets the files the turn changed |
| 0.2.5 | The person could not see what the team was doing. A one-line heading shows the goal, who handed what to whom, and what comes next; errors say what to do |
| 0.2.5 | Custom agents are checked when they are set up, with clear errors (`plain`, `json` and `jsonl` output). See docs/guide.md |
| 0.2.4 | Message numbers in brackets came out as `((Codex), (Codex))` on the screen. Brackets that hold only numbers are left out now |
| 0.2.3 | Time in which the computer slept counted against the 30 minutes of a turn. One night with the lid closed threw out all three members one after the other and cancelled the whole plan |
| 0.2.3 | A session in which nobody could go on said "✓ Finished" |
| 0.2.3 | Nothing marked where the person's words ended and the team's began, and there was a wide gap after "You". Now a blue band over the whole width, the text right beside the name |
| 0.2.2 | A message of the person just after a turn began made Gemini lose what it was about to read: stopped after 3 s it remembers nothing of that turn (Claude and Codex do). In a real session it stood still until a review was sent again. Now all of it is sent again |
| 0.2.1 | Each task that changed files made Claude read its whole conversation twice. It has a second conversation for editing now: the same six calls took 39k new tokens instead of 221k. Codex and Gemini never had this |
| 0.2.1 | A lead that could only read while planning thought that it could never write. It gave its own work to others, and once did none of it. Found by the members' tips in `sabha insights` |
| 0.2.1 | One `>` too many in a task made sabha take `+edit` as plain text, so the task could not write anything |
| 0.2.1 | `sabha insights` counted the tokens of Codex and Gemini too high: they report the total of the conversation so far, not of one turn |
| 0.2.0 | There was no clear report file; now `report-<id>.md` in the project folder |
| 0.2.0 | `sabha move` left the team's files behind |
| 0.2.0 | The conversation was cluttered: nobody could tell what to read. Now one line per turn, and a line that says what the person has to do |
| 0.2.0 | The help listed everything at once in the program's own terms |
| 0.2.0 | Joining printed everything again |
| 0.2.0 | Reviews brought up at most 5 defects per round, because of sabha's own limit of 5 lines. In 6 of 11 real reviews that cost extra rounds |
| 0.2.0 | "Latest result" did not say how old it was; "review wants a fix" stayed for ever; tasks in review counted as done |
| 0.1.4 | A member asked a colleague for something and nobody started |
| 0.1.3 | A session could not go on in another folder |
| 0.1.3 | The text size could not be changed (the Mac's Terminal only; others name the keys) |
| 0.1.2 | Every line of a pasted text became its own message |
| 0.1.2 | Members that were not working were not shown |
| 0.1.2 | There was no log of who did what, and of errors |
| 0.1.2 | "stop" was discussed instead of stopping the work |
