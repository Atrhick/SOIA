# QA: content, UX and consistency of the 10 conference mock-ups

Reviewed 2026-12-09 against BRIEF.md (with the debrief on Mon 26 Apr, the lock on Thu 22 Apr and the final briefing on Fri 23 Apr) and research.md. No screen was edited.

**Result:** 2 BLOCKER, 15 MAJOR and 34 MINOR findings.

**What checks out:**
- Every weekday on every screen is correct for 2026/2027. I checked them with a script.
- Every "N days" and "N weeks before" count is right, including the 136 days to go.
- The Budget page's sums all add up.
- All 7 teams, their leads, done/total counts and statuses match on Main, PlanSetup, Workstream and Timeline.
- "Workstream" never appears in the UI. There's no lorem ipsum or placeholder text.
- Under-18s appear by first name only, and no under-18 owns a contact.

The problems are mostly sample facts that drift between screens, plus one safeguarding hole on Mia's phone.

---

## A. Consistency table (repeated facts)

| Fact | Where it appears | Agrees? |
|---|---|---|
| Event Sat 24 Apr 2027, Las Vegas, 150 places | all 10 | ✓ |
| Today Wed 9 Dec, 136 days to go | Main, Workstream, Timeline, People, Budget, RunOfShow, PhoneMember, PlanSetup | ✓ on the numbers. ✗ on the story: PlanSetup says the plan is created today, but other screens show 38 tasks done and comments from 20 Nov (finding M9) |
| Weekdays: Sat 5 Dec, Mon 7 Dec, Wed 9 Dec, Fri 11 Dec, Sat 12 Dec, Mon 14 Dec, Tue 15 Dec, Fri 18 Dec, Fri 22 Jan, Thu 22 Apr, Fri 23 Apr, Sat 24 Apr, Sun 25 Apr, Mon 26 Apr | all | ✓ all correct |
| Day counts: 37 / 11 / 53 / 6 / 32 / 9 / 82 / 113 / 129 days; 4 and 2 days late; "since 3 Dec (6 days)"; 1 h 10 min | Main, Timeline, Workstream, PhoneDay | ✓ |
| Weeks before: 20 = 5 Dec, 19 = 12 Dec, 18 = 19 Dec, 16 = 2 Jan, 12 = 30 Jan, 8 = 27 Feb, 4 = 27 Mar, 3 = 3 Apr | PlanSetup, Workstream | ✓, but "138 days before" mixes units (m10) |
| Run of show locks Thu 22 Apr | PlanSetup, Timeline, RunOfShow, Debrief | ✓ |
| Final team briefing Fri 23 Apr | Timeline, RunOfShow | ✓. ✗ missing from PlanSetup's fixed dates (M10) |
| Debrief Mon 26 Apr | PlanSetup, Timeline, Budget, Debrief | ✓ |
| Check-in Tue 15 Dec, status due Mon 14 Dec, Tuesdays 6 pm | Main, Workstream, Budget | ✓. ✗ "2 Dec … at the check-in" falls on a Wednesday (m1) |
| 7 teams, leads, done/total, status | PlanSetup, Main, Workstream, Timeline, People | ✓ |
| 38 of 112 done | Main, Timeline, PlanSetup (112) | ✓ |
| 4 overdue | Main, Timeline | ✓ |
| 3 waiting on someone | Main (3); Workstream shows 2 + Main's sponsor-prices task = 3 | ✗ PhoneMember adds a 4th (M2) |
| 41 of 150 registered | Main, Budget (12 adults + 29 under-18), RunOfShow | ✓. PhoneDay "29 of 41 checked in" is ambiguous (m24) |
| 12 milestones | PlanSetup, Main, Timeline, Debrief | ✗ Timeline shows 16 cards (m11) |
| Team membership | Workstream (Venue: Julio, Sheila, Pervis, Joseph) vs People | ✗ (M5) |
| Daniella Munene | People "Nairobi, joins online" vs RunOfShow room host | ✗ (M8) |
| Supervisors: Mia → Chris Moore, Tendai → Ben Carson | People, RunOfShow, PhoneMember | ✓. ✗ Mia's place and time on the day (M3) |
| Parent consent | People (Mia on file, Tendai missing) vs RunOfShow "on file for both" | ✗ (M4) |
| Safeguarding lead Chris Moore | Main, People, Budget, RunOfShow | ✓. PlanSetup doesn't name him (m14). Header chip missing on 4 screens (m21) |
| Money | Budget (all sums verified) vs Debrief | ✗ (B1) |
| Sponsor names | People, Budget, Debrief | ✓ names. ✗ two sponsors' stages (m6, m7) |
| Venue Desert Sky Conference Center | all | ✓. ✗ "Desert Sky catering" (M6) |
| Catering state and owner | Workstream vs People vs Budget vs RunOfShow | ✗ (M6) |
| AV supplier due date | Main and Workstream (7 Dec, overdue) vs People (16 Dec) | ✗ (M7) |
| Panel name | People "young founders" / RunOfShow "Leading in your neighborhood" / Debrief "local action panel" | ✗ (m16) |
| Breakout rounds | RunOfShow (one round) vs Debrief decision "two rounds" | ✗ (m17) |
| Status words | "Behind" on Main, Workstream and Timeline | ✓. ✗ Debrief "Waiting for Julio" (m19). Budget uses "On plan / Over plan" (fine for money) |
| Time format | Main, Debrief and PhoneMember use "6 pm" / "7:30 am"; RunOfShow and PhoneDay use "07:00" / "17:30" | ✗ (m22) |
| Name for Mia and Tendai | "Member" (People), "ambassador" (PhoneMember title, Debrief), "under-18 volunteer" (RunOfShow) | ✗ (m25) |

