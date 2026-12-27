/** Fee / Discount / To pay, as the server worked it out. */
export function FeeLines({ label, list, discount, due, coveredRest }: { label: string; list: string; discount: string | null; due: string; coveredRest: string | null }) {
  return (
    <dl className="space-y-1 text-sm">
      <div className="flex items-baseline justify-between gap-3"><dt className="text-gray-700">{label}</dt><dd className={discount ? 'text-gray-700' : 'text-2xl font-bold text-gray-900'}>{list}</dd></div>
      {discount && (
        <>
          <div className="flex items-baseline justify-between gap-3"><dt className="text-gray-700">Discount</dt><dd className="text-gray-700">&minus;{discount}</dd></div>
          <div className="flex items-baseline justify-between gap-3 border-t border-gray-100 pt-1"><dt className="font-semibold text-gray-900">To pay</dt><dd className="text-2xl font-bold text-gray-900">{due}</dd></div>
          {coveredRest && <p className="text-xs text-gray-600">That includes the last {coveredRest}: card payments start at $2.99, so we cover anything smaller.</p>}
        </>
      )}
    </dl>
  )
}
