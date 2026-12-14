# Connect a personal MCP service

Connect a remote MCP service to let an Agent you own use external tools when you run it. The connection is visible only to you. Team owners and administrators cannot view, configure, or approve its calls.

## Add a connection and select tools

1. Open **Capability Center → Connections → My Connections** (`/connections/`) and select **Add connection** at the top right. It opens the same wizard as **Add connection → MCP server** on the team's **Team Connections** tab.
2. Pick a preset at the top (GitHub, DeepWiki, Context7; Notion, Linear, Stripe, Zapier and Composio as well when the deployment address is HTTPS), or enter a remote MCP address. If the service needs a token, enter it under **Access token** and choose **Bearer** or **API Key**; for an API key, enter the header name the service requires.
3. Select **Read tools**. Bowra reads the service's tool list; nothing is saved in this step.
4. Check the tools to use (all are checked when there are 12 or fewer; for Zapier, its core tools are checked), enter a connection name and select **Add connection**. The tool list is read again when it is saved; if a checked tool disappeared from the service in the meantime, the final step says how many were not chosen. If you close the wizard after entering an address or reading tools, it first asks **Discard these changes?**
5. If the connection was saved but the tool choice was not, the final step says why. Select **Choose Tools** on the connection's row to choose them again.

The tools you choose are also listed on **Capability Center → Tools** as **My connection · <name>**, after the team's connections; only you see them there. When the connection needs attention, **Sign in** or **Manage** in that group brings you back to its row here, and **Back to Tools** returns to the list.

Saved credentials cannot be read back. Leave credentials blank while editing to retain them; an API key's saved header name is shown and can be changed on its own; enter new credentials when changing the authentication method. Bowra supports remote HTTP(S) MCP services, not local commands. Cloud deployments require public HTTPS; internal deployments may use internal addresses. Use trusted services and least-privilege credentials.

## Sign in to a service with your own account

Some MCP services ask you to sign in with your own account instead of giving you a token, for example Notion, Linear, Sentry or n8n. When the wizard finds that a service asks for a sign-in, it says so and names where you will sign in. Zapier works the same way: you sign in to your Zapier account, the apps you use are connected in Zapier, and calls count toward your Zapier plan. Composio works the same way: you sign in to your Composio account and connect your apps in Composio. Composio's consent page says the app registered itself and is not verified: Bowra registers when you sign in, so the name it shows is self-declared. Some Composio tools are paid from your Composio account balance; when the balance is empty, Composio refuses the call and the Agent tells you so.

1. Enter the remote MCP address and select **Read tools**, then **Continue**. Check the connection name and select **Save and sign in**.
2. Sign in at the service and approve the access it asks for. Some services let you narrow what Bowra may do (for example read only); the tools that work later follow that choice.
3. Back in **My Connections**, select **Choose Tools** on the connection's row and save. For Zapier, the tools needed to find, add and run actions in your apps are already checked; Zapier's workflow, Skill and trigger tools are not. For Composio, nothing is checked: the Agent needs at least `COMPOSIO_SEARCH_TOOLS`, `COMPOSIO_GET_TOOL_SCHEMAS` and `COMPOSIO_MULTI_EXECUTE_TOOL`, and `COMPOSIO_MANAGE_CONNECTIONS` to connect another app. The connection shows where you signed in.