---

## B. Findings, most severe first

### BLOCKER

**B1. Debrief.dc.html: the budget doesn't match the Budget page, on a page with a "Share summary with funders" button.**
- Text now:
  - `<tr><th scope="row">Income</th><td>$14,800</td><td>$12,700</td></tr>`
  - `<tr><th scope="row">Costs</th><td>$14,800</td><td>$12,280</td></tr>`
- Problem:
  - Budget shows $30,000 planned costs and $23,500 expected income.
  - Debrief plans $14,800 for both.
  - A funder comparing the two would see two different events.
- Replacement:
  - Income row: `<td>$30,000</td><td>$28,000</td>`
  - Costs row: `<td>$30,000</td><td>$27,580</td>`
  - Keep Balance as `$0` / `+$420`.
  - Change "AV $1,100 under · catering $820 under (fewer meals)" to "AV $1,100 under · catering $820 under (fewer meals) · $500 of contingency unused".
- Check: 1,100 + 820 + 500 = 2,420 saved. 30,000 − 2,420 = 27,580. 28,000 − 27,580 = +420. "Sponsor income $2,000 under" still holds.

**B2. PhoneMember.dc.html: an under-18 gets a general Messages inbox, and the copy implies direct messages to her.**
- Text now:
  - The bottom nav is `Home` · `My tasks` · `Messages` · `More`.
  - The note says "Messages to you are seen by your team lead and a second adult. No personal numbers are shared."
- Problem:
  - The brief says under-18s see only their own tasks and the team channel.
  - Home, Messages and More open the wider app, and Messages is the path to one-to-one messages.
  - "Messages to you" tells Mia that private messages to her exist.
- Replacement:
  - Bottom nav with two items only: `My tasks` · `Team channel`.
  - Note: "Your messages go to the whole team channel, where your lead and other adults can see them. No one's phone number or email is shared."

### MAJOR

**M1. Main, Workstream and Timeline: the status rule contradicts the data and the manual status picker.**
- Text now:
  - Main: "● On track · ◆ At risk · ▲ Behind: a team's status is its worst open task"
  - Workstream and Timeline: "…: a team's status is its worst open task, never an average."
- Problem:
  - Main says 4 tasks are overdue, 2 of them outside Venue. Under this rule those other teams would be Behind, but only Venue is.
  - Workstream also has a "Set status for the check-in" picker, so status is set by hand, not worked out from tasks.
  - Research item 5 asks for a definition of each status. There isn't one.
