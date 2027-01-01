"""#320 — every e-mail the portal sends wears Portalab's look: the default theme's night palette (the brand's
reference: ``portalab-dark``), the site's name beside its mark, a card under the line of the ring's blues, a
clear action button, Plus Jakarta Sans titles and Inter text where the mail client has them (safe fonts
otherwise). Tables and inline styles only — what mail clients keep —, every text escaped.

#322: drawn without CSS gradients nor images (Gmail drops the former, and the latter need the portal reachable
from the internet): the brand's icon told with cells — the portal ring in its blues, the rarities' points —
and the ring's gradient as a line of stepped cells."""

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from html import escape
from typing import Any

from portalab.capabilities.i18n import SITE_TERMS

# portalab-dark (frontend/src/design-system/themes/builtin): the brand's palette
NIGHT = "#0b0e17"
CARD = "#161b2b"
BORDER = "#2b3349"
TEXT = "#eef1f8"
SOFT = "#c9cfdd"
MUTED = "#a9b2c7"
ACCENT = "#7f9cff"
ON_ACCENT = "#0b0e17"
HIGHLIGHT = "#a3b8ff"  # the ring's light end (the theme's focus)
DEEP = "#3a55d0"  # the ring's deep end (the light theme's accent)
AMBER = "#ffb547"  # the rarities, on the icon's ring: legendary, rare, epic
RARE = "#5cb4ff"
VIOLET = "#c48dff"
RING = (HIGHLIGHT, ACCENT, DEEP)
TITLE_FONT = "'Plus Jakarta Sans', 'Inter', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
FONT = "'Inter', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
FONT_LINK = (
    '<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700;800'
    '&family=Inter:wght@400;600;700&display=swap" rel="stylesheet">'
)
URL = re.compile(r"(https?://[^\s<]+)")


@dataclass(frozen=True, slots=True)
class Brand:
    """Who sends: the site's name, and its public address (the links' and pictures' base)."""

    name: str = "Portalab"
    portal: str = ""

    def link(self, route: str | None) -> str:
        if not route:
            return ""
        return route if route.startswith(("http://", "https://")) else f"{self.portal.rstrip('/')}{route}"


async def site_brand(provider: Callable[[str], Any | None], portal: str, language: str) -> Brand:
    """The site's own name (the one its catalogs say instead of « Portalab »), and its public address."""
    terms = provider(SITE_TERMS)
    name = None
    if terms is not None:
        try:
            await terms.refresh()
            name = terms.terms(language).name
        except Exception:
            name = None
    return Brand(name=name or "Portalab", portal=portal)


def _style(
    size: int, *, weight: int = 400, color: str = TEXT, line: float = 1.55, title: bool = False
) -> str:
    return (
        f"font-family:{TITLE_FONT if title else FONT};font-size:{size}px;font-weight:{weight};"
        f"line-height:{line};color:{color};margin:0"
    )