Bowra keeps your sign-in for this connection only and renews it when needed; it survives restarts and is never shown to anyone. If the service ends the sign-in (for example after a long time unused, or because Bowra's access was removed there), the connection shows that your sign-in has ended: choose **Sign In Again**. Your tool selections and Agent bindings are kept; tools whose definition changed need to be selected again. Until then your Agents keep running with their other tools, and a call to this connection's tools is not sent: the Agent tells you to sign in again.

A sign-in that was cancelled or not finished shows **Sign-in not finished** with **Continue Sign-in**. Editing a signed-in connection changes its name only; to use another address, add a new connection. Deleting it makes Bowra forget your sign-in; to remove Bowra's access at the service too, remove it from the service's connected apps.

Some services only accept apps registered by their administrator (for example GitHub, Google and Microsoft). Bowra cannot sign in to those yet; use a personal token or API key if the service offers one.

| Situation                                                           | Where to connect                                   | Whose account the service sees                  |
| ------------------------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------- |
| The team shares one service account managed by an administrator     | Capability Center → Connections → Team Connections | The administrator's sign-in, shared by the team |
| Each person should act as themselves and the service offers sign-in | My Connections → Sign in to the service            | Your own                                        |
| The service gives you a personal token or API key                   | My Connections → Bearer Token / API Key            | Your own                                        |
| Slack                                                               | My Connections → Connect My Slack                  | Your own, through the team's Slack app          |

## Connect your Slack

When the team administrator has enabled Slack and the deployment has made this capability available, **Connect my Slack** appears in **My Connections**. Complete authorization with your own Slack account. The connection and token belong only to you; team owners and administrators cannot view or use them.

After returning to **My Connections**, the page explains whether the connection succeeded and, on failure, what to check or retry. If it still fails, ask a team administrator to complete the final **Enable personal Slack MCP** step in **Team settings → Integrations → Slack**. It must include the personal OAuth callback URL and required User Token Scopes; Slack may require the app to be reinstalled after scopes are added.

After connecting, select the Slack tools you need and bind them to an Agent you own. This connection is read-only: it can search and read messages, channels, files, and user information, but cannot send messages, create channels, or write Canvases.

## Bind tools to an Agent you own

If there are no tools in **My Agent tools**, add a connection or manage an existing one and enable the tools you need. Then expand the Agent you want to configure.

In **My Connections → My Agent tools**, or in the Agent's tool area, select tools and save the binding. The Agent must have a published version that you own in the current team. You can share the Agent with selected people or the team without removing its personal tool binding. Only your own runs include those tools; other members' runs do not include them and cannot use your connection. When a new version changes the Agent definition, select the personal tools again. A new version that only changes the audience keeps the binding.

## Approve every call

Remote calls require confirmation by default. The request appears in the conversation under the waiting step. Review the Agent, connection, tool, operation summary, and full parameters, especially data that will leave Bowra.

- **Allow this call** permits one execution with the current parameters.
- **Always allow in this session** permits later calls to the same tool only in this session; it expires when the session ends, refreshes, or the connection is disabled.
- **Deny and skip** does not run the call.
- Calls expire after three minutes without a decision.

Bowra knows what Zapier's core tools do. Those that only read run without asking: looking up the actions you added, searching Zapier's app catalog, running a read action, listing your connected accounts, and the link to your Zapier server's settings page. Those that change something ask first, and the request says the tool changes data in the external service: adding an app's actions to your Zapier server, running a write action, and connecting or switching an account. Zapier's other tools ask on every call. Each Zapier call may use tasks from your Zapier plan.

After you decide, the request stays in the conversation as a one-line record of what you decided. If you are on another page, a notice links to the conversation, and the browser tab title shows how many actions are waiting.

External services can make irreversible changes. Personal ownership does not permit sending team-sensitive data outside the team policy.

## Repair, disable, or delete

Each connection is one row, laid out like the rows on the team's **Team Connections** tab: its sign-in or connection state follows the name, and the next line shows the address and how many of its tools are selected. When the connection needs you, the row shows **Continue sign-in**, **Sign in again** or **Choose Tools** directly. Other actions (Choose Tools, Refresh tools, Sign in again, Edit connection, Delete connection…) are in the row's **⋯** menu. The switch turns the connection on or off, and the arrow at the end of the row shows the selected tools.

Use **Edit connection / Refresh tools** to repair authentication or rediscover tools. When the service rejects a connection's credential, the connection shows that its authentication expired; your Agents keep running with their other tools, and a call to this connection's tools is not sent: the Agent tells you to update the credential first. Refreshing clears tool selections and requires new confirmation of affected bindings. Disabling or deleting blocks future calls; a started call may finish. Deletion clears credentials but retains minimal call records; before you confirm, the page lists your agents still bound to that connection's tools. Verify an unknown external outcome in the external service before approving the same action again. When the service answers a call with an error, the call record shows **Failed** and the Agent receives the service's message (without your credential), so it can explain the problem or correct its request.