- Replacement, the same on all three screens: "● On track: will meet its next milestone · ◆ At risk: might miss it without help · ▲ Behind: has missed it. Each lead sets it before the weekly check-in. An overdue milestone always shows Behind, and statuses are never averaged."

**M2. PhoneMember.dc.html: a 4th "waiting" task breaks the total of 3.**
- Text now: "Waiting on someone: Justin Nguyen" on "Invite 5 friends from your school".
- Problem: Main says 3 are waiting, and those 3 are the venue contract, the hotel block and the sponsor prices. Mia's task makes 4, and it doesn't say what she is waiting for.
- Replacement: remove the waiting block. Leave the task as "○ To do · Due Fri 22 Jan".

**M3. PhoneMember.dc.html: Mia's place on the day contradicts the run of show.**
- Text now:
  - Task "Help at registration on the day", with "Sat 24 Apr · 7:30 am".
  - Day card "Sat 24 Apr · registration desk, 7:30 am".
- Problem:
  - In RunOfShow, registration (08:30) is Ben Carson with Tendai.
  - Mia is at the volunteer briefing (08:00, Room 2) and the youth showcase (13:15) with Chris Moore, who is in Room 2 at 08:00, not at the desk.
  - Her supervisor would be in a different room.
- Replacement:
  - Task: "Help at the youth showcase", with "Sat 24 Apr · 1:15 pm".
  - Day card: "Sat 24 Apr · volunteer briefing, Room 2, 8:00 am".

**M4. RunOfShow.dc.html: says consent is complete and the run of show is locked, but both are false today.**
- Text now:
  - "Parent consent is on file for both."
  - "Version 3 · locked Thu 22 Apr · changes go through Shirley Smith"
  - "… · one person on point for every row." next to a row marked "Not assigned · ▲ Needs owner".
- Problem:
  - People shows Tendai's consent as "▲ Missing · Chris follows up by 18 Dec".
  - The header says 136 days to go, and check-in shows today's 41 registered. That makes this the December draft, not a locked April version.
  - A locked version can't have a row with no owner.
- Replacement:
  - "Parent consent: Mia's is on file. Tendai's is missing, and Chris follows up by 18 Dec."
  - Badge: "Draft version 3 · locks Thu 22 Apr · after that, changes go through Shirley Smith".
  - Subtitle: "7:00 am–5:30 pm · Desert Sky Conference Center · show caller: Shirley Smith. <span>Sample data. Every row needs one person on point before the lock.</span>"
  - Button "Unlock to edit" → "Lock now".

**M5. People.dc.html vs Workstream.dc.html: team membership doesn't match.**
- Text now:
  - Workstream lists the Venue & logistics team as Julio Brombly (lead), Sheila Sherman, Pervis Taylor and Joseph Muchamaya. Sheila and Joseph own Venue tasks there.
  - People shows Sheila under "Registration" only and Joseph under "Volunteers &amp; safeguarding" only.
- Replacement on People:
  - Sheila's team cell: `Registration<div class="m">and Venue &amp; logistics</div>`
  - Joseph's team cell: `Volunteers &amp; safeguarding<div class="m">and Venue &amp; logistics</div>`

**M6. Catering is in three different states across four screens.**
- Text now:
  - Workstream: "Get catering quotes for 150" · Sheila Sherman · "◐ Doing" · due 19 Dec.
  - People: "Sagebrush Catering Co. · ✓ Confirmed" with "Send final numbers · 9 Apr".
  - Budget: Catering $6,500 committed, $1,500 spent, "Deposit paid".
  - RunOfShow lunch support: "Desert Sky catering".
- Problem:
  - The caterer is already booked and paid a deposit, yet still getting quotes.
  - The run of show names the venue as caterer.
  - The final-numbers date is 9 Apr on People and 21 Apr on Workstream.
- Replacement:
  - Workstream task: "Agree the draft menu with Sagebrush Catering".
  - RunOfShow: "Sagebrush Catering Co."
  - People next-step date: "21 Apr", to match Workstream's "Final numbers and catering guarantee".

