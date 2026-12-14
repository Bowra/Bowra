# Manage team members

Team owners and administrators can view members, invite or add colleagues, and manage which spaces they can enter in **Team settings → Team & People → People**. The page shows the member list by default. Search by nickname or email, filter by team role, and page through the results. The list shows each person's team role, Spaces, tier, and last activity; the Spaces column counts the spaces the person is in and how many of them they administer. Members and pending invites share the same **Per page** setting, in the pager below the list: 10 by default on a phone and 25 on a desktop, and you can change it to 10, 25, or 50. The pager is hidden while the list has 10 entries or fewer. With several pages, use the pager above or below the list; it also shows which entries you are viewing. Search, filters, page, and page size are kept in the page link. When invitations can be sent or some are still pending, the page has two tabs, **Members** and **Pending Invites**, and after filtering the count on the tab shows the number of matches; otherwise the member list follows the page head directly. Switch to **Pending Invites** to find invitations by email and work through unfinished ones page by page; if nothing matches, change or clear the search. On a desktop you can expand the settings groups to find a section; on narrow screens use the **Settings** selector to switch sections.

## Maintain a member's organization profile

When Organization profile is available, a Team owner or administrator can open the person's details from their row, select **Edit** under **Profile and account → Organization profile**, enter the department and job title, and select a direct manager from this Team by name or email. Save an empty field to clear it. Saving a transfer updates matching rule-based groups. A member who had read access only through the former group loses it the next time they open the original link. Administrators can preview rule conditions in Administration Console → Access control. [Share materials with a group](administration-console.en-US.md)

When the **Departments** tab is available, use **Add department** to create a top-level unit or choose a parent. The row menu lets you add a subdepartment, rename or move the branch, or retire it. The count includes direct members only. Moving a branch changes groups that include subdepartments. Before retiring a department, move or retire its children. Retiring it clears that affiliation for its members. Creating a department with the same name later does not restore access. If the connection drops during retirement, the page checks the department list. If it cannot confirm the result, reconnect and choose **Reload**. Check the full path before trying again.

In **Organization profile**, select every applicable department by its full path. On transfer, uncheck the old department and select the new one before saving. Check **Department by name** separately. Update or clear this text to stop matching old name-based groups. Review the groups the member will join, leave or keep by name. A direct manager does not inherit access.

## Manage messaging channel bindings

In Business, Team owners and administrators can open the person's details from their row and select **Messaging channel bindings** under **Profile and account → Sign-in** to view and remove that member’s WeCom binding. The row appears once the team has connected WeCom. You can remove your own binding. After removal, send a new message in the WeCom app conversation to get a fresh authorization card. Bowhead conversations and saved results are kept.

## Invite or add colleagues

- Cloud edition: choose **Invite people** and enter an email address. When the window offers a choice of how the person joins, you can have them join specific spaces as soon as they accept, or join the team only and assign spaces later; without that choice, the person joins the team only and you assign spaces afterwards as described below. When you choose specific spaces, a space list opens: you can search it and select up to 20 spaces at a time, the list shows how many spaces match, and you can remove selected spaces at the top. All selected spaces use the same initial role. Before sending, check the email, how they join, the number of spaces, and the role at the bottom; if the email is missing or malformed, or no space is selected, selecting **Send invitation** names what is missing where it belongs and moves the cursor there. After sending, read the message: if the email wasn't sent, copy the invitation link and give it to the person through a suitable channel.
- Several people at once: use **Bulk Add**, described below.
- Private deployment: choose **Add Member** and enter a name and email. When the window offers initial space access, select the spaces the person joins (up to 20) and their role, or choose to join the team only. The member joins the team immediately and is added to each selected space right after. On the completion page, copy the one-time link for setting a password and give it to the person through a secure channel; the link expires after 15 minutes. The page also lists each selected space as added, or says why it could not be added; the account is kept either way. Choose **Done** to open the person's details, where you can add a space that failed, or **Add another** to add the next person.

If the email already belongs to a team member, the page says so and doesn't create a duplicate member.

## Add people in bulk

Choose **Bulk Add** at the top of the Members page. In the cloud edition it offers two ways: **Paste emails** sends each address a team invitation, and **Upload a spreadsheet** (selected first) adds people from a file. A private deployment offers the spreadsheet only.

### Paste emails (cloud edition)

Enter one email per line, or separate them with commas or semicolons. **Import one-column email CSV** fills the list from a file for you to review. Each batch takes up to 25 distinct addresses; the bottom shows how many are valid and how many are duplicates. Addresses with format errors must be fixed before you can send. When the window offers a choice of how people join, everyone gets the same initial space access you chose. After you select **Send Batch Invites**, a result is shown for each person; if someone's email wasn't sent, copy that person's invitation link from the results. If you close the window before copying every such link, you are asked to confirm.

### Upload a spreadsheet

The window takes you through three steps.

