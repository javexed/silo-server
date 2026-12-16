import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { stubRadixDom } from "@/pages/adminPage.test-support";

import AISettings from "./AISettings";

stubRadixDom();

const { settings, capabilitiesFailed, settingsLoad, chatGPTStatus } = vi.hoisted(() => ({
  settings: { current: {} as Record<string, string> },
  chatGPTStatus: { current: undefined as unknown },
  capabilitiesFailed: { current: false },
  settingsLoad: {
    state: "loaded" as "loaded" | "failed" | "notStarted",
    refetch: (() => {}) as () => void,
  },
}));

vi.mock("@/hooks/queries/admin/settings", () => ({
  useAdminServerSettings: () => {
    if (settingsLoad.state === "failed")
      return { data: undefined, isLoading: false, isError: true, refetch: settingsLoad.refetch };
    // A query that has not started (no profile yet) or is paused offline.
    if (settingsLoad.state === "notStarted")
      return { data: undefined, isLoading: false, isError: false, refetch: settingsLoad.refetch };
    return { data: settings.current, isLoading: false };
  },
  useAdminSensitiveStatus: () => ({ data: { configured: [], managed_by_env: [] }, isError: false }),
  useUpdateServerSettings: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCheckAdminSettingsConnection: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/queries/admin/aiProviders", () => ({
  useAIProviders: () => ({
    data: {
      providers: [
        { id: "oa", name: "OpenAI", type: "openai", capabilities: ["chat"] },
        { id: "other", name: "Other", type: "anthropic", capabilities: ["chat"] },
        { id: "gpu", name: "GPU voice", type: "openai_compatible", capabilities: ["voice"] },
        { id: "cpu", name: "CPU voice", type: "openai_compatible", capabilities: ["voice"] },
        { id: "qwen", name: "Qwen voice", type: "openai_compatible", capabilities: ["voice"] },
      ],
      types: [],
    },
    isLoading: false,
  }),
  useRefreshAIProviders: () => vi.fn(),
  useAIProviderModels: (id: string) => ({
    data: { models: [], voices: id === "qwen" ? ["aiden", "british-man"] : undefined },
  }),
  useAIVoiceSample: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAIProviderCreatePending: () => false,
}));
vi.mock("@/hooks/queries/admin/chatgpt", () => ({
  useAdminAICapabilities: () =>
    capabilitiesFailed.current
      ? { data: undefined, isSuccess: false, isFetching: false }
      : {
          data: {
            chatgpt_sign_in: true,
            reasoning_levels: [],
            openai_service_tiers: ["default", "priority"],
          },
          isSuccess: true,
          isFetching: false,
        },
  useChatGPTStatus: () => ({ data: chatGPTStatus.current }),
  useChatGPTModels: () => ({ data: undefined }),
}));
vi.mock("@/hooks/useRestartKeys", () => ({ useRestartKeys: () => ({ has: () => false }) }));
vi.mock("./AIProviders", () => ({
  AIProvidersList: ({ leading }: { leading?: ReactNode }) => leading ?? null,
}));
vi.mock("./ChatGPTConnection", () => ({ ChatGPTConnection: () => null }));

const page = (
  <MemoryRouter>
    <AISettings />
  </MemoryRouter>
);

async function pick(label: string, option: string) {
  await userEvent.click(screen.getByRole("combobox", { name: label }));
  await userEvent.click(screen.getByRole("option", { name: option }));
}

async function openTextTile() {
  await userEvent.click(screen.getAllByRole("button", { name: "Manage" })[0]!);
}

describe("AI text model edits stay where the admin can see them", () => {
  beforeEach(() => {
    localStorage.clear();
    capabilitiesFailed.current = false;
    settings.current = {
      "ai.auth_mode": "api_key",
      "ai.text_provider_id": "oa",
      "ai.chat_model": "gpt-test",
    };
  });

  it("keeps a chosen service tier in view after switching to a provider without tiers", async () => {
    render(page);
    await openTextTile();
    // The text tile's own Advanced section comes first.
    const advanced = screen.getAllByRole("button", { name: /Advanced/ })[0]!;
    if (advanced.getAttribute("aria-expanded") !== "true") await userEvent.click(advanced);
    await pick("Service tier", "Fast/Priority");
    await pick("Provider", "Other");

    expect(screen.getByRole("combobox", { name: "Service tier" })).toHaveTextContent(
      "Fast/Priority",
    );
  });

  it("lets a kept service tier go back to Default while capabilities are unavailable", async () => {
    const { rerender } = render(page);
    await openTextTile();
    const advanced = screen.getAllByRole("button", { name: /Advanced/ })[0]!;
    if (advanced.getAttribute("aria-expanded") !== "true") await userEvent.click(advanced);
    await pick("Service tier", "Fast/Priority");
    capabilitiesFailed.current = true;
    // A new element, so the page renders again with the failed request.
    rerender(
      <MemoryRouter>
        <AISettings />
      </MemoryRouter>,
    );
    await pick("Service tier", "Default");

    expect(screen.queryByRole("combobox", { name: "Service tier" })).not.toBeInTheDocument();
    expect(screen.queryByText(/unsaved change/)).not.toBeInTheDocument();
  });

  it("lets a kept service tier go back to the saved tier while capabilities are unavailable", async () => {
    settings.current["ai.service_tier"] = "ultrafast";
    const { rerender } = render(page);
    await openTextTile();
    const advanced = screen.getAllByRole("button", { name: /Advanced/ })[0]!;
    if (advanced.getAttribute("aria-expanded") !== "true") await userEvent.click(advanced);
    await pick("Service tier", "Fast/Priority");
    capabilitiesFailed.current = true;
    rerender(
      <MemoryRouter>
        <AISettings />
      </MemoryRouter>,
    );
    await pick("Service tier", "Ultrafast");

    expect(screen.queryByText(/unsaved change/)).not.toBeInTheDocument();
  });

  it("takes back a staged provider when the ChatGPT plan is chosen", async () => {
    render(page);
    await openTextTile();
    await pick("Provider", "Other");
    await pick("Provider", "ChatGPT plan");

    // Only the switch to the plan is staged.
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
  });
});