**M7. People.dc.html: the AV supplier is overdue elsewhere but not here.**
- Text now: Bright Stage AV, "Book once the venue signs", with the date "16 Dec".
- Problem: Main and Workstream show "Book the AV supplier" as due 7 Dec and 2 days overdue.
- Replacement: next-step date cell `<div style="font-size:13px;color:#B91C1C;font-weight:500">▲ Was due 7 Dec</div>`.

**M8. RunOfShow.dc.html: Daniella hosts a room in Las Vegas while People says she joins online from Nairobi.**
- Text now: "Room hosts: Sheila Sherman, Joseph Muchamaya, Daniella Munene"
- Replacement: "Room hosts: Sheila Sherman, Joseph Muchamaya, Pervis Taylor". Pervis is free from 10:15 to 11:30.

**M9. PlanSetup.dc.html: the set-up story and phase counts contradict Timeline.**
- Text now:
  - "◆ 4 tasks and 1 milestone fall before today (9 Dec). They start as overdue so nothing is hidden."
  - Phase grid: "20–12 weeks before · to 30 Jan 38 / 12–4 weeks before · to 27 Mar 39 / Last 4 weeks 20 / Event day 8 / After the event 7".
- Problem:
  - Every other screen dated 9 Dec shows 38 tasks done, a handoff on 20 Nov and decisions on 25 Nov and 2 Dec. The plan can't be created the same day.
  - Timeline splits the same 112 tasks as 46 / 34 / 14 / 8 / 4 / 3 / 3, with phases "4+ months … 3 months … 1 month … Final week … Day before … Event day … After".
  - Event day has 8 tasks here and 3 on Timeline. After has 7 here and 3 there.
- Replacement:
  - Add under the subtitle: "Sample: set-up as it looked on Mon 16 Nov 2026."
  - Amber note: "◆ The event is 23 weeks away, sooner than this template expects. Early tasks are bunched into the first few weeks, so check those dates first."
  - Phase grid rows:
    - "4+ months before · to 23 Dec" 46
    - "1–4 months before · 24 Dec – 23 Mar" 34
    - "Last month · 24 Mar – 16 Apr" 14
    - "Final week · 17–22 Apr" 8
    - "Day before · Fri 23 Apr" 4
    - "Event day" 3
    - "After the event" 3

**M10. PlanSetup.dc.html: the final team briefing is missing from the fixed dates.**
- Text now: "Two fixed dates" / "Run of show locks Thu 22 Apr (2 days before). Debrief on Mon 26 Apr (2 days after)."
- Replacement: "Three fixed dates" / "Run of show locks Thu 22 Apr (2 days before). Final team briefing Fri 23 Apr (the day before). Debrief Mon 26 Apr (2 days after)."

**M11. All team screens: there are no empty states (research item 14).**
- Problem:
  - No screen shows a team with no tasks yet.
  - PlanSetup's "Blank" template and "Add a team" lead nowhere.
  - Workstream only has a text link, "Add from template".
- Add, for example a Workstream state for a new team:
  - Heading: "No tasks yet"
  - Text: "Budget owns budget lines, approvals and invoices. Start with the tasks most conferences need, or add your own."
  - Buttons: "Use suggested tasks" (primary) and "Add first task" (secondary).

**M12. Collaboration: the team channel and the weekly check-in are never shown.**
- Problem:
  - Every screen has a "Team channel" button, and Main has "Weekly check-in · Tuesdays 6 pm".
  - No screen shows the channel, a check-in, or where meeting notes and decisions are posted (research item 8).
  - Collaboration is the heart of the owner's ask.
- Add one screen, "Team channel / check-in". It should show:
  - each lead's status and note for Tue 15 Dec;
  - decisions posted as cards ("Decision · who · date");
  - "Check-in notes posted the same evening";
  - and, for Lina, a "Waiting on you" list. She has two waits: the hotel block (2 days) and the sponsor prices (9 days).