1. **Choose the file.** Choose **Download Excel template (recommended)** or **Download CSV template**. Both templates use column headers in your current interface language. Keep the headers and upload the filled-in Excel (.xlsx) or UTF-8 CSV file. Each file can contain up to 100 data rows and be up to 2 MiB. Then choose **Role in the spreadsheet's spaces**: Member by default, or Administrator or Viewer. Every space in the file is joined with this role; people already in a space keep their role. Select **Preview**.
2. **Preview.** Nothing has changed yet. The counts show new accounts, invitations (cloud edition) or people joining the team (private deployment), people who are already members, and rows with problems; the line below shows the seats used and the space grants made and skipped. Choose **With problems** to see only the rows to fix, each with its reason. When the Team is short of seats, or no row can be imported, the import button stays unavailable and the window says why: free seats or raise the seat limit and preview again, or take those people out of the file. Select **Go back** to change the file or role, or **Import** with the number of rows.
3. **Result.** Rows with problems are listed first. **Import another batch** starts over, and **Done** closes the window.

Email is required. Nickname and Space are optional. To assign several Spaces, enter their exact names in one Space cell, separated by semicolons, such as `Marketing; Customer Support`. Both `;` and `；` work. If the whole cell matches a Space name in the Team, that Space takes precedence. You can also repeat the same email on separate rows, one per Space. Leave Space blank to add a person to the Team only. A pending invitation can include up to 20 Spaces, counting both the Spaces already on the invitation and those in the file.

New accounts join as Team members and use a seat immediately. They start without a password. Tell members to use your organization’s single sign-on or select **Forgot password** on the sign-in page to set a password by email. If the target Spaces change after preview, upload the file again and review the updated targets.

Existing Team members keep their nickname and roles. If an existing cloud account belongs to another Team, the person receives an invitation to accept; you can copy the invitation link from their row. A person new to a Space joins with the role you chose. A Space name searches only active Spaces in the current Team. If none matches, the preview lists a Space to be created when you confirm, even when an archived Space shares the name. If multiple active Spaces share the name, use the exact Space ID and preview again. An archived or unknown Space ID is skipped. An existing cloud account’s pending invitation can include up to 20 Spaces, counting Spaces already on the invitation. Reduce that list before previewing again. Check the results by row, fix any issues, and upload the corrected file again.

### Use a spreadsheet in Chat

Start spreadsheet membership assignments from ordinary chat. If you opened a specific settings form, use ordinary chat for the separate membership task. If you can open Turn Replay in the Administration Console, it shows why an import tool was blocked and what you can do.

Attach an Excel or CSV file and ask the Configuration Agent to update Team members' Space assignments. Use the existing Email, Nickname and Space template or your original spreadsheet. You can say “Synchronize using this file.” The Agent identifies the worksheet and columns and shows them in the preview. If more than one worksheet fits, or a required column is unclear, answer the question in the same conversation using the attachment you already uploaded.

Choose **Add only** to grant the listed Spaces, or **Synchronize to the spreadsheet** to also remove listed people from their other active Spaces in this Team. For example, a row listing A and B for someone currently in B and C adds A and, in synchronization mode, removes C. A blank list needs separate confirmation before it can clear someone's assignments. Existing roles are retained in Spaces the person keeps. If your request leaves the mode open, choose **Add only** or **Synchronize from the spreadsheet** on the clarification card. The Agent continues with the original file. Review the proposed changes and click **Apply** to make them.

To replace a specific old Space and keep other memberships, say **Only replace the old space "Company" with "Distributor Flow"**. Include the new Space in the spreadsheet for the affected people. The review shows the old Space selected for replacement. If you name only the Space to replace, destinations in the spreadsheet follow the same active name lookup and creation preview. When you name a fixed destination in the request, choose an existing active Space.

The chat preview reads up to 1,000 data rows from the selected worksheet. It combines duplicate email addresses and produces standard Excel files with at most 100 members each. Open a batch to see its changes and download its file. The **Source rows** worksheet gives the original row numbers. If abbreviations such as ALL or OBU+RBU refer to existing Spaces, tell the Agent the exact names to use. Space names are matched against active Spaces in the current Team. A unique match is reused. If there is no active match, the card lists the Space to create on approval, even if an archived Space has the same name. The confirming administrator becomes the new Space’s first administrator. If several active Spaces share a name, provide the exact Space ID and preview again. Synchronization keeps existing assignments for people with unresolved destinations.

The preview counts Team enrollments separately from Space grants. If seats are limited, it shows how many people are excluded and keeps their dependent Space grants out of the proposed changes. Choose **Apply available changes** to proceed with the remaining items, or free seats and ask for a fresh preview. The card has no Apply button when nothing can be applied. Seats are checked again when the changes run.

Confirm the combined preview once. The batches run in order, and the card reports completed Team enrollments, pending invitations, Space grants and removals separately. Successful actions take effect individually. Fix failed rows and submit just those rows, or update them in Settings. If removing the last administrator of a Space fails, first appoint another administrator. If a destination was archived, restore it or select an active Space, then preview the affected rows again. A pending invitation takes effect after acceptance.

After applying the import, open **Space creation results** on the same card to check how many Spaces were created and see the outcome for each Space the preview listed.

