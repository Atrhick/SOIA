import { describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'
import ts from 'typescript'

/**
 * Guard for QA's flex bug (2026-12-10). `<NoBreak>` / `nb()` returns one <span>. Put it beside plain text directly
 * inside a flex or grid element and the text node and the span become separate flex items: the space between them
 * is lost ("Open thecheck-in") or `gap` spaces the words out. The fix is to wrap the whole label in one <span>:
 *   <a className="inline-flex ...">Open the <NoBreak>check-in</NoBreak> →</a>          (wrong)
 *   <a className="inline-flex ..."><span>Open the <NoBreak>check-in</NoBreak> →</span></a>  (right)
 *
 * This test reads every .tsx under src/components and src/app with the TypeScript parser, finds each JSX element
 * whose className makes it flex/inline-flex/grid/inline-grid, and fails if its direct children put a NoBreak/nb()
 * beside non-whitespace text or beside another NoBreak/nb().
 *
 * className is resolved through string literals, template literals, cn(...)/ternaries/&&, consts in the same file,
 * object properties (kit.primary) and named imports of consts from other files (e.g. `kit` from ui/kit/styles).
 */

const ROOT = path.resolve(__dirname, '../..') // src
const SCAN_DIRS = [path.join(ROOT, 'components'), path.join(ROOT, 'app')]

/** Components that render a flex element themselves, whatever className they are given. */
const FLEX_COMPONENTS = new Set(['Button', 'Badge'])
/** Class names imported in a way the resolver can't follow (re-exports etc.). Keep explicit and small. */
const FLEX_NAMES = new Set<string>([])

const DISPLAY = new Set(['flex', 'inline-flex', 'grid', 'inline-grid'])
const hasFlexToken = (s: string) =>
  s.split(/\s+/).some((tok) => DISPLAY.has(tok.replace(/^.*:/, '').replace(/^!/, '')))

// ---------- module loading + const resolution ----------

const sources = new Map<string, ts.SourceFile | null>()
function load(file: string): ts.SourceFile | null {
  if (!sources.has(file)) {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    sources.set(file, text === null ? null : ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS))
  }
  return sources.get(file)!
}

function resolveModule(from: string, spec: string): string | null {
  let base: string
  if (spec.startsWith('@/')) base = path.join(ROOT, spec.slice(2))
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec)
  else return null
  for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
  }
  return null
}

type Decl = { sf: ts.SourceFile; init: ts.Expression }
/** Every `const name = init` in the file, plus the named import it came from. */
function findDecls(sf: ts.SourceFile, name: string): Decl[] {
  const { locals, imports } = indexOf(sf)
  const out: Decl[] = (locals.get(name) ?? []).map((init) => ({ sf, init }))
  const imp = imports.get(name)
  if (imp) {
    const target = resolveModule(sf.fileName, imp.from)
    const tsf = target ? load(target) : null
    if (tsf) out.push(...(indexOf(tsf).locals.get(imp.name) ?? []).map((init) => ({ sf: tsf, init })))
  }
  return out
}

type Index = { locals: Map<string, ts.Expression[]>; imports: Map<string, { from: string; name: string }> }
const indexes = new Map<ts.SourceFile, Index>()
/** Each file is walked once: its `const` initializers by name and its named imports. */
function indexOf(sf: ts.SourceFile): Index {
  let idx = indexes.get(sf)
  if (idx) return idx
  idx = { locals: new Map(), imports: new Map() }
  const { locals, imports } = idx
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      locals.set(n.name.text, [...(locals.get(n.name.text) ?? []), n.initializer])
    }
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const named = n.importClause?.namedBindings
      if (named && ts.isNamedImports(named)) {
        for (const el of named.elements) imports.set(el.name.text, { from: n.moduleSpecifier.text, name: (el.propertyName ?? el.name).text })
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  indexes.set(sf, idx)
  return idx
}

/** The object literal(s) an expression like `kit` stands for. */
function objectsOf(expr: ts.Expression, sf: ts.SourceFile, depth: number): Decl[] {
  if (depth > 8) return []
  while (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) expr = expr.expression
  if (ts.isObjectLiteralExpression(expr)) return [{ sf, init: expr }]
  if (ts.isIdentifier(expr)) return findDecls(sf, expr.text).flatMap((d) => objectsOf(d.init, d.sf, depth + 1))
  return []
}

/** Every class string an expression can produce (all branches). */
function classStrings(expr: ts.Node, sf: ts.SourceFile, depth = 0): string[] {
  if (depth > 12) return []
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [expr.text]
  if (ts.isIdentifier(expr)) {
    if (FLEX_NAMES.has(expr.text)) return ['flex']
    return findDecls(sf, expr.text).flatMap((d) => classStrings(d.init, d.sf, depth + 1))
  }
  if (ts.isPropertyAccessExpression(expr)) {
    const key = expr.name.text
    return objectsOf(expr.expression, sf, depth).flatMap((o) => {
      const prop = (o.init as ts.ObjectLiteralExpression).properties.find((p) => p.name && ts.isIdentifier(p.name) && p.name.text === key)
      if (prop && ts.isPropertyAssignment(prop)) return classStrings(prop.initializer, o.sf, depth + 1)
      if (prop && ts.isShorthandPropertyAssignment(prop)) return classStrings(prop.name, o.sf, depth + 1)
      return []
    })
  }
  const out: string[] = []
  if (ts.isTemplateExpression(expr)) {
    out.push(expr.head.text, ...expr.templateSpans.map((s) => s.literal.text))
    for (const s of expr.templateSpans) out.push(...classStrings(s.expression, sf, depth + 1))
    return out
  }
  ts.forEachChild(expr, (c) => {
    out.push(...classStrings(c, sf, depth + 1))
  })
  return out
}

