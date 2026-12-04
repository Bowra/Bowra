/**
 * Avatar (controls standard canvas 筛选与身份 · 头像): neutral initial, accent only for self, a whole first character,
 * hidden from assistive technology beside a written name, a picture that falls back to the initial, groups and Spaces.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Avatar, avatarInitial } from "./avatar";

afterEach(cleanup);

describe("Avatar", () => {
  it("shows the upper-cased first character, decorative by default, 28 by default", () => {
    const { container } = render(<Avatar name="alex.wong" />);
    const avatar = container.firstElementChild as HTMLElement;
    expect(avatar.textContent).toBe("A");
    expect(avatar.className).toBe("ui-avatar ui-avatar--28");
    expect(avatar.getAttribute("aria-hidden")).toBe("true");
    expect(avatar.hasAttribute("data-self")).toBe(false);
  });

  it("takes a whole character, so a Chinese name or an emoji is not split", () => {
    expect(avatarInitial("林雨桐")).toBe("林");
    expect(avatarInitial("  🐳 Bowhead")).toBe("🐳");
    expect(avatarInitial("")).toBe("");
  });

  it("marks the current user and names the image only when it is not decorative", () => {
    render(<Avatar name="陈思远" self decorative={false} size={32} />);
    const img = screen.getByRole("img", { name: "陈思远" });
    expect(img.getAttribute("data-self")).toBe("true");
    expect(img.className).toBe("ui-avatar ui-avatar--32");
  });

  it("shows a picture and falls back to the initial when it fails to load", () => {
    const { container } = render(<Avatar name="周明" src="/u/zm.png" />);
    const picture = container.querySelector("img")!;
    expect(picture.getAttribute("alt")).toBe("");
    fireEvent.error(picture);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("周");
  });

  it("draws a group with the people icon", () => {
    const { container } = render(<Avatar name="法务组" kind="group" size={20} />);
    const avatar = container.firstElementChild as HTMLElement;
    expect(avatar.getAttribute("data-kind")).toBe("group");
    expect(avatar.querySelector("svg")).not.toBeNull();
    expect(avatar.textContent).toBe("");
  });

  it("draws a Space with the Space icon and no initial or picture", () => {
    const { container } = render(<Avatar name="华东零售分析" kind="space" src="/ignored.png" size={28} />);
    const avatar = container.firstElementChild as HTMLElement;
    expect(avatar.getAttribute("data-kind")).toBe("space");
    expect(avatar.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(avatar.querySelector("img")).toBeNull();
    expect(avatar.textContent).toBe("");
  });
});
