/**
 * The role text Pervis approved (2026-12-30), word for word from the two Role Settings docs:
 * "Role Settings text: Coach and Ambassador (18 to 24)" and "Role Settings text: Youth ambassador and Volunteer".
 * Only the sections Who it's for, Three questions, Orientation points and Terms. These are the built-in
 * defaults (DEFAULT_ROLE_CONFIGS, defaultTermsBody in core.ts): no row, or a saved field still in [placeholder]
 * text, uses them; anything an admin really typed is kept. Pure and browser-safe.
 *
 * Terms format (rendered by TermsText, src/components/get-involved/terms-text.tsx): "## " = numbered heading,
 * "- " = bullet, **bold**, anything else = a paragraph.
 * Coach keeps the three call questions in core.ts (COACH_CALL_QUESTIONS), so it has no questions here.
 */
import type { AssessmentQuestion } from './core'

export interface ApprovedRoleText {
  whoFor: string
  questions?: AssessmentQuestion[]
  orientationPoints: string[]
  terms: string
}

const choice = (text: string, choices: string[]): AssessmentQuestion => ({ text, type: 'CHOICE', choices })
const short = (text: string): AssessmentQuestion => ({ text, type: 'SHORT_TEXT', choices: [] })

const COACH_TERMS = `## 1. What this is
NowTRANSFORMED (“we”) runs a leadership and entrepreneurship program. Coaches guide a small group of ambassadors, ages 16 and up, through it. These terms don’t make you our employee. There’s no pay unless we’ve agreed to it separately in writing, and we can’t promise you customers or income.

## 2. Before your first group
- You finish three steps: Meet us, Coach Ready and Practice night.
- We call two references early on. The background check comes last, after your Practice night, and we’ll ask for your written permission on a separate form. If you think something might come up, tell us on your first call.
- You can’t coach a group until our team marks you Ready. We may decide the role isn’t the right fit. If so, you pay nothing.
- If anything changes later that could affect young people’s safety, such as an arrest or a criminal charge, tell our team right away.

## 3. The coach fee
- The fee is $99, paid once. If you have a discount, you pay the lower amount.
- You pay it after you’ve finished all three steps, your background check is clear and we’ve approved you. You pay before we give you your first ambassadors.
- Because you’re already approved when you pay, the fee isn’t refunded. If you’re not sure, wait before you pay.

## 4. What we ask of you
- Meet with your group every week for 12 weeks, for about an hour. Read the week’s lesson first.
- Lead one group at a time, and take a break between groups.
- If you can’t make a meeting, tell our team and your second adult as early as you can.
- Join one 20-minute coach call a month.
- Let our team visit two of your first group’s meetings.
- You never have to invite or recruit anyone to be a coach.

## 5. Keeping young people safe
These rules cover everyone in your group, including people who are 18 or over. For anyone under 18, they still apply after the group ends or you leave.
- **Two adults, always.** A second adult approved by our team is there the whole time, in person or online. An ambassador doesn’t count. If the second adult can’t come or has to leave, stop and move the meeting to another day.
- **Message only where others are included.** Use the group chat, or a chat in our app that includes a parent or another approved adult. No private texts and no personal social media.
- **No rides alone.** If someone’s ride is late, wait together where others can see you and call home.
- **The same treat for everyone, or no treat.** Never lend or borrow money.
- **No selling, with one exception.** You can tell your group about your own paid program if our team has approved it and it’s listed in our app. Give the price up front, never push, and make it clear that saying no changes nothing in the group. For anyone under 18, talk to their parent or guardian, who decides and pays. Don’t sell anything else to your group or their families. Don’t hire, invest in or go into business with anyone in your group. A family that already buys from you can carry on as normal.
- **Photos only with a yes.** For anyone under 18, a parent or guardian says yes too.
- **Never** any flirting, dating or sexual contact, messages or pictures. Never any alcohol, tobacco or drugs. Never ask anyone to keep a secret.

If someone under 18 in the program is already your family or friend, tell our team. We’ll agree with you and their parent or guardian what’s okay.

If someone is in danger right now, get help first, even if that means being alone with them for a short time. Bring in another adult as soon as you can, and tell our team the same day.

## 6. When you’re worried about someone
- If someone is in danger now, call 911, or your local emergency number outside the United States.
- If you think someone under 18 is being hurt or neglected, call your state’s child abuse line yourself that day. Outside the United States, call your local child protection service or the police. You don’t need proof or our permission, and the law may require you to report it.
- Then tell our team the same day, every time. That includes worries about another coach, your second adult or someone on our team.
- Our app isn’t watched day and night, so never wait for us in an emergency.
- Don’t investigate, and don’t promise to keep it secret.

## 7. Respect and privacy
- Treat everyone fairly. No bullying, threats, hate or sexual comments.
- Keep what you learn about people in the program private, unless someone’s safety is at risk.
- Use their details only for coaching. Don’t copy them into your own business lists.
- We use your details only to run the program and keep people safe. You can ask us to correct or delete them. We may have to keep some records if the law or someone’s safety requires it.

## 8. Ideas and materials
- Our lessons are for coaching in this program. Please don’t sell them or use them elsewhere without asking.
- Your business and anything you made yourself stay yours.
- The ideas and work of the people in your group belong to them.
- We’ll ask before we use your photo or story to promote the program.

## 9. Leaving
You can stop at any time. If you can, give us two weeks so we can find your group another coach. If you break these terms, we’ll usually talk first, but we can end your role. If anyone’s safety is at risk, we can pause or end it right away. After you leave, keep people’s information private.

## 10. Questions
Use Get help in the app, or ask the person who ran your call.`

