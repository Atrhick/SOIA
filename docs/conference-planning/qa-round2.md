# QA round 2: conference planning mock-ups (11 screens)

Reviewed 2026-12-09. I changed none of the screens.

**How I checked:**
- **Format:** ran `qa-tools/static_check.py` on all 11 files.
- **Rendering:** used headless Chrome on its own port (9467) and its own profile, with the helmet moved into the head and the Inter font loaded.
  - Desktop pages at 1440 and 390 wide; both phones at 390×844.
  - Added a header, tab and sidebar geometry probe: `qa-tools-r2/extra.js`.
- **Screenshots:** in `conf/qa-shots-r2/`, with slices in `conf/qa-shots-r2/crops/`. I looked at every one.
- **Text checks by script:** weekdays and "N days" counts.
- **Browser:** Chrome was closed after the run, and no process is left.

**Result:** 1 BLOCKER, 2 MAJOR, 9 MINOR. All 51 round-1 content findings and all 13 technical findings are fixed or changed by decision. The new problems are:
- a safeguarding gap in how team channels are made up;
- the header wrapping onto two rows on 5 pages.

---

## Findings, most severe first

### 1. BLOCKER: the Marketing team channel is in effect a one-to-one adult–youth channel
- **Where:**
  - CheckIn.dc.html line 206: "Mia and Tendai (under 18) talk in their own team's channel, where their lead can always see every message."
  - PhoneMember.dc.html line 74: "Your team talks in the team channel. Adults don't message you one-to-one."
- **What's wrong:**
  - People.dc.html lines 106–107 put only Justin Nguyen (lead) and Mia on Marketing & invitations.
  - So Mia's "team channel" has one adult and one under-18. That is the one-to-one path the safeguarding rule forbids (research §7: no one-on-one contact, online included; two adults).
  - Tendai's team is fine: Chris Moore and Joseph Muchamaya are both on Volunteers & safeguarding.
- **Fix:** state that a second adult is always present, and show it.
  - **CheckIn line 206:** "Mia and Tendai (under 18) talk in their own team's channel. Chris Moore, the safeguarding lead, is added to every channel that has an under-18, so at least two adults are always in it."
  - **PhoneMember line 74:** "Your team talks in the team channel. At least two adults are always in it. Adults don't message you one-to-one."
  - **People.dc.html line 85 (safeguarding banner):** after "…contacted through the team channel only.", add "Every channel with an under-18 has at least two adults; Chris Moore is added automatically."

### 2. MAJOR: the header wraps onto two rows at 1440 on 5 of the 8 plan pages
- **Where:** Budget.dc.html lines 47 and 58; CheckIn.dc.html 42 and 53; Debrief.dc.html 42 and 53; People.dc.html 47 and 58; RunOfShow.dc.html 41 and 52.
- **What's wrong:**
  - These pages still use the old gaps:
    - `<div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start;justify-content:space-between">`
    - `<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center">`
  - The title block is 697px wide and the button group 416px, plus a 16px gap, which comes to 1129px against 1119px available. So the days-to-go box and buttons drop to a second row at the left (header height 172px instead of 85px). See crops/D-Budget-0.png, D-CheckIn-0.png, D-People-0.png, D-RunOfShow-0.png and D-Debrief-0.png.
  - Main, Timeline and Workstream use `gap:16px 12px` and `gap:8px` and stay on one row. That is 1113px of 1119px, only 6px spare.
- **Fix:** on those 10 lines, copy Main lines 41 and 52 exactly: `gap:16px 12px` on the outer row and `gap:8px` on the button group.
  - Then re-measure: each of the 5 pages gets about 87px shorter.
  - Their canvas `h` would then be more than 60px too tall, so reset `h` and `$preview` height. Expected values (round up after measuring): Budget about 2000, CheckIn about 2420, Debrief about 3240, People about 2240, RunOfShow about 2380.

