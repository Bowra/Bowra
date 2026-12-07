# Configure Agent capabilities

In **Capability Center**, open **Tools** or **Plugins** to browse their catalogs. Eligible team administrators can choose **Manage team connections** on the Tools page, which opens **Capability Center → Connections → Team Connections** with **Connections** selected in the sidebar, and manage team Plugins on the Plugins page's rows, with **Create Plugin** in its head. Browsing does not grant execution access.

Use this guide when a team needs to enable a built-in subagent or configure its supported behavior. Member-created Agents are maintained and published by their authors.

## Draft a text-only assistant with AI

When AI draft review is available, explain that the assistant should work only with text you provide, without data queries or web access.

1. Review its purpose and instructions.
2. Check that it needs no tools or skills, then confirm the supplied-text-only scope.
3. Choose **Create agent**. If you edit the draft, save and review it, then confirm again.

If the task needs data queries, files, or scripts and no suitable tool is available, configure the required resources or use manual setup. An empty tool list does not make those tasks possible. If text-only AI drafting is unavailable, follow the manual options offered by your page.

## Create an assistant that works only with supplied text

When your team allows text-only Agents, an empty **What it can use** section reads "No Plugins, Tools or Skills yet. You can leave this empty when it only works with text you provide." You can then create an assistant for summaries, translation, or text editing:

1. Enter the display name, one-line description and instructions, limiting it to content you provide.
2. Choose no Plugin, Tool or Skill, and tick "I confirm this agent only processes text I provide and does not read external sources."
3. Choose **Create private Agent**. Only you can use the new Agent.

Editing it later under **Configure** follows the same rule: saving an Agent without Plugins, Tools or Skills needs the same confirmation. An Agent already released that way starts confirmed, so other changes such as its name save directly; adding a resource and then removing everything again asks for the confirmation again.

When your team does not allow them, the empty state only says to choose at least one, and both creating and saving need at least one Plugin, Tool or Skill. Without resources, the assistant cannot query data, access external services, or run scripts; add resources you are authorized to use when those capabilities are needed.

## Enable or disable a built-in subagent

Team owners and administrators open **Agents → My Agents → Built-in agents** (a tab in the **Team** group; **⋯ → Manage Built-in Agents** in the Marketplace and Top Charts headers opens it too), find the target row, and use its enablement switch. Read any impact confirmation before submitting. Wait for the row to update and check its **Enabled** or **Disabled** label. The list also shows which Agents follow **System defaults** and which are **Customized**.

This page lists only the Agents that ship with the product; manage Agents you created, that were shared with you, or that came from elsewhere on their own management pages. Some Agents provide key team capabilities (for example, the only Agent that can write canvas reports), so disabling them first explains the impact. Disabling affects only the current team, and you can enable the Agent again at any time. When the **Strategy Deck Consultant** is turned off, the **Data & Compute Analyst** makes new presentations.

The list includes **Coach** and the **Configuration Agent**. For these two you can only turn them on or off and change their name and description. The configuration dialog doesn't show the other fields, because their model, Skills and instructions are set by the product. A built-in Agent that is turned off no longer appears in the Agent marketplace or the Chat mention list, and the system doesn't hand new work to it. If you try to change a field an Agent doesn't allow, saving fails and the message names that field.

If the configuration version has changed in the meantime, the page reads the latest configuration and applies your enable or disable action again, so other settings saved a moment ago are not overwritten. If the version changes again right away, the page says the configuration was updated; try again.

## Set run limits

Agent creation and configuration use these Team limits; they do not have a separate step setting.

Team owners and Team admins set limits for every agent in the Team, built-in and custom, under **Team settings › Run limits** (in the AI & Data group, after Models):

- **Turn time limit**: how long one conversation turn may run. The default is 30 minutes; you can set 10 minutes to 10 hours. Helpers stop 5 minutes before it so Lead can write the answer.
- **Single model call time**: defaults to **Follow turn time**, using the Agent's remaining time. Choose **At most** for a shorter ceiling of 30–36,000 seconds. It cannot extend the turn, and the model connection's own timeout still applies.
- **Step limit per task**: how many steps one agent may take on one task. The Team default is **Unlimited**. When an effective deployment policy is displayed, the shorter finite Team/deployment ceiling applies to Lead and each helper separately. A step is one model decision; several tool calls in that decision do not count as several model steps. The displayed local stall interval protects waits with no active operation or progress; model and tool waits have their own timeouts.
- **Tool calls per turn**: total tool calls by all agents in one turn. The default is 300; every tool counts the same.
- **Model calls per turn**: total model calls by Lead and all helpers in one turn, including their coordination and the drafting of documents. The default is **At most 200**; you can choose **Unlimited** or 1–10,000. Helpers stop 2 calls before the limit so Lead can still write the answer from their results; at 1 or 2, helpers cannot run. This differs from **Step limit per task**, which bounds each agent separately.

