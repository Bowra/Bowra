# Task alerts and delivery

These notification options are available when enabled by your deployment administrator.

A scheduled task runs while you are doing something else. Its Agent can flag a run for you when the result needs a look now, and you can choose to receive results only for those runs.

## How a task alerts you

When a run finds something worth your attention, such as a number crossing the level the task watches or data that is missing, the task's Agent raises an alert. It chooses one of three levels:

- **Note**: appears in your notifications.
- **Flagged**: also pops up in an open Bowhead tab, and as a browser notification while the tab is in the background (see [Notifications](notification-center.en-US.md)).
- **Urgent**: also sends one email to your account address. If the task already emails its result to you, you get that result email marked urgent instead of a second email.

Only the task's owner receives its alerts. The alert names the task; open it to see the run, where the Agent explains what it found. A task sends at most one alert per run and at most five a day. After the fifth, a run that would alert you sends no alert, but with **Only when flagged** you still receive its result as usual.

## Choose when results are delivered

1. Open **Scheduled Tasks** in the main sidebar and edit the task.
2. Under **Notifications**, turn on **Email a summary when it finishes**.
3. Under **When to deliver**, choose:
   - **Every run** to receive the result after each successful run (the default).
   - **Only when flagged** to receive the result only when the task's Agent flagged that run. Other runs still appear in the task's run history.
4. Select **Save**.

## Notes

- Describe in the task's instructions what should count as worth flagging, for example "alert me if daily revenue drops more than 20%".
- Whether a run is flagged is the Agent's judgment, which can occasionally be wrong. If missing a result would be costly, choose **Every run**.
- The urgent email goes only to your own account address, and only when you are an active member of the task's team and the team's mail service is set up.
- A result email marked urgent is sent when the run finishes. If the run fails, stops to ask you something, or is still running 10 minutes after the alert, the alert email is sent on its own.
- If alerts are switched off for your Bowhead deployment, every run is delivered as before, whatever you chose.
