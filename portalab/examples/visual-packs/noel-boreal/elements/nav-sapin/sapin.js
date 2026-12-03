// The Christmas fir — a navigation of its own, for the Northern Christmas interface. It runs in Portalab's
// sandbox: it knows the sections and pages it is given (keys, names, icons — never addresses) and asks Portalab
// to open one with api.navigate(key); api.expand(true) lets it cover the screen while open.
//
// Folded: a bar along the bottom — a little lit fir (the button that opens it), where one is, a bauble per
// section. Open: a great decorated fir under the night; its gold star is home, each section a bauble hung on
// its tiers (the current one glowing gold), garland lights twinkling; a section's pages come as gift tags (a
// panel beside the tree on wide screens, a sheet from the bottom on phones). Too narrow or too short for a tree:
// the same as a list of baubles. Keyboard: Tab or the arrows between baubles and tags, Enter opens, Escape goes
// back then closes; reduced motion: nothing twinkles, sways or falls.

const CSS = `
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.3 var(--body); color: var(--text); -webkit-tap-highlight-color: transparent; }
button { font: inherit; color: inherit; cursor: pointer; border: 0; background: none; padding: 0; }
button:focus-visible { outline: 2px solid var(--focus); outline-offset: 3px; }
svg { display: block; }

/* the folded bar */
.bar { position: fixed; inset: 0; display: flex; align-items: center; gap: 12px; padding: 0 12px;
  background: linear-gradient(180deg, rgba(10,22,40,.9), rgba(4,10,20,.97));
  border-top: 1px solid color-mix(in srgb, var(--accent) 50%, transparent);
  box-shadow: 0 -12px 30px rgba(0,0,0,.45); }
.bar::before { content: ""; position: absolute; left: 0; right: 0; top: -1px; height: 9px; pointer-events: none;
  background: radial-gradient(ellipse 12px 6px at 50% 0, transparent 78%, color-mix(in srgb, var(--accent) 70%, #000) 84% 94%, transparent) 0 0 / 24px 8px repeat-x; }
.fir { position: relative; flex: none; width: 56px; height: 56px; border-radius: 16px;
  border: 1px solid color-mix(in srgb, var(--accent) 60%, transparent);
  background: radial-gradient(circle at 50% 30%, rgba(40,70,110,.6), rgba(6,14,28,.95)); }
.fir svg { width: 100%; height: 100%; }
.fir .count { position: absolute; top: -5px; right: -5px; min-width: 20px; padding: 0 5px; border-radius: 10px;
  background: #c9202f; color: #fff; font-size: 11px; font-weight: 700; line-height: 20px; box-shadow: 0 0 0 2px #07111f; }
.where { flex: 1; min-width: 0; }
.where b { display: block; font-family: var(--heading); font-weight: 700; letter-spacing: .03em; color: var(--accent);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.where span { display: block; font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mini { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; max-width: 58%; padding: 9px 4px 6px; }
.mini::-webkit-scrollbar { display: none; }
.mini .ball { width: 44px; height: 44px; }
.mini button { flex: none; border-radius: 50%; }

/* a bauble: a glass sphere in its own colour, its cap, the icon in the middle */
.ball { position: relative; display: grid; place-items: center; width: 50px; height: 50px; border-radius: 50%;
  color: var(--ink, #fff);
  background: radial-gradient(circle at 34% 30%, rgba(255,255,255,.85) 0 6%, rgba(255,255,255,.18) 16%, transparent 36%),
    radial-gradient(circle at 50% 55%, var(--glass), color-mix(in srgb, var(--glass) 45%, #000) 92%);
  box-shadow: inset 0 -4px 8px rgba(0,0,0,.35), 0 3px 8px rgba(0,0,0,.45); }
.ball::before { content: ""; position: absolute; top: -5px; left: 50%; width: 14px; height: 7px; margin-left: -7px;
  border-radius: 3px 3px 1px 1px; background: linear-gradient(90deg, #8a6418, #ffe08a 45%, #b8862a); }
.ball svg { width: 20px; height: 20px; filter: drop-shadow(0 1px 1px rgba(0,0,0,.5)); }
[aria-current="true"] > .ball, [aria-current="true"].ball, .here > .ball {
  box-shadow: inset 0 -4px 8px rgba(0,0,0,.35), 0 0 0 2px var(--accent), 0 0 18px 4px color-mix(in srgb, var(--accent) 70%, transparent);
  animation: glow 2.4s ease-in-out infinite; }
@keyframes glow { 50% { box-shadow: inset 0 -4px 8px rgba(0,0,0,.35), 0 0 0 2px var(--accent), 0 0 28px 8px color-mix(in srgb, var(--accent) 55%, transparent); } }

/* the open night */
.night { position: fixed; inset: 0; overflow: hidden;
  background: radial-gradient(ellipse 90% 60% at 50% 0, rgba(30,90,80,.35), transparent 70%),
    radial-gradient(circle at 50% 45%, rgba(12,30,56,.96), rgba(3,8,18,.98) 75%); }
.night::before { content: ""; position: absolute; inset: -60px 0 0; pointer-events: none;
  background: radial-gradient(circle, rgba(240,246,255,.85) 0 1.4px, transparent 2px) 0 0 / 71px 63px,
    radial-gradient(circle, rgba(240,246,255,.5) 0 1px, transparent 1.5px) 23px 17px / 41px 37px;
  animation: snow 16s linear infinite; }
@keyframes snow { to { background-position: 40px 630px, 0 370px; } }
.tree { position: absolute; inset: 0; }
.tree > svg { position: absolute; left: 0; top: 0; pointer-events: none; }
.light { animation: twinkle 2.2s ease-in-out infinite alternate; }
@keyframes twinkle { from { opacity: 1; } to { opacity: .25; } }
.orn { position: absolute; display: grid; justify-items: center; gap: 5px; width: var(--w); transform: translate(-50%, -25px);
  border-radius: 14px; padding-bottom: 2px; }
.orn::before { content: ""; position: absolute; top: -18px; left: 50%; width: 1px; height: 14px; background: linear-gradient(#ffe08a00, #ffe08a); }
.orn .ball { transform-origin: 50% -16px; animation: sway 4s ease-in-out infinite alternate; animation-delay: var(--d, 0s); }
@keyframes sway { from { transform: rotate(-3deg); } to { transform: rotate(3deg); } }
.label { display: block; max-width: 100%;
  padding: 3px 8px; border-radius: 9px; background: rgba(4,12,24,.82); border: 1px solid rgba(255,255,255,.08);
  font-size: 12.5px; line-height: 1.25; text-align: center; color: var(--text); }
.label > span { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.orn[aria-pressed="true"] .label, [aria-current="true"] .label { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 55%, transparent); }
.orn[aria-pressed="true"] .ball { box-shadow: inset 0 -4px 8px rgba(0,0,0,.35), 0 0 0 3px #fff4cf, 0 0 22px 6px color-mix(in srgb, var(--accent) 60%, transparent); }
.star { position: absolute; display: grid; justify-items: center; gap: 4px; transform: translate(-50%, -34px); width: 120px; }
.star .shape { width: 64px; height: 64px; display: grid; place-items: center;
  clip-path: polygon(50% 0, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%);
  background: radial-gradient(circle at 45% 40%, #fff6cf, #ffd36b 45%, #b8862a 90%); }
.star .halo { position: absolute; top: -10px; width: 84px; height: 84px; border-radius: 50%; pointer-events: none;
  background: radial-gradient(circle, color-mix(in srgb, var(--accent) 55%, transparent), transparent 65%); animation: pulse 2.6s ease-in-out infinite; }
@keyframes pulse { 50% { transform: scale(1.18); opacity: .7; } }
.star .label { color: var(--accent); font-family: var(--heading); font-weight: 700; }
.star[aria-current="true"] .shape { filter: drop-shadow(0 0 6px #fff); }
.close { position: fixed; top: 12px; right: 12px; z-index: 5; width: 46px; height: 46px; border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent); background: rgba(6,14,28,.92); font-size: 24px; line-height: 1; }

/* a section's pages, as gift tags */
.panel { position: absolute; z-index: 4; display: grid; align-content: start; gap: 10px; overflow-y: auto; padding: 16px;
  background: linear-gradient(180deg, rgba(14,30,51,.97), rgba(7,17,31,.98));
  border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent); box-shadow: 0 18px 50px rgba(0,0,0,.55);
  animation: unwrap .35s both; }
.panel.side { top: 72px; right: 20px; width: 320px; max-height: calc(100% - 100px); border-radius: 18px; }
.panel.sheet { left: 0; right: 0; bottom: 0; max-height: 60%; border-radius: 20px 20px 0 0; padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px)); }
@keyframes unwrap { from { opacity: 0; transform: translateY(16px); } }
.panel header { display: flex; align-items: center; gap: 10px; }
.panel h2 { flex: 1; margin: 0; font: 700 18px/1.2 var(--heading); color: var(--accent); letter-spacing: .02em; }
.back { flex: none; width: 44px; height: 44px; border-radius: 50%; border: 1px solid rgba(255,255,255,.18); font-size: 22px; }
.tag { position: relative; display: flex; align-items: center; gap: 12px; width: 100%; min-height: 50px; padding: 10px 14px 10px 34px;
  text-align: left; color: #fff8ea; background: radial-gradient(circle at 16px 50%, #050b16 0 4px, #f2cf72 4.5px 6px, transparent 6.5px),
    linear-gradient(135deg, var(--paper), color-mix(in srgb, var(--paper) 60%, #000));
  clip-path: polygon(12px 0, 100% 0, 100% 100%, 12px 100%, 0 calc(100% - 12px), 0 12px);
  box-shadow: inset 0 0 0 1px rgba(255,224,138,.45); animation: unwrap .35s both; animation-delay: var(--d, 0s); }
.tag svg { width: 20px; height: 20px; flex: none; }
.tag[aria-current="page"] { box-shadow: inset 0 0 0 2px var(--accent); }
.tag[aria-current="page"]::after { content: "★"; margin-left: auto; color: var(--accent); }

/* too narrow or too short for a tree: a list of baubles */
.list { position: absolute; inset: 0; overflow-y: auto; padding: 66px 14px 24px; display: grid; align-content: start; gap: 8px;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
.list h2 { grid-column: 1 / -1; margin: 0 0 6px; font: 700 18px/1.2 var(--heading); color: var(--accent); }
.row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 4px 12px 4px 6px; border-radius: 16px;
  background: rgba(10,24,44,.85); border: 1px solid rgba(255,255,255,.08); text-align: left; }
.row .ball { width: 44px; height: 44px; flex: none; }
.row[aria-current="true"] { border-color: var(--accent); color: var(--accent); }
.sub { grid-column: 1 / -1; display: grid; gap: 8px; padding-left: 18px; }

@media (max-width: 560px) { .where span { display: none; } .mini { max-width: 50%; } }
@media (prefers-reduced-motion: reduce) {
  .night::before, .light, .orn .ball, .star .halo, [aria-current="true"] > .ball, .here > .ball, .panel, .tag { animation: none; } }
.still .night::before, .still .light, .still .orn .ball, .still .star .halo, .still [aria-current="true"] > .ball,
.still .here > .ball, .still .panel, .still .tag { animation: none; }
`;