### 3. MAJOR: the screens disagree about who is in the plan's team channel
- **Where:** PlanSetup.dc.html line 175: `"Leadership Summit 2027" in Messages, with everyone on the plan`.
- **What's wrong:**
  - CheckIn line 204/205 names it "#leadership-summit-2027 · Team channel · … adults only", with under-18s in their own team's channel.
  - "Everyone on the plan" includes Mia and Tendai, so it contradicts the adults-only rule. The channel names also differ.
- **Fix:** `"#leadership-summit-2027" in Messages, for the adults on the plan. Each team also gets its own channel; under-18s see only theirs.`

### 4. MINOR: CheckIn.dc.html line 205: "Team channel · 9 members · adults only"
- **What's wrong:** People lists 12 people, 2 of them under 18, so there are 10 adults.
- **Fix:** "Team channel · 10 members · adults only".

### 5. MINOR: CheckIn.dc.html line 102: "◆ Shirley has been waiting 9 days"
- **What's wrong:** ◆ is the "At risk" shape. Main line 120, Workstream and Debrief use ◷ for waiting.
- **Fix:** "◷ Shirley has been waiting 9 days".

### 6. MINOR: Ben's event-day phone doesn't say he supervises Tendai
- **Where:** PhoneDay.dc.html lines 56–61 ("My jobs today"). The line above "Report an issue" reads "Safeguarding lead: Chris Moore · via the Team channel".
- **What's wrong:** People and RunOfShow make Ben Carson Tendai's supervisor all day, including the 13:15 youth showcase ("Tendai (with Ben Carson)"). His phone lists 07:00, 07:30, 09:30 and 15:30 only.
- **Fix:** replace the safeguarding line with "You supervise Tendai all day, incl. the 13:15 youth showcase · Safeguarding lead: Chris Moore". That keeps the height the same, so the phone still fits 844.

### 7. MINOR: the "Share the floor plan" handoff reads in two directions
- **Where:**
  - Workstream.dc.html line 169: "Handoff: Julio → Lina Lopez".
  - CheckIn line 210: Lina "Handed 'Share the floor plan' to Julio".
  - CheckIn line 107: "You handed it to Julio 2 days ago".
- **What's wrong:** both say Julio owns it and Lina is waiting, but the arrow suggests Julio handed it to Lina.
- **Fix (Workstream):** "Handed over by Lina, 7 Dec · Lina is waiting on it".

### 8. MINOR: Workstream.dc.html line 187: the empty-state example clashes with Budget
- **Text:** "Hospitality owns speaker travel, the green room and thank-you gifts."
- **What's wrong:** Budget's "Speaker travel" line belongs to Program & speakers (Lina Lopez).
- **Fix:** "Hospitality owns the green room, speaker gifts and volunteer meals."

### 9. MINOR: PhoneMember.dc.html lines 60 and 80 call Mia's 08:00 session "volunteer briefing"
- **What's wrong:** RunOfShow renamed it "Morning volunteer briefing" (round-1 m26) so it isn't confused with the Sat 17 Apr "Volunteer briefing" milestone.
- **Fix:**
  - Line 60: "Morning briefing at 08:00 in Room 2, with Chris Moore."
  - Line 80: "Sat 24 Apr · 08:00 · morning volunteer briefing, Room 2".

### 10. MINOR: save-the-date: "approved" on one screen, "Doing" on another, on the same day
- **Where:**
  - CheckIn lines 137 and 220: "Save-the-date design approved" / "Task done: Save-the-date design approved, Justin · Wed 9 Dec, 11:02 am".
  - PhoneMember: "Design the Instagram save-the-date · Doing · Due Tue 15 Dec · Justin reviews it".
- **Fix:** on CheckIn, write "Save-the-date email design approved" in both places, so it reads as a different piece from Mia's Instagram version.

### 11. MINOR: header buttons render 46px tall next to a 44px "Add task" (all 8 plan pages)
- **Where:** for example Main.dc.html lines 54–55. The "Team channel" and "Files" `<a>` elements have `height:44px` plus a 1px border, without `box-sizing`.
- **Fix:** add `box-sizing:border-box` to both, on every page that has the header.