def mix(a: str, b: str, share: float) -> str:
    one = [int(a[i : i + 2], 16) for i in (1, 3, 5)]
    two = [int(b[i : i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{round(x + (y - x) * share):02x}" for x, y in zip(one, two, strict=True))


def ring_line(steps: int = 24, height: int = 4, colors: Sequence[str] = RING) -> str:
    """The ring's gradient as a line of stepped cells — a gradient every mail client draws."""
    cells = []
    for index in range(steps):
        at = index / (steps - 1) * (len(colors) - 1)
        low = min(int(at), len(colors) - 2)
        color = mix(colors[low], colors[low + 1], at - low)
        cells.append(
            f'<td height="{height}" bgcolor="{color}" style="height:{height}px;line-height:{height}px;'
            f'font-size:0;background:{color}">&nbsp;</td>'
        )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="border-collapse:collapse"><tr>{"".join(cells)}</tr></table>'
    )


def rarities() -> str:
    """The icon's points — legendary, rare, epic — before a line."""
    return "".join(
        f'<span style="color:{color};font-size:10px;letter-spacing:2px">●</span>'
        for color in (AMBER, RARE, VIOLET)
    )


def paragraphs(text: str) -> str:
    """Plain text as paragraphs: blank lines part them, line breaks stay, addresses become links."""
    out = []
    for block in re.split(r"\n\s*\n", text.strip()):
        safe = escape(block).replace("\n", "<br>")
        safe = URL.sub(
            lambda m: (
                f'<a href="{m.group(1)}" style="color:{ACCENT};text-decoration:underline">{m.group(1)}</a>'
            ),
            safe,
        )
        out.append(f'<p style="{_style(15, color=SOFT)};margin:0 0 14px">{safe}</p>')
    return "".join(out)


def button(label: str, href: str) -> str:
    return (
        f'<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 4px"><tr>'
        f'<td bgcolor="{ACCENT}" style="background:{ACCENT};border-radius:999px">'
        f'<a href="{escape(href)}" style="display:inline-block;padding:12px 24px;'
        f"{_style(15, weight=700, color=ON_ACCENT, title=True)};"
        f'text-decoration:none;border-radius:999px">{escape(label)} →</a></td></tr></table>'
    )


def items_list(items: Sequence[str]) -> str:
    rows = "".join(
        f'<tr><td width="18" valign="top" style="padding:9px 0;color:{ACCENT};font-size:14px">●</td>'
        f'<td style="padding:8px 0;border-bottom:1px solid {BORDER};{_style(15, color=TEXT)}">'
        f"{escape(item)}</td></tr>"
        for item in items
    )
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{rows}</table>'


def explained(rows: Sequence[tuple[str, str]]) -> str:
    """Issue 684: a list whose lines may each carry their explanation, smaller, underneath."""
    lines = "".join(
        f'<tr><td style="padding:10px 0;border-bottom:1px solid {BORDER};{_style(15, color=TEXT)}">'
        f"<strong>{escape(line)}</strong>"
        + (f'<br><span style="{_style(14, color=SOFT)}">{escape(why)}</span>' if why else "")
        + "</td></tr>"
        for line, why in rows
    )
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{lines}</table>'


def excerpt(text: str, limit: int = 500) -> str:
    """Issue 398: someone's words for a notification — their first lines in whole words, the rest in the
    portal."""
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + " …"


def facts(rows: Sequence[tuple[str, str]]) -> str:
    """Issue 398: what a notification is about, as label / value lines (a price, a level, a severity…)."""
    if not rows:
        return ""
    lines = "".join(
        f'<tr><td valign="top" style="padding:9px 14px 9px 0;border-bottom:1px solid {BORDER};'
        f'{_style(13, color=MUTED)};white-space:nowrap">{escape(label)}</td>'
        f'<td valign="top" style="padding:9px 0;border-bottom:1px solid {BORDER};'
        f'{_style(15, weight=600, color=TEXT)}">{escape(value)}</td></tr>'
        for label, value in rows
    )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 16px">'
        f"{lines}</table>"
    )


def chips(items: Sequence[str]) -> str:
    """Issue 398: what was won, as the interface shows it (« +120 XP », « +15 Coins »)."""
    if not items:
        return ""
    cells = "".join(
        f'<td style="padding:0 8px 8px 0"><span style="display:inline-block;padding:6px 12px;'
        f"border-radius:999px;background:{NIGHT};border:1px solid {BORDER};"
        f'{_style(14, weight=700, color=AMBER)}">{escape(item)}</span></td>'
        for item in items
    )
    return (
        f'<table role="presentation" cellpadding="0" cellspacing="0" style="margin:2px 0 12px">'
        f"<tr>{cells}</tr></table>"
    )


def quote(text: str) -> str:
    """Issue 398: words someone wrote (a reply, a comment, a note) — set apart, escaped, and with no link
    made from them: an address a member typed never becomes a button in the portal's own e-mail."""
    if not text.strip():
        return ""
    safe = escape(text.strip()).replace("\n", "<br>")
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 16px">'
        f'<tr><td width="3" bgcolor="{ACCENT}" style="background:{ACCENT};border-radius:3px;font-size:0">'
        f'&nbsp;</td><td style="padding:10px 16px;background:{NIGHT};{_style(15, color=SOFT)}">{safe}</td>'
        "</tr></table>"
    )


def code(value: str) -> str:
    return (
        f'<p style="margin:18px 0;padding:14px 18px;background:{NIGHT};border:1px solid {BORDER};'
        f"border-radius:12px;font-family:'SFMono-Regular', Consolas, monospace;font-size:20px;"
        f'letter-spacing:2px;color:{AMBER};text-align:center">{escape(value)}</p>'
    )