const NS = "http://www.w3.org/2000/svg";
// the baubles' glass: crimson, emerald, sapphire, gold, violet, silver (and the icon's ink on each)
const GLASS = [["#c9202f", "#fff"], ["#1f8a5b", "#fff"], ["#2a63c9", "#fff"], ["#d9a63a", "#2a1a04"], ["#7d4bc9", "#fff"], ["#c9d3df", "#14223a"]];
const PAPER = ["#7a1420", "#145c3d", "#1d3f86", "#5a2f86"];
const BULBS = ["#ffd36b", "#fff3d6", "#ff7f6e", "#7fe0b0", "#9fd8ff"];

function el(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === "text") node.textContent = value;
    else if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

function shape(tag, attributes = {}) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function icon(markup) {
  // the icons come from Portalab (its own SVG markup)
  const holder = el("span", { "aria-hidden": "true", style: "display:grid;place-items:center" });
  holder.innerHTML = markup || "";
  return holder;
}

function ball(index, markup) {
  const [glass, ink] = GLASS[index % GLASS.length];
  return el("span", { class: "ball", style: `--glass:${glass};--ink:${ink}`, "aria-hidden": "true" }, [icon(markup)]);
}

// a little lit fir for the folded bar's button
function littleFir() {
  const svg = shape("svg", { viewBox: "0 0 56 56", "aria-hidden": "true" });
  svg.append(shape("path", { d: "M28 9 L40 25 H34 L44 38 H36 L47 49 H9 L20 38 H12 L22 25 H16 Z", fill: "#0f3a28", stroke: "#d6e4f5", "stroke-width": "1.2", "stroke-opacity": ".6" }));
  svg.append(shape("path", { d: "M28 4 L29.6 8.2 L34 8.4 L30.5 11 L31.8 15.2 L28 12.7 L24.2 15.2 L25.5 11 L22 8.4 L26.4 8.2 Z", fill: "#ffd36b" }));
  [[24, 23], [31, 28], [21, 34], [33, 36], [26, 42], [38, 45], [16, 45]].forEach(([x, y], i) => {
    svg.append(shape("circle", { cx: x, cy: y, r: 2.2, fill: BULBS[i % BULBS.length], class: "light", style: `animation-delay:${-i * 0.37}s` }));
  });
  return svg;
}

