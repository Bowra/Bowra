# Connect and use a Datarc data source

## Set up the connection

Team owners and administrators manage the team data source in **Capability Center → Connections → Team Connections**, in the **Datarc** block of the **Built-in services** group. The block has two parts: **Team data source** is the data connection that conversations and scheduled tasks use to query data, one per team; **Datarc Tool connections** are the connections you pick into Agents, as many as you need (see [built-in services](builtin-tools.en-US.md#datarc)). The former **Team settings → Data Sources** page has moved here, and its old address opens this place.

To add a team data source, select **Add connection** at the top right and choose **Datarc team data source** under **Built-in services**. Enter its name, address, access key and, when needed, account UID. Select **Test connection** before saving; the result appears at the top of the dialog. If you change the address, key or account after a test, test again. If a source is already active, choose explicitly whether to keep it active and archive the new source, or activate the new source in its place.

Only one Datarc source is active for the Team. Use the source’s row actions to replace its key or archive it. Replacing the key uses the same dialog: the name, address and account are read-only and you enter only the new key; the current key keeps working until you save. To use another address, add a new data source and archive the old one. **Show archived** displays saved sources you can activate again. When replacing a source, verify an actual query and any scheduled tasks that relied on it.

## Choose the data for a conversation

When Chat asks for a Datarc workspace, select from the workspaces available to you. Use **Remember my choice** if you want the selection as a default for future tasks. A Bowhead Space controls who can collaborate. The Datarc workspace you select controls the query’s data scope, subject to your data access. If a source or workspace is missing, check your Team, its active connection, and your Datarc access. [Start an analysis](getting-started.en-US.md)

## Use data from more than one workspace

One question can use several Datarc workspaces you have access to, for example "Compare last month's sales in Retail and Online". The assistant reads each workspace separately and says which workspace each figure comes from. When the selected workspace has no data of the kind you asked for, the assistant may also look in another workspace you can access, and names that source in its answer.

Reading another workspace this way does not change the workspace selected for the conversation. To use another workspace for your next questions, ask to switch to it; say that it should be remembered if you want it as your default. This works the same in Chat, scheduled tasks and messaging channels.

Each workspace is queried on its own and the results are combined afterwards. Metrics with the same name can be defined differently in different workspaces, so check their definitions before comparing them.