def mark(brand: Brand) -> str:
    """The brand's icon told with cells: the portal ring in its blue on the night tile, its amber point —
    then the site's name."""
    ring = (
        f'<table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>'
        f'<td width="14" height="14" style="width:14px;height:14px;border:3px solid {ACCENT};'
        f'border-top-color:{HIGHLIGHT};border-bottom-color:{DEEP};border-radius:50%;font-size:0;line-height:0">'
        "&nbsp;</td></tr></table>"
    )
    return (
        f'<table role="presentation" cellpadding="0" cellspacing="0"><tr>'
        f'<td width="40" height="40" align="center" valign="middle" bgcolor="{CARD}" style="width:40px;'
        f'height:40px;border-radius:12px;background:{CARD};border:1px solid {BORDER}">{ring}</td>'
        f'<td valign="top" style="padding:2px 0 0 0;color:{AMBER};font-size:9px;line-height:9px">●</td>'
        f'<td style="padding-left:10px;{_style(18, weight=800, color=TEXT, line=1.2, title=True)}">'
        f"{escape(brand.name)}</td>"
        "</tr></table>"
    )


def dress(
    brand: Brand,
    *,
    title: str,
    body_html: str,
    kicker: str | None = None,
    note: str | None = None,
    manage: tuple[str, str] | None = None,
    language: str = "en",
    preheader: str | None = None,
) -> str:
    """An e-mail page in Portalab's look around ``body_html`` (already safe markup)."""
    head = (
        f'<p style="{_style(12, weight=700, color=HIGHLIGHT)};letter-spacing:1.5px;text-transform:uppercase;'
        f'margin:0 0 10px">{rarities()}&nbsp; {escape(kicker)}</p>'
        if kicker
        else ""
    )
    footer = []
    if note:
        footer.append(escape(note))
    if manage:
        footer.append(
            f'<a href="{escape(manage[1])}" style="color:{ACCENT};text-decoration:none;font-weight:600">'
            f"{escape(manage[0])}</a>"
        )
    return (
        f'<!doctype html><html lang="{escape(language)}"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">'
        f"<title>{escape(title)}</title>{FONT_LINK}</head>"
        f'<body style="margin:0;padding:0;background:{NIGHT};-webkit-text-size-adjust:100%">'
        f'<div style="display:none;max-height:0;overflow:hidden">{escape(preheader or title)}</div>'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{NIGHT}" '
        f'style="background:{NIGHT}"><tr><td align="center" style="padding:28px 12px 36px">'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">'
        f'<tr><td style="padding:0 4px 18px">{mark(brand)}</td></tr>'
        f'<tr><td bgcolor="{CARD}" style="background:{CARD};border:1px solid {BORDER};border-radius:18px;'
        f'overflow:hidden">'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">'
        f"<tr><td>{ring_line()}</td></tr>"
        f'<tr><td style="padding:28px 28px 26px;{_style(15, color=SOFT)}">{head}'
        f'<h1 style="{_style(24, weight=800, color=TEXT, line=1.25, title=True)};margin:0 0 16px">'
        f"{escape(title)}</h1>"
        f"{body_html}</td></tr></table></td></tr>"
        f'<tr><td align="center" style="padding:20px 16px 0;{_style(12, color=MUTED, line=1.7)}">'
        f"{'<br>'.join(footer)}</td></tr>"
        "</table></td></tr></table></body></html>"
    )


# --- issue 538: a livelier e-mail's blocks (a level reached, a purchase) — the same look, tables only ---
GREEN = "#4fd18b"  # the theme's « available » state
# Portalab's own icons, as pictures (``scripts/render_email_icons.mjs``) — they travel in each e-mail
ICON_PREFIX = "/api/v1/notifications/email-icons/"


def icon(name: str, size: int = 20) -> str:
    """One of the e-mails' icons (never an emoji): a picture embedded in the e-mail."""
    return (
        f'<img src="{ICON_PREFIX}{escape(name)}.png" width="{size}" height="{size}" alt="" '
        f'style="display:block;width:{size}px;height:{size}px;border:0;outline:none">'
    )


RARITY_COLORS = {"common": MUTED, "rare": RARE, "epic": VIOLET, "legendary": AMBER}


def section(label: str) -> str:
    """A small heading over a block, as the card's kicker."""
    return (
        f'<p style="{_style(12, weight=700, color=HIGHLIGHT)};letter-spacing:1.2px;text-transform:uppercase;'
        f'margin:22px 0 10px">{escape(label)}</p>'
    )


