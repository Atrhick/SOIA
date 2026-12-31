/**
 * The drawings of the sample page (leadership-course/assessments/index.html), unchanged. They are fixed pictures
 * built from constants only (no visitor or admin text inside), so the SVG markup is put in as a string.
 * The described text (aria-label) comes from the content (ui.heroAlt / ui.sceneAlt).
 */
const P = (x: number, y: number, s: number, skin: string, hair: string, top: string, flip?: number) =>
  `<g transform="translate(${x} ${y}) scale(${flip ? -s : s} ${s})"><path d="M-62 150C-62 88-40 66 0 66s62 22 62 84z" fill="${top}"/><path d="M8 66c34 2 54 26 54 84H30C34 110 26 84 8 66z" fill="#000" opacity=".14"/><path d="M-13 44h26v26q-13 12-26 0z" fill="${skin}"/><path d="M-13 56q14 10 26 0v6q-13 8-26 0z" fill="#000" opacity=".16"/><ellipse cy="22" rx="28" ry="32" fill="${skin}"/><path d="M-31 24C-38-18-14-30 4-28 30-26 36-4 30 24 26 6 14-2-4 0-18 2-26 8-31 24z" fill="${hair}"/><path d="M-9 34q9 7 18 0" stroke="#101a2b" stroke-width="2.6" fill="none" stroke-linecap="round"/><g fill="#101a2b"><circle cx="-10" cy="21" r="2.7"/><circle cx="10" cy="21" r="2.7"/></g></g>`
const petal = (r: number, c: string, l = 1) =>
  `<path transform="rotate(${r}) scale(${l})" d="M0 0C-78-66-72-176 0-236 72-176 78-66 0 0z" fill="${c}"/><path transform="rotate(${r}) scale(${l})" d="M0-10V-190" stroke="#101a2b" stroke-opacity=".18" stroke-width="5"/>`

const heroYoung = () =>
  `<rect width="560" height="480" fill="#a50644"/><circle cx="280" cy="330" r="250" fill="#b9074c"/><g transform="translate(280 372)">${petal(-82, '#7db928', 0.98)}${petal(82, '#7db928', 0.98)}${petal(-54, '#ffa515', 1.12)}${petal(54, '#ffa515', 1.12)}${petal(-20, '#1ba5c9', 1.36)}${petal(20, '#ff5c9a', 1.36)}</g>${P(280, 286, 1.3, '#9a5f3d', '#1d1420', '#101a2b')}`
const heroCoach = () =>
  `<rect width="560" height="480" fill="#085873"/><rect y="404" width="560" height="76" fill="#06455a"/><path d="M66 34h428q28 0 28 28v184q0 28-28 28H250l-52 50 4-50H66q-28 0-28-28V62q0-28 28-28z" fill="#fff"/><clipPath id="bub"><rect x="38" y="34" width="484" height="240" rx="28"/></clipPath><g clip-path="url(#bub)"><rect x="38" y="34" width="484" height="240" fill="#ffd48a"/><circle cx="430" cy="96" r="38" fill="#fff" opacity=".75"/><rect x="38" y="222" width="484" height="60" fill="#a8551b"/>${P(214, 106, 0.98, '#6d4128', '#d9d4cf', '#0a6a87')}${P(352, 126, 0.84, '#c98a62', '#3a1f16', '#cc0a55', 1)}<rect x="38" y="238" width="484" height="50" fill="#7a3b10"/><path d="M262 212h32v26h-32zM294 217q13 8 0 16" fill="#fff" stroke="#fff" stroke-width="5"/></g>${P(156, 330, 1.02, '#c98a62', '#3a1f16', '#cc0a55')}${P(402, 334, 0.98, '#8a5636', '#17121c', '#7db928', 1)}`

