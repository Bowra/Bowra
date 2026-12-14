import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { apiJson } from "@/lib/api-client";

import { FeishuTeamConnection } from "./feishu-team-connection";

vi.mock("next-intl", () => {
  const translate = (key: string) => key;
  return { useTranslations: () => translate };
});
vi.mock("@/lib/api-client", () => ({ apiJson: vi.fn() }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn() }) }));

afterEach(() => vi.unstubAllGlobals());

it("shows and saves Webhook credentials in Feishu console order", async () => {
  vi.mocked(apiJson).mockResolvedValue({
    revision: 1,
    app_id: "cli_test",
    enabled: false,
    event_ingress: "webhook",
    app_secret_configured: true,
  });

  render(<FeishuTeamConnection />);

  const key = await screen.findByLabelText("Encrypt Key");
  const token = screen.getByLabelText("Verification Token");
  expect(key.compareDocumentPosition(token)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

  fireEvent.change(key, { target: { value: "test-key" } });
  fireEvent.change(token, { target: { value: "test-token" } });
  fireEvent.click(screen.getByRole("button", { name: "save" }));

  await waitFor(() => {
    expect(apiJson).toHaveBeenCalledWith(
      "/api/v1/integrations/feishu/admin/connection",
      expect.objectContaining({ method: "PATCH" }),
    );
  });
  expect(JSON.parse(String(vi.mocked(apiJson).mock.lastCall?.[1]?.body))).toMatchObject({
    encrypt_key: "test-key",
    verification_token: "test-token",
  });
});

it.each(["long_connection", "webhook"])("shows copyable Feishu setup requirements for %s", async (ingress) => {
  const eventUrl = "https://bowhead.example.com/api/v1/integrations/feishu/connections/fsc_test/events";
  const cardUrl = "https://bowhead.example.com/api/v1/integrations/feishu/connections/fsc_test/card-callback";
  const oauthUrl = "https://bowhead.example.com/bowhead/api/v1/integrations/feishu/binding/oauth";
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
  vi.mocked(apiJson).mockResolvedValue({
    revision: 1,
    app_id: "cli_test",
    enabled: true,
    event_ingress: ingress,
    test_message_received: true,
    test_card_received: false,
    event_url: eventUrl,
    card_url: cardUrl,
    binding_callback_url: oauthUrl,
  });

  render(<FeishuTeamConnection />);
  fireEvent.click(await screen.findByRole("tab", { name: "verification" }));

  const events = within(screen.getByRole("region", { name: "event_subscription" }));
  const callbacks = within(screen.getByRole("region", { name: "card_subscription" }));
  const permissions = within(screen.getByRole("region", { name: "api_permissions" }));
  const oauth = within(screen.getByRole("region", { name: "oauth_section" }));
  expect(events.queryByText("message_received")).not.toBeNull();
  expect(callbacks.queryByText("card_pending")).not.toBeNull();
  expect(permissions.queryByText("im:resource:upload")).not.toBeNull();
  expect(oauth.getByText("login_setup_help")).toBeTruthy();

  if (ingress === "webhook") {
    fireEvent.click(events.getByRole("button", { name: "copy", description: "event_url" }));
    fireEvent.click(callbacks.getByRole("button", { name: "copy", description: "card_url" }));
    await waitFor(() => expect(writeText.mock.calls).toEqual([[eventUrl], [cardUrl]]));
    writeText.mockClear();
  } else {
    expect(screen.queryByText(eventUrl)).toBeNull();
    expect(screen.queryByText(cardUrl)).toBeNull();
  }

  fireEvent.click(events.getByRole("button", { name: "copy", description: "message_subscription_name" }));
  fireEvent.click(callbacks.getByRole("button", { name: "copy", description: "card_subscription_name" }));
  fireEvent.click(permissions.getByRole("button", { name: "copy", description: "permission_upload_file" }));
  fireEvent.click(oauth.getByRole("button", { name: "copy", description: "binding_url" }));
  await waitFor(() =>
    expect(writeText.mock.calls).toEqual([["im.message.receive_v1"], ["card.action.trigger"], ["im:resource:upload"], [oauthUrl]]),
  );
});

it("shows how to configure card sign-in when a saved Feishu connection has no OAuth URL", async () => {
  vi.mocked(apiJson).mockResolvedValue({
    revision: 1,
    app_id: "cli_test",
    enabled: true,
    event_ingress: "long_connection",
  });

  render(<FeishuTeamConnection />);
  fireEvent.click(await screen.findByRole("tab", { name: "verification" }));

  const oauth = within(screen.getByRole("region", { name: "oauth_section" }));
  expect(oauth.getByText("oauth_https_hint")).toBeTruthy();
  expect(oauth.queryByRole("button", { name: "copy" })).toBeNull();
});

it("enables Team Feishu login independently from the messaging connection", async () => {
  const entry = "https://bowhead.example.com/bowhead";
  const config = {
    revision: 2,
    app_id: "cli_test",
    enabled: true,
    api_verified: true,
    event_ingress: "long_connection",
    binding_callback_url: `${entry}/api/v1/integrations/feishu/binding/oauth`,
    login_public_base: entry,
    login_allowed: false,
    login_revision: 0,
  };
  vi.mocked(apiJson).mockResolvedValueOnce(config).mockResolvedValueOnce({ ...config, login_allowed: true, login_revision: 1 });

  render(<FeishuTeamConnection />);
  fireEvent.click(await screen.findByRole("tab", { name: "login_section" }));
  expect(screen.getByText(config.binding_callback_url)).toBeTruthy();
  const control = screen.getByRole("switch", { name: "login_allow" });
  expect(control.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(control);
  await waitFor(() => expect(control.getAttribute("aria-checked")).toBe("true"));
  expect(vi.mocked(apiJson).mock.lastCall?.[0]).toBe("/api/v1/integrations/feishu/admin/connection/login");
  expect(JSON.parse(String(vi.mocked(apiJson).mock.lastCall?.[1]?.body))).toEqual({ revision: 2, login_revision: 0, allowed: true });
});