- Interim copy fix on Main's check-in card: "Leads update their team's status by Monday night. Notes and decisions go to the Team channel the same evening. Next: Tue 15 Dec."

**M13. Meetings are visible only as one radio card.**
- Text now: PlanSetup "Meeting" / "1 team · about 10 tasks".
- Problem: the owner asked for "conferences or meetings". Nothing says what a meeting plan contains or drops.
- Replacement: "1 team · about 10 tasks · agenda, room, invitations and notes. Add a run of show or budget only if you need one."

**M14. Under-18 guests: consent and adult ratio aren't tracked anywhere.**
- Problem:
  - Budget shows 29 under-18s registered.
  - Consent is tracked only for the two ambassadors, plus one check-in row (Jordan).
  - No screen tracks ratios or collects guest consent (research section 7).
- Add to the safeguarding box on People: "Under-18 guests: 29 registered. Parent consent is collected at sign-up, and a guest without it can't be checked in. Plan at least 1 adult for every 10 under-18s."

**M15. PhoneDay.dc.html: check-in is the main action on the Venue lead's phone.**
- Text now: the avatar is "JB" (Julio Brombly), and the big primary button is "Check in a guest".
- Problem: Registration owns check-in (PlanSetup "Owns: sign-ups, badges, check-in"), and research says to limit check-in to permitted roles. Julio's job is lunch.
- Replacement:
  - Make it Ben Carson's phone: avatar "BC", aria-label "Ben Carson".
  - Next card: "Next · 15:30" → "Next · 3:30 pm", "Under-18 sign-out · Foyer", "On point: you", "5 h 10 min to go".
  - My jobs: "8:30 am Doors open and registration ✓ Done" and "3:30 pm On point: under-18 sign-out, foyer ■ Next".
  - Alternatively, keep Julio and drop the check-in block from his phone.

### MINOR

**m1. Main and Debrief: a check-in on a Wednesday.**
- Text now: "2 Dec · decided by Shirley at the check-in".
- Problem: 2 Dec 2026 is a Wednesday. Check-ins are Tuesdays.
- Replacement: "1 Dec · decided by Shirley at the check-in", on both screens.

**m2. Main: "See all 7 →".**
- Problem: 4 overdue + 3 waiting, but the venue contract is in both, so there are 6 items.
- Replacement: "See all 6 →".

**m3. Main: only one team name is a link.**
- Problem: "Program & speakers" is a link, but the other 6 team names are plain text, so team detail isn't one click away (research item 15).
- Fix: wrap each team name in `<a href="Workstream.dc.html" style="color:#111827;text-decoration:none">`.

**m4. Main ("Needs attention") and Budget (milestone to-do): urgency is shown by dot colour only.**
- Fix: replace the dots with "▲" for overdue and "◷" for waiting on Main. On Budget, use "▲" for the gap and the venue $500, and "◆" for Summit.

**m5. Budget: two sign-off dates.**
- Text now: "At risk until it is signed off on 18 Dec." vs "… at the Tue 15 Dec check-in."
- Replacement: "Sign-off: Lina Lopez (Budget lead) and Shirley Smith (event lead), by Fri 18 Dec. They'll review it first at the Tue 15 Dec check-in. Final accounts go to the debrief on Mon 26 Apr."

**m6. Budget vs People: Summit Outdoor Gear.**
- Text now: Budget says "Hear back from Summit Outdoor Gear" and "○ Asked". People says "○ Invited" and "Send the sponsor package · 20 Dec".
- Problem: the package hasn't been sent, so there's nothing to hear back on.
- Replacement:
  - Budget bullet: "Send Summit Outdoor Gear its sponsor package (due 20 Dec)".
  - Status: "○ Invited".
  - Note: "$2,500 to ask".

**m7. People: two sponsor and vendor stages don't fit the facts.**
- Desert Bloom Grocers is "✓ Confirmed" but has its invoice sent and is half paid. Replacement: "◐ Contract sent".
- Desert Sky is "◐ Contract sent" while Workstream is waiting for a revised quote. Replacement: "✓ Confirmed".

