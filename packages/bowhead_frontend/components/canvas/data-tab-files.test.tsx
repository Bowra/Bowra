import "@testing-library/jest-dom/vitest";

import { headersExactly } from "@/__tests__/request-headers";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { markPresentationEditing } from "./presentation-edit/handoff";
import { ArtifactDocumentPreview } from "./artifact-document-preview";
import {
  DataTabFiles,
  type ArtifactItem,
  useArtifactItems,
} from "./data-tab-files";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: { workerSrc: "" }, getDocument }));
vi.mock("@/lib/html-preview-client", () => ({ prepareHtmlInWorker: vi.fn().mockResolvedValue(null) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.__BOWHEAD_PUBLIC_CONTEXT__ = undefined;
});

/** Details name the exact object they describe; the artifact ID is copied with the diagnostics, not shown. */
async function findDetailsFor(id: string) {
  await waitFor(() => expect(document.querySelector(`.artifact-details[data-artifact-details-id="${id}"]`)).not.toBeNull());
}

function detailsResponse(id: string) {
  return new Response(JSON.stringify({ family: "text", representation: "details", revision: "metadata-1", details: { id } }), { status: 200 });
}

describe("DataTabFiles runtime path prefix", () => {
  it("loads artifacts through the current public entry prefix", async () => {
    window.__BOWHEAD_PUBLIC_CONTEXT__ = {
      entryId: null,
      teamId: null,
      baseUrl: "https://public.example/bowhead",
      basePath: "/bowhead",
      matchSource: "trusted_proxy_bootstrap",
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<DataTabFiles sessionId="s_1" />);

    await waitFor(() => {
      // appFetch adds the public-base header as a Headers instance (d59ce0c12).
      expect(fetchMock).toHaveBeenCalledWith(
        "/bowhead/api/v1/sessions/s_1/artifacts",
        { headers: headersExactly({}, `${window.location.origin}/bowhead`) },
      );
    });
  });

  it("shows a regenerable legacy export warning and calls the current controller", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: [{
          id: "art_1", filename: "report.pdf", mime: "application/pdf", size: 10,
          source: "canvas_export", created_at: "2026-08-01T00:00:00Z",
          preview_available: true, kind: "deliverable",
          trust: "export_copy_legacy_regenerable",
        }],
      }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ family: "pdf", mode: "text" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));
    vi.stubGlobal("fetch", fetchMock);
    const regenerate = vi.fn();
    const view = render(<DataTabFiles sessionId="s_1" onRegenerateExport={regenerate} />);
    await waitFor(() => expect(view.getByText("report.pdf")).toBeTruthy());
    fireEvent.click(view.getByText("report.pdf"));
    expect(view.getByText("export_copy_legacy_regenerable")).toBeTruthy();
    fireEvent.click(view.getByText("export_regenerate"));
    expect(regenerate).toHaveBeenCalledWith("pdf");
  });

  it("opens the focused object directly and keeps preview, raw, and details on its exact ID", async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/representations/details")) return Promise.resolve(detailsResponse(url.split("/").at(-3)!));
      if (url.endsWith("/api/v1/sessions/s_1/artifacts")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [{
                id: "art_upload",
                filename: "input.csv",
                mime: "text/csv",
                size: 42,
                source: "upload",
                created_at: "2026-07-30T00:00:00Z",
                preview_available: true,
                kind: "user_upload",
                origin: "chat_attachment",
                trust: "trusted",
              }],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/api/v1/files/art_upload/representations/raw")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              family: "text", representation: "raw", revision: "raw-1",
              mode: "text",
              text: "raw upload",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/api/v1/files/art_upload/representations/preview")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              family: "text", representation: "preview", revision: "preview-1",
              mode: "text",
              text: "preview upload",
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <DataTabFiles
        sessionId="s_1"
        focusArtifactId="art_upload"
        viewerOnly
      />,
    );

    expect(await screen.findByText("preview upload")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "mode_raw" }));
    expect(await screen.findByText("raw upload")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "mode_details" }));
    await findDetailsFor("art_upload");
    // An origin outside the known set reads as 其他; the stored value is in the copied diagnostics.
    expect(screen.getByText("origin_value.other")).toBeInTheDocument();
    expect(screen.queryByText("chat_attachment")).not.toBeInTheDocument();
    expect(screen.getByText("source_upload")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^download/ })).toHaveAttribute(
      "href",
      "/api/v1/files/art_upload",
    );
    expect(screen.queryByRole("button", { name: "close" })).not.toBeInTheDocument();
    const requestedUrls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(requestedUrls).toContain(
      "/api/v1/files/art_upload/representations/preview",
    );
    expect(requestedUrls).toContain(
      "/api/v1/files/art_upload/representations/raw",
    );
    expect(
      requestedUrls.every((url) => !url.includes("another_artifact")),
    ).toBe(true);
  });

  it("reuses the Navigator artifact snapshot in viewer-only mode", async () => {
    const artifact: ArtifactItem = {
      id: "art_shared_snapshot",
      filename: "shared.csv",
      mime: "text/csv",
      size: 24,
      source: "python_sandbox",
      created_at: "2026-07-30T00:00:00Z",
      preview_available: true,
      kind: "sandbox_output",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
      if (url.endsWith("/representations/details")) return Promise.resolve(detailsResponse(url.split("/").at(-3)!));
        if (url.includes("/preview")) {
          return new Response(JSON.stringify({
            family: "text", representation: "preview", revision: "preview-1",
            mode: "text",
            text: "snapshot preview",
          }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        throw new Error(`unexpected list request: ${url}`);
      }),
    );

    render(
      <DataTabFiles
        sessionId="s_snapshot"
        focusArtifactId={artifact.id}
        viewerOnly
        artifactItems={[artifact]}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("snapshot preview")).toBeInTheDocument(),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(vi.mocked(fetch).mock.calls[1]?.[0])).toContain(
      `/api/v1/files/${artifact.id}/representations/preview`,
    );
  });

  it("does not keep showing the previous file when the routed file is missing from the list", async () => {
    const first: ArtifactItem = {
      id: "art_report_v1",
      filename: "report.html",
      mime: "text/plain",
      size: 24,
      source: "python_sandbox",
      created_at: "2026-11-13T00:00:00Z",
      preview_available: true,
      kind: "deliverable",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/representations/details")) return detailsResponse(url.split("/").at(-3)!);
        if (url.includes("/preview")) {
          return new Response(JSON.stringify({
            family: "text", representation: "preview", revision: "preview-1", mode: "text", text: "first version",
          }), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected request: ${url}`);
      }),
    );
    const view = render(
      <DataTabFiles sessionId="s_versions" focusArtifactId={first.id} viewerOnly artifactItems={[first]} />,
    );
    await waitFor(() => expect(screen.getByText("first version")).toBeInTheDocument());

    view.rerender(
      <DataTabFiles sessionId="s_versions" focusArtifactId="art_report_v2" viewerOnly artifactItems={[first]} />,
    );

    expect(screen.getByText("focused_missing")).toBeInTheDocument();
    expect(screen.queryByText("first version")).not.toBeInTheDocument();
    expect(document.querySelector(`a[href*="${first.id}"]`)).toBeNull();
  });

  it("keeps the viewer of a deck being edited while the list drops that version for a moment", async () => {
    const deck: ArtifactItem = {
      id: "art_deck_v1",
      filename: "report.html",
      mime: "text/plain",
      size: 24,
      source: "python_sandbox",
      created_at: "2026-11-24T00:00:00Z",
      preview_available: true,
      kind: "deliverable",
    };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/representations/details")) return detailsResponse(url.split("/").at(-3)!);
      return new Response(JSON.stringify({
        family: "text", representation: "preview", revision: "preview-1", mode: "text", text: "deck body",
      }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const view = render(<DataTabFiles sessionId="s_deck" focusArtifactId={deck.id} viewerOnly artifactItems={[deck]} />);
    const body = await screen.findByText("deck body");

    markPresentationEditing(deck.id, true);
    try {
      // A newer version arrived: the list is located again (no items) and then lacks this version.
      view.rerender(<DataTabFiles sessionId="s_deck" focusArtifactId={deck.id} viewerOnly artifactItems={null} />);
      expect(screen.getByText("deck body")).toBe(body);
      view.rerender(<DataTabFiles sessionId="s_deck" focusArtifactId={deck.id} viewerOnly artifactItems={[]} />);
      expect(screen.getByText("deck body")).toBe(body);
    } finally {
      markPresentationEditing(deck.id, false);
    }
    view.rerender(<DataTabFiles sessionId="s_deck" focusArtifactId={deck.id} viewerOnly artifactItems={[]} />);
    expect(screen.getByText("focused_missing")).toBeInTheDocument();
  });

  it("offers the latest version, without opening it, when only the focused version was removed", () => {
    const openLatest = vi.fn();
    const back = vi.fn();
    render(
      <DataTabFiles
        sessionId="s_pruned"
        focusArtifactId="art_v1"
        viewerOnly
        artifactItems={[]}
        onArtifactItemsRetry={vi.fn()}
        focusedMissing={{ latestVersion: { number: 4, onOpen: openLatest } }}
        missingBackAction={{ label: "back_to_chat", onSelect: back }}
      />,
    );

    expect(screen.getByText("version_unavailable_title")).toBeInTheDocument();
    expect(screen.getByText("version_unavailable_body")).toBeInTheDocument();
    expect(openLatest).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "open_latest_version" }));
    expect(openLatest).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "back_to_chat" }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("focused_missing")).not.toBeInTheDocument();
  });

  it("says a file is gone or out of reach and leads back, when nothing of it remains", () => {
    const back = vi.fn();
    const retry = vi.fn();
    render(
      <DataTabFiles
        sessionId="s_gone"
        focusArtifactId="art_gone"
        viewerOnly
        artifactItems={[]}
        onArtifactItemsRetry={retry}
        focusedMissing={{ latestVersion: null }}
        missingBackAction={{ label: "back_to_results", onSelect: back }}
      />,
    );

    expect(screen.getByText("focused_gone_title")).toBeInTheDocument();
    expect(screen.getByText("focused_gone_body")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "back_to_results" }));
    expect(back).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("names a cleaned process file and opens the Turn's final file, with the way back beside it", () => {
    const back = vi.fn();
    const openResult = vi.fn();
    const view = render(
      <DataTabFiles
        sessionId="s_cleaned"
        focusArtifactId="art_cleaned"
        viewerOnly
        artifactItems={[]}
        focusedMissing={{
          latestVersion: null,
          cleaned: { message: "cleaned draft.html", resultFile: { filename: "final.html", onOpen: openResult } },
        }}
        missingBackAction={{ label: "back_to_results", onSelect: back }}
      />,
    );

    expect(screen.getByTestId("focused-file-cleaned")).toBeInTheDocument();
    expect(screen.getByText("cleaned draft.html")).toBeInTheDocument();
    expect(screen.queryByText("focused_gone_body")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "open_result_file" }));
    expect(openResult).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "back_to_results" }));
    expect(back).toHaveBeenCalledTimes(1);

    // Without a final file left, the way back is the action.
    view.rerender(
      <DataTabFiles
        sessionId="s_cleaned"
        focusArtifactId="art_cleaned"
        viewerOnly
        artifactItems={[]}
        focusedMissing={{ latestVersion: null, cleaned: { message: "cleaned draft.html", resultFile: null } }}
        missingBackAction={{ label: "back_to_results", onSelect: back }}
      />,
    );
    expect(screen.queryByRole("button", { name: "open_result_file" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "back_to_results" })).toBeInTheDocument();
  });

  it("offers exact-list retry when a deep focused artifact is not in the catalog", () => {
    const retry = vi.fn();
    render(
      <DataTabFiles
        sessionId="s_deep"
        focusArtifactId="art_101"
        viewerOnly
        artifactItems={[]}
        onArtifactItemsRetry={retry}
      />,
    );

    expect(screen.getByText("focused_missing")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("maps representation failures without rendering server error text", async () => {
    const artifact: ArtifactItem = {
      id: "art_corrupt",
      filename: "broken.pdf",
      mime: "application/pdf",
      size: 24,
      source: "python_sandbox",
      created_at: "2026-07-30T00:00:00Z",
      preview_available: true,
      kind: "sandbox_output",
    };
    const fetchMock = vi.fn((input: RequestInfo | URL) => Promise.resolve(String(input).endsWith("/details")
      ? detailsResponse(artifact.id)
      : new Response(JSON.stringify({ detail: { error: { code: "artifact_representation_corrupt", message: "secret storage path /private/artifacts/broken.pdf" } } }), { status: 422 })));
    vi.stubGlobal("fetch", fetchMock);
    const onOpenFailed = vi.fn();

    render(
      <DataTabFiles
        sessionId="s_corrupt"
        focusArtifactId={artifact.id}
        viewerOnly
        artifactItems={[artifact]}
        onOpenFailed={onOpenFailed}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("error_corrupt");
    expect(screen.queryByText(/secret storage path/)).not.toBeInTheDocument();
    expect(onOpenFailed).toHaveBeenCalledWith("corrupt");
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  });

  it("treats the viewer mode as controlled route state when provided", async () => {
    const onViewerModeChange = vi.fn();
    const fetchMock = vi.fn((input: RequestInfo | URL) => Promise.resolve(String(input).endsWith("/details")
      ? detailsResponse("art_controlled") : new Response(
        JSON.stringify({
          items: [{
            id: "art_controlled",
            filename: "controlled.csv",
            mime: "text/csv",
            size: 42,
            source: "agent",
            created_at: "2026-07-30T00:00:00Z",
            preview_available: true,
          }],
        }),
        { status: 200 },
      )));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <DataTabFiles
        sessionId="s_controlled"
        focusArtifactId="art_controlled"
        viewerOnly
        viewerMode="details"
        onViewerModeChange={onViewerModeChange}
      />,
    );

    await findDetailsFor("art_controlled");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("tab", { name: "mode_raw" }));
    expect(onViewerModeChange).toHaveBeenCalledWith("raw");
    await findDetailsFor("art_controlled");
  });

  it("names a version saved in the deck editor as the person's edit, not its internal source", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => Promise.resolve(String(input).endsWith("/details")
      ? detailsResponse("art_hand") : new Response(
        JSON.stringify({
          items: [{
            id: "art_hand",
            filename: "deck.pptx",
            mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            size: 42,
            source: "presentation_edit",
            created_at: "2026-11-25T00:00:00Z",
            preview_available: true,
            kind: "deliverable",
            origin: "other",
          }],
        }),
        { status: 200 },
      )));
    vi.stubGlobal("fetch", fetchMock);

    render(<DataTabFiles sessionId="s_hand" focusArtifactId="art_hand" viewerOnly viewerMode="details" />);

    await findDetailsFor("art_hand");
    expect(screen.getByText("source_edited")).toBeInTheDocument();
    expect(screen.queryByText("presentation_edit")).not.toBeInTheDocument();
  });

  it("never renders the previous artifact body after focus moves to another ID", async () => {
    let resolveSecondPreview!: (response: Response) => void;
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/representations/details")) return Promise.resolve(detailsResponse(url.split("/").at(-3)!));
      if (url.endsWith("/api/v1/sessions/s_1/artifacts")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: "art_a",
                  filename: "a.txt",
                  mime: "text/plain",
                  size: 1,
                  source: "agent",
                  created_at: "2026-07-30T00:00:00Z",
                  preview_available: true,
                },
                {
                  id: "art_b",
                  filename: "b.txt",
                  mime: "text/plain",
                  size: 1,
                  source: "agent",
                  created_at: "2026-07-30T00:00:01Z",
                  preview_available: true,
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/api/v1/files/art_a/representations/preview")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              family: "text", representation: "preview", revision: "preview-1",
              mode: "text",
              text: "artifact A private body",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/api/v1/files/art_b/representations/preview")) {
        return new Promise<Response>((resolve) => {
          resolveSecondPreview = resolve;
        });
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <DataTabFiles
        sessionId="s_1"
        focusArtifactId="art_a"
        viewerOnly
      />,
    );
    expect(
      await screen.findByText("artifact A private body"),
    ).toBeInTheDocument();

    rerender(
      <DataTabFiles
        sessionId="s_1"
        focusArtifactId="art_b"
        viewerOnly
      />,
    );
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/files/art_b/representations/preview", expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
    expect(
      screen.queryByText("artifact A private body"),
    ).not.toBeInTheDocument();

    await act(async () => {
      resolveSecondPreview(
        new Response(
          JSON.stringify({
            family: "text", representation: "preview", revision: "preview-1",
            mode: "text",
            text: "artifact B body",
          }),
          { status: 200 },
        ),
      );
    });
    expect(await screen.findByText("artifact B body")).toBeInTheDocument();
  });

  it("uses the exact video artifact stream and removes meaningless raw mode", async () => {
    const onViewerModeChange = vi.fn();
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/representations/details")) return Promise.resolve(detailsResponse(url.split("/").at(-3)!));
      if (url.endsWith("/api/v1/sessions/s_video/artifacts")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [{
                id: "art_video",
                filename: "result.mp4",
                mime: "video/mp4",
                size: 2048,
                source: "python_sandbox",
                created_at: "2026-07-30T00:00:00Z",
                preview_available: true,
                kind: "deliverable",
                origin: "generated",
                trust: "trusted",
              }],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <DataTabFiles
        sessionId="s_video"
        focusArtifactId="art_video"
        viewerOnly
        viewerMode="raw"
        onViewerModeChange={onViewerModeChange}
      />,
    );

    await waitFor(() =>
      expect(onViewerModeChange).toHaveBeenCalledWith("preview", "replace"),
    );
    await waitFor(() =>
      expect(document.querySelector("video")).toBeInTheDocument(),
    );
    expect(document.querySelector("video")).toHaveAttribute(
      "src",
      "/api/v1/files/art_video?disposition=inline",
    );
    expect(
      screen.queryByRole("tab", { name: "mode_raw" }),
    ).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("derives image and unsupported modes from the actual MIME profile", async () => {
    const onViewerModeChange = vi.fn();
    const image: ArtifactItem = {
      id: "art_image",
      filename: "result.png",
      mime: "image/png",
      size: 128,
      source: "agent",
      created_at: "2026-07-30T00:00:00Z",
      preview_available: true,
    };
    const fetchMock = vi.fn((input: RequestInfo | URL) => Promise.resolve(detailsResponse(String(input).split("/").at(-3)!)));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(
      <DataTabFiles
        sessionId="s_image"
        focusArtifactId={image.id}
        viewerOnly
        viewerMode="raw"
        onViewerModeChange={onViewerModeChange}
        artifactItems={[image]}
      />,
    );

    await waitFor(() => expect(onViewerModeChange).toHaveBeenCalledWith("preview", "replace"));
    expect(screen.queryByRole("tab", { name: "mode_raw" })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "result.png" })).toHaveAttribute(
      "src",
      "/api/v1/files/art_image?disposition=inline",
    );
    expect(fetchMock.mock.calls.every(([input]) => String(input).endsWith("/representations/details"))).toBe(true);

    const unsupported: ArtifactItem = {
      ...image,
      id: "art_zip",
      filename: "bundle.zip",
      mime: "application/zip",
    };
    onViewerModeChange.mockClear();
    view.rerender(
      <DataTabFiles
        sessionId="s_image"
        focusArtifactId={unsupported.id}
        viewerOnly
        viewerMode="preview"
        onViewerModeChange={onViewerModeChange}
        artifactItems={[unsupported]}
      />,
    );
    await waitFor(() => expect(onViewerModeChange).toHaveBeenCalledWith("details", "replace"));
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "mode_details" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await findDetailsFor("art_zip");
    expect(fetchMock.mock.calls.every(([input]) => String(input).endsWith("/representations/details"))).toBe(true);
  });

  it("keeps a busy PPT conversion retryable without marking the result as failed", async () => {
    const artifact: ArtifactItem = {
      id: "art_busy_deck", filename: "board.pptx",
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      size: 2048, source: "upload", created_at: "2026-07-30T00:00:00Z", preview_available: true,
    };
    getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage: vi.fn().mockResolvedValue({
      getViewport: () => ({ width: 480, height: 270 }), render: () => ({ promise: Promise.resolve() }),
    }) }), destroy: vi.fn().mockResolvedValue(undefined) });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
    let attempts = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input).endsWith("/details")) return Promise.resolve(detailsResponse(artifact.id));
      attempts += 1;
      return Promise.resolve(attempts === 1
        ? new Response(JSON.stringify({ detail: { error: {
          code: "artifact_representation_busy", message: "Do not expose internal diagnostics",
        } } }), { status: 503, headers: { "Retry-After": "2" } })
        : new Response(new Uint8Array([1]), { headers: { "content-type": "application/pdf" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const onOpenFailed = vi.fn();
    render(<DataTabFiles sessionId="s_busy_deck" focusArtifactId={artifact.id} viewerOnly
      artifactItems={[artifact]} onOpenFailed={onOpenFailed} />);
    expect(await screen.findByText("presentation_preview_busy")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onOpenFailed).not.toHaveBeenCalled();
    expect(screen.queryByText(/internal diagnostics/)).not.toBeInTheDocument();
    expect(attempts).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(await screen.findByLabelText("board.pptx · 1")).toBeInTheDocument();
    expect(attempts).toBe(2);
    expect(onOpenFailed).not.toHaveBeenCalled();
  });

  it.each([
    JSON.stringify({ detail: { error: { code: "artifact_representation_unavailable" } } }),
    "Service unavailable",
  ])("keeps a non-busy PPT service failure visible (%s)", async (body) => {
    const artifact: ArtifactItem = {
      id: "art_failed_deck", filename: "board.pptx",
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      size: 2048, source: "upload", created_at: "2026-07-30T00:00:00Z", preview_available: true,
    };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => Promise.resolve(String(input).endsWith("/details")
      ? detailsResponse(artifact.id) : new Response(body, { status: 503 }))));
    const onOpenFailed = vi.fn();
    render(<DataTabFiles sessionId="s_failed_deck" focusArtifactId={artifact.id} viewerOnly
      artifactItems={[artifact]} onOpenFailed={onOpenFailed} />);
    expect(await screen.findByText("presentation_preview_failed")).toBeInTheDocument();
    expect(screen.queryByText("presentation_preview_busy")).not.toBeInTheDocument();
    expect(onOpenFailed).toHaveBeenCalledWith("unknown");
  });

  it.each([
    ["pptx", "presentation_preview_error_title"],
    ["docx", "document_pages_error_title"],
  ] as const)("shows the actionable runtime issue in the %s preview", async (profile, titleKey) => {
    const pagesHref = `/api/v1/files/art_deck/representations/${profile}-pdf`;
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      detail: { error: { code: "artifact_representation_sandbox_workdir_missing", message: "Private server message" } },
    }), { status: 503, headers: { "X-Request-ID": "a".repeat(32) } }))));
    render(<ArtifactDocumentPreview
      profile={profile}
      title="Office file"
      href={profile === "pptx" ? pagesHref : "/api/v1/files/art_deck"}
      pagesHref={profile === "docx" ? pagesHref : undefined}
      cacheRef={{ current: { docxHtml: "<p>Fallback reading view</p>" } }}
    />);
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent(titleKey);
    expect(notice).toHaveTextContent("preview_workdir_missing");
    expect(notice).toHaveTextContent("preview_request_id");
    expect(notice).not.toHaveTextContent("Private server message");
    if (profile === "docx") expect(screen.getByText("Fallback reading view")).toBeInTheDocument();
  });

  it("ignores a late busy response after selecting another PPT", async () => {
    const original: ArtifactItem = {
      id: "art_late_busy", filename: "Original.pptx",
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      size: 2048, source: "upload", created_at: "2026-07-30T00:00:00Z", preview_available: true,
    };
    const next = { ...original, id: "art_next_deck", filename: "Next.pptx" };
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/details")) return Promise.resolve(detailsResponse(path.split("/").at(-3)!));
      return path.includes(original.id) ? pending : Promise.resolve(new Response(new Uint8Array([1])));
    });
    vi.stubGlobal("fetch", fetchMock);
    getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage: vi.fn().mockResolvedValue({
      getViewport: () => ({ width: 480, height: 270 }), render: () => ({ promise: Promise.resolve() }),
    }) }), destroy: vi.fn().mockResolvedValue(undefined) });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
    const failed = vi.fn();
    const view = render(<DataTabFiles sessionId="s_late_busy" focusArtifactId={original.id} viewerOnly
      artifactItems={[original, next]} onOpenFailed={failed} />);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes(`${original.id}/representations/pptx-pdf`))).toBe(true));
    view.rerender(<DataTabFiles sessionId="s_late_busy" focusArtifactId={next.id} viewerOnly
      artifactItems={[original, next]} onOpenFailed={failed} />);
    expect(await screen.findByLabelText("Next.pptx · 1")).toBeInTheDocument();
    await act(async () => { finish(new Response(JSON.stringify({ detail: { error: { code: "artifact_representation_busy" } } }), { status: 503 })); });
    expect(screen.queryByText("presentation_preview_busy")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Next.pptx · 1")).toBeInTheDocument();
    expect(failed).not.toHaveBeenCalled();
  });

  it("renders all PPTX pages and keeps the same page canvases when expanded", async () => {
    const artifact: ArtifactItem = {
      id: "art_deck",
      filename: "board.pptx",
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      size: 2048,
      source: "agent",
      created_at: "2026-07-30T00:00:00Z",
      preview_available: true,
    };
    const getPage = vi.fn().mockResolvedValue({
      getViewport: () => ({ width: 480, height: 270 }),
      render: () => ({ promise: Promise.resolve() }),
    });
    getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 9, getPage }), destroy: vi.fn().mockResolvedValue(undefined) });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/details")) return Promise.resolve(detailsResponse(artifact.id));
      expect(path).toBe("/api/v1/files/art_deck/representations/pptx-pdf");
      return Promise.resolve(new Response(new Uint8Array([1]), { headers: { "content-type": "application/pdf" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <DataTabFiles
        sessionId="s_deck"
        focusArtifactId={artifact.id}
        viewerOnly
        artifactItems={[artifact]}
      />,
    );

    const lastPage = await screen.findByLabelText("board.pptx · 9");
    expect(lastPage.tagName).toBe("CANVAS");
    expect(lastPage.closest(".artifact-pptx-thumbnails")).not.toBeNull();
    expect(getPage).toHaveBeenCalledTimes(9);
    // Full view is the first item of More actions on a wide header (results toolbar design D1).
    fireEvent.click(screen.getByRole("button", { name: "more_actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "open_full" }));
    expect(screen.getByRole("dialog", { name: "board.pptx" })).toContainElement(lastPage);
    expect(lastPage.closest(".artifact-pptx-thumbnails")).toBeNull();
    expect(screen.queryByRole("tab", { name: "mode_raw" })).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/files/art_deck/representations/pptx-pdf", expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(fetchMock.mock.calls.filter(([path]) => String(path).endsWith("/pptx-pdf"))).toHaveLength(1);
  });

  it("loads safe HTML by default through the session content proxy while keeping the download URL", async () => {
    const artifact: ArtifactItem = {
      id: "art_html_on",
      filename: "result.html",
      mime: "text/html",
      size: 128,
      source: "python_sandbox",
      created_at: "2026-08-08T00:00:00Z",
      preview_available: true,
      kind: "deliverable",
    };
    const fetchMock = vi.fn((input: RequestInfo | URL) => Promise.resolve(String(input).endsWith("/details")
      ? detailsResponse(artifact.id) : new Response(
      "<!doctype html><h1>Safe result</h1>",
      { status: 200, headers: { "content-type": "text/html" } },
    )));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <DataTabFiles
        sessionId="s_html"
        focusArtifactId={artifact.id}
        viewerOnly
        artifactItems={[artifact]}
      />,
    );

    await waitFor(() => expect(document.querySelector("iframe[title='result.html']")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/sessions/s_html/artifacts/art_html_on/content",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(screen.getAllByRole("link", { name: /^download/ })[0]).toHaveAttribute(
      "href",
      "/api/v1/files/art_html_on",
    );
  });

  it("does not expose the previous session list while a new session is loading", async () => {
    let resolveSecond!: (response: Response) => void;
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/sessions/s_1/artifacts")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [{
                id: "private_from_s1",
                filename: "s1.csv",
                mime: "text/csv",
                size: 1,
                source: "upload",
                created_at: "2026-07-30T00:00:00Z",
                preview_available: true,
              }],
            }),
            { status: 200 },
          ),
        );
      }
      return new Promise<Response>((resolve) => {
        resolveSecond = resolve;
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result, rerender } = renderHook(
      ({ sessionId }) => useArtifactItems(sessionId, "session"),
      { initialProps: { sessionId: "s_1" } },
    );
    await waitFor(() =>
      expect(result.current.items?.[0]?.id).toBe("private_from_s1"),
    );

    rerender({ sessionId: "s_2" });
    expect(result.current.items).toBeNull();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/sessions/s_2/artifacts",
        { headers: headersExactly({}) },
      ),
    );
    await act(async () => {
      resolveSecond(
        new Response(JSON.stringify({ items: [] }), { status: 200 }),
      );
    });
    await waitFor(() => expect(result.current.items).toEqual([]));
  });

  it("clears the previous session list when the new session request fails", async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/sessions/s_1/artifacts")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [{
                id: "private_from_s1",
                filename: "s1.csv",
                mime: "text/csv",
                size: 1,
                source: "upload",
                created_at: "2026-07-30T00:00:00Z",
                preview_available: true,
              }],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response(null, { status: 500 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result, rerender } = renderHook(
      ({ sessionId }) => useArtifactItems(sessionId, "session"),
      { initialProps: { sessionId: "s_1" } },
    );
    await waitFor(() =>
      expect(result.current.items?.[0]?.id).toBe("private_from_s1"),
    );

    rerender({ sessionId: "s_2" });
    expect(result.current.items).toBeNull();
    await waitFor(() =>
      // A 5xx response is an unknown server failure, not a network one (ed6520128).
      expect(result.current.error).toBe("unknown"),
    );
    expect(result.current.items).toEqual([]);
    act(() => result.current.retry());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it("awaits a fresh terminal snapshot instead of returning cached items", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: [{
          id: "art_before",
          filename: "before.csv",
          mime: "text/csv",
          size: 1,
          source: "python_sandbox",
          created_at: "2026-08-07T00:00:00Z",
          preview_available: true,
        }],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: [{
          id: "art_after",
          filename: "after.pdf",
          mime: "application/pdf",
          size: 2,
          source: "canvas_export",
          created_at: "2026-08-07T00:01:00Z",
          preview_available: true,
          kind: "deliverable",
          created_by_turn: "t_1",
        }],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() =>
      useArtifactItems("s_1", "session"),
    );
    await waitFor(() =>
      expect(result.current.items?.[0]?.id).toBe("art_before"),
    );

    let snapshot: ArtifactItem[] = [];
    await act(async () => {
      snapshot = await result.current.refresh("turn-terminal");
    });

    expect(snapshot.map((item) => item.id)).toEqual(["art_after"]);
    expect(result.current.items?.[0]?.id).toBe("art_after");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