const AMBASSADOR_TERMS = `## 1. What this is
NowTRANSFORMED (“we”) runs a leadership and entrepreneurship program. Being an ambassador is free. It isn’t a job, so there’s no pay. We can’t promise you a job, money or a successful business. Your coach may tell you about a paid program of their own that our team has approved. You’ll see the price first. You never have to join one, and saying no changes nothing here.

## 2. What we ask of you
- Come to your group meeting each week. If you can’t make it, tell your coach before it starts.
- Do the short lessons and tasks in your own words.
- Plan on about two hours a week. If life gets busy, tell your coach and we’ll adjust.

## 3. How we treat each other
- Be respectful, in person and online, even when you disagree.
- No bullying, threats, hate or sexual comments, messages or pictures.
- No alcohol, drugs or weapons at anything we run.
- Keep what others share in the group private. The exception is safety: if someone might get hurt, tell your coach or our team.
- Ask before you photograph, record or post about anyone. For anyone under 18, their parent or guardian has to say yes too.

## 4. Being around people under 18
Your group may include people who are 16 or 17. You’re one of the adults around them, so these rules apply to you. They still apply after the group ends or you leave.
- Don’t meet or call them alone, or give them rides.
- Don’t message them privately. Use the group chat.
- No flirting, dating or sexual contact, messages or pictures.
- Don’t give or sell them alcohol, tobacco or drugs.
- Don’t give them personal gifts or money, or borrow from them.
- Never ask them to keep a secret.

If someone under 18 in the program is already your family or friend, tell our team. We’ll agree with you and their parent or guardian what’s okay.

If someone is in danger right now, get help first. Bring in another adult as soon as you can, and tell our team the same day.

## 5. Your own safety
- Talk with your coach at meetings or in the group chat. If it’s something private, ask for another approved adult to join you.
- No coach or team member may meet or message you alone, give you rides alone or special gifts, or ask you to keep a secret. They may not flirt with you, date you or make sexual comments. They may not lend you money, ask you for money, hire you or go into business with you. They may not sell you anything except a program our team has approved in the app.
- If anyone does any of this, or someone hurts or pressures you, it isn’t your fault. Tell our team through Get help in the app. It goes to our team, not to your coach. If it’s about someone on our team, you can also tell the police or another person you trust.
- You never have to share anything private, in a meeting or in a lesson.
- If we think you or someone else may be in danger, we can’t keep it secret. We may have to tell emergency services or child protection.
- Our app isn’t watched day and night. In an emergency, call 911, or your local emergency number outside the United States.
- If you’re thinking about suicide or you’re in crisis, call or text 988 at any time in the United States or Canada. Anywhere else, call your local crisis line or emergency number.

## 6. Inviting people
You never have to invite anyone to stay in the program. If you do, invite people you already know, and be honest about what the program is.

## 7. Your ideas and your work
Your business idea and the work you create stay yours. We won’t publish your work, or use your name or photo to promote the program, unless you say yes in writing. We don’t give legal, tax or financial advice, so check with a professional before you sign or borrow anything for a business.

## 8. Your information
We use your details only to run the program and keep people safe. Your coach can see your progress and your answers. The team members who run the program can see your details. Everyone in a group chat can read what’s posted there. You can ask us to correct or delete your details. We may have to keep some records if the law or someone’s safety requires it. Keep your password to yourself.

## 9. Moving on or leaving
The ambassador role is for ages 18 to 24. If you turn 25 along the way, you can finish what you started. After that, you can move into peer mentoring, or train as a coach by completing our coach steps. You can stop at any time, for any reason, at no cost. If you break these terms, we’ll usually talk first, but we can end your place. If anyone’s safety is at risk, we can pause or end it right away.

## 10. Questions
Ask your coach in your group, or use Get help in the app.`

