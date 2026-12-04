import type { Page } from "@playwright/test";

import type { KnowledgeBaseDTO, KnowledgeBaseDirectory, KnowledgeBaseHome } from "../lib/knowledge-bases-api";

/** One knowledge base as `/api/v1/kb/knowledge-bases` returns it; a manager's default My knowledge unless overridden. */
export function knowledgeBase(over: Partial<KnowledgeBaseDTO> & Pick<KnowledgeBaseDTO, "id">): KnowledgeBaseDTO {
  return {
    is_default: true,
    home: "personal",
    home_id: "u_smoke",
    name: null,
    description: null,
    audience: "owner",
    audience_level: "use",
    level: "manage",
    owner: null,
    can: { add_files: true, manage: true, transfer: false, delete: false },
    file_count: 0,
    failed_count: 0,
    updated_at: "2026-09-28T00:00:00Z",
    revision: 1,
    ...over,
  };
}

/**
 * Mocks the knowledge base directory, each listed knowledge base and its member summary. Other knowledge base
 * routes (a knowledge base's file list, moves) fall back to routes registered before this call, so register those
 * first.
 */
export async function mockKnowledgeBases(page: Page, bases: KnowledgeBaseDTO[], spaceId: string | null = null): Promise<void> {
  const sections: Record<KnowledgeBaseHome, KnowledgeBaseDTO[]> = { personal: [], space: [], team: [] };
  for (const kb of bases) sections[kb.home].push(kb);
  const directory: KnowledgeBaseDirectory = {
    space_id: spaceId,
    sections,
    can_create: { personal: true, space: false, team: false },
  };
  await page.route("**/api/v1/kb/knowledge-bases**", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const path = new URL(route.request().url()).pathname.replace(/\/$/, "");
    if (path.endsWith("/kb/knowledge-bases")) return route.fulfill({ json: directory });
    const match = path.match(/\/kb\/knowledge-bases\/([^/]+)(\/members)?$/);
    if (!match) return route.fallback();
    const kb = bases.find((item) => item.id === decodeURIComponent(match[1]));
    if (!kb) return route.fulfill({ status: 404, json: { detail: { error: { code: "knowledge_base_not_found" } } } });
    if (!match[2]) return route.fulfill({ json: kb });
    return route.fulfill({
      json: {
        knowledge_base_id: kb.id,
        audience: kb.audience,
        audience_level: kb.audience_level,
        owner: kb.owner,
        automatic_managers: [],
        entries: [],
        summary: { use: 1, edit: 0, manage: 1, people: 1 },
        can_manage: kb.can.manage,
      },
    });
  });
}