If a member or Space operation fails, expand the failed step in the conversation to see the cause and suggested action. For an invalid input, the step can show the parameter, what it expects, and the safe value sent by the Agent. If this request is limited to a settings form, start the membership task from ordinary chat.

### List members or add the entire Team to a Space in Chat

Ask the Configuration Agent for the Team roster or the members of a Space. You can narrow the list by name, email or role. Team owners and administrators can see the active Team roster and look up members of any Space in the Team. Space administrators can look up members of the Space they are working in.

As a Team owner or administrator, say “Add all Team members to Bowhead Dev,” using your Space’s name. The Agent finds which active Team members still need to join. People already in the Space keep their roles. New members get the Member role unless you request another Space role. If everyone is already there, there is nothing to apply.

Check the target Space, role and counts on the review card, then select **Apply** once. The card shows the latest status even if you apply while the Agent is still replying. For large Teams, the card shows the batches as they finish. If the status does not update, use **Refresh status** on the same card. Expand a batch to see individual results, or open **Unsuccessful items** to see what needs attention. After fixing an issue, you can submit just the affected people or update them in Settings. Someone who joins the Team after the preview can be included in a fresh request.

### Remove people listed in a file

In Chat, ask **Remove the people in this file from the Team** or **Revoke their Space memberships**. The Configuration Agent matches people by email and combines duplicate rows. For Space removal, include the target Space in the file or name one explicitly, for example **Remove the people in this file from "Sales"**. Review each batch and its skipped rows before applying. In a local installation, removing a Team member can deactivate their account and revoke sign-in sessions.

Attach a roster and say **Delete these users and Spaces** to archive the listed Spaces and remove the listed people from the Team. Check both lists and any flagged rows on one confirmation card. A name selects its unique active Space. If a name is missing or ambiguous, use the exact Space ID in the spreadsheet and preview again. The Agent archives the Spaces first and skips the member removals if an archive fails.

For a mistaken import, ask **Undo this import and archive the Spaces it created first**. Keep the original applied card in the conversation so the Agent can verify which actions succeeded. If you applied more than one import with the same file, identify the original confirmation you want to undo. The Agent uses exact Space IDs and preserves existing memberships that the import did not change. If archiving fails, the confirmation skips the remaining member removals. Ask for the result to read the saved confirmation and its completed, failed and skipped changes.

## Open a person's details

Select a person's row, or the Spaces count in it, to open their details beside the list; **Manage Spaces** in the row's **More** menu opens the same place. The details have two tabs, **Spaces** and **Profile and account**. The page link keeps the open person and tab, and **Close** or the browser's Back button returns to the list.

On **Spaces**:

- To add the person to a space, choose it under **Add to a Space** (spaces they are already in are left out), choose a role (Member by default), and select **Add**.
- Change a space role in its row. A higher role applies at once; a lower one asks you to confirm first. A space's only administrator keeps the role, and the row says why: make someone else an administrator of that space first.
- To remove the person from one space, choose **Remove from Space** in that space's **More** menu. Adding and removing apply at once and offer **Undo** for a few seconds.
- Select a space's name to open that space in **Spaces**. With more than 8 spaces, a search appears above the list. Archived spaces are listed apart under **Archived Spaces** and can't be changed until the space is restored.

Removing space access affects only that space and does not remove the member from the team. After removal, the person generally can no longer view or change conversations, reports, and plans in that space (including their own), and global search no longer shows them (files they uploaded to their personal knowledge base are not affected); they can still stop their own running conversations. Reports others shared with them stay readable according to the sharing settings. Granting access to the space again restores everything.

**Profile and account** gathers the person's account actions: their **Team role** (only the owner can change it), **Credits**, **Sign-in** (a password reset link, and in Business single sign-on information and messaging channel bindings once the team has set them up), **Organization profile** when available, and at the bottom **Transfer ownership** (owner only) and **Remove from Team**. An action you can't take stays visible with the reason.

## Remove members

In the member row's **More** menu, or under **Profile and account** in the person's details, choose **Remove from Team** and review the confirmation. In the cloud edition this removes the person from the current team and revokes their space access in this team; in a private deployment it also deactivates their account in that deployment and ends their current sessions. The owner, yourself, and some sole administrators can't be removed directly; the page tells you which handover is needed first. If account cleanup is unavailable in a private deployment, the member keeps their account and access. Ask the instance administrator to restore the service before trying again.

To remove several members, select members on the current page, or use **Select removable members on this page** (on a phone, above the member cards), then choose **Remove Selected**, review the list and impact, and type the number of people to confirm. Selection is limited to the current page; after changing the search, team role, page, or refreshing the list, select again. When processing finishes, the numbers of successes and failures are shown separately, and failed members are not retried automatically. The owner and yourself can't be selected, and other required administrator protections are still checked for each person.

## View a member's credits

If you have permission to view credits, **View Credits** appears under **Profile and account → Credits** in the person's details and opens that member's credit details with balance and usage. Credit transactions are shown page by page and can be filtered by type; reservations, refunds, additional charges, and released reservations from draft generation are labeled separately. New model charges show model names and expandable token categories and rates; see [View and allocate credits](credits.en-US.md). Accounts without this permission don't see the entry.