const YOUTH_TERMS = `Your parent or guardian reads these and says yes first. Then you read them and agree yourself.

## 1. What this is
NowTRANSFORMED is a leadership and entrepreneurship program. It’s free. Being a Youth ambassador isn’t a job, so there’s no pay. We can’t promise you a job, money or a successful business. Your coach may have a paid program of their own that our team has approved. They talk to your parent or guardian about it, not you. You never have to join one, and saying no changes nothing here.

## 2. What we ask of you
- Come to your group meeting each week. If you can’t make it, tell your coach before it starts.
- Do the short lessons and tasks in your own words.
- Plan on about two hours a week. School, family and your health come first. If it gets to be too much, tell your coach and we’ll adjust.

## 3. How we treat each other
- Be respectful, in person and online, even when you disagree.
- No bullying, threats, hate or sexual messages or pictures.
- No alcohol, drugs or weapons at anything we run.
- Keep what others share in the group private. The exception is safety: if someone might get hurt, tell an adult you trust.
- Ask before you photograph, record or post about anyone. For anyone under 18, their parent or guardian has to say yes too.

## 4. Keeping you safe
- Talk with your coach in your group or in our app. If you have a private chat with an adult in our app, your parent or guardian is added and can read it. Don’t message one-on-one with a coach or other adult from the program on another app.
- No adult here should meet you alone, give you rides, personal gifts or money, ask you for money, talk to you in a sexual way, ask for private pictures, or ask you to keep a secret from your parent or guardian. If an adult does any of this, or another young person hurts or pressures you, it isn’t your fault. Tell your parent, another adult you trust, or our team through Get help in the app. Get help goes to our team, not to your coach.
- Your group may include ambassadors who are 18 or over.
- If only you and one adult show up, online or in person, the meeting waits until your parent or guardian or another adult joins.
- You never have to share anything private, in a meeting or in a lesson.
- If we think you or someone else may be in danger, we can’t keep it secret. We’ll get help, and that may mean telling your parent or guardian, child protection services or the police.
- In the United States or Canada, you can also call or text the Childhelp hotline at 1-800-422-4453 at any time.
- Our app isn’t watched day and night. In an emergency, call 911, or your local emergency number outside the United States.

## 5. Inviting people
You never have to invite anyone to stay in the program. You can only have a public invite page if your parent or guardian turns it on. Only invite people you already know.

## 6. Your ideas and your work
Your business idea and the work you create stay yours. We won’t publish your work, or use your name or photo to promote the program, unless both you and your parent or guardian say yes in writing. Talk to your parent or guardian before you sign anything, borrow money or take payments for a business.

## 7. Your information
We use your details only to run the program and keep people safe. Your coach can see your progress and your answers. The team members who run the program can see your details. Everyone in a group chat can read what’s posted there. You or your parent or guardian can ask us to correct or delete your details. We may have to keep some records if the law or someone’s safety requires it. Keep your password to yourself.

## 8. Leaving
You can stop at any time, for any reason, at no cost. Your parent or guardian can also end your place. If someone breaks these terms, we’ll usually talk first. If anyone’s safety is at risk, we can pause or end a place right away.

## 9. Questions
Ask your coach in your group, or use Get help in the app. Your parent or guardian can ask your coach or the person who ran your call.`

