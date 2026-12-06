"""Issue 548: every kind of product the shop names says what one gets (``what.<type>``), in every language —
a product's sheet once showed the raw key « what.ai_capacity »."""

import json
from pathlib import Path

LOCALES = Path(__file__).resolve().parents[3] / "locales"


def test_every_product_kind_says_what_one_gets() -> None:
    for language in ("en", "fr"):
        texts = json.loads((LOCALES / language / "marketplace.json").read_text(encoding="utf-8"))
        kinds = {key[len("type.") :] for key in texts if key.startswith("type.") and key.count(".") == 1}
        missing = sorted(kind for kind in kinds if f"what.{kind}" not in texts)
        assert missing == [], f"{language}: {missing}"
