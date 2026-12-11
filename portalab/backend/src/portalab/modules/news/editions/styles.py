"""Issue 611 — an edition's **style**: the same sections drawn as a comic strip, a neon screen, a pastel
picture book, cinema tickets, an album of instant photos or a magazine. E-mail first: tables, inline styles
and
solid colours only — no shadow, rotation, gradient, positioning nor background image the mail clients drop;
a comic's shadow is a thicker border, a neon's glow a bright one, a ticket's tear a dashed line. A style's
display font is a bonus where the mail client loads it (Apple Mail, the portal's page), a close system font
elsewhere."""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from html import escape
from typing import TYPE_CHECKING, Any, Literal

from portalab.modules.news.editions.template import Palette, Section, TemplateDefinition

Style = Literal["standard", "comic", "neon", "pastel", "ticket", "polaroid", "magazine"]
STYLES: tuple[Style, ...] = ("standard", "comic", "neon", "pastel", "ticket", "polaroid", "magazine")
INK = "#111111"


def _family(kind: str) -> str:
    return {"episode": "series", "season": "series", "track": "album", "music": "album"}.get(kind, kind)


def _cut(text: str | None, length: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= length else text[: length - 1].rstrip() + "…"


@dataclass(frozen=True)
class Look:
    """What a style draws with: its display font (and the web font it hopes for), a colour per kind (and a
    softer one, a pastel's card), a sign per kind."""

    title_font: str
    link: str = ""
    kinds: Mapping[str, str] = field(default_factory=dict)
    soft: Mapping[str, str] = field(default_factory=dict)
    signs: Mapping[str, str] = field(default_factory=dict)


def _fonts(*families: str) -> str:
    return (
        f'<link href="https://fonts.googleapis.com/css2?{"&".join("family=" + f for f in families)}'
        '&display=swap" rel="stylesheet">'
    )


LOOKS: dict[str, Look] = {
    "comic": Look(
        "'Bangers', 'Arial Black', Impact, 'Helvetica Neue', sans-serif",
        _fonts("Bangers"),
        {
            "movie": "#ffd23f",
            "series": "#3bceac",
            "book": "#ee4266",
            "audiobook": "#ff9f1c",
            "game": "#8c6cff",
            "album": "#ff6fb5",
        },
    ),
    "neon": Look(
        "'Trebuchet MS', 'Segoe UI', Verdana, sans-serif",
        "",
        {
            "movie": "#ff2a6d",
            "series": "#05d9e8",
            "book": "#f9c80e",
            "audiobook": "#7cff6b",
            "game": "#e040fb",
            "album": "#ff9e00",
        },
    ),
    "pastel": Look(
        "'Nunito', 'Trebuchet MS', 'Segoe UI', Verdana, sans-serif",
        _fonts("Nunito:wght@700;900"),
        {
            "movie": "#c93f62",
            "series": "#2f7fb5",
            "book": "#2e8a4c",
            "audiobook": "#1f8a80",
            "game": "#b85c12",
            "album": "#9440ba",
        },
        {
            "movie": "#ffd6e0",
            "series": "#d4f0ff",
            "book": "#d9f5df",
            "audiobook": "#d6f5f1",
            "game": "#ffe6cc",
            "album": "#f3dcff",
        },
        {
            "movie": "🎬",
            "series": "📺",
            "book": "📚",
            "audiobook": "🎧",
            "game": "🎮",
            "album": "🎵",
        },
    ),
    "ticket": Look(
        "'Oswald', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif",
        _fonts("Oswald:wght@500;700"),
        {
            "movie": "#b23a48",
            "series": "#2a6f97",
            "book": "#3f7d4e",
            "audiobook": "#6a4c93",
            "game": "#c06014",
            "album": "#8c2f6e",
        },
    ),
    "polaroid": Look(
        "'Caveat', 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive",
        _fonts("Caveat:wght@700"),
        {
            "movie": "#f2d64b",
            "series": "#8fd0e3",
            "book": "#a9d98f",
            "audiobook": "#f4b6c2",
            "game": "#ffbe7d",
            "album": "#cdb0ff",
        },
    ),
    "magazine": Look(
        "'Playfair Display', Georgia, 'Times New Roman', serif",
        _fonts("Playfair+Display:ital,wght@0,700;0,900;1,400"),
    ),
}

GOLD = "#e8c872"
NEON_PINK, NEON_CYAN, NEON_VIOLET, NEON_GOLD = "#ff2a6d", "#05d9e8", "#d300c5", "#f9c80e"


class Styled:
    """The drawing's styled parts — mixed into the edition's drawing, whose helpers they use."""

    tpl: TemplateDefinition
    p: Palette
    t: Callable[[str, Mapping[str, Any] | None], str]
    font: str
    r: int
    snap: Mapping[str, Any]

    if TYPE_CHECKING:

        def picture(self, image_id: str | None) -> str | None: ...
        def link(self, route: str | None) -> str: ...
        def meta(self, item: Mapping[str, Any]) -> str: ...
        def kind(self, kind: str | None) -> str: ...
        def cover(self, item: Mapping[str, Any], width: int, *, ratio: float = 1.5) -> str: ...
        def text_style(
            self, size: int, *, weight: int = 400, color: str | None = None, line: float = 1.45
        ) -> str: ...

    # --- what every style needs -------------------------------------------------------------------------
    @property
    def style(self) -> str:
        return self.tpl.style

    @property
    def look(self) -> Look | None:
        return LOOKS.get(self.style)

    def styled(self) -> bool:
        return self.look is not None

    def tint(self, item: Mapping[str, Any] | None) -> str:
        look = self.look
        kind = _family(str((item or {}).get("kind") or ""))
        return (look.kinds.get(kind) if look else None) or self.p.accent

    def softened(self, item: Mapping[str, Any]) -> str:
        look = self.look
        return (look.soft.get(_family(str(item.get("kind") or ""))) if look else None) or self.p.surface

    def display(self, size: int, *, color: str | None = None, weight: int = 700, line: float = 1.15) -> str:
        """The style's display font (titles, headings)."""
        font = self.look.title_font if self.look else self.font
        return (
            f"font-family:{font};font-size:{size}px;font-weight:{weight};line-height:{line};"
            f"color:{color or self.p.text};margin:0"
        )

    def named(self, item: Mapping[str, Any], style: str) -> str:
        title = escape(str(item.get("title") or ""))
        href = self.link(item.get("route"))
        color = next((p.split(":", 1)[1] for p in style.split(";") if p.startswith("color:")), self.p.text)
        inner = (
            f'<a href="{escape(href)}" style="color:{color};text-decoration:none">{title}</a>'
            if href
            else title
        )
        return f'<p style="{style}">{inner}</p>'

    def image(self, item: Mapping[str, Any], width: int, frame: str = "", *, wide: bool = False) -> str:
        """Its poster (or, ``wide``, its backdrop) at ``width`` pixels, in ``frame`` (CSS of the border)."""
        source = self.picture(item.get("backdrop" if wide else "picture"))
        if not source:
            return "" if wide else self.cover(item, width)
        size = "width:100%;height:auto" if wide else f"width:{width}px;max-width:{width}px;height:auto"
        tag = (
            f'<img src="{escape(source)}" alt="{escape(str(item.get("title") or ""))}" width="{width}" '
            f'style="display:block;{size};{frame or "border:0"}">'
        )
        href = self.link(item.get("route"))
        return f'<a href="{escape(href)}" style="text-decoration:none">{tag}</a>' if href else tag

    def words(self, item: Mapping[str, Any], section: Section, length: int) -> str:
        text = item.get("overview") or item.get("summary")
        return escape(_cut(str(text), length)) if section.overview and text else ""

    def score(self, item: Mapping[str, Any]) -> str:
        return f"{float(item['rating']):.1f}" if item.get("rating") else ""

    def row(self, inner: str, *, bottom: int = 18) -> str:
        return f'<tr><td style="padding:0 0 {bottom}px">{inner}</td></tr>'

    @staticmethod
    def table(inner: str, style: str = "", *, attrs: str = "") -> str:
        return (
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" {attrs}'
            f'style="border-collapse:separate;{style}">{inner}</table>'
        )

    # --- the page's frame ---------------------------------------------------------------------------------
    def card_border(self) -> str:
        """A section's card, as the style frames it."""
        if self.style == "comic":
            return f"border:3px solid {INK};border-right-width:7px;border-bottom-width:7px;"
        if self.style == "neon":
            return f"border:2px solid {NEON_VIOLET};"
        if self.style == "pastel":
            return "border:0;"
        if self.style == "ticket":
            return f"border:2px dashed {GOLD};"
        return f"border:1px solid {self.p.border};"

    def styled_header(self) -> str:
        site = escape(str(self.snap.get("site") or "Portalab"))
        title = escape(str(self.snap.get("headline") or self.snap.get("title") or ""))
        period = escape(str(self.snap.get("period_label") or ""))
        tagline = escape(self.tpl.tagline)
        if self.style == "comic":
            pill = (
                '<table role="presentation" cellpadding="0" cellspacing="0" align="center" '
                'style="margin:12px '
                f'auto 0"><tr><td style="background:#ffffff;border:3px solid {INK};border-radius:999px;'
                f'padding:4px 14px;{self.text_style(14, weight=700, color=INK)}">{period}</td></tr></table>'
            )
            inner = (
                f'<tr><td align="center" style="padding:20px 18px">'
                f'<p style="{self.display(16, color=INK)};letter-spacing:2px;text-transform:uppercase">'
                f"{site}</p>"
                f'<p style="{self.display(36, color="#ffffff", line=1.05)};letter-spacing:1px;'
                f'text-transform:uppercase;margin-top:6px">{title}</p>'
                + (
                    f'<p style="{self.display(20, color=INK)};margin-top:6px">{tagline}</p>'
                    if tagline
                    else ""
                )
                + f"{pill}</td></tr>"
            )
            return self.row(
                self.table(inner, f"background:{self.p.accent};{self.card_border()}border-radius:18px"),
                bottom=22,
            )
        if self.style == "neon":
            line = "".join(
                f'<td height="3" style="background:{c};font-size:0;line-height:0">&nbsp;</td>'
                for c in (NEON_PINK, NEON_VIOLET, NEON_CYAN)
            )
            return (
                f'<tr><td align="center" style="padding:20px 0 22px">'
                f'<p style="{self.display(38, color=NEON_PINK, weight=800, line=1.05)};letter-spacing:4px;'
                f'text-transform:uppercase">{site}</p>'
                f'<p style="{self.text_style(12, weight=700, color=NEON_CYAN)};letter-spacing:2px;'
                f'text-transform:uppercase;margin-top:10px">◄◄ {period} ►►</p>'
                f'<p style="{self.display(20, color="#ffffff")};margin-top:12px">{title}</p>'
                + (
                    f'<p style="{self.text_style(13, color=self.p.muted)};margin-top:4px">{tagline}</p>'
                    if tagline
                    else ""
                )
                + '<table role="presentation" width="80%" cellpadding="0" cellspacing="0" '
                'style="margin:16px auto '
                f'0"><tr>{line}</tr></table></td></tr>'
            )
        if self.style == "pastel":
            inner = (
                f'<tr><td align="center" style="padding:20px 18px">'
                f'<p style="font-size:32px;line-height:1.2;margin:0">🌈 ⭐ 🎈</p>'
                f'<p style="{self.display(26, color=self.p.accent, weight=900, line=1.2)};margin-top:6px">'
                f"{title}</p>"
                f'<p style="{self.text_style(14, weight=700, color=self.p.muted)};margin-top:4px">'
                f"{period}</p>"
                + (
                    f'<p style="{self.text_style(14, color=self.p.muted)};margin-top:4px">{tagline}</p>'
                    if tagline
                    else ""
                )
                + "</td></tr>"
            )
            return self.row(self.table(inner, "background:#ffffff;border-radius:28px"))
        if self.style == "ticket":
            return (
                f'<tr><td align="center" style="padding:14px 0 22px">'
                f'<p style="{self.text_style(14, color=GOLD)};letter-spacing:8px">★ ★ ★ ★ ★</p>'
                f'<p style="{self.display(34, color="#ffffff")};letter-spacing:2px;text-transform:uppercase;'
                f'margin-top:6px">{title}</p>'
                f'<p style="{self.display(14, color=GOLD, weight=500)};letter-spacing:2px;'
                "text-transform:uppercase;"
                f'margin-top:6px">{site} · {period}</p>'
                + (
                    f'<p style="{self.text_style(13, color=GOLD)};margin-top:4px">{tagline}</p>'
                    if tagline
                    else ""
                )
                + "</td></tr>"
            )
        if self.style == "polaroid":
            return (
                f'<tr><td align="center" style="padding:10px 0 20px">'
                f'<p style="{self.display(40, color=self.p.text, line=1.1)}">{title}</p>'
                f'<p style="{self.text_style(13, color=self.p.muted)};letter-spacing:2px;'
                "text-transform:uppercase;"
                f'margin-top:6px">{site} · {period}</p>'
                + (
                    f'<p style="{self.display(22, color=self.p.accent)};margin-top:4px">{tagline}</p>'
                    if tagline
                    else ""
                )
                + "</td></tr>"
            )
        # magazine: a masthead between rules
        return (
            f'<tr><td align="center" style="border-top:6px solid {self.p.text};border-bottom:1px solid '
            f'{self.p.text};padding:14px 0 12px">'
            f'<p style="{self.display(44, weight=900, line=1)};letter-spacing:-1px">{site}</p>'
            f'<p style="{self.text_style(11, weight=700, color=self.p.accent)};letter-spacing:4px;'
            f'text-transform:uppercase;margin-top:8px">{period}</p>'
            f'<p style="{self.display(20, line=1.25)};font-style:italic;margin-top:8px">{title}</p>'
            + (
                f'<p style="{self.text_style(13, color=self.p.muted)};margin-top:4px">{tagline}</p>'
                if tagline
                else ""
            )
            + '</td></tr><tr><td style="height:20px;font-size:0;line-height:0">&nbsp;</td></tr>'
        )

    def styled_heading(self, text: str, items: Sequence[Mapping[str, Any]]) -> str:
        """A section's title, as the style writes it — in the colour of what it lists."""
        title = escape(text)
        tint = self.tint(items[0] if items else None)
        if self.style == "comic":
            box = (
                '<table role="presentation" cellpadding="0" cellspacing="0"><tr><td '
                f'style="background:{tint};'
                f"border:3px solid {INK};border-right-width:6px;border-bottom-width:6px;border-radius:10px;"
                f"padding:3px 14px;{self.display(26, color=INK)};letter-spacing:1px;"
                'text-transform:uppercase">'
                f"{title}</td></tr></table>"
            )
        elif self.style == "neon":
            box = (
                f'<p style="{self.display(19, color="#ffffff", weight=700)};letter-spacing:3px;'
                f'text-transform:uppercase"><span style="color:{tint}">▶</span> {title}</p>'
            )
        elif self.style == "pastel":
            sign = (
                self.look.signs.get(_family(str(items[0].get("kind") or ""))) if items and self.look else None
            )
            box = f'<p style="{self.display(22, color=tint, weight=900)}">{sign or "✨"} {title}</p>'
        elif self.style == "ticket":
            box = (
                f'<p style="{self.display(20, color=GOLD, weight=500)};letter-spacing:3px;'
                "text-transform:uppercase;"
                f'border-bottom:1px solid {GOLD};padding-bottom:6px">{title}</p>'
            )
        elif self.style == "polaroid":
            box = f'<p style="{self.display(30, color=self.p.text)}">{title} ✎</p>'
        else:  # magazine
            box = (
                f'<p style="{self.text_style(12, weight=800, color=self.p.accent)};letter-spacing:4px;'
                f'text-transform:uppercase">— {title}</p>'
            )
        return f'<tr><td style="padding:8px 0 12px">{box}</td></tr>'

    # --- a title, as each style lays it out -----------------------------------------------------------------
    def styled_card(self, item: Mapping[str, Any], section: Section, rank: int) -> str:
        return {
            "comic": self.comic_card,
            "neon": self.neon_card,
            "pastel": self.pastel_card,
            "ticket": self.ticket_card,
            "polaroid": self.polaroid_card,
            "magazine": self.brief,
        }.get(self.style, self.comic_card)(item, section, rank)

    def comic_card(self, item: Mapping[str, Any], section: Section, rank: int) -> str:
        tint = self.tint(item)
        chip = (
            f'<span style="display:inline-block;background:{tint};border:2px solid {INK};border-radius:6px;'
            f'padding:1px 8px;{self.display(14, color=INK)};letter-spacing:1px;text-transform:uppercase">'
            f"{escape(self.kind(item.get('kind')))} !</span>"
        )
        rating = (
            f'<p style="margin:6px 0 0"><span style="display:inline-block;background:{INK};color:#ffd23f;'
            f'border-radius:999px;padding:2px 10px;{self.text_style(13, weight=700, color="#ffd23f")}">'
            f"★ {self.score(item)}</span></p>"
            if item.get("rating")
            else ""
        )
        words = self.words(item, section, 110)
        bubble = (
            self.table(
                f'<tr><td style="padding:8px 10px;{self.text_style(13, color=INK, line=1.4)}">{words}</td>'
                "</tr>",
                f"background:#fffbe6;border:2px solid {INK};border-radius:12px;margin-top:10px",
            )
            if words
            else ""
        )
        inner = (
            f'<tr><td style="padding:12px"><table role="presentation" width="100%" cellpadding="0" '
            f'cellspacing="0"><tr><td width="108" valign="top" style="padding:0 14px 0 0">'
            f'{self.image(item, 104, f"border:3px solid {INK};border-radius:10px")}</td><td valign="top">'
            f"{chip}"
            f"{self.named(item, f'{self.text_style(20, weight=800, color=INK, line=1.15)};margin-top:6px')}"
            f'<p style="{self.text_style(13, weight=700, color="#555555")};margin-top:3px">'
            f"{self.meta(item)}</p>"
            f"{rating}{bubble}</td></tr></table></td></tr>"
        )
        return self.row(
            self.table(inner, f"background:#ffffff;{self.card_border()}border-radius:16px"), bottom=20
        )

    def neon_card(self, item: Mapping[str, Any], section: Section, rank: int) -> str:
        tint = self.tint(item)
        year = f" · {item['year']}" if item.get("year") else ""
        genres = escape(" · ".join(str(g) for g in (item.get("genres") or [])[:2]))
        stars = ""
        if item.get("rating"):
            lit = max(0, min(5, round(float(item["rating"]) / 2)))
            stars = (
                f'<p style="{self.text_style(13, weight=700, color=NEON_GOLD)};margin-top:4px">'
                f"{'★' * lit}{'☆' * (5 - lit)} {self.score(item)}</p>"
            )
        words = self.words(item, section, 110)
        inner = (
            f'<tr><td style="padding:14px"><table role="presentation" width="100%" cellpadding="0" '
            f'cellspacing="0"><tr><td width="100" valign="top" style="padding:0 14px 0 0">'
            f'{self.image(item, 96, f"border:2px solid {tint};border-radius:4px")}</td><td valign="top">'
            f'<p style="{self.text_style(11, weight=700, color=tint)};letter-spacing:3px;'
            'text-transform:uppercase">'
            f"{escape(self.kind(item.get('kind')))}{escape(year)}</p>"
            + self.named(item, f"{self.text_style(19, weight=700, color='#ffffff', line=1.2)};margin-top:4px")
            + (
                f'<p style="{self.text_style(12, color=self.p.muted)};margin-top:2px">{genres}</p>'
                if genres
                else ""
            )
            + stars
            + (
                f'<p style="{self.text_style(13, color="#cfc3ea", line=1.5)};margin-top:6px">{words}</p>'
                if words
                else ""
            )
            + "</td></tr></table></td></tr>"
        )
        return self.row(
            self.table(inner, f"background:{self.p.surface};border:2px solid {tint};border-radius:6px"),
            bottom=16,
        )

    def pastel_card(self, item: Mapping[str, Any], section: Section, rank: int) -> str:
        tint = self.tint(item)
        rating = (
            '<p style="margin:8px 0 0"><span style="display:inline-block;background:#ffffff;'
            "border-radius:999px;"
            f'padding:3px 12px;{self.text_style(13, weight=800, color="#d98e00")}">★ '
            f"{self.score(item)}</span></p>"
            if item.get("rating")
            else ""
        )
        words = self.words(item, section, 100)
        inner = (
            f'<tr><td style="padding:14px"><table role="presentation" width="100%" cellpadding="0" '
            f'cellspacing="0"><tr><td width="112" valign="top" style="padding:0 14px 0 0">'
            f'{self.image(item, 104, "border:4px solid #ffffff;border-radius:20px")}</td><td valign="top">'
            f"{self.named(item, self.display(19, color=self.p.text, weight=900, line=1.2))}"
            f'<p style="{self.text_style(13, weight=700, color=tint)};margin-top:3px">{self.meta(item)}</p>'
            f"{rating}"
            + (
                f'<p style="{self.text_style(13, color=self.p.muted, line=1.5)};margin-top:8px">{words}</p>'
                if words
                else ""
            )
            + "</td></tr></table></td></tr>"
        )
        return self.row(self.table(inner, f"background:{self.softened(item)};border-radius:26px"), bottom=14)

    def ticket_card(self, item: Mapping[str, Any], section: Section, rank: int) -> str:
        tint = self.tint(item)
        cream = self.p.surface
        hall = escape(self.t("edition.ticket.hall", {"number": rank}))
        words = self.words(item, section, 90)
        score = self.score(item)
        stub = (
            f'<p style="{self.display(10, color="#ffffff", weight=500)};letter-spacing:2px">'
            f"{escape(self.t('edition.ticket.rating', None))}</p>"
            f'<p style="{self.display(24, color="#ffffff")}">{score}</p>'
            f'<p style="{self.display(10, color="#ffffff", weight=500)};letter-spacing:2px">/10</p>'
            if score
            else f'<p style="{self.display(24, color="#ffffff")}">★</p>'
        )
        inner = (
            f'<tr><td width="88" valign="top" style="background:{cream};border-radius:10px 0 0 10px;'
            'padding:10px">'
            f"{self.image(item, 88, 'border-radius:4px')}</td>"
            f'<td valign="top" style="background:{cream};border-left:2px dashed {tint};padding:12px 10px">'
            f'<p style="{self.display(11, color=tint, weight=500)};letter-spacing:3px;'
            'text-transform:uppercase">'
            f"{escape(self.kind(item.get('kind')))} · {hall}</p>"
            + self.named(
                item,
                f"{self.display(18, color=self.p.text, line=1.15)};text-transform:uppercase;margin-top:3px;"
                "word-wrap:break-word;overflow-wrap:anywhere",
            )
            + f'<p style="{self.text_style(12, color=self.p.muted)};margin-top:3px">{self.meta(item)}</p>'
            + (f'<p style="{self.text_style(13, line=1.45)};margin-top:6px">{words}</p>' if words else "")
            + f'</td><td width="58" align="center" valign="middle" style="background:{tint};'
            "border-left:2px dashed "
            f'{cream};border-radius:0 10px 10px 0;padding:8px 4px">{stub}</td></tr>'
        )
        # fixed: the same columns on every ticket, however long its title
        return self.row(self.table(inner, "table-layout:fixed"), bottom=16)

    def polaroid_card(self, item: Mapping[str, Any], section: Section, rank: int) -> str:
        tape = (
            '<table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr><td width="70" '
            'height="14" '
            f'style="background:{self.tint(item)};font-size:0;line-height:0">&nbsp;</td></tr></table>'
        )
        rating = (
            f'<p style="{self.display(22, color=self.p.accent)};margin-top:2px">★ {self.score(item)} !</p>'
            if item.get("rating")
            else ""
        )
        words = self.words(item, section, 90)
        inner = (
            f'<tr><td align="center" style="padding:0">{tape}</td></tr>'
            f'<tr><td style="padding:8px 12px 14px"><table role="presentation" width="100%" cellpadding="0" '
            'cellspacing="0"><tr><td width="120" valign="top" style="padding:0 14px 0 0">'
            f"{self.image(item, 116)}</td>"
            f'<td valign="top">{self.named(item, self.display(26, color=self.p.text, line=1.05))}'
            f'<p style="{self.text_style(12, color=self.p.muted)};margin-top:6px">{self.meta(item)}</p>'
            f"{rating}"
            + (f'<p style="{self.text_style(13, line=1.5)};margin-top:4px">{words}</p>' if words else "")
            + "</td></tr></table></td></tr>"
        )
        return self.row(
            self.table(inner, f"background:#ffffff;border:1px solid {self.p.border};border-bottom-width:4px"),
            bottom=20,
        )

    def brief(self, item: Mapping[str, Any], section: Section, rank: int) -> str:
        """A magazine's brief: the words on the left, a small poster on the right."""
        score = f" · ★ {self.score(item)}" if item.get("rating") else ""
        words = self.words(item, section, 110)
        inner = (
            f'<tr><td valign="top" style="border-top:1px solid {self.p.border};padding:12px 12px 12px 0">'
            f"{self.named(item, self.display(20, color=self.p.text))}"
            f'<p style="{self.text_style(11, color=self.p.muted)};letter-spacing:1px;'
            "text-transform:uppercase;"
            f'margin-top:3px">{self.meta(item)}{score}</p>'
            + (f'<p style="{self.text_style(13, line=1.5)};margin-top:5px">{words}</p>' if words else "")
            + f'</td><td width="70" valign="top" style="border-top:1px solid {self.p.border};padding:12px 0">'
            f"{self.image(item, 70)}</td></tr>"
        )
        return self.row(self.table(inner), bottom=0)

    def front_page(self, items: Sequence[Mapping[str, Any]], section: Section) -> str:
        """A magazine's section: its first title on the front page (its backdrop, its words in italics), the
        others in briefs."""
        first, rest = items[0], items[1:]
        score = (
            f' · <span style="color:{self.p.accent};font-weight:700">★ {self.score(first)}</span>'
            if first.get("rating")
            else ""
        )
        words = self.words(first, section, 170)
        picture = self.image(first, 552, wide=True) or self.image(first, 180)
        lead = (
            f"{picture}"
            f"{self.named(first, f'{self.display(30, weight=900, line=1.1)};margin-top:10px')}"
            f'<p style="{self.text_style(12, color=self.p.muted)};letter-spacing:1px;'
            "text-transform:uppercase;"
            f'margin-top:4px">{self.meta(first)}{score}</p>'
            + (
                f'<p style="{self.display(16, weight=400, line=1.5)};font-style:italic;margin-top:8px">'
                f"« {words} »</p>"
                if words
                else ""
            )
        )
        return (
            self.row(lead, bottom=16)
            + "".join(self.brief(item, section, rank) for rank, item in enumerate(rest, start=2))
            + '<tr><td style="height:16px;font-size:0;line-height:0">&nbsp;</td></tr>'
        )