**m8. Budget: a venue cost counted as committed before any quote is agreed.**
- Text now: Venue hire is committed at $9,500, "+$500 · needs Lina's approval".
- Problem: "Committed" is defined as agreed quotes, but the revised quote isn't in yet.
- Replacement for the note: "+$500 in the first quote · revised quote due Fri 11 Dec · needs Lina's approval".

**m9. Debrief decisions log: the venue decision date.**
- Text now: "Venue: Desert Sky Conference Center · 16 Dec".
- Problem: Workstream shows the site visit and first quote on 20 Nov.
- Replacement: "20 Nov · decided by Shirley".

**m10. Workstream: "138 days before" mixes units with "N weeks before" everywhere else.**
- Replacement: "19 weeks 5 days before".

**m11. Timeline: 16 milestone cards against PlanSetup's 12.**
- Problem: "Fees set" (25 Nov) and "Theme chosen" (2 Dec) are decisions; Main logs them as decisions. Showing them as milestones also breaks PlanSetup's "1 milestone" before today.
- Fix: remove those two cards. Tag "Run of show locked" and "Final team briefing" as "Fixed date".

**m12. Timeline: phase labels.**
- "3 months" covers 24 Dec to 23 Mar. Replacement: "1–4 months before".
- "1 month". Replacement: "Last month".

**m13. Timeline vs RunOfShow: two owners for the run of show.**
- Text now: Timeline has "Run of show locked · Program". RunOfShow has "changes go through Shirley Smith".
- Replacement: "Run of show locked · Event lead · Thu 22 Apr".

**m14. PlanSetup: the safeguarding lead isn't named.**
- Text now: "Safeguarding lead: the Volunteers &amp; safeguarding lead."
- Replacement: "Safeguarding lead: Chris Moore, who leads Volunteers &amp; safeguarding."

**m15. PlanSetup vs Debrief: "plan" and "template" used for the same thing.**
- Text now: PlanSetup has "Copy a past plan" / "Reuse a saved plan. Its dates move to this event." Debrief has "Save as template".
- Replacement: "From a saved template" / "Start from a plan saved with Save as template. Its dates move to this event."

**m16. Three names for one panel.**
- Text now: People "Panel: young founders", RunOfShow "Panel: Leading in your neighborhood", Debrief "The local action panel".
- Replacement:
  - People: "Panel: Leading in your neighborhood".
  - Debrief: "The 'Leading in your neighborhood' panel was the session people mentioned most."

**m17. Debrief decisions contradict the run of show.**
- "Two breakout rounds, not three". RunOfShow has one round in 3 rooms. Replacement: "One breakout round in 3 rooms, not two rounds".
- "Ambassadors work in pairs, each with a named adult". RunOfShow has Mia and Tendai apart, with different adults. Replacement: "Each ambassador has a named adult supervisor all day".

**m18. Debrief feedback describes things that aren't in the run of show.**
- "Every speaker stayed for the youth Q&amp;A." Replacement: "Every speaker stayed for the youth showcase."
- "Youth co-hosts introducing each speaker." Pervis is the host. Replacement: "Ambassadors presenting in the youth showcase."
- "A separate under-18 desk, staffed by Chris's volunteers." Replacement: "Ambassadors helping at the desk, each with their adult supervisor."

**m19. Debrief: status wording off the app's words.**
- Text now: "◆ Waiting for Julio".
- Replacement: "◷ Waiting on Julio", using the same chip as Workstream's "Waiting on someone".

**m20. Debrief: a confusing milestone line.**
- Text now: "Run of show final · Due 1 Apr · locked 22 Apr · ● On time". It reads as 3 weeks late.
- Replacement: "Due 1 Apr · final 1 Apr, locked 22 Apr as planned".

**m21. Workstream, Timeline, RunOfShow and Debrief: header chip missing.**
- Problem: the "Safeguarding lead: Chris Moore" chip that Main, People and Budget have is missing. The brief says to copy Main's header.
- Fix: add `<span …>Safeguarding lead: Chris Moore</span>`.

