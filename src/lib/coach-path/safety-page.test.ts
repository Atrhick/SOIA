import { describe, expect, it } from 'vitest'
import { DEFAULT_SAFETY_TEXT, emptySafetyPage, fillSafetyText, inlineSegments, parseSafetyText, phoneSegments, publishProblems, quickCallButtons, readSafetyPage } from './safety-page'

const full = { ...emptySafetyPage(), contactName: 'Sam Safe', contactPhone: '555-201-3344', backupName: 'Bea Backup', backupPhone: '(555) 201-9988' }

describe('safety page rules', () => {
  it('the default draft carries the pause promise, not the old "won\'t meet or message you" line', () => {
    expect(DEFAULT_SAFETY_TEXT).toContain("While we look into it, we pause the coach's meetings and messages with you in the app. If they contact you any other way, tell us.")
    expect(DEFAULT_SAFETY_TEXT).not.toContain("won't meet or message you")
  })
  it("can't be published without both contacts and both phones", () => {
    expect(publishProblems(emptySafetyPage())).toHaveLength(4)
    expect(publishProblems({ ...full, backupPhone: '12' })).toEqual(["Add the backup contact's phone number."])
    expect(publishProblems({ ...full, backupPhone: '555 201 3344' })).toEqual(['The backup needs a different phone number from the safety contact.'])
    expect(publishProblems(full)).toEqual([])
  })
  it('[placeholder] text blocks publishing', () => {
    expect(publishProblems({ ...full, text: full.text + '\nCall [someone].' })[0]).toContain('[someone]')
  })
  it('fills the four fields; a gap shows as [name] / [phone]', () => {
    expect(fillSafetyText(full)).toContain('Tell our safety contact: Sam Safe, 555-201-3344. If you can\'t reach them, or it\'s about them, call Bea Backup, (555) 201-9988.')
    expect(fillSafetyText(emptySafetyPage())).toContain('Tell our safety contact: [name], [phone].')
  })
  it('parses title, headings, bullets, numbered steps and paragraphs', () => {
    const b = parseSafetyText(DEFAULT_SAFETY_TEXT)
    expect(b[0]).toEqual({ kind: 'title', text: 'What a coach may never do, and who to tell' })
    expect(b.filter((x) => x.kind === 'heading').map((x) => (x as { text: string }).text)).toEqual(['A coach may never', 'If something feels wrong', 'What happens when you tell us', "If you'd rather talk to someone outside our program", 'For parents'])
    const steps = b.find((x) => x.kind === 'numbered') as { items: string[] }
    expect(steps.items).toHaveLength(3)
  })
  it('phone numbers become tap-to-call; 988 and Childhelp also take texts', () => {
    const s = phoneSegments('Call or text 988 now, or 911.')
    expect(s.filter((x) => x.tel)).toEqual([{ text: '988', tel: 'tel:988', sms: 'sms:988' }, { text: '911', tel: 'tel:911' }])
    expect(phoneSegments('Call 800-422-4453, or text GO').find((x) => x.tel)).toEqual({ text: '800-422-4453', tel: 'tel:8004224453', sms: 'sms:8004224453' })
    expect(phoneSegments('call Bea, (555) 201-9988.', ['(555) 201-9988']).find((x) => x.tel)?.tel).toBe('tel:5552019988')
    expect(phoneSegments('ref 19880 and 9881').some((x) => x.tel)).toBe(false)
  })
  it('reads stored settings safely', () => {
    expect(readSafetyPage(null).publishedAt).toBeNull()
    expect(readSafetyPage({ contactName: 5, text: '' }).text).toBe(DEFAULT_SAFETY_TEXT)
  })
})

describe('QA fixes on 2d69498', () => {
  it('the text must still show both people, on publish and on saving a published page', () => {
    const noLine = { ...full, text: full.text.split('\n').filter((l) => !l.includes('Tell our safety contact')).join('\n') }
    expect(publishProblems(noLine)).toEqual([
      "The text no longer shows the safety contact's name. Put {safety contact} back.",
      "The text no longer shows the safety contact's phone. Put {safety phone} back.",
      "The text no longer shows the backup contact's name. Put {backup contact} back.",
      "The text no longer shows the backup contact's phone. Put {backup phone} back.",
    ])
  })
  it('the quick-call card comes from the four fields only', () => {
    expect(quickCallButtons(full)).toEqual([
      { label: 'In danger? Call 911', number: '911', tel: 'tel:911' },
      { label: 'Call Sam Safe, our safety contact', number: '555-201-3344', tel: 'tel:5552013344' },
      { label: 'Call Bea Backup, our backup', number: '(555) 201-9988', tel: 'tel:5552019988' },
    ])
    expect(quickCallButtons(emptySafetyPage())[1]).toEqual({ label: 'Call [name], our safety contact', number: '[phone]', tel: null })
  })
  it('**bold** is text only; the first sentence of each rule is bold', () => {
    expect(inlineSegments('**Be alone with you.** Another adult, call 911.')).toEqual([
      { text: 'Be alone with you.', bold: true }, { text: ' Another adult, call ' }, { text: '911', tel: 'tel:911' }, { text: '.' },
    ])
    expect(inlineSegments('**<b>x</b>**')).toEqual([{ text: '<b>x</b>', bold: true }])
    expect(inlineSegments('a ** b')).toEqual([{ text: 'a ** b' }])
    expect(DEFAULT_SAFETY_TEXT).toContain('- **Be alone with you.** Another approved adult')
    expect(DEFAULT_SAFETY_TEXT).toContain('- **Offer you alcohol, tobacco or drugs.**')
  })
})
