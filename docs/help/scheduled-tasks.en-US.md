# Create and manage scheduled tasks

Open **Scheduled Tasks** in the main sidebar, below **My Reports**. The page lists existing tasks and their next run; the number beside the entry is how many tasks are active.

1. Create a task and give it a recognizable name. Choose the Space where it should run and describe the question, expected output, and data scope. If you bind a Skill or an Agent, check that it can use the required sources.
2. Choose **Hourly**, **Daily**, **Weekdays**, **Weekly**, **Monthly**, **Quarterly**, **Yearly**, or **Manual**. Monthly, quarterly and yearly runs take a day from 1 to 28 or **Last day**, because not every month has days 29–31; for quarterly runs, first choose the month of the quarter. Check the time zone and displayed next run. In Advanced settings, use a five-field cron expression when the presets do not cover the schedule.
3. Choose how the task uses conversations, such as starting a fresh conversation for each run or continuing in its linked conversation. Set optional email delivery and save. If the name or query is missing, Save says so under the field; the bound Skill or Agent and notifications are marked **Optional**. Closing the drawer with unsaved changes asks first.

The list reads each schedule in the task's time zone. When that zone differs from yours, the schedule names the task's zone, and the next run is shown in your time. The page header shows how many tasks are enabled and the limit.

When you ask the assistant in chat to create a scheduled task, a **Scheduled task set up** card appears under the answer with the schedule, the next run and how results are kept. **View in Scheduled tasks** opens this page at that task with its run history expanded. The card records the settings at creation; later changes show on this page, and a deleted task is reported as not found.

Use the row menu to **Run now**, edit, pause, or delete, on a phone as well; deleting asks for confirmation first. Open **Run history** to check outcomes, open the resulting work, and inspect delivery status. If a run is waiting for information, use the original question card. If the task was paused after losing access to a Space, Agent or tool, repair the dependency before enabling it again. [Task alerts and delivery](scheduled-task-alerts.en-US.md)

Each account can have up to 20 active scheduled tasks across its Spaces. At the limit, choose **Go to an active task** and pause an active task to free a slot.
