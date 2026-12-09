# Create and manage Spaces

## Create, archive, or restore a Space

A Team owner or administrator opens **Team settings → Spaces**. Choose **New Space** in the page head, enter a name, and choose **Create**; you become the new Space’s administrator and can add others afterwards. The list includes Spaces you have not joined. Each row shows the member count with its administrators, your own role in that Space (**Not joined** if you are not a member), and when it was created; archived Spaces are marked **Archived**. Click a row (or choose **Open details** in the row’s ⋯) to open the Space’s details without joining it. The **Members** tab lists every member with their Team role: search Team members by name or email under **Add a person**, choose a role (**Member** by default), and choose **Add**; change a role in the row, with a confirmation before a lower role; **Remove from Space** applies at once. After an add or a removal, **Undo** appears at the top of the screen. The Space’s only administrator cannot be lowered or removed, and the row says why. The **AI Work Instructions** tab edits the Space’s instructions in place. A new Space opens its details at once, ready to add people. You can share the details link with other team administrators. Archive a Space when you want it out of the active list. Restore it from the same list. If it has no active administrator, choose an eligible Team member during restoration.

Spaces in a Team can share a name. Use the Space ID shown in Team settings to tell them apart. In a member import, a name selects its only active match. If several active Spaces match, put the intended Space ID in the spreadsheet’s Space column and preview again.

An archived Space’s details are read-only. Restore it before editing its name or description. If the Space was archived while you had its settings open, reload its status after restoration to continue. If you were using a Configuration Agent suggestion, request a fresh preview after restoring the Space.

The setup guide counts your active Spaces in the current Team. Switch Teams to set up Spaces for a different Team.

## Create Spaces in Chat

Tell the Configuration Agent the exact names of the Spaces you want to create, such as “Create Marketing, Support and Sales.” A Team owner or administrator can review and confirm those names on one card. Each Space has its own outcome, and you become the first administrator of each Space you create. When the Spaces are for a spreadsheet import, ask for a new import preview after creation.

## Filter and archive Spaces in Chat

A Team owner or administrator can ask the Configuration Agent to list Spaces by creation date and status. For example, ask it to show Spaces created from September 2 through September 3 in Asia/Shanghai. Both dates are included. If the request omits a time zone, the Agent uses the conversation’s time zone or the account time zone.

Ask the Agent to archive one or more Spaces, then review the exact names and IDs on the card. Check any names marked to keep, and ask the Agent to revise the selection if needed. Select **Archive Spaces** once to confirm. The card reports which Spaces were archived or already archived, and why any item failed. The Team must keep at least one active Space. Archiving pauses scheduled tasks, and authorized history stays available. Restore an archived Space from **Team settings → Spaces**.

In chat, the Configuration Agent lists active Spaces by default. Ask for archived Spaces or all Spaces when you need those results.

If you ask to delete or remove an active Space in chat, the Agent offers to archive it. Its data stays available to authorized users, and the Space can be restored. For an archived Space, specify whether to leave it archived or permanently delete it.

## Permanently delete an archived Space

When permanent deletion is enabled for your deployment, Team owners and administrators can open **Team settings → Spaces**, filter for archived Spaces, and choose **Permanently delete** from the row’s **⋯** menu. The option appears after more than 30 continuous days of archiving. Selecting it immediately queues an irreversible background deletion. The page tells you the deletion is in progress. You can select it again to resume the same request, and the Space disappears after cleanup completes.

The deletion removes the Space’s history, knowledge, reports, files, Space membership and resource grants that target the Space’s knowledge scope or its deleted knowledge files. It also removes templates published from that Space from the Team template library. Copies already made in other Spaces and shared sources stay available. Restoring and writing to the Space are blocked while deletion is pending. Historical backups follow your deployment’s retention policy.

Team owners and administrators can also ask the Configuration Agent in chat to permanently delete an eligible archived Space. Verify the Space ID on the confirmation card and apply it to queue deletion. The card shows the final result or why deletion stopped. The server rechecks eligibility when the request is submitted and again before background cleanup starts.

If cleanup is interrupted, the Space list and confirmation card show the reason and when the task can retry. If the notice asks for an administrator, have them resolve the database or storage issue. Once it is resolved, cleanup can resume automatically, or you can select **Permanently delete** again to retry the same task.

If the confirmation card says submission could not be verified, check the Space ID and confirm again. If cleanup was already submitted, this reuses the same task.

## Configure the current Space

Select the Space you intend to edit before opening **Settings → Space → General**. Space administrators can change the name and description, and review the multilingual settings. The **Week start day** controls how dates are grouped in weekly BI results. The data language describes the source data. To change personal answer language, use the account page.

Use **Space access** to add existing Team members or adjust their roles. Use **AI work instructions** for shared definitions and guidance. [Space access](permissions/space-access.en-US.md) · [AI work instructions](space-instructions.en-US.md)

## Leave a Space

Open settings in the current Space’s switcher and choose **Leave Current Space…**. Leaving removes the access granted through that Space. Ask an administrator for access if you need to rejoin. If you are its last active administrator, appoint another before leaving.

## If no Space is available

On the first Space screen, accept an invitation when one is listed. If the page offers creation and you have the required access, name and create a Space. If neither route works, ask a Team administrator to grant Space access.