### 12. MINOR (accept and record): Debrief splits the "tickets" income
- **What's wrong:** FIXES says tickets $4,520. Debrief shows Adult tickets $1,800 (72 × $25) plus a new line, "Donations at sign-up $2,720". That is also $4,520, and $4,520 can't be made of whole $25 tickets.
- All totals tie:
  - costs $28,600;
  - income $29,020;
  - sponsors $24,500;
  - result +$420;
  - the lines over plan come to $2,200.
- **Fix:** none needed in the screen. Update FIXES.md to "tickets $1,800 + donations $2,720 = $4,520".

---

## Round-1 findings: status

**Technical report (qa-technical.md)**

| # | Finding | Status |
|---|---|---|
| 1 | Debrief scrolls sideways at 390 | FIXED: `minmax(min(100%,440px),1fr)` at lines 130, 179 and 239; page width is 390 |
| 2 | Main row headers styled like column headers | FIXED: `.t tbody th` rule at line 19 |
| 3 | Sidebar and tab links under 44px | FIXED: all tabs measure 44px; sidebar links have `min-height:44px` on all pages |
| 4 | Log a decision, Add from template, Open under 44px | FIXED |
| 5 | RunOfShow taller than its frame | FIXED: 2459 against 2460 |
| 6 | Debrief money doesn't match Budget | FIXED, using the FIXES figures |
| 7 | Canvas heights off | FIXED: all within 1–15px |
| 8 | Safeguarding pill missing on 4 pages | FIXED on all 8 |
| 9 | Debrief budget table not in a scroll box | FIXED: all 4 tables are in `overflow-x:auto` boxes |
| 10 | Status shown by colour alone | FIXED: ▲/◆/◷/○ plus words; Budget bars are `aria-hidden` |
| 11 | Stacked sidebar 256px wide at 390 | FIXED: 390px wide |
| 12 | Timeline chart at 390 | FIXED: 180px label column and a "scroll sideways" hint |
| 13 | Sample drift | Debrief 26 Apr: CHANGED BY DECISION. Run of show "▲ Late": CHANGED BY DECISION. Jordan: CHANGED BY DECISION (first name, consent shown). Mia's time and place: FIXED. Counts: FIXED (PhoneDay 64 of 146; RunOfShow is the December draft with 41) |

**Content report (qa-content.md)**

| # | Status |
|---|---|
| B1 Debrief money | FIXED (FIXES figures) |
| B2 Mia's Messages tab | FIXED: 2-item bar; the new copy is used. See new finding 1 for the channel make-up |
| M1 status rule | CHANGED BY DECISION: the FIXES rule, identical on Main, CheckIn, Workstream and Timeline |
| M2 4th waiting task | FIXED |
| M3 Mia's place on the day | FIXED |
| M4 consent and lock | FIXED: draft badge, "Lock now", consent split |
| M5 team membership | FIXED |
| M6 catering | FIXED. Final numbers Fri 9 Apr on People and Workstream: CHANGED BY DECISION |
| M7 AV due date | FIXED |
| M8 Daniella | CHANGED BY DECISION: leads Room 3 by video; Joseph hosts |
| M9 set-up story and phases | FIXED: 18 Nov banner; 46/34/14/8/4/3/3 |
| M10 fixed dates | FIXED |
| M11 empty states | FIXED: Workstream "No tasks yet" and CheckIn empty list |
| M12 channel and check-in screen | FIXED: new CheckIn.dc.html |
| M13 meetings | FIXED |
| M14 under-18 guests | FIXED: People and RunOfShow |
| M15 PhoneDay owner | FIXED: Ben Carson |
| m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11, m12, m13, m14, m15, m16, m17, m18, m19, m21, m23, m25, m26 (RunOfShow), m27, m28, m30, m31, m32, m33, m34 | FIXED |
| m20 run-of-show line | CHANGED BY DECISION (▲ Late) |
| m22 12-hour times | CHANGED BY DECISION (24-hour on RunOfShow and phones; "6 pm" style elsewhere, checked by script: no stray formats) |
| m24 PhoneDay count | FIXED (64 of 146) |
| m29 "Invite 5 friends" | CHANGED BY DECISION: kept, with "Share your invite link. Don't collect their details." |

---

## Format checker (all 11 files)

