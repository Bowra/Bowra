import { requestCanvasResultOpen } from "@/lib/canvas-workspace-focus";

/**
 * Planning Mode "View report": load the conversation's report (the plan's report landed there on completion) and
 * open it in Results. Loading alone does not show it, so the report is opened, which also opens a closed pane.
 * Errors reach the caller, which reports them.
 */
export async function openPlanReport(sessionId: string): Promise<void> {
  const [{ fetchCanvasBySession }, { hydrateCanvas }] = await Promise.all([
    import("@/lib/api"),
    import("@/lib/canvas-store"),
  ]);
  const dto = await fetchCanvasBySession(sessionId);
  hydrateCanvas({
    canvas: dto.canvas
      ? { id: dto.canvas.id, sessionId: dto.canvas.sessionId, title: dto.canvas.title ?? null }
      : null,
    sections: dto.sections ?? [],
    sourceRefs: dto.sourceRefs,
    turnCitations: dto.turnCitations,
  });
  requestCanvasResultOpen({ type: "report" }, { entryPoint: "chat" });
}
