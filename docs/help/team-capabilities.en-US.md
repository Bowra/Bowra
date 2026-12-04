# Use team Plugins

A Plugin is a reusable selection of Tools and Skills. Team admins can give it a name and description, then choose from available resources. For example, a “Research” Plugin might combine web search tools with a research Skill.

Built-in names default to English and use the available Chinese labels when your interface language is Chinese. Names you give your own Tools, Skills, Plugins, and Agents stay as you entered them.

## Browse and use

Members can open **Capability Center → Plugins** to see enabled Plugins. The page is one table with three groups: **Built-in**, **Team** (shown only when there are team Plugins) and **Settings assistant only**. Built-in Plugins are Tool bundles that ship with Bowra, such as Data analysis, Reports and canvas, and Web research. You can choose them for your own Agents, including Email and Google delivery. A Plugin's state, such as **Not ready**, **Tools turned off**, **Not in this deployment** or **Off for me**, appears after its name only when it applies. Click a row or its arrow to see the Tools it brings and its version; owners and administrators also get an **In use** column and a **Who uses it** list. Search and filter by source and state. Settings Plugins (appearance, answer language and similar) are used only by the system settings assistant and are listed last, in the collapsed **Settings assistant only** group. You can turn them off like other Plugins; the settings assistant then no longer changes that kind of setting for you. You cannot select them for your own Agents.

**Team Plugins** shows the team's enabled selections and their contents; the section appears only when your team has team Plugins. Owners and admins also see disabled team Plugins, marked **Off for the team**, and can enable them again in **Manage team Plugins**. When creating or editing your own Agent, open **What it can use**, select a team Plugin, and save. You can also select individual Tools and Skills.

Agents use the latest contents on their next run. A run already in progress keeps the selection it started with. If a Plugin is turned off, Agents that use it keep running without the Tools and Skills it provided; Tools and Skills you selected individually are not affected. A Plugin may also include read-only method instructions; reading a method does not grant permission to run its scripts. If its method version is unavailable or conflicts with a separate Skill selection, the check names the affected Skill and the action needed before saving.

A Plugin helps select resources. Whether a Tool or Skill can actually run still depends on the current user, Agent, and resource permissions and availability.

When Coach is available, ask in chat, “Add Notion Team Knowledge to my Research Agent.” Coach adds the enabled team Plugin to your Agent's draft. Publish the draft from the Agent's **Release** tab to use the change. If the team connection needs authorization or the Plugin still needs setup, a team admin handles that first.

## Answer from team Notion pages

Team owners and admins can select **Notion Team Knowledge** under **Start from a template** when creating a Team Plugin. Choose the team's Notion source. In Tool Sources, authorize and enable the source and import the search and page-reading tools before using the template. You can include database queries when that tool is available. Review the source and tools, then save. The connection uses the Notion account chosen by the administrator, so use an account whose accessible content can be shared with the intended members.

Add the Plugin to your Agent, then ask about a project decision or paste a Notion page link. The Agent looks up the answer and links to the supporting pages. To open a link in Notion, you need access to it in your own account. If the source is disconnected or reauthorized with a different account or workspace, ask a team admin to review the connection and the Plugin's tool selection.

## Turn off Plugins and built-in Tools

- **Plugins**: each Plugin has a **Personal use** switch that applies only to you; the notice at the bottom lets you undo it. Team owners and team admins also see a **Team** switch. Turning the **Team** switch on or off asks first: turning it off lists the affected Agents (including built-in Agents) and scheduled tasks; turning it on says the team's Agents can use it and lists the Agents and scheduled tasks that already include it. The change applies from their next run. When the team turns a Plugin off, members cannot turn it back on for themselves. For a Plugin this deployment doesn't provide, both switches show as off and can't be used. In both cases, the reason appears under the Plugin's description.
- **Built-in Tools**: **Capability Center → Tools** groups built-in Tools by purpose. Team owners and team admins can turn each one on or off. Turning a Tool off removes it from every Agent, including Agents that get it through a Plugin. Turning a Tool on or off asks first and lists the Agents and scheduled tasks that include it; for a Tool that writes or sends content outside Bowra, such as Send Email or writing to Google Docs, the same confirmation also states the risk. Select **Details** on a Tool to see what it does and, for owners and admins, which Agents and scheduled tasks use it. There is no **Always confirm** setting: once access is granted, nothing asks again.
- Turning something off never changes an Agent's configuration; turning it back on restores it automatically.

## Manage Plugins

Team owners and admins first see the existing list by choosing **Manage Team Plugins** in **Capability Center → Plugins**. This manager includes disabled team Plugins so administrators can enable them again. If there are no team Plugins yet, the page shows an empty state; select **Create Plugin** in the upper right to add one. Select a Plugin name to edit it, or select **Cancel** to return to the list. Enter a name and description, select Tools and Skills, then save. When a built-in connection offers a preset, such as Shopify, choose it under **Start from a template** to fill in the form first; nothing is saved until you save.

Tools and Skills are listed in groups: one group for each team Tool connection (team Tool Sources and enabled built-in service connections), then built-in Tools grouped as on the Tools page, then Skills. Each group shows how many of its items are selected, and groups that already contain a selection open automatically. Type in the search field to find an item by name, purpose, or source. An item that cannot be selected says why; when an admin can fix it, for example by confirming a Tool's category, the reason links to that setting. If a Tool or Skill already in the Plugin becomes unavailable, it appears at the top under **Selections no longer available**; clear it, then save.

Editing an existing Plugin updates the resources used by Agents that selected it on their next run. Before disabling one, tell affected Agent owners to update their configuration.

To remove a Plugin permanently, select **Delete** in its list entry, review the number of affected Agents, and confirm. Its Tools and Skills are removed from those Agents' future runs immediately; runs already in progress keep what they started with. Agent drafts also lose the selection. Historical versions remain viewable, but restoring an old version does not reselect a deleted Plugin.

An **Outcome** describes a result an Agent promises users, such as “write a report.” It is separate from a Plugin resource selection.
