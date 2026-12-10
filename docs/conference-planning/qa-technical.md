# Technical and visual QA: conference planning mock-ups (10 screens)

I reviewed these files and changed none of them. Method:
- **Format check:** `qa-tools/static_check.py` uses html.parser to check tag balance, tables per cell, data-props JSON and links.
- **Rendering:** `qa-tools/render.mjs` and `analyze.js` drive headless Chrome 158 over CDP. I moved the helmet's link and style into the head before rendering, and the Inter font loaded. The script measures document size, overflow, clipping, text overlap, touch targets and computed contrast.
- **Screenshots:** saved in `conf/qa-shots/`, with 390-wide slices in `conf/qa-shots/crops/`. I looked at every screenshot.

## Findings, most severe first

### 1. BLOCKER: Debrief.dc.html, lines 126 and 169: the page scrolls sideways at 390 wide and text is cut off
- **What's wrong:** Both grids use `grid-template-columns:repeat(auto-fit,minmax(440px,1fr))`. The 440px minimum is wider than the 326px content box.
- **Measured:** document width 472px against a 390px viewport, so 82px of page-level horizontal scroll.
- **Visible damage:**
  - In "2 · Timeline & logistics", the status pills are cut off ("▲ 11…", "◆ On time,…", "◆ Mi…").
  - In "3 · Budget", the Actual column is clipped ("ACTU", "$12,7", "+$42").
  - All four feedback cards in section 4 lose text at the right edge.
- **Evidence:** Debrief-mobile390.png, crops/M-Debrief-0.png (middle and right columns).
- **Fix:** On both lines, change to `grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr))`.

### 2. MAJOR: Main.dc.html, lines 15–18: row names in the Teams table look like column headers
- **What's wrong:** Main is the only file without a `.t tbody th` rule. So the `<th scope="row">` cells (lines 92–98) pick up the header style: 12px, uppercase, #4B5563 on #F9FAFB ("PROGRAM & SPEAKERS"). Every other screen shows row names in normal case, 14px, #111827 on white.
- **Evidence:** Main-desktop.png.
- **Fix:** Add these to the helmet style, the same rules the other screens use:
  `.t tbody th{text-transform:none;letter-spacing:0;font-size:14px;color:#111827;background:#FFFFFF;padding:14px 16px;border-bottom:1px solid #F3F4F6;vertical-align:middle}`
  `.t tbody tr:last-child th{border-bottom:0}`

### 3. MAJOR: the shared shell's sidebar and tab-bar links are under 44px (all 8 pages)
- **Where:**
  - Sidebar links: Main.dc.html lines 28, 29, 32, 33.
  - Tab bar links: Main.dc.html lines 59–65.
  - Both are copied byte-for-byte into Workstream, Timeline, People, RunOfShow, Budget and Debrief; PlanSetup has the sidebar only.
- **Measured:**
  - Sidebar links (Home, My tasks, Events, Calendars) are 216×33 at 1440 and 231×33 at 390.
  - Tab links are 39px tall at 1440 and 37px where they wrap at 390.
- **Fix:** Add `min-height:44px;display:flex;align-items:center;box-sizing:border-box` to each sidebar `<a>` and each tab `<a>` in Main, then re-copy the shell into the other files.

### 4. MAJOR: other controls under 44px
- **Main.dc.html line 123:** the "Log a decision" button is 116×36 (`height:36px`). Fix: `height:44px`.
- **Workstream.dc.html line 116:** the "Add from template" link is 132×41. Fix: add `display:inline-flex;align-items:center;min-height:44px;box-sizing:border-box` to its style.
- **Workstream.dc.html line 202:** the "Open" link on the file card is 44×41. Fix: the same as line 116, plus `min-width:44px;justify-content:center`.

### 5. MAJOR: RunOfShow.dc.html is 51px taller than its canvas frame
- **Measured:** document height 2191 at 1440, against canvas.json `h` 2140. The Contingencies card ends at about y=2143, so its bottom edge is cut off by the frame.
- **Fix:** Set `h` to 2200 in canvas.json and `"height":2200` in the data-props (line 169).

