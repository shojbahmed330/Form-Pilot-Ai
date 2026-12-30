import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SuperAdminWorkerTokensPanel } from "./SuperAdminWorkerTokensPanel";
import type { WorkerTokenList } from "./super-admin-api";

const loadWorkerTokens = vi.fn();
const createWorkerToken = vi.fn();
const revokeWorkerToken = vi.fn();
const rotateWorkerToken = vi.fn();

vi.mock("./super-admin-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./super-admin-api")>();
  return {
    ...actual,
    loadWorkerTokens: (...args: unknown[]) => loadWorkerTokens(...args),
    createWorkerToken: (...args: unknown[]) => createWorkerToken(...args),
    revokeWorkerToken: (...args: unknown[]) => revokeWorkerToken(...args),
    rotateWorkerToken: (...args: unknown[]) => rotateWorkerToken(...args),
  };
});

const TOKEN_A = "fpw_" + "A".repeat(43);
const TOKEN_B = "fpw_" + "B".repeat(43);
const PREFIX_A = TOKEN_A.slice(0, 12);
const PREFIX_B = TOKEN_B.slice(0, 12);

function emptyList(): WorkerTokenList {
  return {
    shops: [
      {
        id: "shop-1",
        name: "ধানমন্ডি দোকান",
        status: "active",
        organizationId: "org-1",
        organizationName: "Alpha Agency",
        tokens: [],
      },
    ],
  };
}

function listWith(tokens: WorkerTokenList["shops"][number]["tokens"]): WorkerTokenList {
  const base = emptyList();
  return { shops: [{ ...base.shops[0]!, tokens }] };
}

function tokenSummary(overrides: Partial<WorkerTokenList["shops"][number]["tokens"][number]> = {}) {
  return {
    id: "token-1",
    shopId: "shop-1",
    workerId: null,
    prefix: PREFIX_A,
    createdAt: "2026-12-31T10:00:00.000Z",
    lastUsedAt: null,
    revokedAt: null,
    expiresAt: null,
    active: true,
    ...overrides,
  };
}