**m22. RunOfShow and PhoneDay: 24-hour times in a US app.**
- Text now: "7:00–17:30", "07:00", "16:00", "Out by 17:30". The other screens use "6 pm" and "7:30 am".
- Replacement: use 12-hour times throughout, e.g. "7:00 am–5:30 pm", "4:00 pm", "Out by 5:30 pm".

**m23. RunOfShow: jargon a volunteer won't know.**
- "show caller" → "runs the schedule on the day"
- "Crew call and set-up" → "Team arrives and sets up"
- "Load in at dock B" → "Unload at dock B"
- "Contingencies" → "If something goes wrong"
- "Pack-down" → "Pack up"

**m24. PhoneDay: an ambiguous check-in count.**
- Text now: "29 of 41 checked in".
- Problem: 41 is December's registration count on an April screen. 29 is also the under-18 count on Budget.
- Replacement: "29 of 41 checked in · sample".

**m25. Different names for Mia and Tendai's role.**
- Text now: People role "Member", RunOfShow "Every under-18 volunteer", PhoneMember title "(ambassador, phone)".
- Replacement:
  - People role: "Ambassador" for Mia and Tendai.
  - RunOfShow: "Every under-18 ambassador has a named adult supervisor for the whole day."

**m26. RunOfShow: two different "volunteer briefings".**
- Problem: the 08:00 row clashes with the 17 Apr milestone of the same name.
- Replacement for the row: "Morning volunteer huddle".

**m27. PhoneDay: the offline chip reuses the "At risk" shape.**
- Text now: "◆ Offline: 3 check-ins will sync".
- Replacement: "Offline: 3 check-ins will sync when you're back online". Keep the wifi-off icon and drop the ◆.

**m28. PhoneDay: unclear issue button and no safeguarding contact.**
- Text now: "Report an issue", and no safeguarding contact on the event-day phone.
- Replacement:
  - Button: "Report an issue to Shirley".
  - Add a line above it: "Safeguarding lead: Chris Moore · message in Team channel".

**m29. PhoneMember: a task that pushes a minor to recruit peers.**
- Text now: "Invite 5 friends from your school".
- Problem: it reads as a quota and invites collecting contact details.
- Replacement: "Share the invite link with friends from school".

**m30. Main, Workstream, Timeline, People, PhoneDay and PhoneMember: no sample label.**
- Problem: the brief asks to label sample data where natural.
- Fix: add a pill "Sample data" beside "Conference". On the phones, add a small "Sample" line under the title.

**m31. People: UK spelling in a US app.**
- Text now: "Name / organisation".
- Replacement: "Name / organization".

**m32. PlanSetup: "Owns / Doesn't own" shown only for Venue (research item 2).**
- Fix: add a "Doesn't own" line to each team on PlanSetup:
  - Program & speakers: "Doesn't own: rooms or AV (Venue)"
  - Sponsors & fundraising: "Doesn't own: invoices (Budget)"
  - Registration: "Doesn't own: invitations (Marketing)"
  - Marketing & invitations: "Doesn't own: sign-ups (Registration)"
  - Volunteers & safeguarding: "Doesn't own: guest check-in (Registration)"
  - Budget: "Doesn't own: choosing suppliers (each team)"
  - Venue & logistics: match Workstream's "Owns: venue, AV, catering, signage and room set-up".

**m33. One owner per task (research item 1) is stated but never shown.**
- Problem: the one-lead check appears on PlanSetup, but nothing shows a task being blocked from getting two owners.
- Fix: add helper text under Owner in the Workstream task panel: "One owner per task. To share the work, add a second task or hand this one off."

**m34. Debrief: two primary "Save as template" buttons on one screen.**
- Fix: make the top one a secondary button labelled "Go to Save as template".

---

## C. Safeguarding check