1. Open **Team settings › Run limits**.
2. Change the values you need. A value out of range shows the allowed range under the field, and Save stays unavailable.
3. Choose **Save**. The limits apply from the next turn; turns already running are not affected. To go back to the defaults, choose **Restore defaults**.

When a limit is reached, the conversation shows the specific reason and retains known results. A finite step stop also shows used/allowed decisions. Review those results before narrowing the remaining request. Use Continue only when the conversation offers a supported continuation; it is not available for every stop. Restoring Team defaults does not remove a displayed deployment ceiling. Higher limits let a task do more, but you wait longer and use more quota.

An agent that keeps sending exactly the same request to a tool and getting the same answer is told so; from the 8th identical request in a row the request is not run, and if the agent keeps asking, it stops and shows the partial result as "stopped after several steps produced no new results". Requests that change something, such as an edit to a file or a chart, or a check of a running job's status, are not affected.

## Set sandbox and HTML limits

On the same page, **Team settings › Run limits**, Team owners and admins can also configure:

- **Sandbox computation**: default execution time (120 seconds initially) and maximum execution time (600 seconds initially). The default cannot exceed the maximum. The displayed deployment ceiling is a hard boundary. The maximum generated file size defaults to 100 MiB per file. Set it up to 2 GiB. Word and PowerPoint also have a 32 MiB package limit.
- **Personal file storage** sets one quota per member for each Team tier. Enter Pro and Ultra limits in GiB. Leave a tier blank to inherit the deployment default, initially 10 GiB for Pro and 50 GiB for Ultra. Changes apply to subsequent saves. Existing files remain available when the new quota is lower.
- **HTML reports**: maximum size of each embedded HTML file, including inline images and data. The initial value is 25 MiB; the maximum is 50 MiB. Larger files and complex tables need more browser memory and processing time. Existing saved Team values and deployment defaults still apply: raise this field and save if an older limit blocks a report. This controls the whole file, not the model’s token output.

The page shows the deployment defaults and allowed ranges. Edit the values and choose **Save limits**. To inherit the deployment defaults again, choose **Use deployment defaults**, review the values, then save. Task runtime has its own save action. If another administrator saved first, your edits stay visible; discard and reload the current settings before editing again.

Sandbox changes apply to new tasks; running tasks keep their initial limits. HTML previews use the report’s Team setting the next time they load. Raising a duration helps slow computations, but does not fix an unavailable executor. An unknown execution result should be checked before retrying.

## Configure responsibility and automatic Skills

1. Choose **Configure** for the target built-in subagent. The form groups settings into **Name and Purpose**, **Execution**, and **Team Guidance**; **Cancel** and **Save** remain visible while you scroll.
2. Update the display name, routing description, or team guidance where supported.
3. Choose an available primary responsibility and any Skills the Agent should read automatically.
4. If needed, adjust **Model tier** (Analysis, Writing, Data modeling, or Light tasks; it affects only this built-in Agent). Steps, time and tool calls are set for all agents in **Team settings › Run limits**; see "Set run limits".
5. Save, reopen the configuration, and confirm the values.
6. Test an in-scope task with an account that has access to the target space and data.

To undo the team's changes to a built-in Agent, open **⋯ → Reset to default** on its customized row. To check an Agent's identifier and model without changing anything, open **⋯ → Details** on its row; this is available to everyone who can see the list.

If saving fails: when the configuration version has changed, retry on the latest configuration; when the team configuration isn't ready or is unavailable, ask a system administrator to check the service upgrade status and retry once it has recovered; when the built-in Agent has been removed, its row disappears from the list and there is nothing more to do. If the page can't reliably read the team settings, it doesn't allow changes, so product defaults are never mistaken for the team's current configuration.

Responsibility and Skill choices help the system select an Agent. They do not grant members data permissions or guarantee an external tool is configured. Product-defined tools, output contracts, and peer calls cannot be arbitrarily replaced in this configuration.

### Configure on the Agent's own page

If choosing a row in the list opens that Agent's own page instead of a configuration window, follow these steps:

