# Canvas artboard format (condensed; every rule fails silently if broken)

Each artboard is one self-contained `.dc.html` file:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Screen name</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<style>
body{margin:0;background:#F9FAFB}
a{color:#0369A1}a:hover{color:#075985}
</style>
</helmet>
<div style="...root...">
  ...markup...
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":1440,"height":1200}}'>
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
```

- **Head:** keep `<script src="./support.js"></script>` exactly. `<title>` names the screen.
- **Holes:** `{{ path }}` is a dotted lookup into renderVals() only. Never `{{ a + b }}`, `{{ !x }}` or `{{ fn() }}`.
- **Attributes:** `x="{{ path }}"` passes the raw value. Events use JSX camelCase, `onClick="{{ fn }}"`, where fn is returned from renderVals(). For per-item handlers, map items in renderVals() to add a `pick` function.
- **Control flow:** `<sc-if value="{{ cond }}" hint-placeholder-val="{{ true }}">…</sc-if>` and `<sc-for list="{{ items }}" as="item" hint-placeholder-count="3">…</sc-for>`, with `{{ item.x }}` and `{{ $index }}`. Always set the hint attributes.
- **Logic:** classic JS only, `class Component extends DCLogic`, no imports or TypeScript. You get `this.state`, `setState` and the lifecycle methods, but no `render()`.
- **data-props:** single-quoted JSON. Inside it, `&amp;` for &, `&#39;` for '. Only `$preview` is needed here.
- **Links between artboards:** `<a href="Other.dc.html">`. Style the `<a>` itself as the button; never put a `<button>` inside an `<a>`.
- **No:** innerHTML, appendChild, `<iframe>`, `<object>`, `<embed>`, network calls, emoji icons, or global keydown handlers.
- **Styling:** inline `style="…"` on elements. `<helmet><style>` only for page basics, the a/a:hover colours and table class rules.
- **Pages:** a fluid root (no px width), a flex-wrap row of menu + content, with content `flex:999 1 560px;min-width:0`. No `vh` except a whole-screen min-height, and no sticky menu. Wide tables go in an `overflow-x:auto` box.
- **Phone screens:** fixed root, e.g. `width:390px;height:844px;overflow:hidden;box-sizing:border-box`, with nothing past it.
- **Tables:** a plain `<table class="t">`.
  - Structure: at most one thead row, then tbody, all rows with the same number of cells, an empty cell holding `<br>`.
  - Headers: `<th scope="col">` with a `%` width on each first-row cell, `<th scope="row">` for a row's name cell.
  - Forbidden: colspan, rowspan, colgroup, and sc-for or sc-if around rows or cells.
  - Table class: `border-collapse:separate;border-spacing:0;overflow:clip`. Lines go on cells, one side each.
  - Never set display on table parts. Put a cell's layout in an element inside the cell.
- **Accessibility:**
  - Real `<button type="button">`, `<a href>`, and `<input>` or `<select>` with a `<label>`.
  - aria-label on icon-only buttons, and aria-hidden on decorative svg.
  - Contrast 4.5:1, touch targets 44px or more.
