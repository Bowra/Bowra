/** Assign stable, Unicode-aware fragment IDs to rendered Help headings. */
export function rehypeHelpHeadingIds() {
  return (tree: unknown) => {
    type Node = { type: string; tagName?: string; value?: string; children?: Node[]; properties?: Record<string, unknown> };
    const used = new Set<string>();
    const content = (node: Node): string => node.type === "text" ? node.value ?? "" : (node.children ?? []).map(content).join("");
    const visit = (node: Node) => {
      if (node.type === "element" && /^h[1-6]$/.test(node.tagName ?? "")) {
        const base = content(node).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "").trim().replace(/\s+/gu, "-");
        if (base) {
          let id = base;
          for (let suffix = 1; used.has(id); suffix += 1) id = `${base}-${suffix}`;
          used.add(id);
          node.properties = { ...node.properties, id };
        }
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree as Node);
  };
}