def bar(share: float, height: int = 10, steps: int = 30) -> str:
    """A progress bar: the ring's blues up to ``share``, the border's grey after — stepped cells."""
    filled = max(0, min(steps, round(share * steps)))
    cells = []
    for index in range(steps):
        if index < filled:
            at = index / max(1, steps - 1) * (len(RING) - 1)
            low = min(int(at), len(RING) - 2)
            color = mix(RING[low], RING[low + 1], at - low)
        else:
            color = BORDER
        cells.append(
            f'<td height="{height}" bgcolor="{color}" style="height:{height}px;line-height:{height}px;'
            f'font-size:0;background:{color}">&nbsp;</td>'
        )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="border-collapse:separate;border-radius:999px;overflow:hidden"><tr>{"".join(cells)}</tr></table>'
    )


def _disc(size: int, border: str, text: str, color: str, font: int, top: str, bottom: str) -> str:
    """A round badge of its own size (a table of its own: a neighbour's height never stretches it)."""
    return (
        f'<table role="presentation" cellpadding="0" cellspacing="0"><tr>'
        f'<td width="{size}" height="{size}" align="center" valign="middle" style="width:{size}px;'
        f"height:{size}px;border-radius:50%;border:{border};border-top-color:{top};"
        f"border-bottom-color:{bottom};background:{CARD};"
        f'{_style(font, weight=800, color=color, line=1, title=True)}">{escape(text)}</td></tr></table>'
    )


def level_badges(before: str, after: str, label: str) -> str:
    """The level left (small, quiet) → the level reached (large, in the ring's blues)."""
    old = _disc(52, f"2px solid {BORDER}", before, MUTED, 20, BORDER, BORDER)
    new = _disc(88, f"5px solid {ACCENT}", after, TEXT, 38, HIGHLIGHT, DEEP)
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{NIGHT}" '
        f'style="background:{NIGHT};border:1px solid {BORDER};border-radius:16px;margin:4px 0 6px">'
        f'<tr><td align="center" style="padding:20px 16px 18px">'
        f'<p style="{_style(12, weight=700, color=MUTED)};letter-spacing:2px;text-transform:uppercase;'
        f'margin:0 0 12px">{escape(label)}</p>'
        f'<table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>'
        f'<td valign="middle">{old}</td>'
        f'<td valign="middle" style="padding:0 14px;{_style(26, weight=700, color=ACCENT, line=1)}">→</td>'
        f'<td valign="middle">{new}</td>'
        f"</tr></table></td></tr></table>"
    )


def progress(share: float | None, left: str, right: str) -> str:
    """How far into the next level: the bar (when the share is known), what is left, the total."""
    line = f'<tr><td colspan="2" style="padding:0 0 8px">{bar(share)}</td></tr>' if share is not None else ""
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0 4px">'
        f"{line}"
        f'<tr><td style="{_style(13, weight=600, color=TEXT)}">{escape(left)}</td>'
        f'<td align="right" style="{_style(13, color=MUTED)}">{escape(right)}</td></tr></table>'
    )


def stat_tiles(
    tiles: Sequence[tuple[str, str, str | None, str | None]], verdict_icon: str | None = None
) -> str:
    """Side by side figures: (label, value, a short verdict under it, the verdict's colour); the verdicts
    may carry an icon."""
    if not tiles:
        return ""
    cells = []
    lead = (
        f'<img src="{ICON_PREFIX}{escape(verdict_icon)}.png" width="12" height="12" alt="" '
        f'style="width:12px;height:12px;border:0;vertical-align:-1px;margin-right:5px">'
        if verdict_icon
        else ""
    )
    for index, (label, value, verdict, color) in enumerate(tiles):
        under = (
            f'<p style="margin:8px 0 0"><span style="display:inline-block;padding:3px 10px;'
            f"border-radius:999px;background:{mix(color or ACCENT, NIGHT, 0.75)};"
            f'{_style(12, weight=700, color=color or ACCENT, line=1.4)}">{lead}{escape(verdict)}</span></p>'
            if verdict
            else ""
        )
        gap = "padding-left:6px" if index else "padding-right:6px"
        cells.append(
            f'<td width="{100 // len(tiles)}%" valign="top" style="{gap}">'
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{NIGHT}" '
            f'style="background:{NIGHT};border:1px solid {BORDER};border-radius:14px"><tr>'
            f'<td style="padding:14px 16px"><p style="{_style(12, color=MUTED)}">{escape(label)}</p>'
            f'<p style="{_style(22, weight=800, color=TEXT, line=1.3, title=True)};margin:4px 0 0">'
            f"{escape(value)}</p>{under}</td></tr></table></td>"
        )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 4px">'
        f"<tr>{''.join(cells)}</tr></table>"
    )


