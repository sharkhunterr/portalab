"""AI settings (T002), declared to Administration. The provider API key and MCP credentials are secrets."""

from dataclasses import dataclass, field
from typing import Any, Literal

from portalab.capabilities.ai import PERK_KINDS
from portalab.core.config_declaration import SettingCatalog, declare_setting, default_catalog
from portalab.modules.ai.context import DEFAULT_FALLBACK, DEFAULT_ROLE

OWNER = "module:ai"
API_KEY = "ai.provider.apiKey"
MCP_TOKENS = "ai.mcp.tokens"


@dataclass(frozen=True, slots=True)
class AiConfig:
    enabled: bool = False
    provider_kind: str = "openai_compatible"
    provider_endpoint: str = ""
    provider_model: str = ""
    provider_reasoning: str = ""
    # issue 171: the setting's own values — shown in the settings, changed there (never fixed in the code)
    assistant_name: str = "Nova"
    assistant_role: str = DEFAULT_ROLE
    assistant_fallback: str = DEFAULT_FALLBACK
    # issue 174: the questions offered when a conversation starts (empty: the translated defaults)
    assistant_ideas: list[str] = field(default_factory=list)
    # issue 636: the language of every answer — « auto » follows each question (else the member's language)
    answer_language: str = "auto"
    max_tool_calls_per_turn: int = 8
    max_context_tokens: int = 6000
    request_timeout_seconds: int = 60
    daily_token_budget_per_user: int = 50_000
    rate_limit_per_minute: int = 10
    retention_days: int = 90
    pending_action_ttl_minutes: int = 10
    auto_navigate: bool = False
    tools_disabled: list[str] = field(default_factory=list)
    # issue 647: the portal's features built on the assistant (« Une envie ? »…) the Admin turned off
    features_disabled: list[str] = field(default_factory=list)
    # how many titles « Une envie ? » hands the model to choose from (more: wider, but slower to read)
    mood_candidates: int = 15
    mcp_servers: list[dict[str, Any]] = field(default_factory=list)
    embeddings_model: str = ""
    embeddings_dimension: int = 0
    # issue 173: what the shop may sell of the assistant, and how far it goes
    perks_offered: list[str] = field(default_factory=lambda: list(PERK_KINDS))
    premium_model: str = ""  # the stronger model, on the same server (empty: not sold)
    premium_reasoning: str = "medium"
    premium_context_tokens: int = 16_000
    premium_tool_calls: int = 12
    premium_tools: list[str] = field(default_factory=list)  # tools reserved for those who bought them
    max_daily_tokens_per_user: int = 0  # the ceiling of a day's allowance with what was bought (0: none)
    max_recharge_tokens: int = 0  # the most a member may hold in recharges (0: no ceiling)