const VOLUNTEER_TERMS = `If you’re under 18, your parent or guardian reads these and says yes first. Then you read them and agree yourself.

## 1. What this is
Volunteering with NowTRANSFORMED is free to join and unpaid. It isn’t a job or a promise of one. Before you start, you and our team agree on what you’ll do, when, and who to go to for help.

## 2. What we ask of you
- Do what you said you’d do. If you can’t make it, tell your contact person as early as you can.
- Only take on work you’re comfortable with and able to do safely. It’s always fine to say no.
- Ask before you spend money. We only pay back costs we agreed to in writing first.

## 3. How we treat each other
- Be respectful and fair to everyone.
- No bullying, threats, hate or sexual behavior.
- No alcohol, drugs or weapons while you’re volunteering.
- Ask before you photograph, record or post about anyone. For anyone under 18, their parent or guardian has to say yes too.

## 4. If you’re 18 or over: working around young people
- You can’t work directly with young people until our team tells you that your references and background check are clear.
- Never be alone with a young person who isn’t your own child. Stay where another adult can see you both.
- Don’t message a young person privately, give them rides, or give them gifts or money. Never ask them to keep a secret.
- If someone is in danger, call 911, or your local emergency number outside the United States, first.
- If you’re worried about a young person, tell our team right away through Get help in the app. You don’t need proof. You can also report to child protection services or the police yourself, and in some places the law says you must.

## 5. If you’re under 18
- Your parent or guardian needs to know where you’ll be, when, and which adult is in charge.
- When an adult from our team messages you, your parent or guardian should be included. If they aren’t, add them or tell us through Get help in the app.
- No adult here should meet you alone, give you rides, personal gifts or money, ask you for money, talk to you in a sexual way, ask for private pictures, or ask you to keep a secret from your parent or guardian. If an adult does any of this, or another young person hurts or pressures you, it isn’t your fault. Tell your parent, another adult you trust, or our team through Get help in the app. If you’re worried about another young person, do the same.
- In the United States or Canada, you can also call or text the Childhelp hotline at 1-800-422-4453 at any time.
- School, family and your health come first.

## 6. Private information
Keep what you learn about the people in our program private, unless someone’s safety is at risk. We use your details only to run the program and keep people safe. You can ask us to correct or delete them, and so can your parent or guardian if you’re under 18. We may have to keep some records if the law or someone’s safety requires it.

## 7. Leaving
You can stop at any time, for any reason. If you can, tell us first so someone can cover for you. If someone breaks these terms, we’ll usually talk first. If anyone’s safety is at risk, we can end a volunteer’s role right away.

## 8. Questions
Ask your contact person or the person who ran your call. If you’re under 18, your parent or guardian can too.`

