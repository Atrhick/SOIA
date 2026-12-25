import { Compass, Users, Zap, Globe2, Tag, type LucideIcon } from 'lucide-react'

/** The course's four leadership dimensions, each with its own colour and icon (always shown with its name). */
export const DIMENSION_STYLES: Record<string, { icon: LucideIcon; chip: string; bar: string }> = {
  'Lead Yourself': { icon: Compass, chip: 'border-violet-200 bg-violet-50 text-violet-900', bar: 'bg-violet-600' },
  'Lead With Others': { icon: Users, chip: 'border-sky-200 bg-sky-50 text-sky-900', bar: 'bg-sky-600' },
  'Lead Through Action': { icon: Zap, chip: 'border-amber-200 bg-amber-50 text-amber-900', bar: 'bg-amber-600' },
  'Lead For Impact': { icon: Globe2, chip: 'border-emerald-200 bg-emerald-50 text-emerald-900', bar: 'bg-emerald-600' },
}
const FALLBACK = { icon: Tag, chip: 'border-gray-200 bg-gray-50 text-gray-800', bar: 'bg-gray-600' }
export const dimensionStyle = (d: string) => DIMENSION_STYLES[d] ?? FALLBACK

export function DimensionTag({ name }: { name: string }) {
  const s = dimensionStyle(name)
  const Icon = s.icon
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${s.chip}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {name}
    </span>
  )
}

/** Course order of the dimensions (unknown ones after, in first-seen order). */
export function orderDimensions(names: string[]): string[] {
  const known = Object.keys(DIMENSION_STYLES)
  const uniq = Array.from(new Set(names))
  return [...known.filter((k) => uniq.includes(k)), ...uniq.filter((n) => !known.includes(n))]
}