1. In **My Agents → Built-in agents**, choose the row of the Agent to adjust to open its own page; **‹ Built-in agents** at its top left returns to the list. The page head shows its name, with **Customized** or **Disabled** under it when your team changed or disabled it.
2. Under **Name and Purpose**, change **Display name** and **When to call on it**. The main assistant uses **When to call on it** to decide whether to ask the Agent for help; it can be up to 200 characters.
3. Under **What It Can Use**, review its Tools. They are grouped by the Plugin they come from and can't be changed; to use other Tools, create a new Agent in **My Agents**.
4. Next to **Skills**, choose **Add Skills**, search or filter by **Built-in Skill** or **Team Skill**, select the Skills and choose **Done**. Only Skills available to the whole team are listed, and **Cancel** leaves the selected Skills unchanged. Choose **Remove** for a Skill the Agent no longer needs.
5. If needed, adjust **Primary responsibility** and **Model tier** under **Execution**, and **Team addendum** under **Team Guidance** (it is added after the Agent's original instructions and doesn't replace them).
6. When the save bar appears at the bottom of the page, choose **Save**; **Discard** returns to the last saved values. If you leave the page with unsaved changes, it asks whether to discard them first.
7. **Disable**, **Enable** and **Reset to Default** are in the **⋯** menu in the page head. Save or discard unsaved changes before resetting.

The **Configuration Agent**'s page has one more section under **What It Can Use**: **Settings It Can Change** lists the kinds of settings it can change for members, such as appearance, answer language and Space preferences. Use a row's switch to turn one kind on or off for the team. Bowra asks first and lists the affected Agents and scheduled tasks; the change is saved as soon as you confirm, without the save bar at the bottom of the page. Once a kind is off, the Configuration Agent no longer changes it for anyone.

Items left empty follow the system default, including future updates. If saving fails, the save bar says why; when one item needs changing, the explanation appears under it, for example when **When to call on it** uses words like "prefer" or "must" that push the main assistant toward the Agent.

## Find your saved Skills

Open **Capability Center → Skills → Mine** to find Skills you saved for yourself. The personal link in the **Team Skills** tab's description opens this same filtered list. Your switches affect your own sessions; team administration is a separate action. When the team turns a Team Skill off, its row reads **Off for the team** and your switch shows off and cannot be pressed; your own choice applies again when the team turns it back on.

## Choose a document Skill

Under **Documents & export**, the built-in Skills are separated by purpose:

| Group                      | Use it for                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------- |
| Editing and writing guides | Methods for reading, editing and writing files; actual operations depend on the available capabilities. |
| Create basic documents     | New text, list and table files, not edits to your uploaded templates.                                   |
| Export existing reports    | Download a report already on the Canvas as Word, PDF, PowerPoint or Excel.                              |

The group does not grant extra access or enable missing functionality. Your own and team Skills keep their existing groups and names.

In the Trace, **Create New Presentation** means a new basic editable PPTX is being created from supplied content. Exporting an existing Canvas report is a separate operation. Community does not provide the private PowerPoint template-draft Plugin.

## Find the owner for other enablement

| Need                                                                  | Owner                                                                                                                                                                                                    |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Team model, search, or image service                                  | Team owner or administrator in **Team settings → Models**                                                                                                                                                |
| Team connection                                                       | Team owner or administrator in **Capability Center → Connections → Team Connections**                                                                                                                    |
| Datarc data source (choosing and querying a Datarc workspace in chat) | Team owner or administrator in **Capability Center → Connections → Team Connections → Built-in services**, **Team data source** in the **Datarc** block; members still need their own data authorization |
| Datarc Tool connection assigned to an Agent                           | Team owner or administrator in **Capability Center → Connections → Team Connections → Built-in services**, then select it under the Agent's **What it can use**                                          |
| A member-created Agent's instructions or Skills                       | That Agent's author                                                                                                                                                                                      |
| A platform capability not offered by the product                      | Product maintainer                                                                                                                                                                                       |

An Agent's details page starts with what it can do for you, questions you can ask it, who provides it, whose permissions it uses and what it can change. The verification state, implementation evidence and availability of each responsibility (Outcome) sit in **Technical details** at the bottom of the page, collapsed by default, for admins and creators. A team Plugin groups Tools and Skills for Agent authors to select. Neither a responsibility nor a Plugin replaces feature, tool, or data authorization.

## Manage team Skills

Owners and administrators open **Capability Center → Skills** and select the **Team Skills** tab below the page header (**Manage team Skills** on the overview's Skills card opens it too). Inspect pending sharing approvals and the published list. Use the offered share, enable, disable, or delete action for the selected Skill. Before disabling or deleting one, review any listed impact on active work or schedules. Your own Skills stay under **Mine** in the **All Skills** tab.