SETTINGS: dict[str, str] = {
    "enabled": "ai.enabled",
    "provider_kind": "ai.provider.kind",
    "provider_endpoint": "ai.provider.endpoint",
    "provider_model": "ai.provider.model",
    "provider_reasoning": "ai.provider.reasoning",
    "assistant_name": "ai.persona.name",
    "assistant_role": "ai.persona.role",
    "assistant_fallback": "ai.persona.fallback",
    "assistant_ideas": "ai.persona.ideas",
    "answer_language": "ai.answerLanguage",
    "max_tool_calls_per_turn": "ai.maxToolCallsPerTurn",
    "max_context_tokens": "ai.maxContextTokens",
    "request_timeout_seconds": "ai.requestTimeoutSeconds",
    "daily_token_budget_per_user": "ai.dailyTokenBudgetPerUser",
    "rate_limit_per_minute": "ai.rateLimitPerMinute",
    "retention_days": "ai.retentionDays",
    "pending_action_ttl_minutes": "ai.pendingActionTtlMinutes",
    "auto_navigate": "ai.autoNavigate",
    "tools_disabled": "ai.tools.disabled",
    "features_disabled": "ai.features.disabled",
    "mood_candidates": "ai.features.moodCandidates",
    "mcp_servers": "ai.mcp.servers",
    "embeddings_model": "ai.embeddings.model",
    "embeddings_dimension": "ai.embeddings.dimension",
    "perks_offered": "ai.perks.offered",
    "premium_model": "ai.perks.premiumModel",
    "premium_reasoning": "ai.perks.premiumReasoning",
    "premium_context_tokens": "ai.perks.premiumContextTokens",
    "premium_tool_calls": "ai.perks.premiumToolCalls",
    "premium_tools": "ai.perks.premiumTools",
    "max_daily_tokens_per_user": "ai.perks.maxDailyTokensPerUser",
    "max_recharge_tokens": "ai.perks.maxRechargeTokens",
}
_DESCRIPTIONS = {
    "enabled": "Turn the assistant on (kill switch when off).",
    "provider_kind": "Provider adapter: openai_compatible (hosted APIs or local servers).",
    "provider_endpoint": "Base URL of the provider (e.g. http://ollama:11434/v1).",
    "provider_model": "Model name sent to the provider.",
    "assistant_name": "The assistant's name, told to the model and shown atop its window.",
    "assistant_role": "What the assistant is for on this portal (it begins « you… »).",
    "assistant_fallback": "What it does when its tools do not hold the answer.",
    "assistant_ideas": "Questions offered when a conversation starts (empty: the translated defaults).",
    "answer_language": "The language of every answer (auto: the question's, else the member's); its "
    "instructions are then written in that language too.",
    "provider_reasoning": "How much a thinking model reflects before answering (none: at once — faster, and "
    "its thoughts never eat the answer's length); empty: the model's default.",
    "max_tool_calls_per_turn": "Maximum tool calls in one answer.",
    "max_context_tokens": "Approximate context window used for one answer.",
    "request_timeout_seconds": "Seconds before a provider call is abandoned.",
    "daily_token_budget_per_user": "Tokens one user may use per day.",
    "rate_limit_per_minute": "Messages one user may send per minute.",
    "retention_days": "Days conversations are kept.",
    "pending_action_ttl_minutes": "Minutes a proposed sensitive action waits for confirmation.",
    "auto_navigate": "Navigate automatically when the assistant suggests a page (off: shows a button).",
    "tools_disabled": "Assistant tools turned off on this portal.",
    "features_disabled": "Portal features built on the assistant turned off (media.mood: « Une envie ? » on "
    "the media page).",
    "mood_candidates": "How many titles « Une envie ? » hands the model to choose from (5 to 30).",
    "mcp_servers": "MCP servers (name, url, allowlist of {tool, permission, sensitivity}).",
    "embeddings_model": "Embedding model for semantic search (empty: semantic search off).",
    "embeddings_dimension": "Vector size of the embedding model.",
    "perks_offered": "Assistant capacities the shop may sell (daily_tokens, recharge, model, reflection, "
    "context, tools).",
    "premium_model": "The stronger model sold in the shop, on the same server (empty: not sold).",
    "premium_reasoning": "The reflection sold in the shop (low, medium, high).",
    "premium_context_tokens": "The longer memory sold in the shop (approximate tokens).",
    "premium_tool_calls": "Look-ups per answer with the longer memory bought.",
    "premium_tools": "Tools offered only to members who bought them.",
    "max_daily_tokens_per_user": "Ceiling of a member's daily allowance, with what was bought (0: none).",
    "max_recharge_tokens": "Most tokens a member may hold in recharges (0: no ceiling).",
}


def declare_ai_settings(catalog: SettingCatalog = default_catalog) -> None:
    declare = declare_setting if catalog is default_catalog else catalog.declare
    known = {d.key for d in catalog.all()}
    defaults = AiConfig()
    schemas: dict[str, Any] = {
        "tools_disabled": list[str],
        "features_disabled": list[str],
        "mcp_servers": list[dict[str, Any]],
        "assistant_ideas": list[str],
        "perks_offered": list[str],
        "premium_tools": list[str],
        "answer_language": Literal["auto", "fr", "en"],
    }
    for name, key in SETTINGS.items():
        if key not in known:
            default = getattr(defaults, name)
            declare(
                scope="global",
                key=key,
                schema=schemas.get(name, type(default)),
                default=default,
                owner=OWNER,
                description=_DESCRIPTIONS[name],
            )
    for key, schema, description in (
        (API_KEY, str | None, "Provider API key (secret)."),
        (MCP_TOKENS, dict[str, str] | None, "MCP server credentials by server name (secret)."),
    ):
        if key not in known:
            declare(
                scope="global",
                key=key,
                schema=schema,
                default=None,
                sensitive=True,
                owner=OWNER,
                description=description,
            )


declare_ai_settings()
