# Conference planning mock-ups: builder brief

## What this is
The NowTRANSFORMED back office (a youth-leadership nonprofit's web app) is getting a "plan a conference" feature, mainly for conferences and also usable for meetings. Several people each own a different part of one event and collaborate on it. It is built on what already exists: My tasks (assignee, due date, priority, To do / Doing / Done, "Waiting on someone", comments), project milestones, Messages channels, Files and Events (RSVP sign-ups).

Product decisions, already made:
1. The plan is attached to an event. An admin opens an event and clicks "Plan this event", picks a template (Conference / Meeting / Blank), and gets a plan with teams and tasks.
2. Teams (workstreams), each with exactly ONE lead and members: Program & speakers, Venue & logistics, Sponsors & fundraising, Registration, Marketing & invitations, Volunteers & safeguarding, Budget. Every task has one owner.
3. Countdown timeline: tasks are set relative to the event date ("12 weeks before") and their dates follow if the event moves. Milestones mark key dates.
4. One overview page for the event lead (already built: `project/Main.dc.html`, the visual reference for everything).
5. The plan gets its own team channel and Files folder.
6. Speakers, sponsors and vendors are contacts linked to the event (not accounts), each owned by a team member.
7. Run of show for the day, check-in from the RSVPs, a debrief afterwards, and "Save as template".
8. Safeguarding: under-18 members see only their own tasks and the team channel; no one's contact details are shown to them; they never appear as owner of a vendor, sponsor or speaker contact; an adult is always named as their supervisor on the day.
9. A weekly check-in: leads set their team's status (On track / At risk / Behind) before it; decisions get logged.

Sample event used everywhere (label sample data where natural; keep these facts consistent):
- **Leadership Summit 2027**, Conference, **Sat 24 Apr 2027**, Las Vegas, 150 places, event lead **Shirley Smith**. Today is **Wed 9 Dec 2026**, which is **136 days to go**.
- Theme "Lead where you live". Under-18 places are free; adults pay $25.
- Teams, leads, done/total tasks and status:
  - Program & speakers: Lina Lopez, 9/18, On track
  - Venue & logistics: Julio Brombly, 6/20, Behind (venue contract was due 5 Dec)
  - Sponsors & fundraising: Shirley Smith, 7/14, At risk
  - Registration: Ben Carson, 5/12, On track
  - Marketing & invitations: Justin Nguyen, 6/16, On track
  - Volunteers & safeguarding: Chris Moore, 3/15, On track
  - Budget: Lina Lopez, 2/17, At risk
  - Totals: 38 of 112 done, 4 overdue, 3 waiting on someone, 41 of 150 registered.
- Milestones:
  - 5 Dec Venue contract signed (overdue)
  - 15 Dec Save-the-date sent
  - 18 Dec Budget approved
  - 20 Dec Sponsor packages sent
  - 10 Jan Volunteer roles posted
  - 15 Jan Speakers confirmed
  - 31 Jan Early-bird closes
  - 1 Mar Agenda published
  - 1 Apr Run of show final
  - 17 Apr Volunteer briefing
  - 24 Apr Event day
  - 8 May Debrief
- Under-18 ambassadors in the sample: use first names only, **Mia** and **Tendai**. Never use real people's names for minors.
- Other adults you may use: Daniella Munene (Nairobi), Sheila Sherman, Pervis Taylor, Joseph Muchamaya. Speakers, sponsors and vendors: invented organisation names, clearly generic (e.g. "Desert Sky Conference Center", "Valley Credit Union").

## The look (match Main.dc.html exactly; open and copy its structure)
- **Font and colours:**
  - Inter, with headings in the same font.
  - Page bg #F9FAFB, cards #FFFFFF with 1px #E5E7EB border and 12px radius.
  - Text #111827; secondary #6B7280 or #4B5563.
  - Primary #0369A1, hover #075985, tint #F0F9FF, dark #0C4A6E.
- **Status:**
  - On track: #15803D on #F0FDF4, "●"
  - At risk: #B45309 on #FFFBEB, "◆"
  - Behind/overdue: #B91C1C on #FEF2F2, "▲"
  - Done: #4B5563 on #F3F4F6
  - Always show a word plus a shape, never colour alone.
- **Controls:**
  - Buttons are 44px tall with 8px radius. Primary is filled #0369A1; secondary is white with a #D1D5DB border.
  - Tab bar under the title: Overview, Teams & tasks, Timeline, People, Run of show, Budget, Debrief.
  - Copy the same sidebar and header from Main.dc.html, changing only which tab is current.
- **Tables:** plain `<table class="t">`, following the table rules below. Put wide tables in an `overflow-x:auto` box.
- **Words:**
  - Plain, short, friendly. Use sentence case, and the app's own words: "My tasks", "Waiting on someone", "Team channel", "Files".
  - Never use "workstream" in the UI; say "team".
- **No AI tropes:** no gradients, no emoji, no left-border accent cards. Icons are inline stroke SVG with aria-hidden="true", or none.

## Format rules (the canvas format, all MUST)
Read `C:/Users/Admin/AppData/Local/Temp/claude/s/808503690181/scratchpad/conf/FORMAT.md` first, and copy `project/Main.dc.html` as your skeleton.
- **Head and structure:**
  - Keep the head line `<script src="./support.js"></script>` exactly.
  - Content goes inside `<x-dc>`, with `<helmet>` for the font link and the page-basics style.
  - End with the `<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":W,"height":H}}'>` block holding `class Component extends DCLogic { renderVals(){ return {...}; } }`.
- **Markup:**
  - Close every element and quote every attribute.
  - `{{hole}}` is a dotted lookup only, never an expression.
  - No innerHTML or script-built UI. Use `<sc-if value="{{x}}" hint-placeholder-val="{{ true }}">` and `<sc-for list="{{xs}}" as="x" hint-placeholder-count="3">` only if you need interactivity.
  - Prefer static literal markup; it's a mock-up.
- **Pages (1440 wide):**
  - Use a fluid root: the sidebar plus content in a `flex-wrap:wrap` row, with content `flex:999 1 560px;min-width:0`.
  - No fixed px width on the root. Toolbars wrap.
- **Phone screens:** fixed root 390×844, no fake status bar.
- **Tables:**
  - At most one thead row, then tbody.
  - `th scope="col"`, with a `%` width on each first-row cell. `th scope="row"` for a cell that names its row.
  - No colspan or rowspan. Every row and cell written out, with no sc-for around rows.
  - Lines on cells, not rows. Never set display on table parts.
- **Accessibility:**
  - Use real `<button>`, `<a href>`, and `<input>` with a `<label>`.
  - aria-label on icon-only buttons.
  - Text contrast at least 4.5:1: use #6B7280 or darker on white, never #9CA3AF for text.
  - Touch targets at least 44px.
- **Links between screens:** `<a href="Timeline.dc.html">` (relative). The tab bar links to the other screens' files: Workstream.dc.html, Timeline.dc.html, People.dc.html, RunOfShow.dc.html, Budget.dc.html, Debrief.dc.html, plus Main.dc.html for Overview.
- **Size and copy:**
  - Keep each file lean, about 12–18k characters.
  - No lorem ipsum, and no invented statistics about the real organisation. The sample event's numbers above are the only figures.

## Research
Industry best practice (sourced) is in `C:/Users/Admin/AppData/Local/Temp/claude/s/808503690181/scratchpad/conf/research.md` when it exists. Read it first if it's there, and use its "Recommended for our mock-up" list where it fits your screens.

## Deliverable
Write each artboard to `C:/Users/Admin/AppData/Local/Temp/claude/s/808503690181/scratchpad/conf/root/project/<Name>.dc.html`. Don't publish anything, and don't touch other builders' files or canvas.json. When done, reply with:
- each file and its intended frame w×h. For a page, h is its estimated height at 1440 wide, adding up every block.
- 3 lines on what each screen shows and why.
