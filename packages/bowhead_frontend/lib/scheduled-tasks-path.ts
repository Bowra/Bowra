/**
 * Scheduled tasks are a work page (P1 tech design §4): `/scheduled/`, listed under 工作 after 我的报告. The former
 * `/team/settings/scheduled/` redirects here, and the backend writes the same path into notifications.
 */
export const SCHEDULED_TASKS_PATH = "/scheduled/";

/**
 * The scheduled tasks page. `bind` (`<form>:<id or name>`) opens the New drawer with that Skill or Agent chosen;
 * `job` (a task id) scrolls to that task, opens its run history and focuses it (the chat card's link).
 */
export function scheduledTasksPath(target?: string | { bind?: string; job?: string }): string {
  const { bind, job } = typeof target === "string" ? { bind: target, job: undefined } : (target ?? {});
  if (job) return `${SCHEDULED_TASKS_PATH}?job=${encodeURIComponent(job)}`;
  return bind ? `${SCHEDULED_TASKS_PATH}?bind=${encodeURIComponent(bind)}` : SCHEDULED_TASKS_PATH;
}