const THING: Record<string, string> = {
  make: '<path d="M330 252h112v74H330z" fill="#d79a5b"/><path d="M376 252h20v74h-20z" fill="#fff" opacity=".7"/><path d="M350 214h76v38h-76z" fill="#e8b57b"/><path d="M382 214h12v38h-12z" fill="#fff" opacity=".7"/>',
  fix: '<path d="M352 226l80 10-10 90-80-8z" fill="#fff"/><path d="M362 248l54 6M360 266l54 6M358 284l36 4" stroke="#101a2b" stroke-width="5" stroke-linecap="round"/><path d="M382 220l24 3-2 14-24-3z" fill="#101a2b"/>',
  skill: '<path d="M332 326c-8-44 6-54 4-78h50c-2 24 12 34 4 78z" fill="#1ba5c9"/><path d="M404 326c-3-20 7-26 1-42l40 5c-7 13 9 20 1 37z" fill="#7a8696"/>',
  people: '<path d="M322 292h36v34h-36zM398 296h34v30h-34z" fill="#fff"/><path d="M366 306h26v20h-26z" fill="#7db928"/><ellipse cx="450" cy="318" rx="30" ry="8" fill="#fff"/>',
  unsure: '<path d="M326 312q34-16 62 0 30-16 62 0v14H326z" fill="#fff"/><path d="M388 312v14" stroke="#101a2b" stroke-width="3"/><path d="M424 250l16 6-22 52-12 6 2-14z" fill="#ffa515"/>',
}
Object.assign(THING, { business: THING.make, money: THING.fix, people2: THING.people, over: '<path d="M340 290h40v36h-40zM380 297q18 10 0 20M414 294h36v32h-36z" fill="#fff" stroke="#fff" stroke-width="4"/>', craft: THING.skill })

/** The content's drawing id ("young-make", "coach-people") to the sample's picture of the thing on the table. */
function thingFor(drawing: string): { young: boolean; t: string } {
  const [kind, id = ''] = drawing.split('-')
  const young = kind !== 'coach'
  return { young, t: !young && id === 'people' ? 'people2' : id }
}

const sceneSvg = (drawing: string) => {
  const { young: y, t } = thingFor(drawing)
  return `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${y ? '#ff7f50' : '#8fd8ea'}"/><stop offset="1" stop-color="#ffd48a"/></linearGradient></defs><rect width="640" height="440" fill="${y ? '#a50644' : '#085873'}"/><path d="M0 0h640v60L0 210z" fill="#fff" opacity=".05"/><rect x="54" y="36" width="230" height="190" rx="8" fill="#fff"/><rect x="66" y="48" width="206" height="166" fill="url(#sky)"/><circle cx="214" cy="${y ? 150 : 92}" r="24" fill="#fff" opacity=".85"/><path d="M66 184h34v-40h30v28h30v-52h34v70h30v-32h48v56H66z" fill="${y ? '#5a0327' : '#06455a'}" opacity=".85"/><path d="M169 48v166M66 128h206" stroke="#fff" stroke-width="7"/><path d="M470 0v66" stroke="#101a2b" stroke-width="5"/><path d="M424 104q46-76 92 0z" fill="#ffa515"/><path d="M424 104h92l70 222H354z" fill="#ffd48a" opacity=".16"/>${y && (t === 'people' || t === 'fix') ? P(356, 150, 0.86, '#e0ac86', '#5b2c14', '#1ba5c9') + P(556, 148, 0.88, '#5e3823', '#120d14', '#7db928', 1) : ''}${y ? P(206, 172, 1.12, '#9a5f3d', '#1d1420', '#101a2b') : P(196, 166, 1.12, '#c98a62', '#3a1f16', '#cc0a55') + P(536, 176, 1.04, '#8a5636', '#17121c', '#7db928', 1)}<path d="M0 326h640v26H0z" fill="#e8b57b"/><path d="M0 352h640v88H0z" fill="${y ? '#5a0327' : '#04333f'}"/>${THING[t] || ''}`
}

export function HeroDrawing({ kind, label }: { kind: 'young' | 'coach'; label: string }) {
  return <svg viewBox="0 0 560 480" role="img" aria-label={label} className="block h-auto w-full rounded-[22px]" dangerouslySetInnerHTML={{ __html: kind === 'young' ? heroYoung() : heroCoach() }} />
}

export function SceneDrawing({ drawing, label }: { drawing: string; label: string }) {
  return <svg viewBox="0 0 640 440" role="img" aria-label={label} className="block h-auto w-full rounded-[22px]" dangerouslySetInnerHTML={{ __html: sceneSvg(drawing) }} />
}