export const APPROVED_ROLE_TEXT: Partial<Record<'COACH' | 'AMBASSADOR' | 'YOUTH_AMBASSADOR' | 'VOLUNTEER', ApprovedRoleText>> = {
  COACH: {
    whoFor: 'For business owners and leaders who want to help young people grow. You’ll guide a small group for 12 weeks, with lessons that are ready to use and a second adult beside you. You don’t need teaching experience. New coaches get ready in three short steps.',
    orientationPoints: [
      'Getting ready takes about three hours: a call, one short course and a practice night.',
      'We call two references early on. The background check comes last, once you’ve passed everything else.',
      'After that, plan on one group meeting a week for 12 weeks.',
      'A second adult is always there. Nobody coaches young people alone.',
      'There’s a one-time $99 fee. You only pay it once we’ve approved you as a coach.',
      'You can stop at any time.',
    ],
    terms: COACH_TERMS,
  },
  AMBASSADOR: {
    whoFor: 'For people ages 18 to 24 who want to lead, grow in confidence and work on an idea of their own. You’ll have a coach, a small group that meets each week, and short lessons to try out in real life. You don’t need experience or a business idea to start.',
    questions: [
      choice('Where are you with a business idea?', [
        'I already run a business or side hustle',
        'I have an idea but haven’t started',
        'I have a few ideas and can’t choose',
        'I don’t have an idea yet',
      ]),
      short('What kind of person do you want to become in the next year?'),
      short('When a week gets busy or hard, what will you do to act like that person?'),
    ],
    orientationPoints: [
      'It’s free, and it isn’t a job. You’re here to learn and lead, so there’s no pay.',
      'Plan on about two hours a week: a group meeting, short lessons and one thing to try.',
      'Your coach guides the group and helps you work on your goals and your business idea.',
      'Some people in your group may be 16 or 17. Don’t meet or message them alone, or give them rides.',
      'If something feels wrong, use Get help in the app. It goes to our team, not to your coach.',
      'You can stop at any time.',
    ],
    terms: AMBASSADOR_TERMS,
  },
  YOUTH_AMBASSADOR: {
    whoFor: 'For young people ages 16 and 17 who want to lead, grow in confidence and work on an idea of their own. You’ll have a coach, a small group that meets each week, and short lessons to try out in real life. You don’t need experience or a business idea to start.',
    questions: [
      choice('Have you ever thought about starting a business?', [
        'Yes, and I’ve already sold something',
        'Yes, I have an idea',
        'Yes, but I don’t have an idea yet',
        'Not really, but I’m curious',
      ]),
      short('What kind of person do you want to become?'),
      short('When something here gets hard, what will you do to act like that person?'),
    ],
    orientationPoints: [
      'It’s free, and it isn’t a job. You’re here to learn and lead, so there’s no pay.',
      'Plan on about two hours a week: a group meeting, short lessons and one thing to try.',
      'Your coach guides the group and helps you work on your goals and your business idea.',
      'If you have a private chat with an adult in our app, your parent or guardian is added and can read it.',
      'If something feels wrong, tell an adult you trust. Get help in the app goes to our team, not to your coach.',
      'You can stop at any time.',
    ],
    terms: YOUTH_TERMS,
  },
  VOLUNTEER: {
    whoFor: 'For people who want to give their time to NowTRANSFORMED, such as helping at an event or behind the scenes. You and our team agree on the job and the hours before you start. If you’d like a coach and a weekly group, ask about becoming an ambassador instead.',
    questions: [
      choice('How would you like to help?', [
        'At events',
        'Behind the scenes, such as office or online work',
        'By sharing a skill I have',
        'I’m not sure yet',
      ]),
      short('What do you want people here to be able to count on you for?'),
      short('When a day gets busy, what will you do to keep your word?'),
    ],
    orientationPoints: [
      'It’s unpaid, and you choose how much time to give.',
      'You’ll have a clear job and a person to go to before you start.',
      'If you’re 18 or over, you can’t work directly with young people until your references and background check are clear.',
      'No adult volunteer should be alone with a young person, message them privately or ask them to keep a secret.',
      'If you’re worried about a young person, tell our team right away. In an emergency, call 911 or your local emergency number first.',
      'You can stop at any time.',
    ],
    terms: VOLUNTEER_TERMS,
  },
}
