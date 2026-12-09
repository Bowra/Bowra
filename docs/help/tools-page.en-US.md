# Browse and manage Tools

**Capability Center → Tools** (`/capabilities/tools/`) lists every Tool your team's Agents can call: where it comes from, whether it can be used now and what a call does. Everyone in the team can open the page; owners and administrators also see who uses each Tool and turn built-in Tools on or off for the team.

## What the page lists

- **Built-in Tools**, grouped by the built-in Plugin that brings them (titled like **Data analysis · Built-in Plugin**, with **Can be added to an Agent as a whole**); Tools no built-in Plugin brings are under **Other**. Tools this deployment doesn't offer (such as the Google writes while Google Workspace is off) are not listed, and the Agent and Plugin editors don't offer them either; Agents and Plugins that already include them keep them, and a group made only of such Tools is not shown.
- **System capabilities**, always on.
- **Team connection · <name>**: the Tools of each enabled team connection. Tools a Plugin adds from that connection (such as Notion Team Knowledge) are listed in their own group that names the Plugin. Only enabled connections are listed: unconfigured or turned-off connections (such as Google Workspace or Power BI) don't appear, and the page says how many team connections are not turned on. Browsing the page doesn't turn on a connection or authorize an external account.
- **My connection · <name>**: the Tools you chose on your own connections. Only you see them, administrators included.

The count at the top right says how many Tools are built-in, system capabilities, from team connections and from your own connections.

## What a row says

Each row shows the Tool's name and one line of description, then its risk and at most one state where they apply.

The risk uses the same words as the Agent editor:

| Risk                     | What it means                                        | Shown on the row |
| ------------------------ | ---------------------------------------------------- | ---------------- |
| Read only                | Only reads information                               | No               |
| Isolated compute         | Runs code or calculations in an isolated environment | No               |
| Creates artifacts        | Creates files or content in the conversation         | No               |
| Changes external systems | Changes data in another system                       | Yes              |
| Deletes or overwrites    | May delete or overwrite data in another system       | Yes              |
| Risk unverified          | The service didn't say whether it changes data       | Yes              |

The details show the risk of every Tool.

States:

| State                        | What it means                                                                                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Off for the team             | An owner or administrator turned it off for the team; no Agent can use it                                                                                                                  |
| Can't be added to Agents     | The details give the reason, for example that this deployment can't confirm this kind of write                                                                                             |
| Needs setup                  | A team service (such as web search or the email service) or your own sign-in is missing; owners and administrators get a link to the setting, and your own sign-in links to My Connections |
| Connection needs attention   | The connection's sign-in has ended, so calls fail until someone signs in again; its group row says so too                                                                                  |
| Needs reconfirmation         | The service changed the Tool after an administrator confirmed its category                                                                                                                 |
| Requester confirms each call | Before each call, the member who started the task confirms it in the chat, as with sending email                                                                                           |
| Built-in helpers only        | Only built-in helpers use it; Agents your team builds can't add it, and owners and administrators can still turn it off for the team                                                       |

A row without a state can be used.

## Find a Tool

- Search by name or description, and filter by source, risk and state. The state filter starts with **Needs attention**, the states someone has to act on, then the states that work as designed and **Usable**; each choice says how many Tools it shows, and **Show all states** clears it. With **Needs attention** the count says how many Tools need attention.
- The page address keeps your search, filters and open details, so copying the link shares exactly what you see; Back closes the details and keeps the filters.
- If a link names a Tool that is not in the list, the page says why it may be missing: removed, not offered by this deployment, or on a connection that is turned off.

## Details

Click a row or its arrow to open the details:

- **What it does**: the built-in Tool's description; for a team connection Tool, the service's own description or the team's rewrite, which is what Agents read, and the service's own name for it.
- **Where it comes from**: its built-in Plugin and the other Tools of the group, or its connection and whose account the calls use.
- **Can it be used**: the reason and what to do next, for example **Confirm Tool Categories**, which opens the connection.
- **What a call does**: its category, what that means and who set it.

## For owners and administrators

- **In use** says how many enabled team Agents use the Tool, with built-in helpers, scheduled tasks and disabled Agents below. When only disabled Agents use it, the cell says **No enabled Agent** and keeps the disabled count; it stays empty when nothing uses it. A team connection's group row gives the use of all its Tools together, and whether built-in helpers can use them directly. The numbers match **Who uses it** in the details and the list shown before turning it off. **Who uses it** says how each Agent got the Tool (selected it, through its connection, or from a Plugin); you can open the ones you have access to.
- The **Team switch** is for built-in Tools: on the row, or for a whole built-in Plugin's group on its group row (shown off with **n of N on** when only some are on, and hidden while you search or filter); the details have **On for the team** at the top, with who last switched it and when. A Tool turned off is unavailable to every Agent and the editors stop offering it; Agents and Plugins that already include it keep it without using it, the editors say why next to it so it can be removed, and it works again once it is turned back on.
- Team connection Tools have no switch of their own: **Choose Tools** on the connection decides which ones it offers. **Manage connection** in each team connection's group opens that connection under Connections › Team Connections, and **Back to Tools** in the page head returns to the list you came from.
- If a switch can't be saved, the page says which Tool, why and what to do, for example **Refresh** when someone else just changed the switches.

Built-in Plugins are also listed on **Capability Center → Plugins**, where the team switch does the same as the group switch here. To connect services, see [Built-in services](builtin-tools.en-US.md) and [Connect a team MCP server](team-mcp-tools.en-US.md).

## Your own connections

The Tools you chose under Connections › My Connections follow as **My connection · <name>**. They have no **In use** or switch, and a call asks you to confirm it in the chat unless the Tool only reads. When such a connection's sign-in has ended, its group says **Connection needs attention** with **Sign in**, which opens it on My Connections with **Back to Tools**; the source filter has **My connections**. If your connections can't be read, the rest of the page still works and offers **Retry**. Members who can add their own connections find **My connections** in the page head, even before they add one. See [Connect a personal MCP service](personal-mcp.en-US.md).