def unlocked_rows(rows: Sequence[tuple[str, str, str, str | None]]) -> str:
    """What a moment unlocked: (its icon's name, what kind, its name, its rarity colour) per line."""
    if not rows:
        return ""
    lines = "".join(
        f'<tr><td width="36" valign="middle" style="padding:8px 0">{icon(glyph, 22)}</td>'
        f'<td valign="middle" style="padding:8px 0;border-bottom:1px solid {BORDER}">'
        f'<p style="{_style(12, color=MUTED, line=1.3)}">{escape(kind)}</p>'
        f'<p style="{_style(15, weight=700, color=color or TEXT, line=1.35)}">{escape(name)}</p></td></tr>'
        for glyph, kind, name, color in rows
    )
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{lines}</table>'


def product_card(name: str, glyph: str, rarity: str, rarity_label: str, kind_label: str) -> str:
    """A product as the shop shows it: its rarity's colours around it, its kind's icon, its name."""
    color = RARITY_COLORS.get(rarity, MUTED)
    tile = mix(color, NIGHT, 0.7)
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{NIGHT}" '
        f'style="background:{NIGHT};border:1px solid {mix(color, BORDER, 0.35)};border-radius:16px;'
        f'overflow:hidden;margin:4px 0 6px">'
        f"<tr><td>{ring_line(height=4, colors=(color, mix(color, HIGHLIGHT, 0.5), color))}</td></tr>"
        f'<tr><td style="padding:18px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>'
        f'<td width="72" height="72" align="center" valign="middle" bgcolor="{tile}" style="width:72px;'
        f'height:72px;border-radius:16px;background:{tile}">'
        f'<table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr><td>{icon(glyph, 36)}'
        f"</td></tr></table></td>"
        f'<td valign="middle" style="padding-left:16px">'
        f'<p style="{_style(19, weight=800, color=TEXT, line=1.3, title=True)}">{escape(name)}</p>'
        f'<p style="margin:8px 0 0"><span style="display:inline-block;padding:3px 10px;border-radius:999px;'
        f"background:{mix(color, NIGHT, 0.78)};border:1px solid {mix(color, NIGHT, 0.4)};"
        f'{_style(12, weight=700, color=color, line=1.4)}">{escape(rarity_label)}</span>&nbsp;'
        f'<span style="display:inline-block;padding:3px 10px;border-radius:999px;border:1px solid {BORDER};'
        f'{_style(12, weight=600, color=SOFT, line=1.4)}">{escape(kind_label)}</span></p>'
        f"</td></tr></table></td></tr></table>"
    )


def price_block(label: str, price: str, *, before: str | None, badge: str | None, saved: str | None) -> str:
    """What was paid, large — with a reduction: the full price struck beside it, and the saving."""
    struck = (
        f'<span style="{_style(15, color=MUTED, line=1.6)};text-decoration:line-through">'
        f"{escape(before)}</span>&nbsp;&nbsp;"
        if before
        else ""
    )
    tag = (
        f'<span style="display:inline-block;padding:3px 12px;border-radius:999px;background:{AMBER};'
        f'{_style(13, weight=800, color=ON_ACCENT, line=1.4)}">{escape(badge)}</span>'
        if badge
        else ""
    )
    reduction = f'<p style="margin:8px 0 0">{struck}{tag}</p>' if struck or tag else ""
    gain = (
        f'<p style="{_style(14, weight=700, color=GREEN)};margin:10px 0 0">'
        f'<img src="{ICON_PREFIX}check.png" width="14" height="14" alt="" style="width:14px;height:14px;'
        f'border:0;vertical-align:-2px;margin-right:6px">{escape(saved)}</p>'
        if saved
        else ""
    )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{NIGHT}" '
        f'style="background:{NIGHT};border:1px solid {BORDER};border-radius:16px;margin:10px 0 6px"><tr>'
        f'<td style="padding:16px 18px"><p style="{_style(12, color=MUTED)}">{escape(label)}</p>'
        f'<p style="{_style(28, weight=800, color=TEXT, line=1.25, title=True)};margin:4px 0 0">'
        f"{escape(price)}</p>{reduction}{gain}</td></tr></table>"
    )