There are no real errors:
- Tags balance, tables are valid, data-props JSON is valid, and each `$preview` matches canvas.json.
- Every tab bar has 8 links with exactly one current.

The only flags are the known false positives:
- ✓ and ✕ text dingbats, each beside a word;
- Timeline lines 228–230: `border-left` used as dashed chart gridlines.

## Render checks

- **No sideways scroll:** every desktop page is exactly 390 wide at 390 and 1440 wide at 1440.
- **Phones:** both are 390×844 with 0 elements past the root.
  - PhoneMember's "· 136 days to go" is a deliberate visually-hidden span.
  - PhoneMember's bottom bar is My tasks and Team channel; PhoneDay's is Today, Run of show, Check-in and Team channel.
- **Shell:**
  - The sidebar is 257px at 1440 and full width (390) when stacked, on all 9 desktop pages.
  - Every plan page has the same 4 header pills plus "Sample data".
  - Tabs are in the order Overview, Check-in, Teams & tasks, Timeline, People, Run of show, Budget, Debrief, with the right tab current on each page.
  - PlanSetup has its own header and no tab bar, which is correct because the plan doesn't exist yet.
- **Targets:** every button, tab, sidebar link and button-style link is at least 44px. The only smaller targets are inline text links in tables and breadcrumbs, which are exempt.
- **Contrast:** 35 colour pairs, none below 4.5:1. The lowest is #6B7280 on #F9FAFB at 4.63.
- **Labels:** every input, select and textarea has a label, including CheckIn's `notes` and `msg` fields. Every svg is `aria-hidden`.

## Measured heights

| File | canvas h | 1440 measured | Spare | 390 measured |
|---|---|---|---|---|
| PlanSetup | 1520 | 1518 | 2 | 3839 |
| Main | 1100 | 1093 | 7 | 2985 |
| CheckIn | 2500 | 2488 | 12 | 5287 |
| Workstream | 2060 | 2045 | 15 | 4728 |
| Timeline | 2060 | 2053 | 7 | 4184 |
| People | 2320 | 2318 | 2 | 3478 |
| Budget | 2080 | 2072 | 8 | 3964 |
| RunOfShow | 2460 | 2459 | 1 | 3978 |
| Debrief | 3320 | 3313 | 7 | 7432 |
| PhoneDay | 844 | 844 (fits) | 0 | n/a |
| PhoneMember | 844 | 844 (fits) | 0 | n/a |

All of these pass today. After the header fix (finding 2), the 5 affected pages must be re-measured and their heights reset.

## Cross-screen consistency (re-checked after the fixes)