export default function mount(root, api) {
  let context = api.context;
  let open = false;
  let chosen = null;
  const style = el("style");
  document.head.append(style);

  const paint = () => {
    const c = context.colors || {};
    style.textContent = `:root{--accent:${c.accent || "#e8b84a"};--alt:${c["accent-alt"] || "#5cc99a"};` +
      `--text:${c.text || "#f4efe3"};--muted:${c["text-muted"] || "#b3c0cf"};--focus:${c.focus || "#ffe08a"};` +
      `--heading:"Sapin Display",${(context.fonts || {}).heading || "Georgia,serif"};` +
      `--body:${(context.fonts || {}).body || "system-ui,sans-serif"};}${CSS}`;
    document.documentElement.classList.toggle("still", Boolean(context.reducedMotion));
  };

  const sections = () => context.sections || [];
  const here = () => sections().find((s) => s.active) || sections()[0];
  const home = () => sections().find((s) => s.key === "home") || sections()[0];
  const strings = () => context.strings || {};

  const pick = (section) => {
    if (!section) return;
    if (section.entries.length <= 1) {
      api.navigate(section.entries[0] ? section.entries[0].key : section.key);
      chosen = null;
      setOpen(false);
      return;
    }
    chosen = chosen === section.key && open ? null : section.key;
    if (!open) setOpen(true);
    else render(chosen ? `tag:0` : `sec:${section.key}`);
  };

  const go = (entry) => {
    api.navigate(entry.key);
    chosen = null;
    setOpen(false);
  };

  // ---------------------------------------------------------------- folded
  const bar = () => {
    const section = here();
    const entry = section && section.entries.find((e) => e.active);
    const unread = (context.counts || {}).unread || 0;
    return el("div", { class: "bar" }, [
      el("button", {
        class: "fir", type: "button", "data-key": "fir",
        "aria-label": strings().open || "Open navigation", "aria-expanded": "false",
        onclick: () => { chosen = null; setOpen(true); },
      }, [littleFir(), unread ? el("span", { class: "count", text: unread > 99 ? "99+" : String(unread) }) : null]),
      el("div", { class: "where" }, [
        el("b", { text: section ? section.label : "" }),
        el("span", { text: entry ? entry.label : "" }),
      ]),
      el("div", { class: "mini", role: "list" }, sections().map((s, index) =>
        el("button", {
          type: "button", role: "listitem", title: s.label, "aria-label": s.label, "data-key": `sec:${s.key}`,
          "aria-current": s.active ? "true" : undefined, onclick: () => pick(s),
        }, [ball(index, s.icon)]))),
    ]);
  };

  // ---------------------------------------------------------------- open: the tree's geometry
  const plan = (width, height, items, wide) => {
    const itemW = width < 480 ? 104 : 112;
    const starY = 64;
    const top = starY + 30;
    const bottom = height - 64;
    const cx = width / 2;
    const half = Math.min(width / 2 - 10, (bottom - top) * 0.5 + 40, wide ? 380 : 440);
    if (width < 330 || bottom - top < 230) return null;
    const n = items.length;
    let rows = 1;
    let caps = [];
    // at least a tier per 200 pixels of height: a fir, not a single triangle
    const fewest = Math.min(4, Math.max(1, Math.floor((bottom - top) / 200)));
    for (rows = fewest; rows <= 8; rows++) {
      caps = Array.from({ length: rows }, (_, r) => Math.max(1, Math.floor((2 * half * (0.32 + 0.68 * (r + 1) / rows) * 0.92) / itemW)));
      if (caps.reduce((a, b) => a + b, 0) >= n) break;
    }
    const rowH = (bottom - top) / rows;
    if (rowH < 84 || rows > 8) return null;
    // the baubles shared out over the tiers, more where the tree is wider
    const counts = [];
    let left = n;
    let capLeft = caps.reduce((a, b) => a + b, 0);
    caps.forEach((cap, r) => {
      const share = r === rows - 1 ? left : Math.min(cap, left, Math.max(n ? 1 : 0, Math.round((left * cap) / capLeft)));
      counts.push(share);
      left -= share;
      capLeft -= cap;
    });
    const tiers = [];
    const spots = [];
    let at = 0;
    counts.forEach((count, r) => {
      const tierBottom = top + (r + 1) * rowH;
      const tierTop = top + r * rowH - (r ? rowH * 0.32 : 6);
      const w = half * (0.32 + 0.68 * (r + 1) / rows);
      tiers.push({ top: tierTop, bottom: tierBottom, w });
      const spacing = Math.min(itemW + 4, (2 * w * 0.9) / Math.max(count, 1));
      for (let k = 0; k < count; k++) {
        const dx = (k - (count - 1) / 2) * spacing;
        spots.push({ item: items[at++], x: cx + dx, y: tierBottom - rowH * 0.62 + 10 * (dx / w) * (dx / w) });
      }
    });
    return { cx, starY, top, bottom, tiers, spots, itemW: Math.min(itemW, Math.max(...counts.map((c, r) => (2 * tiers[r].w * 0.9) / Math.max(c, 1)))) };
  };

  const drawTree = (g, width, height) => {
    const svg = shape("svg", { width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
    const defs = shape("defs");
    const grad = shape("linearGradient", { id: "needles", x1: "0", x2: "1", y1: "0", y2: "0" });
    grad.append(shape("stop", { offset: "0", "stop-color": "#0a2a1c" }), shape("stop", { offset: ".55", "stop-color": "#11432d" }), shape("stop", { offset: "1", "stop-color": "#0b2e20" }));
    defs.append(grad);
    svg.append(defs);
    const last = g.tiers[g.tiers.length - 1];
    svg.append(shape("rect", { x: g.cx - 16, y: last.bottom - 6, width: 32, height: 40, rx: 4, fill: "#3a2416" }));
    svg.append(shape("ellipse", { cx: g.cx, cy: last.bottom + 40, rx: last.w * 1.1, ry: 16, fill: "rgba(214,228,245,.16)" }));
    g.tiers.slice().reverse().forEach((tier, back) => {
      const r = g.tiers.length - 1 - back;
      // a tier: its slopes, its drooping lower edge in scallops, snow along that edge
      const scallops = Math.max(3, Math.round(tier.w / 46));
      const step = (2 * tier.w) / scallops;
      let edge = `M ${g.cx + tier.w} ${tier.bottom}`;
      for (let s = 0; s < scallops; s++) {
        const x0 = g.cx + tier.w - s * step;
        edge += ` Q ${x0 - step / 2} ${tier.bottom + 16} ${x0 - step} ${tier.bottom}`;
      }
      svg.append(shape("path", { d: `M ${g.cx} ${tier.top} ${edge.replace(/^M/, "L")} Z`, fill: "url(#needles)", stroke: "#06180f", "stroke-width": 1 }));
      svg.append(shape("path", { d: edge, fill: "none", stroke: "#e6eef8", "stroke-width": 4, "stroke-linecap": "round", "stroke-opacity": ".85" }));
      svg.append(shape("path", { d: `M ${g.cx} ${tier.top + 2} L ${g.cx + tier.w * 0.92} ${tier.bottom - 2}`, stroke: "#dfe9f7", "stroke-opacity": ".35", "stroke-width": 2, fill: "none" }));
      // the garland swag across the tier, its lights twinkling in turn
      const y0 = tier.top + (tier.bottom - tier.top) * 0.42;
      const y1 = tier.bottom - 10;
      const x0 = g.cx - tier.w * 0.45;
      const x1 = g.cx + tier.w * 0.8;
      const cxq = (x0 + x1) / 2;
      const cyq = Math.max(y0, y1) + 18;
      svg.append(shape("path", { d: `M ${x0} ${y0} Q ${cxq} ${cyq} ${x1} ${y1}`, stroke: "#b8903a", "stroke-width": 1.4, fill: "none", "stroke-opacity": ".85" }));
      const lights = Math.max(5, Math.round(tier.w / 22));
      for (let i = 1; i < lights; i++) {
        const u = i / lights;
        const x = (1 - u) * (1 - u) * x0 + 2 * (1 - u) * u * cxq + u * u * x1;
        const y = (1 - u) * (1 - u) * y0 + 2 * (1 - u) * u * cyq + u * u * y1 + 3;
        const colour = BULBS[(i + r) % BULBS.length];
        svg.append(shape("circle", { cx: x, cy: y, r: 7, fill: colour, opacity: ".18", class: "light", style: `animation-delay:${-(i * 0.31 + r * 0.7)}s` }));
        svg.append(shape("circle", { cx: x, cy: y, r: 3.2, fill: colour, class: "light", style: `animation-delay:${-(i * 0.31 + r * 0.7)}s` }));
      }
    });
    return svg;
  };

  const tags = (section, delayed = true) => section.entries.map((entry, index) => el("button", {
    class: "tag", type: "button", "data-key": `tag:${index}`, "data-nav": "",
    style: `--paper:${PAPER[index % PAPER.length]};${delayed ? `--d:${index * 45}ms` : ""}`,
    "aria-current": entry.active ? "page" : undefined,
    onclick: () => go(entry),
  }, [icon(entry.icon), el("span", { text: entry.label })]));

  const big = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const list = sections();
    const top = home();
    const items = list.filter((s) => s !== top);
    const selected = list.find((s) => s.key === chosen);
    const wide = width >= 760;
    const treeWidth = wide && selected ? width - 360 : width;
    const g = plan(treeWidth, height, items, wide);
    const children = [];
    if (!g) {
      // a list of baubles: each section a row, its pages unfolding under it
      const rows = [el("h2", { text: strings().mainNav || "Navigation" })];
      list.forEach((s, index) => {
        rows.push(el("button", {
          class: "row", type: "button", "data-key": `sec:${s.key}`, "data-nav": "",
          "aria-current": s.active ? "true" : undefined,
          "aria-expanded": s.entries.length > 1 ? String(s.key === chosen) : undefined,
          onclick: () => pick(s),
        }, [ball(index, s.icon), el("span", { text: s.label })]));
        if (s.key === chosen) rows.push(el("div", { class: "sub", role: "list", "aria-label": s.label }, tags(s, false)));
      });
      children.push(el("div", { class: "list" }, rows));
    } else {
      const tree = el("div", { class: "tree" }, [drawTree(g, treeWidth, height)]);
      if (top) {
        tree.append(el("button", {
          class: "star", type: "button", "data-key": `sec:${top.key}`, "data-nav": "",
          style: `left:${g.cx}px;top:${g.starY}px`, title: top.label,
          "aria-current": top.active ? "true" : undefined,
          "aria-label": top.label,
          onclick: () => pick(top),
        }, [el("span", { class: "halo" }), el("span", { class: "shape", "aria-hidden": "true" }), el("span", { class: "label", "aria-hidden": "true" }, [el("span", { text: top.label })])]));
      }
      g.spots.forEach((spot, index) => {
        const s = spot.item;
        tree.append(el("button", {
          class: "orn", type: "button", "data-key": `sec:${s.key}`, "data-nav": "",
          style: `left:${spot.x}px;top:${spot.y}px;--w:${Math.max(64, g.itemW - 4)}px;--d:${-index * 0.53}s`,
          "aria-current": s.active ? "true" : undefined,
          "aria-pressed": s.entries.length > 1 ? String(s.key === chosen) : undefined,
          onclick: () => pick(s),
        }, [ball(list.indexOf(s), s.icon), el("span", { class: "label" }, [el("span", { text: s.label })])]));
      });
      children.push(tree);
      if (selected) {
        children.push(el("div", {
          class: `panel ${wide ? "side" : "sheet"}`, role: "group", "aria-label": selected.label,
        }, [
          el("header", {}, [
            el("h2", { text: selected.label }),
            el("button", { class: "back", type: "button", "data-key": "back", "aria-label": strings().close || "Close", text: "‹",
              onclick: () => { const key = chosen; chosen = null; render(`sec:${key}`); } }),
          ]),
          el("div", { role: "list", style: "display:grid;gap:10px" }, tags(selected)),
        ]));
      }
    }
    children.push(el("button", { class: "close", type: "button", "data-key": "close", "aria-label": strings().close || "Close", text: "×", onclick: () => setOpen(false) }));
    return el("div", { class: "night", role: "dialog", "aria-modal": "true", "aria-label": strings().mainNav || "Navigation" }, children);
  };

  // ---------------------------------------------------------------- rendering, focus, keys
  const render = (focus) => {
    const keep = focus || (root.contains(document.activeElement) ? document.activeElement.getAttribute("data-key") : null);
    paint();
    root.replaceChildren(open ? big() : bar());
    let target = keep ? root.querySelector(`[data-key="${CSS_escape(keep)}"]`) : null;
    if (!target && open && focus !== false) {
      target = root.querySelector('.tag') && chosen ? root.querySelector(".tag")
        : root.querySelector('[data-nav][aria-current="true"]') || root.querySelector("[data-nav]");
    }
    if (target && (open || keep)) {
      target.focus({ preventScroll: true });
      if (open && target.closest(".list, .panel")) target.scrollIntoView({ block: "nearest" });
    }
  };

  function setOpen(next) {
    if (open === next) return render();
    open = next;
    api.expand(open);
    render(open ? null : "fir");
  }

  const onKey = (event) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (chosen) {
        const key = chosen;
        chosen = null;
        render(`sec:${key}`);
      } else setOpen(false);
      return;
    }
    const moves = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(event.key in moves)) return;
    const inPanel = document.activeElement && document.activeElement.classList.contains("tag");
    const items = [...root.querySelectorAll(inPanel ? ".tag" : "[data-nav]:not(.tag)")];
    const at = items.indexOf(document.activeElement);
    if (!items.length) return;
    event.preventDefault();
    const next = items[(at + moves[event.key] + items.length) % items.length];
    next.focus();
  };
  document.addEventListener("keydown", onKey);
  // the frame grows when it opens and turns with the phone: the tree is drawn again for its new size
  let pending = 0;
  const onResize = () => {
    if (!open) return;
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => render());
  };
  window.addEventListener("resize", onResize);
  const stop = api.onContext((next) => {
    context = next;
    render(false);
  });
  // the pack's own font, handed by Portalab
  api.asset("CinzelDecorative-Bold.woff2").then((url) => {
    const face = new FontFace("Sapin Display", `url(${url})`, { weight: "400 900" });
    return face.load().then((loaded) => { document.fonts.add(loaded); render(false); });
  }).catch(() => {});
  render(false);
  return () => {
    stop();
    cancelAnimationFrame(pending);
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onResize);
    root.replaceChildren();
  };
}

function CSS_escape(value) {
  return String(value).replace(/["\\]/g, "\\$&");
}
