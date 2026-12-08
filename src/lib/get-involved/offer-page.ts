/**
 * An offering's landing page (CoachProgram.offerPage). PURE: shared by the page, the editor and tests.
 *
 * Every section except the hero, steps and closing is optional and is left out when empty. The sign-up
 * form is always the real One-A-Day form (signup-page.tsx), shown in the hero; every button jumps to it.
 * The sponsorship section always shows when the page has one (placed right after "why"; it promises nothing,
 * and a call is worth booking even when this month's sponsorships are all offered), and testimonials
 * only when there is at least one real one (name and permission are the owner's responsibility).
 */
import { z } from 'zod'

const text = (max: number) => z.string().trim().min(1).max(max)
/** Our own files (/offers/...) or https only. */
const url = z.string().trim().max(500).refine((u) => /^\/[A-Za-z0-9/_.-]+$/.test(u) || /^https:\/\/[^\s"'<>]+$/.test(u), 'Use a /offers/ path or an https link')
const image = z.object({ src: url, alt: text(300) })
/** An image with an optional handwritten note. */
const shot = image.extend({
  note: z.string().trim().max(60).optional(),
  /** Which part of a tall screenshot shows in a small frame, as "x% y%" (CSS object-position). */
  focus: z.string().regex(/^\d{1,3}% \d{1,3}%$/).optional(),
})

const hex = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #0f766e')

/** Typefaces a page can choose (each is loaded in offer-landing.tsx). */
export const OFFER_FONTS = ['outfit'] as const

/** The page's own colours. Left out = the standard NowTRANSFORMED blue. Pick an accent that passes AA on white. */
export const OfferThemeSchema = z.object({
  /** Buttons, links, labels, numbers. */
  accent: hex,
  /** Button hover. */
  accentDark: hex,
  /** Hero background. */
  tint: hex,
  /** Closing band and photo band background. */
  deep: hex,
  /** Light text on the deep colour. */
  deepText: hex,
  /** The page's typeface. Left out = the app's standard font. */
  font: z.enum(OFFER_FONTS).optional(),
  /** Button shape. Left out = slightly rounded corners. */
  buttons: z.enum(['pill']).optional(),
})
export type OfferTheme = z.infer<typeof OfferThemeSchema>
/** The five colours (the theme's hex fields). */
export type OfferColourKey = 'accent' | 'accentDark' | 'tint' | 'deep' | 'deepText'
export const OFFER_COLOUR_KEYS: OfferColourKey[] = ['accent', 'accentDark', 'tint', 'deep', 'deepText']

export const DEFAULT_OFFER_THEME: OfferTheme = { accent: '#0369a1', accentDark: '#075985', tint: '#f0f7fb', deep: '#0c4a6e', deepText: '#e0f2fe' }

export const OfferPageSchema = z.object({
  theme: OfferThemeSchema.optional(),
  eyebrow: z.string().trim().max(120).optional(),
  hook: text(120),
  intro: text(600),
  bullets: z.array(z.object({ lead: text(60), text: z.string().trim().max(200) })).max(4).default([]),
  /** One line under the host's name, e.g. "runs ExploreNation's weekly intro sessions". */
  hostNote: z.string().trim().max(120).optional(),
  heroImage: shot.extend({ handNote: z.string().trim().max(60).optional() }).optional(),
  /** "About the business": a short section straight after the hero, so the hero itself can stay short. */
  about: z.object({
    eyebrow: z.string().trim().max(60).optional(),
    title: text(120),
    paragraphs: z.array(text(600)).min(1).max(2),
    points: z.array(z.object({ lead: text(60), text: text(200) })).max(4).default([]),
    image: shot.optional(),
  }).optional(),
  showcase: z.object({
    eyebrow: z.string().trim().max(60).optional(),
    title: text(120),
    desktop: image,
    phone: image.optional(),
    /** Numbered pins on the desktop picture, matched to points by order. Percentages from the top left. */
    pins: z.array(z.object({ left: z.number().min(0).max(100), top: z.number().min(0).max(100) })).max(4).default([]),
    points: z.array(z.object({ title: text(80), text: text(300) })).max(4).default([]),
    caption: z.string().trim().max(200).optional(),
  }).optional(),
  why: z.object({ title: text(120), paragraphs: z.array(text(600)).min(1).max(3) }).optional(),
  options: z.object({
    title: text(120),
    items: z.array(z.object({ label: text(40), title: text(80), text: text(400), image: shot.optional(), featured: z.boolean().optional() })).min(1).max(4),
    footnote: z.string().trim().max(200).optional(),
    /** Something planned but not on sale yet (e.g. a print magazine), shown as a dashed note under the options. */
    soon: z.object({ label: text(30), text: text(200), images: z.array(shot).max(3).default([]) }).optional(),
    cta: z.string().trim().max(60).optional(),
  }).optional(),
  /** A short side section for a second audience (e.g. "Own a small business?"), shown after the options cards. */
  callout: z.object({
    eyebrow: z.string().trim().max(60).optional(),
    title: text(120),
    text: text(500),
    points: z.array(z.object({ lead: text(60), text: text(200) })).max(3).default([]),
    image: shot.optional(),
    cta: z.string().trim().max(60).optional(),
  }).optional(),
  story: z.object({ title: text(120), paragraphs: z.array(text(600)).min(1).max(3), image: image.optional() }).optional(),
  /** The headline gift: what the NowTRANSFORMED sponsorship is, who it is for, how to find out (up to 3 points). */
  sponsorship: z.object({ title: text(120), text: text(500), points: z.array(z.object({ lead: text(60), text: text(200) })).max(3).default([]), cta: text(40) }).optional(),
  steps: z.array(z.object({ title: text(60), text: text(300) })).min(1).max(4),
  gallery: z.object({ title: text(120), text: z.string().trim().max(300).optional(), images: z.array(image).min(1).max(5), caption: z.string().trim().max(200).optional() }).optional(),
  testimonials: z.array(z.object({ quote: text(500), name: text(80), role: z.string().trim().max(120).optional(), photo: url.optional() })).max(3).default([]),
  faqs: z.array(z.object({ q: text(120), a: text(800) })).max(8).default([]),
  closing: z.object({ title: text(120), text: z.string().trim().max(200).optional(), cta: text(40) }),
  /** Footer line after the NowTRANSFORMED line, e.g. "in partnership with ExploreNation". */
  partnerLine: z.string().trim().max(120).optional(),
})

export type OfferPage = z.infer<typeof OfferPageSchema>

/** The saved JSON as a page, or null (then the plain sign-up page shows). */
export function parseOfferPage(v: unknown): OfferPage | null {
  if (v == null) return null
  const r = OfferPageSchema.safeParse(v)
  return r.success ? r.data : null
}