**People and teams:**
- **Team membership and owners:** Venue is Julio, Sheila and Joseph on Workstream and People (PlanSetup's lead dropdowns are only options).
  - Catering owner Sheila: Budget, People, Workstream ✓.
  - Hotel block Joseph: Workstream ✓.
  - Pervis on Program & speakers: People ✓; RunOfShow has him as host, room 2 host and moderator ✓.
  - Daniella leads Room 3 by video, with Joseph hosting ✓.
- **Mia and Tendai:**
  - Both are "Ambassador · Under 18" on People and RunOfShow.
  - Supervisors: Mia → Chris, Tendai → Ben.
  - Consent: Mia ✓, Tendai ▲, follow-up by 18 Dec.
  - On the day: Mia is at the 08:00 Room 2 briefing, then the 13:15 showcase with Chris (RunOfShow and PhoneMember). Tendai is at the desk with Ben from 08:30. ✓ (wording nit: finding 9)

**Tasks and status:**
- **4 overdue and 3 waiting:**
  - Main: "Venue 2 · Sponsors 1 · Budget 1"; 3 waiting, longest 9 days; "See all 6".
  - CheckIn: agenda and team table.
  - Workstream: venue contract (4 days late, waiting 6 days), AV (2 days late), floor plan (Lina waiting 2 days).
  - Budget: insurance quote due Fri 4 Dec.
  - All identical ✓.
- **Statuses per team:** Venue ▲ Behind; Sponsors and Budget ◆ At risk; the other four ● On track. The same on Main, CheckIn, Workstream, Timeline and Budget ✓.
- **Status rule:** identical wording on Main, CheckIn, Workstream and Timeline ✓.

**Dates:**
- **14 milestones:** the same names and dates on PlanSetup, Timeline (14 cards) and Main's next milestones and team column ✓.
- **Phases:** PlanSetup and Timeline both have 46/34/14/8/4/3/3 = 112 ✓.
- **Weekdays:** 142 weekday-plus-date strings checked by script against 2026/2027. All correct.
- **"N days" counts from Wed 9 Dec:** all correct.
  - 136, 6, 9, 11, 32, 37, 53, 82, 113 and 129 days ahead.
  - 4 and 2 days late; 6 days waiting since 3 Dec.
  - 157 days from 18 Nov.

**Money:**
- **Budget:** lines add up to $30,000 planned, $20,200 committed (67%) and $2,700 spent (9%).
  - Income $23,500, received $12,800, cash $10,100, balance −$6,500 ✓.
- **Debrief:** costs $28,600 and income $29,020 (sponsors $24,500) tie out (see finding 12 on the ticket split).
- **Sponsor names and amounts:** the same on Budget, People and Debrief: Valley $10,000, Red Rock $7,500, Desert Bloom $5,000, Summit $2,500 ask. Canyon Ridge is the new sponsor on Debrief ✓.

**Event-day counts:**
- PhoneDay "64 of 146 checked in" matches Debrief's 146 registered (72 adults + 74 under-18).
- The December screens (Main, Budget, RunOfShow draft) say 41 of 150, which is 12 adults + 29 under-18 ✓.

## Safeguarding

| Rule | Result |
|---|---|
| No contact details for or shown to under-18s | ✓ People: "Hidden from under-18s". RunOfShow: phone numbers on adults' printed copy only. PhoneMember shows only the lead's name. Jordan has no contact details |
| No one-to-one adult–youth messaging path | ✗ Mia's Marketing channel has one adult (finding 1). The plan channel's membership is contradictory (finding 3). Mia's bottom bar is fixed |
| First names only for minors | ✓ Mia, Tendai, Jordan |
| Adult supervisor named | ✓ People, RunOfShow, PhoneMember. Ben's own phone doesn't show it (finding 6) |
| No under-18 owns a contact | ✓ All 11 contact owners are adults |

## Research coverage (the 15 recommendations)

| # | Recommendation | Covered on |
|---|---|---|
| 1 | One lead and one owner | PlanSetup (one-lead error), Workstream task panel ("One owner per task…") |
| 2 | 7 teams with owns / doesn't own | PlanSetup (all 7), Workstream (Venue) |
| 3 | "N weeks before" grouped in checkpoints | Workstream, Timeline phases, PlanSetup phase list |
| 4 | One overview: bars, overdue and waiting counts, next milestones | Main |
| 5 | Colour + icon + word, defined | Legends on Main, CheckIn, Workstream, Timeline. Shown inline rather than as a tooltip |
| 6 | Never average red | Partial: the rule ties Behind to an overdue milestone, but "never averaged" is no longer stated anywhere. Optional: add "Statuses are never averaged" to Timeline's legend |
| 7 | Waiting on, with a notice when it clears | Workstream panel, Main card, CheckIn "Waiting on you" |
| 8 | Decision log in the channel; notes the same day | CheckIn (decision card in the channel, notes box, log), Main Decisions |
| 9 | Missing-info checklist | People |
| 10 | Run-of-show columns, contingencies with a decider, T-2 lock, per-role print | RunOfShow |
| 11 | Mobile check-in | PhoneDay (search, 48px buttons, offline queue, live count) |
| 12 | Debrief at T+2, Save as template | Debrief, Timeline, PlanSetup fixed dates |
| 13 | Safeguarding lead, consent, channels only | Header pill on all plan pages, People, RunOfShow, PhoneMember (finding 1 open) |
| 14 | Empty states | Workstream "No tasks yet", CheckIn "No one is waiting on you" |
| 15 | Essentials-only overview, detail one click away | Main (all 7 team names link to Teams & tasks) |
