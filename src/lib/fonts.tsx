/**
 * The site's fonts, kept in the repo (public/fonts, rules in src/app/fonts.css) instead of next/font/google, so a
 * build never fetches from Google. Class names set the font; FontPreload asks for a font's main (latin) file early,
 * where next/font used to preload it: Inter on every page, Caveat and Outfit on offer pages.
 */
export const FONT_CLASS = { inter: 'nt-font-inter', caveat: 'nt-font-caveat', outfit: 'nt-font-outfit' } as const

const MAIN_FILE = {
  inter: '/fonts/inter/inter-latin-586e57b3.woff2',
  caveat: '/fonts/caveat/caveat-latin-868ce8d9.woff2',
  outfit: '/fonts/outfit/outfit-latin-7b0b24f3.woff2',
} as const

/** React moves these links into the page head. */
export function FontPreload({ fonts }: { fonts: (keyof typeof MAIN_FILE)[] }) {
  return (
    <>
      {fonts.map((f) => <link key={f} rel="preload" href={MAIN_FILE[f]} as="font" type="font/woff2" crossOrigin="" />)}
    </>
  )
}
