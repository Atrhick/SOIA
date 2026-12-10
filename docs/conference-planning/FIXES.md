# Fix pass: canonical facts and decisions (these override BRIEF.md where they differ)

Read both QA reports in full first:
- C:/Users/Admin/AppData/Local/Temp/claude/s/808503690181/scratchpad/conf/qa-technical.md
- C:/Users/Admin/AppData/Local/Temp/claude/s/808503690181/scratchpad/conf/qa-content.md

Fix EVERY finding in your files (BLOCKER, MAJOR and MINOR) unless a decision below says otherwise. Where the QA report gives replacement text, use it unless it conflicts with a decision below.

## Shared shell (every desktop page)
- **Sidebar and tab-bar links:** add `min-height:44px;display:flex;align-items:center;box-sizing:border-box`.
- **Sidebar `<nav>` style:** add `max-width:256px` → keep it, but add `flex:1 1 240px` already there; at phone width it must fill the row. Change `max-width:256px` to `max-width:none` and set `flex:0 1 256px`, so the content (flex 999) still sits beside it at 1440 and the menu stacks full-width on a phone. If that is not reliable, use `flex:1 1 256px;max-width:none` together with content `flex:999 1 560px`. At 1440 the sidebar must still be about 256px wide; verify by rendering.
- **Header pills, on every page that has the header:** "Conference", "Sat 24 Apr 2027 · Las Vegas", "Event lead: Shirley Smith", "Safeguarding lead: Chris Moore".
- **Tab bar:** add a new tab "Check-in" after "Overview", linking to `CheckIn.dc.html`. The order is Overview, Check-in, Teams & tasks, Timeline, People, Run of show, Budget, Debrief.
- **`.t tbody th` rule:** every file with a table needs it in `<helmet><style>`: `.t tbody th{text-align:left;font-weight:600;font-size:14px;color:#111827;text-transform:none;letter-spacing:0;background:#FFFFFF;padding:14px 16px;border-bottom:1px solid #F3F4F6}` plus `.t tbody tr:last-child th{border-bottom:0}`.
- **Sample label:** a small "Sample data" label (12px, #4B5563, on #F3F4F6, pill) near the H1 of every screen that doesn't have one.
- **Spelling:** American, e.g. "organization".

## Status (the same definition everywhere)
- **Rule:** "Leads set their team's status at the weekly check-in. The app suggests one: ● On track = nothing overdue · ◆ At risk = a task is overdue · ▲ Behind = a milestone is overdue." Replace the "worst open task" legend with this, written short: "● On track · ◆ At risk: a task is overdue · ▲ Behind: a milestone is overdue".
- **The 4 overdue tasks:**
  - Venue & logistics: "Sign the venue contract" (due Sat 5 Dec, a milestone) and "Book the AV supplier" (due Mon 7 Dec). Venue is ▲ Behind.
  - Sponsors & fundraising: "Send the sponsor thank-you pack design to print" (due Mon 7 Dec). Sponsors is ◆ At risk.
  - Budget: "Get the insurance quote" (due Fri 4 Dec). Budget is ◆ At risk.
  - Every other team is ● On track.
- **The 3 "Waiting on someone":**
  1. "Sign the venue contract", Julio waiting on the venue (Desert Sky Conference Center) for 6 days.
  2. "Approve the sponsor package prices", Shirley waiting on Lina for 9 days (the longest).
  3. "Share the floor plan", Lina waiting on Julio for 2 days (a handoff).
  - No other task anywhere is "Waiting on someone", including Mia's phone.
- **Main's "See all" link:** the needs-attention list covers 4 overdue + 3 waiting, with one overlap (the venue contract), which is 6. The link says "See all 6".

## Dates and times
- **Weekly check-in:** Tuesdays at 6 pm, on Zoom. Main's decision "Theme: Lead where you live" is dated Tue 1 Dec (not 2 Dec).
- **Time format:**
  - Run of show and both phone screens: 24-hour ("08:00").
  - Everywhere else: "6 pm" style.
  - Mia's phone uses 24-hour.
- **Milestones: exactly these 14, on every screen that lists milestones**
  1. Venue contract signed, Sat 5 Dec (overdue)
  2. Save-the-date sent, Tue 15 Dec
  3. Budget approved, Fri 18 Dec
  4. Sponsor packages sent, Sun 20 Dec
  5. Volunteer roles posted, Sun 10 Jan
  6. Speakers confirmed, Fri 15 Jan
  7. Early-bird closes, Sun 31 Jan
  8. Agenda published, Mon 1 Mar
  9. Run of show final draft, Thu 1 Apr
  10. Volunteer briefing, Sat 17 Apr
  11. Run of show locked, Thu 22 Apr
  12. Final team briefing, Fri 23 Apr
  13. Event day, Sat 24 Apr
  14. Debrief, Mon 26 Apr
  - "Fees set" and "Theme chosen" are decisions, not milestones; show them only in the Decisions log.
- **Tasks per phase (Timeline and PlanSetup must match):** 46 / 34 / 14 / 8 / 4 / 3 / 3 = 112, with 38 done, all in the first phase.
- **PlanSetup:** shows the set-up as it looked when the plan was created on **Wed 18 Nov 2026**, which is 157 days before the event. Add a banner, "Example: the set-up as it looked on 18 Nov 2026". The summary lists the same 14 milestones, or "14 milestones" with the full list.

## People and roles
- **Under-18 ambassadors:**
  - Mia is on Marketing & invitations; Tendai is on Volunteers & safeguarding.
  - Label both "Ambassador · Under 18" everywhere. Don't call them a volunteer or a member in their role cell.
  - Supervisors on the day: Mia → Chris Moore, Tendai → Ben Carson.
  - Parent consent: Mia ✓ on file; Tendai ▲ missing (Chris follows up by 18 Dec).
- **Mia on the day:**
  - 08:00 volunteer briefing (Room 2), then she helps at the Youth showcase with Chris Moore.
  - She is NOT at the registration desk. Tendai is at registration with Ben.
- **Venue & logistics team:** Julio Brombly (lead), Sheila Sherman, Joseph Muchamaya. People must list them too.
- **Daniella Munene** joins online from Nairobi. In the run of show, she leads a breakout by video in Room 3, with Joseph Muchamaya hosting the room.
- **Event-day phone (PhoneDay)** belongs to **Ben Carson, the Registration lead**, who owns check-in, not Julio. Rewrite it: Now/Next, his jobs (desk set-up 07:00, check-in 07:30–09:30, walk-ups, hand-over), the check-in tool, and "Report an issue".
- **Under-18 guests at check-in:**
  - The sample guest stays an invented first name only ("Jordan"), marked "Under 18 · Parent consent on file ✓".
  - Add to the run-of-show check-in card and to the People safeguarding banner: "29 under-18 guests registered · parent consent: 24 ✓ · 5 missing ▲ · adults on duty: 12 (at least 1 for every 10 under-18s)".

## Money (canonical; Budget.dc.html is the source)
Budget: planned costs $30,000 (incl. 10% contingency), expected income $23,500, balance −$6,500 at 9 Dec.
- **Debrief:** after the event, final actual costs $28,600 and actual income $29,020 (sponsors $24,500 incl. one new sponsor, tickets $4,520), result +$420.
- The Debrief budget table ties to Budget's lines. Use the QA report's replacement figures if they match these totals; otherwise adjust lines so they add up exactly.
- Debrief's budget table goes inside an `overflow-x:auto` box.

## Suppliers
- **Caterer:** Sagebrush Catering, confirmed, deposit paid; final numbers due Fri 9 Apr. Workstream task "Confirm menus and dietary needs" is To do, not "getting quotes". The run of show says "Sagebrush Catering".
- **AV:** Bright Stage AV, "Book the AV supplier" due Mon 7 Dec, overdue, blocked by the venue contract. People's next step: "Book AV ▲ was due 7 Dec".

## Run of show
- **State:** shown as the current draft: "Version 3 · draft · locks Thu 22 Apr · after that, changes go through Shirley Smith". A "Not assigned" row is allowed in a draft.
- **Jargon → plain words:**
  - "show caller" → "runs the day (show caller)", first use only
  - "crew call" → "Team arrives"
  - "load in" → "Set-up"
  - "pack-down" → "Pack up"
  - "Contingencies" → "If something goes wrong"
- **Breakouts:** one breakout round, 3 rooms. Debrief's "Two breakout rounds" decision becomes "Three breakout rooms in one round".
- **Debrief timeline row:** the run of show reads "▲ Late: locked Thu 22 Apr, final draft was due 1 Apr", or similar wording consistent with Debrief's statuses.

## Mia's phone (PhoneMember): safeguarding BLOCKER
- **Bottom bar:** "My tasks" and "Team channel" only (2 items, each at least 44px).
- **Copy:** "Your team talks in the team channel. Adults don't message you one-to-one." Remove "Messages to you are seen by…".
- **Tasks:**
  - "Design the Instagram save-the-date": Doing, due Tue 15 Dec. Justin reviews it in the team channel; this is not "Waiting on someone".
  - "Invite 5 friends from your school": To do, due Sun 31 Jan.
  - "Help at the youth showcase on the day": Sat 24 Apr, briefing at 08:00 in Room 2, with Chris Moore.

## Layout and canvas heights
After your fixes, measure each page's height at 1440 (headless Chrome, as the QA did) and set its data-props `$preview` height to the measured height rounded UP to the next 20. Report each new height. Pages at 390 wide must not scroll sideways: grids use `minmax(min(100%,Npx),1fr)`.
- Tickets: Debrief splits non-sponsor income into adult tickets $1,800 (72 x $25) + donations at sign-up $2,720 = $4,520 (accepted in QA round 2).