// ---------- JSX check ----------

const tagName = (n: ts.JsxElement | ts.JsxSelfClosingElement) =>
  (ts.isJsxElement(n) ? n.openingElement.tagName : n.tagName).getText()

function isFlexElement(n: ts.JsxElement | ts.JsxSelfClosingElement, sf: ts.SourceFile): boolean {
  if (FLEX_COMPONENTS.has(tagName(n))) return true
  const attrs = (ts.isJsxElement(n) ? n.openingElement : n).attributes.properties
  for (const a of attrs) {
    if (!ts.isJsxAttribute(a) || a.name.getText() !== 'className' || !a.initializer) continue
    const init = a.initializer
    const expr = ts.isJsxExpression(init) ? init.expression : init
    if (expr && classStrings(expr, sf).some(hasFlexToken)) return true
  }
  return false
}

/** Does this expression render a NoBreak/nb() at its top (through parens, &&, ?:)? */
function isNoBreakExpr(e: ts.Expression | undefined): boolean {
  if (!e) return false
  if (ts.isParenthesizedExpression(e)) return isNoBreakExpr(e.expression)
  if (ts.isCallExpression(e)) return ts.isIdentifier(e.expression) && e.expression.text === 'nb'
  if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e)) return tagName(e) === 'NoBreak'
  if (ts.isConditionalExpression(e)) return isNoBreakExpr(e.whenTrue) || isNoBreakExpr(e.whenFalse)
  if (ts.isBinaryExpression(e)) return isNoBreakExpr(e.right)
  return false
}
const isTextExpr = (e: ts.Expression | undefined): boolean =>
  !!e &&
  ((ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text.trim() !== '' : ts.isTemplateExpression(e) || ts.isNumericLiteral(e))

/** The children a flex parent actually lays out (fragments flattened). */
function classify(children: ts.NodeArray<ts.JsxChild>, acc = { nb: 0, text: 0 }) {
  for (const c of children) {
    if (ts.isJsxText(c)) {
      if (c.text.trim() !== '') acc.text++
    } else if (ts.isJsxExpression(c)) {
      if (isNoBreakExpr(c.expression)) acc.nb++
      else if (isTextExpr(c.expression)) acc.text++
    } else if (ts.isJsxFragment(c)) {
      classify(c.children, acc)
    } else if (tagName(c as ts.JsxElement) === 'NoBreak') {
      acc.nb++
    }
  }
  return acc
}

export function findProblems(sf: ts.SourceFile): string[] {
  const out: string[] = []
  const visit = (n: ts.Node) => {
    if (ts.isJsxElement(n) && isFlexElement(n, sf)) {
      const { nb, text } = classify(n.children)
      if (nb > 0 && (text > 0 || nb > 1)) {
        const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
        out.push(`${path.relative(ROOT, sf.fileName).replace(/\\/g, '/')}:${line} <${tagName(n)}>`)
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (e.name.endsWith('.tsx')) out.push(p)
  }
  return out
}

const fixture = (code: string, name = 'fixture.tsx') => {
  const file = path.join(ROOT, 'components', 'ui', name)
  return findProblems(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX))
}

describe('NoBreak inside flex/grid parents', () => {
  it('catches the original patterns (self-test of the checker)', () => {
    expect(fixture(`const a = <a className="inline-flex items-center">Open the <NoBreak>check-in</NoBreak> →</a>`)).toHaveLength(1)
    expect(fixture(`const a = <button className={cn('flex gap-2', x && 'y')}><Icon /> Add a {nb('walk-up')} guest</button>`)).toHaveLength(1)
    expect(fixture(`const btn = 'h-11 inline-flex gap-2'\nconst a = <button className={btn}>Undo <NoBreak>check-in</NoBreak></button>`)).toHaveLength(1)
    expect(fixture(`import { kit } from '@/components/ui/kit/styles'\nconst a = <button className={kit.secondary}><>Copy <NoBreak>sign-up</NoBreak> link</></button>`)).toHaveLength(1)
    expect(fixture(`const a = <div className="sm:grid"><NoBreak>sign-up</NoBreak><NoBreak>check-in</NoBreak></div>`)).toHaveLength(1)
  })

  it('accepts the fixed patterns', () => {
    expect(fixture(`const a = <a className="inline-flex items-center"><span>Open the <NoBreak>check-in</NoBreak> →</span></a>`)).toEqual([])
    expect(fixture(`const a = <button className="flex gap-2"><Icon /> {nb('Add a walk-up guest')}</button>`)).toEqual([])
    expect(fixture(`const a = <label className="flex gap-2"><input /> <NoBreak>{x}</NoBreak></label>`)).toEqual([])
    expect(fixture(`const a = <p className="text-sm">Open the <NoBreak>check-in</NoBreak> now</p>`)).toEqual([])
    expect(fixture(`const a = <div className="flex-1">Open the <NoBreak>check-in</NoBreak></div>`)).toEqual([])
  })

  it('no file puts NoBreak/nb() beside other text directly inside a flex or grid element', () => {
    const problems = [...SCAN_DIRS.flatMap((d) => walk(d))].flatMap((f) => findProblems(load(f)!))
    expect(problems, 'Wrap the whole label in one <span>: <span>Open the <NoBreak>check-in</NoBreak></span>').toEqual([])
  }, 30_000)
})
