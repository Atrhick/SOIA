// Run: node scripts/interests/samples-from-sample.mjs ../leadership-course/assessments src/lib/interests/samples.json
// samples.json from the sample page's own scoring (index.html + data.js), no app code. No typed text (10 questions).
// node samples-from-sample.mjs <assessments dir> <out samples.json>
import fs from 'fs'
import vm from 'vm'
const [dir, out] = process.argv.slice(2)
const html = fs.readFileSync(`${dir}/index.html`, 'utf8')
const body = html.slice(html.indexOf('const pts='), html.indexOf('// ---------- screens'))
const ctx = { S: null }
vm.createContext(ctx)
vm.runInContext(fs.readFileSync(`${dir}/data.js`, 'utf8') + '\nthis.SETS=SETS;this.LEVELS=LEVELS;', ctx)
vm.runInContext(`var S={mode:'young',a:{},text:''};const D=()=>SETS[S.mode];` + body + `\nthis.f={pts,score,val,proofs,nextUp};this.setS=(x)=>{S=x};`, ctx)
const res = { young: [], coach: [] }
for (const mode of ['young', 'coach']) {
  const d = ctx.SETS[mode]
  for (const p of d.samples) {
    // S.a holds the answer's own text (x[0]); the sample people list ids / points (x[1]).
    const a = {}
    for (const q of d.qs) { const v = p.a[q.k]; if (v === undefined) continue; const hit = q.a.find((x) => x[1] === v); if (!hit) throw new Error(`${p.name} ${q.k}`); a[q.k] = hit[0] }
    ctx.setS({ mode, a, text: '' })
    const { val, score, proofs, nextUp } = ctx.f
    const w = val('want'), r = score(), nx = nextUp(w), pr = proofs(), dbt = d.doubt?.[val('block')]
    res[mode].push({
      name: p.name, label: p.label, a: p.a,
      lines: {
        eyebrow: d.eyebrow, headline: d.who[w], when: d.when, scene: d.scene[val('theme')],
        closing: [d.close[w], d.still[val('block')]].filter((x) => (x ?? '').trim()).join(' '),
        quote: null, proofs: pr, nothingYet: pr.length ? null : d.none,
        levels: Object.keys(d.skills).map((k) => ({ name: d.skills[k], label: ctx.LEVELS[r[k].lv], picked: k === w })),
        next: nx[0], step: nx[1],
        doubt: dbt ? { heading: `You said, ${dbt[0]}`, reply: dbt[1] } : null,
      },
    })
  }
}
fs.writeFileSync(out, JSON.stringify(res, null, 1) + '\n')
console.log('written', res.young.length, res.coach.length)