describe("The ChatGPT plan in the provider list", () => {
  const account = (overrides: Record<string, unknown> = {}) => ({
    client_id: "client",
    email: "admin@example.com",
    connected: true,
    needs_login: false,
    ...overrides,
  });
  const status = (accounts: unknown[], active = "client") => ({
    accounts,
    active_client_id: active,
    attempt_id: "",
    login_pending: false,
    login_result: "idle",
  });

  beforeEach(() => {
    settings.current = { "ai.auth_mode": "api_key", "ai.text_provider_id": "oa" };
  });
  afterEach(() => {
    chatGPTStatus.current = undefined;
  });

  it("is not listed when it was never set up", () => {
    render(page);
    expect(screen.queryByText("ChatGPT plan")).not.toBeInTheDocument();
  });

  it("is not listed after its account signs out", () => {
    // Signing out keeps the account in the list but clears the active one.
    chatGPTStatus.current = status([account({ connected: false, needs_login: true })], "");
    render(page);
    expect(screen.queryByText("ChatGPT plan")).not.toBeInTheDocument();
  });

  it("is listed while its account is signed in", () => {
    chatGPTStatus.current = status([account()]);
    render(page);
    expect(screen.getByText("ChatGPT plan")).toBeInTheDocument();
  });

  it("is listed while an account is signed in but none is active", () => {
    // Signing out the active account, or a failed activation, leaves no active
    // account while another one keeps its sign-in.
    chatGPTStatus.current = status([account()], "");
    render(page);
    expect(screen.getByText("ChatGPT plan")).toBeInTheDocument();
    expect(screen.getByText(/admin@example\.com/)).toBeInTheDocument();
  });

  it("is listed while its account's plan is rejected", () => {
    chatGPTStatus.current = status([account({ connected: false, plan_ineligible: true })]);
    render(page);
    expect(screen.getByText(/admin@example\.com/)).toBeInTheDocument();
  });

  it("is listed while it serves text", () => {
    settings.current = { "ai.auth_mode": "chatgpt" };
    render(page);
    expect(screen.getAllByText("ChatGPT plan").length).toBeGreaterThan(0);
  });
});

describe("AI settings that have not loaded", () => {
  beforeEach(() => {
    settingsLoad.refetch = vi.fn();
  });
  afterEach(() => {
    settingsLoad.state = "loaded";
  });

  it("shows a load error with Retry and no form", async () => {
    settingsLoad.state = "failed";
    render(page);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(settingsLoad.refetch).toHaveBeenCalledOnce();
  });

  it("holds the skeleton, not the form, before the request starts", () => {
    settingsLoad.state = "notStarted";
    render(page);

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

describe("The voice for listening offline", () => {
  beforeEach(() => {
    localStorage.clear();
    capabilitiesFailed.current = false;
    settingsLoad.state = "loaded";
  });

  async function openReadAloud() {
    const tile = screen.getByText(/Reads books aloud/).closest("section, article, div[class]")!;
    const buttons = screen.getAllByRole("button", { name: /^(Manage|Set up)$/ });
    const own = buttons.find((button) => tile.contains(button)) ?? buttons.at(-1)!;
    await userEvent.click(own);
  }

  it("is offered once there is a fallback voice, waiting for the primary by default", async () => {
    settings.current = {
      "ai.read_aloud_provider_id": "gpu",
      "ai.read_aloud_fallback_provider_id": "cpu",
    };
    render(page);
    await openReadAloud();
    expect(screen.getByRole("combobox", { name: "Voice for listening offline" })).toHaveTextContent(
      "Read-aloud voice; wait while it is off",
    );
  });

  it("is not offered with one voice only", async () => {
    settings.current = { "ai.read_aloud_provider_id": "gpu" };
    render(page);
    await openReadAloud();
    expect(screen.queryByRole("combobox", { name: "Voice for listening offline" })).toBeNull();
  });

  it("offers downloading every book with its voice, off by default", async () => {
    settings.current = { "ai.read_aloud_provider_id": "gpu" };
    render(page);
    await openReadAloud();
    const always = screen.getByRole("switch", { name: "Always download with voice" });
    expect(always).not.toBeChecked();
    await userEvent.click(always);
    expect(always).toBeChecked();
  });

  it("can come from a voice for downloads, in place of the reading voices", async () => {
    settings.current = {
      "ai.read_aloud_provider_id": "gpu",
      "ai.read_aloud_fallback_provider_id": "cpu",
    };
    render(page);
    await openReadAloud();
    const downloads = screen.getByRole("combobox", { name: "Voice for downloads" });
    expect(downloads).toHaveTextContent("Same as reading");
    expect(screen.queryByRole("combobox", { name: "Download narrator" })).toBeNull();
    await userEvent.click(downloads);
    await userEvent.click(screen.getByRole("option", { name: /Qwen voice/ }));
    expect(screen.getByRole("combobox", { name: "Download narrator" })).toHaveTextContent(
      "Automatic",
    );
    expect(screen.queryByRole("combobox", { name: "Voice for listening offline" })).toBeNull();
  });

  it("is on when set", async () => {
    settings.current = {
      "ai.read_aloud_provider_id": "gpu",
      "ai.read_aloud_download_voice": "true",
    };
    render(page);
    await openReadAloud();
    expect(screen.getByRole("switch", { name: "Always download with voice" })).toBeChecked();
  });
});
