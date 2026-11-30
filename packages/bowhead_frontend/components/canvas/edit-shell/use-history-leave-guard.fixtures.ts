/** Test fixtures for the editors' Back and Forward guard. */
import { vi } from "vitest";

/** jsdom has no Navigation API: a stand-in that fires `navigate` as a browser does before Back or Forward. */
export class FakeNavigation extends EventTarget {
  traverseTo = vi.fn((_key: string) => ({ committed: Promise.resolve(), finished: Promise.resolve() }));

  move(key: string, options: { type?: string; sameDocument?: boolean; cancelable?: boolean } = {}): Event {
    const event = Object.assign(new Event("navigate", { cancelable: options.cancelable ?? true }), {
      navigationType: options.type ?? "traverse",
      destination: { key, sameDocument: options.sameDocument ?? true },
    });
    this.dispatchEvent(event);
    return event;
  }

  install(): this {
    Object.defineProperty(window, "navigation", { configurable: true, value: this });
    return this;
  }
}