### 6. MAJOR: Debrief's budget figures don't match the Budget screen
- **Where:** Debrief.dc.html lines 145–147 and 150–151.
- **What's wrong:**
  - Debrief shows planned income $14,800 and planned costs $14,800.
  - Budget.dc.html plans $30,000 of costs and $23,500 of income (sponsors $22,500).
  - Debrief's "Sponsor income $2,000 under" can't be squared with either figure.
- **Fix:** Use the Budget screen's $30,000 plan, keeping the +$420 result and the listed differences:
  - Income: $30,000 planned, $28,500 actual.
  - Costs: $30,000 planned, $28,080 actual.
  - Balance: $0 planned, +$420 actual.
  - Add "Ticket income $500 over" to "Biggest differences" so the income figures add up.

### 7. MINOR: canvas heights at 1440 are slightly off on four other pages
These are covered by the table at the end:
- Timeline: 1887 measured against 1860. Only bottom padding is lost; the card ends at about 1838.
- Workstream: 1788 against 1780.
- PlanSetup: 1321 against 1320.
- Main: 1097 against 1240, which leaves 143px of empty background.

Fix: update both canvas.json `h` and each file's data-props `height`.

### 8. MINOR: the header is missing the "Safeguarding lead: Chris Moore" pill on four pages
- **Where:** Workstream.dc.html line 47, Timeline.dc.html line 42, RunOfShow.dc.html line 47, Debrief.dc.html line 47.
- **What's wrong:** Main, People and Budget have the pill. Apart from this (and Debrief's intentional "Held" badge), the header diff against Main is identical.
- **Fix:** After the "Event lead: Shirley Smith" span, add `<span style="padding:4px 10px;border-radius:999px;background:#F3F4F6;color:#374151">Safeguarding lead: Chris Moore</span>`.

### 9. MINOR: Debrief.dc.html, lines 138–151: the budget table is not in an `overflow-x:auto` box
- **What's wrong:** It is the only table in the set that sits straight inside a `<section style="…overflow:clip">`. This is why its Actual column was clipped rather than scrolled in finding 1.
- **Fix:** Wrap `<table class="t">…</table>` in `<div style="overflow-x:auto">…</div>`.