const writeText = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  writeText.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe("SuperAdminWorkerTokensPanel", () => {
  it("creates a token, shows the plain token once with Bengali warning, copies it, and lists only the prefix afterwards", async () => {
    loadWorkerTokens.mockResolvedValueOnce(emptyList());
    createWorkerToken.mockResolvedValueOnce({
      token: TOKEN_A,
      record: tokenSummary(),
    });
    loadWorkerTokens.mockResolvedValueOnce(listWith([tokenSummary()]));

    const { unmount } = render(<SuperAdminWorkerTokensPanel />);

    const select = await screen.findByLabelText("দোকান");
    expect(select).toHaveValue("shop-1");
    expect(
      screen.getByRole("option", { name: "ধানমন্ডি দোকান — Alpha Agency" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Token তৈরি করুন" }));

    expect(await screen.findByTestId("one-time-worker-token")).toHaveTextContent(TOKEN_A);
    expect(
      screen.getByText("এই token আর দেখা যাবে না, এখনই copy করে দোকানকে দিন।"),
    ).toBeInTheDocument();
    expect(createWorkerToken).toHaveBeenCalledWith("shop-1");

    fireEvent.click(screen.getByRole("button", { name: "কপি করুন" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(TOKEN_A));
    expect(await screen.findByRole("button", { name: /^কপি হ/ })).toBeInTheDocument();

    // The list shows only the prefix, never the full plain token.
    const table = await screen.findByRole("table");
    expect(within(table).getByText(`${PREFIX_A}…`)).toBeInTheDocument();
    expect(within(table).getByText("চালু")).toBeInTheDocument();
    expect(within(table).queryByText(TOKEN_A)).toBeNull();

    // Simulate a reload: the one-time token is gone and only the prefix remains.
    unmount();
    loadWorkerTokens.mockResolvedValueOnce(listWith([tokenSummary()]));
    render(<SuperAdminWorkerTokensPanel />);
    const reloadedTable = await screen.findByRole("table");
    expect(within(reloadedTable).getByText(`${PREFIX_A}…`)).toBeInTheDocument();
    expect(screen.queryByTestId("one-time-worker-token")).toBeNull();
    expect(screen.queryByText(TOKEN_A)).toBeNull();
    expect(document.body.textContent).not.toContain(TOKEN_A);
  });

  it("revokes a token after confirmation", async () => {
    loadWorkerTokens.mockResolvedValueOnce(listWith([tokenSummary()]));
    revokeWorkerToken.mockResolvedValueOnce(
      tokenSummary({ active: false, revokedAt: "2026-12-31T11:00:00.000Z" }),
    );
    loadWorkerTokens.mockResolvedValueOnce(
      listWith([tokenSummary({ active: false, revokedAt: "2026-12-31T11:00:00.000Z" })]),
    );

    render(<SuperAdminWorkerTokensPanel />);
    const table = await screen.findByRole("table");
    fireEvent.click(within(table).getByRole("button", { name: "বাতিল" }));

    expect(
      screen.getByText(
        "এই token বাতিল করলে এই দোকানের worker সঙ্গে সঙ্গে API-তে ঢুকতে পারবে না। নিশ্চিত?",
      ),
    ).toBeInTheDocument();
    expect(revokeWorkerToken).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "হ্যাঁ, বাতিল করুন" }));
    await waitFor(() => expect(revokeWorkerToken).toHaveBeenCalledWith("token-1"));
    expect(await screen.findByText("বাতিল")).toBeInTheDocument();
    expect(within(screen.getByRole("table")).queryByRole("button", { name: "বাতিল" })).toBeNull();
  });

  it("rotates a token, warns that the shop must install the new token, and shows the new one once", async () => {
    loadWorkerTokens.mockResolvedValueOnce(listWith([tokenSummary()]));
    rotateWorkerToken.mockResolvedValueOnce({
      token: TOKEN_B,
      record: tokenSummary({
        id: "token-2",
        prefix: PREFIX_B,
        createdAt: "2026-12-31T12:00:00.000Z",
      }),
    });
    loadWorkerTokens.mockResolvedValueOnce(
      listWith([
        tokenSummary({ active: false, revokedAt: "2026-12-31T12:00:00.000Z" }),
        tokenSummary({
          id: "token-2",
          prefix: PREFIX_B,
          createdAt: "2026-12-31T12:00:00.000Z",
        }),
      ]),
    );

    render(<SuperAdminWorkerTokensPanel />);
    const table = await screen.findByRole("table");
    fireEvent.click(within(table).getByRole("button", { name: "নতুন Token" }));

    expect(screen.getByText(/নতুন token তৈরি হবে এবং পুরোনোটি বাতিল/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "হ্যাঁ, নতুন Token দিন" }));
    await waitFor(() => expect(rotateWorkerToken).toHaveBeenCalledWith("token-1"));
    expect(await screen.findByTestId("one-time-worker-token")).toHaveTextContent(TOKEN_B);
    expect(
      screen.getByText("এই token আর দেখা যাবে না, এখনই copy করে দোকানকে দিন।"),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/পুরোনো token/);
    expect(screen.getByRole("status")).toHaveTextContent(/নতুন token/);
    const refreshedTable = await screen.findByRole("table");
    expect(within(refreshedTable).getAllByRole("row")).toHaveLength(3);
    expect(within(refreshedTable).getAllByRole("button", { name: "বাতিল" })).toHaveLength(1);
    expect(within(refreshedTable).getByText(`${PREFIX_B}…`)).toBeInTheDocument();
    expect(within(refreshedTable).getByText(`${PREFIX_A}…`)).toBeInTheDocument();
  });

  it("shows a Bengali error with retry when loading fails", async () => {
    loadWorkerTokens.mockRejectedValueOnce(new Error("network"));
    loadWorkerTokens.mockResolvedValueOnce(emptyList());

    render(<SuperAdminWorkerTokensPanel />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/তালিকা লোড/);
    fireEvent.click(screen.getByRole("button", { name: "আবার চেষ্টা করুন" }));
    expect(await screen.findByLabelText("দোকান")).toBeInTheDocument();
    expect(loadWorkerTokens).toHaveBeenCalledTimes(2);
  });
});
