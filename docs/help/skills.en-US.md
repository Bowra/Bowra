# Skills

A Skill is a written method for one kind of task, such as a report format or an analysis checklist. Agents read it when the task needs it. Open **Capability Center → Skills**. **All Skills** lists the Skills your own chats can use. **Team Skills** lists the Skills your team owns; owners and administrators manage them there.

## Upload or create a Skill

- **Upload Skill** takes a ZIP package or a Markdown file.
- **New Skill** writes one with you. You can also ask the AI in a chat to create a Skill from what you just did.

You can keep up to 30 personal Skills, using up to 100 MB in total. The line at the top right of the list shows both, for example "42 MB of 100 MB used · 8 of 30 Skills". At a limit, an upload or a save stops and says which limit it reached. Delete Skills you no longer use, then try again.

## Groups

The list has these groups:

- **My Skills**: the Skills you uploaded or created. Each row shows the Skill's size in MB.
- **Shared by your team**: Team Skills shared with you.
- **Analysis methods**, **Documents & export**, **Design & visuals** and **Platform helpers**: built-in Skills.
- **Settings assistant only**: see below.

Built-in groups start collapsed. A search or a filter opens them.

## What a switch affects

Every switch affects only your own chats. Other members keep their own choices.

- A Skill that is on can be read by ordinary chats when the task needs it. You can also ask for it by name.
- Agents your team builds need the Skill added separately: directly, through a Plugin, or as an allowed read-only method.
- Reading a Skill does not let it run scripts.
- When the team turns a Team Skill off, its row says **Off for the team**. Your switch reads off and cannot be pressed. Your own choice comes back when the team turns it on again.

## Turn a group on or off

**Enable all** and **Disable all** in a group's row act on the Skills listed in that group, so a search or a filter narrows them. Turning off a Skill marked **core** asks first, one by one or through **Disable all**: analysis tasks in your chats may get worse without it.

## Find a Skill

- Search covers the title, the description and the identifier.
- **Category** shows one group.
- **State** shows Skills that are **On**, **Off**, or marked **Needs attention**.

A Skill needs attention when:

- an import needs fixing;
- its team version is behind your copy;
- a submission was rejected;
- a teammate's Team Skill already has its name.

The page address keeps your search and filters, so reloading or coming back shows the same list. It also keeps the Skill you open: it is still open after a reload, and the browser's Back button closes it without changing the filters.

## Your copy and the team version

Submitting a Skill to the team, or copying a Team Skill as yours, leaves a personal Skill and a Team Skill with the same name. Your chats always read your own copy, even while it is off. The list therefore shows only your row, with the team status:

- **Synced to team**
- **Team version behind**: you changed your copy after approval.
- **Pending approval**, **Rejected**
- **Update pending approval**, **Update rejected**
- **A teammate already owns this skill name**: your chats cannot read the teammate's Skill. Rename your copy to use both.

Open the row to see which copy your chats use and when the team version was updated. **Open the team version** shows the team version. Other members keep using the team version.

## Team Skills

Owners and administrators manage the Skills the team owns on **Team Skills**.

- **Waiting for approval** at the top lists Skills and updates that members submitted. When you open the page from an approval notification, that card is marked and shows its content.
- The table below has one row per Skill: who it reaches (the whole team, specific people or only its creator), the Agents that use it, who changed it last and when, the team switch, and **⋯** with Share, Copy to my Skills and Delete.
- The **team switch** affects the whole team: when it is off, no one on the team can use the Skill. If your team checks impact first, turning a Skill off or deleting it lists the affected Agents and scheduled tasks before anything changes.
- A returned first submission is not in the table. Choose **State → Returned** to see the reason; it can only be deleted.
- Opening a row opens the Skill with the same team switch and **⋯**, plus who it reaches, who approved it and when, and its last change. What an administrator changes there applies to the whole team at once.
- Search and the **State** and **Audience** filters are kept in the page address too.

## Settings assistant only

The settings assistant's Skills are listed read-only at the end, with no switch: only that assistant uses them. Owners and administrators choose which settings it can change in **Built-in agents › Settings assistant**.
