# Notes from real use

Problems found while using sabha for real work, most important first. When one is fixed, move it to "Fixed" with its version.

## Open

| # | Problem | What should happen |
|---|---|---|
| 1 | **There is no clear report file.** The final result is only a note such as `claude-12.md` in a hidden folder, `~/.sabha/sessions/<id>/notes`. The person has to know the number, and the project folder stays empty. | One fixed place for the latest result, such as `report.md` in the project folder. To decide: sabha promises to change nothing in the project before an approval, so either this file is a stated exception or the person is asked once. |
| 2 | **`sabha move` leaves files behind.** The talk, plan and notes come along, but files the team made stay in the old folder. | Bring the team's own files too, and never touch the person's other files. sabha does not record which files a task made yet, so that comes first. |
| 3 | **A session starts in any folder, even the home folder.** The members could then look through all the person's files, and one did search there. | Started in the home folder, ask for a project folder and offer to create it. |
| 4 | **"Latest result" in `sabha status` can be an old one.** While new work runs, the last report is shown with no hint that it is being replaced. | Show its age, and that a new one is on its way. |
| 5 | **Joining prints everything again,** with every full report: hundreds of lines. The person asked to see only the top level. | On joining, show the recent part and the short result, and name the file with the full text. |
| 6 | **"Review wants a fix" can stay for ever.** After the third review round the lead decides, and nothing says that it did. | Say how it ended, such as "the lead closed it with 5 points open". |
| 7 | **"5 of 7 tasks done" counts tasks that are still in review.** | Count a task when its review is over. |
| 8 | **An open window keeps running the old version after an update.** | Say in the window that a newer version is installed and how to reopen it. |
| 9 | **`/font` is forgotten** when the window closes. | Remember the size, if the person wants that. |
| 10 | **The files under Releases are still 0.1.1.** | Publish a new release after the next round of fixes. |

Not tested yet: pasting in a real Windows or Linux terminal, and the MCP connection inside the reopened desktop apps.

## Fixed

| Version | Problem |
|---|---|
| 0.1.4 | A member asked a colleague for something and nobody started |
| 0.1.3 | A session could not go on in another folder |
| 0.1.3 | The text size could not be changed (the Mac's Terminal only; others name the keys) |
| 0.1.2 | Every line of a pasted text became its own message |
| 0.1.2 | Members that were not working were not shown |
| 0.1.2 | There was no log of who did what, and of errors |
| 0.1.2 | "stop" was discussed instead of stopping the work |
