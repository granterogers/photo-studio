# Screenshot review

How the screens were checked against [design-plan.md](design-plan.md) (§3.7 of the brief). Screenshots are
made by `npm run screenshots` (Playwright, real password + authenticator sign-in, stub engines, placeholder
images only) and saved in [`screenshots/`](screenshots/) as `<state>-<width>.png` at 390 × 844, 1440 × 900
and 2560 × 1440.

## States covered

| Screen | States |
| --- | --- |
| Sign-in | email + password, wrong password, two-step code |
| Core photos | empty, populated with guidance, photo panel, low-resolution photo, **16 of 16 active limit reached**, phone menu drawer |
| New gallery | template, edited prompt, style suggestion chosen, draft saved |
| Gallery | approved / pending / generating / missing shots, generate all missing (estimate + confirm), **spending cap reached** |
| Shot editor | "Will be sent" preview with labelled images and cost, **engine reference-limit error**, compare engines dialog with a flagged engine |
| Likeness Loupe | side by side, flip to your photo, synchronized zoom, details panel, engine comparison grid |
| Finished | grid by gallery with filters, panel with download / copy link / published state |
| Settings | engines, API keys, likeness instruction, spending, storage & backup, trash, security |

## Pass 1: what was wrong, and the fix

| Problem seen | Fix |
| --- | --- |
| Mixed landscape and portrait results made ragged gallery and finished rows with large holes. | Every tile now shares one 4:5 frame; images sit inside it uncropped (`contain`) on the panel tone, so rows align. |
| Phone header overflowed; the settings button was cut off. | "approved" hides on phones (the count stays), tighter header gaps. |
| Loupe top bar on phones wrapped "1 of 5 to review" onto three lines. | Position text hides on phones; arrows remain. |
| Comparison grid used a quarter of the stage height, leaving a dark void. | Tiles fill the stage height; on phones they become a two-column grid of 4:5 tiles. |
| Status lines ("Pending review · v3 · Stub engine") truncated mid-word on phones. | Tile status lines wrap instead of clipping. |
| Shot editor's Type and Mode toggles wrapped vertically into stacked buttons. | Each toggle keeps one line and the pair wraps as whole controls. |
| Finished date filters split ("From" on one line, "To" on the next). | One date-range group that wraps as a unit. |

## Pass 2

| Problem seen | Fix |
| --- | --- |
| In two-column settings rows, a select stretched taller than its neighbour input. | Fields align to the top instead of stretching. |
| Prompt adapter box was tall for one line of text. | Compact textarea for short settings. |
| The large photo preview pushed the Active toggle and its limit message below the fold. | Side-panel previews are capped at about 55% of the viewport height. |
| Empty library showed upload buttons twice on phones (header and empty state). | Header buttons appear once photos exist. |
| Library filter wrapped to two rows on phones. | Filters stay on one row and scroll sideways. |

## Found by the browser tests at the same time

- **Loupe key race.** A key pressed in the instant after the loupe moved to a new image could still reach the
  previous image's handler, so a very fast **A** could approve the wrong image. Keys now go through a handler
  swapped in before paint, and a decision only applies to the image whose address is showing. The keyboard
  test was run 32 times in a row without a failure.
- **Blank loupe.** Two components shared a cache key with different data shapes; one shared hook now owns it.

## Quality floor check

- Focus is visible on every control (2 px accent outline); the loupe, dialogs and panels are fully usable
  from the keyboard (acceptance test 16a).
- Status colours always come with a text label.
- Image boxes reserve their aspect ratio before loading, so nothing shifts.
- Motion is limited to 120–200 ms on actions and turns off with reduced motion (screenshots are taken
  with reduced motion on).
