import "@testing-library/jest-dom/vitest";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PageStrip } from "./shell-parts";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values?.page ? `${key}:${values.page}` : key),
}));

const nativeScrollIntoView = Element.prototype.scrollIntoView;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Element.prototype.scrollIntoView = nativeScrollIntoView;
});

describe("PageStrip", () => {
  it("keeps the current page in sight when it changes from elsewhere", () => {
    const scrolled = vi.fn();
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = function (this: Element) { scrolled(this.getAttribute("data-rail-page")); };
    const props = { pdf: null, count: 12, aspect: 16 / 9, pendingPages: new Set<number>(), referenced: () => false, onSelect: vi.fn(), filename: "deck.pptx" };
    const view = render(<PageStrip {...props} page={1} />);
    scrolled.mockClear();

    // The comment list (or a page's own buttons) moved to page 9: the strip follows instead of staying at the top.
    view.rerender(<PageStrip {...props} page={9} />);
    expect(scrolled).toHaveBeenCalledWith("9");
  });
});