### 10. MINOR: some status is shown by colour alone
- **Budget.dc.html lines 95–97:** 8px dots, red (#B91C1C) for two items and amber (#B45309) for one. Nothing else says which kind each item is.
  - Fix: replace each dot with `<span aria-hidden="true" style="flex:none;color:#B91C1C">▲</span>` or `◆` in #B45309, or add the word ("Blocking" / "Waiting").
- **Main.dc.html lines 108–110:** the same dots. The text below says "overdue" or "waiting", so this is lower risk.
  - Fix: use the same ▲/◆ glyphs, which also matches the brief's "a word plus a shape" rule.
- **Budget.dc.html line 125 onwards:** the committed (#7DD3FC) and spent (#0369A1) bars differ only by colour. Committed against white is about 1.7:1. The exact amounts are in the Committed and Spent columns, so this is acceptable.
  - Optional: add `aria-hidden="true"` on the `.bt` bar wrappers.

### 11. MINOR: at 390 wide the stacked sidebar keeps its 256px width
- **What's wrong:** The sidebar stacks correctly on every page. But `max-width:256px` (Main.dc.html line 23, copied everywhere) leaves an empty gutter of about 134px beside it.
- **Evidence:** any `*-mobile390.png`.
- **Fix:** Change it to `max-width:max(256px, calc((800px - 100%) * 999))`. This stays 256px when the menu sits beside the content and goes full width once the row wraps.

### 12. MINOR: Timeline.dc.html line 154: the "By team" chart shows only about 86px of bars at 390
- **What's wrong:** The chart is correctly in an `overflow-x:auto` box with `min-width:900px`. But the 240px label column leaves only about 86px of bars on screen, with no sign that it scrolls.
- **Evidence:** crops/M-Timeline-0.png (right column).
- **Fix (optional):** Narrow the label column to `flex:0 0 180px` (in the header row and the 7 team rows), and add a line under the heading such as "Scroll sideways to see April".

### 13. MINOR: sample content that drifts from the brief or from other screens
- **Debrief date:**
  - The brief's milestone is "8 May Debrief", but every screen says Mon 26 Apr: PlanSetup line 160, Timeline line 143, Budget line 99, Debrief lines 69 and 75.
  - The screens agree with each other. Decide which date is right; if it's 8 May, change all five.
- **Debrief.dc.html line 133:**
  - "Run of show final: Due 1 Apr · locked 22 Apr" is tagged "● On time", which contradicts itself.
  - Fix: "Due 1 Apr · final 1 Apr, locked 22 Apr".
- **PhoneDay.dc.html line 51:**
  - It shows an under-18 guest called "Jordan". The brief limits minors in the sample to Mia and Tendai.
  - Fix: show an adult guest instead, or label the guest "Guest · under 18" without a name.
- **PhoneMember.dc.html lines 60 and 81:**
  - Mia is told "Help at registration… 7:30 am" and "registration desk, 7:30 am".
  - In RunOfShow, the registration row (08:30) lists Tendai with Ben, and Mia is at the 08:00 volunteer briefing and the 13:15 youth showcase.
  - The phone also uses 12-hour time where every other screen uses 24-hour.
  - Fix: "Sat 24 Apr · 08:00 · volunteer briefing, Room 2" in both places.
- **Registration count:**
  - PhoneDay ("29 of 41 checked in") and RunOfShow's check-in card ("41 of 150 registered", on a page labelled "as it will look after the lock") both use today's count of 41 for event day.
  - Debrief says 146 registered.
  - Optional: use a believable event-day figure such as "112 of 146".

## Checks that passed (all 10 files)
- **Head and structure:** every file has the exact head line `<script src="./support.js"></script>` and a `<title>`. The `<x-dc>` + `<helmet>` + root div + `<script type="text/x-dc" data-dc-script data-props='…'>` structure matches the template, with `class Component extends DCLogic` and `renderVals()`, and no `render()`, imports or keydown handlers.
- **Markup:**
  - Every element is closed and every attribute is quoted (html.parser stack is clean; regex finds no unquoted attributes).
  - There are no `{{…}}` holes, no innerHTML or appendChild, and no iframe, object or embed.
  - No `<button>` is inside an `<a>`, and every `<button>` has `type="button"`.
  - There are no gradients and no left-border accent cards. Timeline lines 230–232 use `border-left`, but only as dashed chart gridlines.
- **Emoji:** none. ✓ ✗ ✕ (U+2713, U+2717, U+2715) are text-presentation dingbats; they render as text glyphs and always sit next to a word.
- **data-props:** valid JSON in every file, and `$preview` width and height match canvas.json for all 10.
- **Tables:** 15 tables checked.
  - Each has class `t` and one thead row.
  - Every row has the same number of cells (Budget 7 and 5; Debrief 5 and 3; Main 5; People 6 and 6; PlanSetup 3; RunOfShow 8 and 3; Workstream 5, 5 and 5).
  - Every first-row cell has a % width, and each table's widths add up to 100%.
  - `scope="col"` and `scope="row"` are used correctly.
  - There is no colspan, rowspan or colgroup, no display on table parts, no sc-for or sc-if around rows, and no empty cells.
  - All tables except Debrief's budget table (finding 9) are in `overflow-x:auto` boxes and scroll inside them at 390.
- **Pages:**
  - Roots are fluid flex-wrap rows with `main` set to `flex:999 1 560px;min-width:0`.
  - vh is used only as `min-height:100vh`, and nothing is sticky.
  - At 1440 no page overflows sideways (document width 1440 everywhere).
  - At 390 every sidebar stacks and every page except Debrief is exactly 390 wide.
- **Phones:**
  - Roots are `390px × 844px`, `overflow:hidden`, `box-sizing:border-box`.
  - Measured content is 390×844 with 0 elements past the root and no clipped content. PhoneMember's "· 136 days to go" is a deliberate visually-hidden span.
  - There is no fake status bar, and each phone's bottom tab bar marks the right tab as current (PhoneDay: Today; PhoneMember: My tasks).
- **Contrast:** I computed 35 distinct text colour/background pairs from computed styles, blending in parent backgrounds. None is below 4.5:1. The five lowest:

  | Text | Background | Ratio |
  |---|---|---|
  | #6B7280 | #F9FAFB | 4.63 |
  | #15803D | #F0F9FF | 4.70 |
  | #15803D | #F0FDF4 | 4.79 |
  | #6B7280 | #FFFFFF | 4.83 |
  | #B45309 | #FFFBEB | 4.84 |

  The rest run from 5.02 to 17.74. No #9CA3AF text anywhere.
- **Labels:**
  - Every input, select and textarea has a label:
    - `for`/`id` pairs in Debrief, PhoneDay, RunOfShow, Timeline and Workstream;
    - wrapping labels in PlanSetup;
    - visually hidden "Lead for …" labels on the PlanSetup lead selects, with `aria-invalid` and `aria-describedby` on the Budget error.
  - There are no icon-only buttons without an aria-label, and every svg has `aria-hidden="true"`.
- **Links:**
  - Every `href="X.dc.html"` exists. That includes the tab bars, PlanSetup → Main, RunOfShow → PhoneDay, Timeline → RunOfShow and PhoneDay → RunOfShow.
  - Each page's tab bar has exactly one `aria-current="page"` tab (href `#`), on the tab that matches its screen, and links to all six other screens.
  - PlanSetup has no tab bar, which is correct because the plan doesn't exist yet.

## Document heights at 1440 and recommended canvas.json `h`

| File | canvas.json h | Measured at 1440 | Recommended h | Measured at 390 |
|---|---|---|---|---|
| PlanSetup.dc.html | 1320 | 1321 | 1340 | 3300 |
| Main.dc.html | 1240 | 1097 | 1120 | 2763 |
| Workstream.dc.html | 1780 | 1788 | 1800 | 4204 |
| Timeline.dc.html | 1860 | 1887 | 1900 | 4081 |
| People.dc.html | 2060 | 2056 | 2060 (keep) | 3140 |
| Budget.dc.html | 1840 | 1838 | 1860 | 3661 |
| RunOfShow.dc.html | 2140 | 2191 | 2200 | 3531 |
| Debrief.dc.html | 2400 | 2378 | 2400 (keep) | 5073, width 472 (finding 1) |
| PhoneDay.dc.html | 844 | 844 (fits) | 844 | n/a |
| PhoneMember.dc.html | 844 | 844 (fits) | 844 | n/a |

Change each file's data-props `"height"` together with canvas.json.

## Files
- Screenshots: `C:/Users/Admin/AppData/Local/Temp/claude/s/808503690181/scratchpad/conf/qa-shots/`
  - `<Name>-desktop.png`, `<Name>-mobile390.png`, `PhoneDay-phone.png`, `PhoneMember-phone.png`
  - slices and montages in `crops/`
- Raw measurements: `C:/Users/Admin/AppData/Local/Temp/claude/s/808503690181/scratchpad/qa-tools/results.json`
- Format checker output: `C:/Users/Admin/AppData/Local/Temp/claude/s/808503690181/scratchpad/qa-tools/static_out.txt`
- Scripts: `C:/Users/Admin/AppData/Local/Temp/claude/s/808503690181/scratchpad/qa-tools/static_check.py`, `render.mjs`, `analyze.js`
- Headless Chrome was closed after the run; no processes are left.
