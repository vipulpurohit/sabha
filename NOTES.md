# Notes from real use

Problems found while using sabha for real work, most important first. `sabha insights all` shows what sabha finds itself. When one is fixed, move it to "Fixed" with its version.

## Open

| # | Problem | What should happen |
|---|---|---|
| 1 | **Each task that changes files makes Claude read its whole conversation twice.** Measured: 51k new tokens for the editing turn and 51k for the next one, against 42 for a normal turn. For editing Claude gets more tools, and its cache holds only for the same tools. Not measured for Codex and Gemini. | Give Claude a second conversation for editing. Not by giving it the writing tools while it reads: that would weaken the safety. |
| 2 | **A session starts in any folder, even the home folder.** The members could then look through all the person's files, and one did search there. | Started in the home folder, ask for a project folder and offer to create it. |
| 3 | **An open window keeps running the old version after an update.** | Say in the window that a newer version is installed and how to reopen it. |
| 4 | **`/font` is forgotten** when the window closes. | Remember the size, if the person wants that. |
| 5 | **The files under Releases are still 0.1.1.** | Publish a new release after the next round of fixes. |
| 6 | **Files made by a shell command are not known as the team's,** so `sabha move` leaves them behind. Only files made with the tools' own editing are recorded. | Compare the folder before and after a turn, if this happens in real use. |

Not tested yet: pasting in a real Windows or Linux terminal, and the MCP connection inside the reopened desktop apps.

## Fixed

| Version | Problem |
|---|---|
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
