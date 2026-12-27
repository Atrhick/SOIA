/**
 * "You're the second adult" email (pure, tested in second-adult.test.ts). Every value goes through esc().
 * Never names an under-18: only the group, the coach, when it meets and the link.
 */
import { P, SMALL, esc, layout } from '@/lib/get-involved/emails'

export interface SecondAdultMailFacts {
  firstName: string | null
  /** Who asked: the coach's name, or null when our team chose them. */
  askedBy: string | null
  coachName: string
  groupName: string
  /** "Tuesdays at 6:00 PM (America/New_York)" */
  when: string
  /** "Tue, Jan 5, 6:00 PM" or null when no meeting is left. */
  firstMeeting: string | null
  meetingLink: string | null
  chatUrl: string
}

export function secondAdultSubject(f: Pick<SecondAdultMailFacts, 'askedBy' | 'groupName'>): string {
  return f.askedBy ? `${f.askedBy} asked you to be the second adult for ${f.groupName}` : `You're the second adult for ${f.groupName}`
}

export function secondAdultEmail(f: SecondAdultMailFacts): { subject: string; html: string } {
  const hi = f.firstName ? `Hi ${esc(f.firstName)}, ` : 'Hi, '
  const lead = f.askedBy
    ? `${esc(f.askedBy)} asked you to be the second adult for their weekly group, <strong>${esc(f.groupName)}</strong>.`
    : `our team chose you as the second adult for ${esc(f.coachName)}'s weekly group, <strong>${esc(f.groupName)}</strong>.`
  const link = f.meetingLink && /^https?:\/\//i.test(f.meetingLink)
    ? `<p style="${P}">Meeting link: <a href="${esc(f.meetingLink)}">${esc(f.meetingLink)}</a></p>`
    : ''
  return {
    subject: secondAdultSubject(f),
    html: layout(
      `<p style="${P}">${hi}${lead}</p>
       <p style="${P}">It meets ${esc(f.when)}.${f.firstMeeting ? ` The next meeting is ${esc(f.firstMeeting)}.` : ''} The meetings are in your calendar, and you're in the group chat.</p>
       ${link}
       <p style="${SMALL}">Can't do it? Tell ${esc(f.coachName)} or our team.</p>`,
      { label: 'Open the group chat', url: f.chatUrl },
      '',
      { audience: 'team' },
    ),
  }
}