| Rule | Result |
|---|---|
| No email or phone shown to or about under-18s | ✓ Pass. People: "Email and phone are kept on each contact's record. Hidden from under-18s". RunOfShow: "Phone numbers are on the adults' printed copy only" |
| Under-18s by first name only | ✓ Pass (Mia, Tendai, Jordan) |
| No under-18 owns a contact | ✓ Pass. All 11 contact owners are adults |
| Adult supervisor named | ✓ Pass (Mia → Chris Moore, Tendai → Ben Carson on People, RunOfShow and PhoneMember). ✗ Mia's place on the day conflicts (M3) |
| Consent shown | ✓ on People and PhoneDay. ✗ RunOfShow says both are on file (M4). ✗ Guest consent isn't tracked (M14) |
| No one-to-one adult-to-youth messaging path | ✗ PhoneMember Messages tab and "Messages to you…" note (B2) |

---

## D. Research coverage ("Recommended for our mock-up")

| # | Recommendation | Where shown | Status |
|---|---|---|---|
| 1 | One lead per team, one owner per task, block two owners | PlanSetup (one-lead check), Workstream ("one owner per task") | Partial: the two-owner block isn't shown (m33) |
| 2 | Seven teams with "owns / doesn't own" | PlanSetup ("Owns" only), Workstream (both, Venue only) | Partial (m32) |
| 3 | "N weeks before", grouped into checkpoints | Workstream, PlanSetup, Timeline phases | Covered, but the phase sets disagree (M9) |
| 4 | One overview: progress bar per team, overdue and waiting counts, next milestones | Main | Covered |
| 5 | Colour + icon + word, each defined in a tooltip | All screens use shape + word | Partial: no definitions (M1) |
| 6 | Never average red; status = worst item | Main, Workstream, Timeline legends | Stated but contradicted by the data (M1) |
| 7 | "Waiting on", with a notice when the blocker clears, shown on the overview | Workstream task panel, Main card, PhoneMember | Covered |
| 8 | Decision log in the plan channel; meeting notes posted the same day | Main "Decisions" + "Log a decision", Debrief log | Partial: not in the channel, no meeting notes (M12) |
| 9 | Contacts with a "missing info" checklist | People | Covered |
| 10 | Run-of-show columns, contingencies with a decider, lock at T-2 days, per-role print | RunOfShow | Covered |
| 11 | Mobile check-in: name search, big targets, offline queue, live count | PhoneDay | Covered (m27 for the icon) |
| 12 | Debrief template, scheduled T+1 to T+2, Save as template | Debrief, PlanSetup fixed dates, Timeline | Covered |
| 13 | Safeguarding lead named, consent per under-18, contact through channels only | Main and People chip, People consent column, PhoneMember | Covered with defects (B2, M4) |
| 14 | Empty states with "Add first task" / "Use suggested tasks" | none | **Missing** (M11) |
| 15 | Essentials-only overview, team detail one click away | Main → Workstream | Partial: 6 of 7 team names aren't links (m3) |

---

## E. Completeness against the owner's ask

> "manage events such as conferences or meetings, mainly conferences, being able to collaborate between individuals responsible for different aspects of the event."

**Shown well:**
- **Handoffs:** Workstream has a "Hand off" button, the comment "Shirley Smith handed this task to Julio Brombly" and the "Handoff: Julio → Lina Lopez" task.
- **Waiting on, with blocker notices:** Workstream, Main and PhoneMember.
- **Comments with @mention:** Workstream.
- **Decisions:** Main and Debrief.
- **Each lead setting status for the check-in:** Workstream.
- **Per-person view:** contact ownership on People, the under-18 view on PhoneMember, and each role's jobs on the day on PhoneDay.

**Missing or thin:**
1. **Team channel and check-in (M12).** The channel, the weekly check-in, meeting notes and decisions posted to the channel never appear. Only buttons point to them.
2. **"Waiting on you" view.** Lina has two people waiting on her (9 days and 2 days), but no screen shows a lead what others need from them. That is the core collaboration moment.
3. **Meetings (M13).** Only a radio card on PlanSetup. No screen shows what a meeting plan looks like.
4. **Empty and first-run states (M11).**
5. **Notifications.** "Julio is notified…" is claimed, but nothing shows where notices land.
6. **Under-18 guest safeguarding at scale (M14).**
