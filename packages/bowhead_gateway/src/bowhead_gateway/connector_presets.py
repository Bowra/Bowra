"""external-capability-onboarding §3.1 — curated connector presets (one-click connectors).

A small, hand-maintained catalog of well-known external tools with **verified** hosted-MCP /
OpenAPI endpoints. ``GET /team-tool-sources/presets`` serves the entitlement-filtered list; the FE
``CreateToolCard`` renders it as a one-click gallery that prefills the source field.

Endpoints are external and can drift — verify before adding/changing. Entries are hosted MCP
servers: OAuth ones flow through the card's create-then-authorize path; no-auth ones preview +
enumerate directly without requiring a provider authorization round trip. Legal field combos only
(create enforces ``auth=oauth ⇒ kind=mcp``).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class ConnectorPreset:
    id: str
    name: str
    icon: str  # FE PD_ICONS key (git/doc/hash/card/layers/cloud/…)
    kind: str  # "openapi" | "mcp"
    auth: str  # none | bearer | api_key | basic | oauth
    # English catalog text. The frontend shows its own copy for each preset id in the interface
    # language (create_tool.preset_blurb) and falls back to this for an id it has no copy for.
    blurb: str
    spec_url: str | None = None  # openapi: doc URL
    mcp_url: str | None = None  # mcp: remote endpoint
    # The service acts as the signed-in person's own account across their other apps, so a team source
    # would let every member act through one member's account: offered under My connections only.
    personal_only: bool = False

    def public_dict(self) -> dict[str, object]:
        # drop None fields so the FE gets exactly {id,name,icon,kind,auth,blurb,(spec_url|mcp_url)}
        return {k: v for k, v in asdict(self).items() if v is not None and k != "personal_only"}


# Verified 2026-07-23 (hosted MCP; oauth → create-then-authorize, none → direct preview+enumerate).
CURATED_PRESETS: tuple[ConnectorPreset, ...] = (
    # GitHub's hosted MCP server accepts a Personal Access Token as a plain Bearer credential
    # (measured: no token → 401 "No access token was provided"; a syntactically-valid but bogus one →
    # 401 "Token is not authorized" — the header IS read and validated). Cataloguing it as `bearer`
    # rather than `oauth` is what makes it usable at all: its authorization server implements no
    # dynamic client registration, so the DCR-only OAuth path can never complete, and a PAT needs no
    # callback — which also means it works on a plain-HTTP deployment.
    ConnectorPreset("github", "GitHub", "git", "mcp", "bearer", "Search repos, issues and PRs", mcp_url="https://api.githubcopilot.com/mcp/"),
    ConnectorPreset("notion", "Notion", "doc", "mcp", "oauth", "Search pages and databases", mcp_url="https://mcp.notion.com/mcp"),
    ConnectorPreset("linear", "Linear", "layers", "mcp", "oauth", "Issues and project progress", mcp_url="https://mcp.linear.app/mcp"),
    ConnectorPreset("stripe", "Stripe", "card", "mcp", "oauth", "Payments, customers and invoices", mcp_url="https://mcp.stripe.com"),
    # Zapier MCP, verified 2026-12-09 with begin_mcp_oauth: dynamic registration as a public client is
    # accepted and the authorization URL leads to Zapier's sign-in. The grant is bound to the signing-in
    # Zapier account and its MCP server, and tool calls use that account's app connections and Zapier
    # tasks; Zapier's own guidance is one server per user, never shared. Hence personal only.
    ConnectorPreset(
        "zapier",
        "Zapier",
        "plug",
        "mcp",
        "oauth",
        "Thousands of apps, via your Zapier account",
        mcp_url="https://mcp.zapier.com/api/v1/connect",
        personal_only=True,
    ),
    # Composio Connect, verified 2026-12-12 with a real sign-in through My connections: dynamic
    # registration as a public client is accepted (Composio's consent page marks such a client as
    # self-declared and not verified), and the token is bound to the signing-in Composio account. Tool
    # calls use that account's app connections and its balance for paid tools. Hence personal only.
    ConnectorPreset(
        "composio",
        "Composio",
        "plug",
        "mcp",
        "oauth",
        "1,000+ apps, via your Composio account",
        mcp_url="https://connect.composio.dev/mcp",
        personal_only=True,
    ),
    # No-auth hosted MCP: direct preview/enumerate without an OAuth callback. Verified 2026-07-23.
    ConnectorPreset("deepwiki", "DeepWiki", "search", "mcp", "none", "Ask about GitHub repository docs", mcp_url="https://mcp.deepwiki.com/mcp"),
    ConnectorPreset("context7", "Context7", "braces", "mcp", "none", "Search open-source library API docs", mcp_url="https://mcp.context7.com/mcp"),
)


def presets_for(*, mcp_licensed: bool, oauth_callback_https: bool = True, personal: bool = False) -> list[dict[str, object]]:
    """Curated presets the team may actually create AND finish authorizing.

    Tool-source create/preview are all ``mcp``-feature gated, so an unlicensed team could only 422 →
    return an empty catalog (§3.1 P2-11: never advertise presets a team can't create). In saas the
    feature check is a no-op (everyone licensed), so that filter passes everything on current prod.

    advertise-execute-gap B2 extends that SAME rule from "can't create" to "can't authorize", because
    a one-click connector whose click always ends in ``OAuthRegistrationError`` is exactly the shape
    this catalog exists to avoid:

    - ``oauth_callback_https=False`` — this deployment's public URL is plain HTTP, and OAuth 2.1
      requires an HTTPS redirect_uri (loopback excepted). 116 measured with an identical dynamic
      registration body: ``http://…`` → 400 ``invalid_redirect_uri``, ``https://…`` → 201. Every
      OAuth provider rejects it, so no OAuth preset is usable until the deployment terminates TLS.
    Recoverable: terminate TLS on the deployment and the entries reappear on their own. Presets that
    need NO callback are unaffected — no-auth ones, and static-credential ones such as GitHub, whose
    hosted MCP server takes a Personal Access Token as a Bearer. That is why a plain-HTTP 116 still
    catalogues DeepWiki, Context7 and GitHub.

    ``personal=False`` (the team catalog) leaves out ``personal_only`` presets.
    """
    if not mcp_licensed:
        return []
    return [
        p.public_dict()
        for p in CURATED_PRESETS
        if (personal or not p.personal_only) and _preset_is_usable(p, oauth_callback_https=oauth_callback_https)
    ]


def _preset_is_usable(preset: ConnectorPreset, *, oauth_callback_https: bool) -> bool:
    # Only the OAuth handshake needs a callback; every other auth type is deployment-independent.
    return preset.auth != "oauth" or oauth_callback_https
