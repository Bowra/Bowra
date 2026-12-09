# Grant space access

Use this guide when a colleague needs to collaborate in a space. You need permission to manage the target space; being a team administrator does not by itself make you its space administrator.

### Manage members in Chat

Ask the Configuration Agent to add or remove members in the Space you administer. Include the person's email or attach the Team member import template. Review the affected people and roles before applying. Team owners and administrators can also synchronize Space assignments across the Team. Check the receipt for failed changes and submit only those items again after correcting them.

You can also ask for a list of members in the Space you administer. Team owners and administrators can query any Space roster in the Team or add everyone who is still missing from a Space with one confirmation. See [Manage Team members](../team-members.en-US.md#list-members-or-add-the-entire-team-to-a-space-in-chat).

## Before you start

Confirm the correct team and space, the colleague's account, and the work they need to do. Choose the least powerful role that covers that work. Adding someone to a space does not grant them access to external business data or private resources.

## Add a member

1. Open the target space and choose **Space settings → Members**.
   The page manages the current space only; to manage another space, switch spaces at the top first.
2. Under **Add an existing team member**, search for the colleague by name or email and select them. Only team members who are not in this space yet are listed. To add someone outside the team, a team owner or administrator first adds them to the team.
3. Choose a role, then select **Add to space**.
4. Ask the colleague to refresh, select the space, and confirm that the intended entry points are visible.

The roles are listed as **Administrator**, **Member**, and **Viewer**, and **Member** is selected by default. Use **Member** for ordinary work, **Viewer** for read-only review, and **Administrator** only for someone who must manage membership or supported space settings.

## Change or remove access

In the member list, choose a new role at the end of the person's row. A higher role applies at once. A lower role, such as Administrator to Member or Viewer, or Member to Viewer, asks first: the dialog names the person, the current and new role, and what they will lose. Choose **Change role** to apply it or **Cancel** to keep the current role. If you lower your own role, you can no longer change roles or remove members on this page afterwards. To remove access, choose **⋯ → Remove…** on the row and confirm. Reopen the list to check the result. Removal ends future access through this space. It does not delete the person's own work or automatically revoke unrelated team, resource, or data permissions.

Only this space's administrators can change roles and remove members. If you are a team owner or administrator without the administrator role in this space, the page states your role in the space: you can still add team members, but roles and removal are unavailable. Ask one of the space's administrators, or use **Open People** on the page to adjust each person's space access in team settings.

## Manage spaces in team settings

Team owners and administrators can create spaces with **New Space** in the head of **Team settings → Spaces**, and see each space's member and administrator counts, their own role in it, and when it was created; archived spaces are marked **Archived**. Content inside a space is still available only to members with the matching space access.

- With many spaces, search by name or internal ID (the list filters as you type), filter by all, active, or archived, and page through the list at the bottom. **Per page** can show 20, 50, or 100 spaces; changing the search, status, or page size returns to the first page.
- If the list fails to load, the page shows an error and a **Retry** button. A failed load doesn't mean no space matches; **Retry** runs the same conditions again. If archiving, restoring, or changing administrators fails, the list stays and the reason appears above it.
- Click a space's row to open its details and manage its members (administrators included) and AI work instructions, as described in [Create and manage Spaces](../manage-spaces.en-US.md); the row's ⋯ archives or restores the space. On a space's **Space Access** page, owners and team administrators can open these details with **Open in team settings** in the page head. Archiving runs immediately and shows **Undo** at the top of the screen, which restores the space right away. Archiving pauses new work and member changes in the space, and also pauses its scheduled tasks. When restoring a space that has no active space administrator, you must first choose an active team member; restoring turns the scheduled tasks that archiving paused back on. They follow their schedule from the moment of restoring, and runs missed while the space was archived are not made up; tasks a member paused themselves stay paused. If the task owner already has the maximum number of active scheduled tasks, that task stays paused and shows why.

If you do not see the member-management entry, ask a current space administrator. If the colleague can enter the space but cannot use an Agent or query data, follow [Troubleshoot access](troubleshoot-access.en-US.md).

## Handle a space assignment notification

The notification names the member requesting a space, using their account name when no display name is set. Team owners and administrators can click it to open that member's space permissions in **Team settings → Members**, including when the member is on another list page. Older notifications also use this destination after upgrading.

Check the member's identity and existing permissions, choose **Add space**, search for the target space, select a role, and choose **Grant**. Opening the notification does not grant access. After a successful grant, the pending notification is resolved and the requester receives a space-assigned notification. Ask them to refresh their space list. If the notification came from another team, switch to that team and reopen it; the grant dialog stays closed in a different team. If the member has left the team or you no longer have management permission, check the current team and membership before continuing.

## Leave a space yourself

Open the space switcher and choose **Current Space Settings** above the space list, then **Leave Current Space…**. Check the space name and consequences, then confirm **Leave Current Space**. Follow any unsaved-content prompt before continuing; canceling does not remove your access.

Members, viewers, and administrators with another active administrator can leave. The last active administrator sees a disabled action and an explanation. Assign another active team member as administrator in **Space Access** before leaving. The server checks again when you confirm, so simultaneous departures cannot leave the space without an administrator.

After leaving, you return home and switch to another available space. If none remain, the existing no-space page lets you request access yourself; leaving does not send a request automatically. Your team account and existing space content remain. Rejoining requires an administrator to grant access again.

The submenu shows the current space name. Space administrators can also open **General**, **AI Work Instructions**, and **Space Access** there; ordinary members and viewers do not see these management links. If eligibility cannot be checked, choose **Retry Check** or refresh the space list. For an archived space, ask an administrator to check its status.
