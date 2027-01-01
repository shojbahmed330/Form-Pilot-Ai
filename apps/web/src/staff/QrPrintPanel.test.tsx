import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QrPrintPanel } from "./QrPrintPanel";
import type { QrPrintConnectResult, QrPrintOverview } from "./qrprint-api";

const getQrPrintOverview = vi.fn();
const connectQrPrintShop = vi.fn();
const rotateQrPrintApiKey = vi.fn();
const saveQrPrintSettings = vi.fn();
const createQrPrintLink = vi.fn();

vi.mock("./qrprint-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./qrprint-api")>();
  return {
    ...actual,
    getQrPrintOverview: (...args: unknown[]) => getQrPrintOverview(...args),
    connectQrPrintShop: (...args: unknown[]) => connectQrPrintShop(...args),
    rotateQrPrintApiKey: (...args: unknown[]) => rotateQrPrintApiKey(...args),
    saveQrPrintSettings: (...args: unknown[]) => saveQrPrintSettings(...args),
    createQrPrintLink: (...args: unknown[]) => createQrPrintLink(...args),
  };
});

const shop = { id: "shop-1", name: "Test Print Shop", status: "active" };

const notConnectedOverview: QrPrintOverview = {
  shop: { id: shop.id, name: shop.name },
  connected: false,
  connection: null,
  summary: null,
  orders: [],
  ordersSource: "none",
  settings: null,
  webhookConfigured: false,
  warnings: [],
};

const connectedOverview: QrPrintOverview = {
  shop: { id: shop.id, name: shop.name },
  connected: true,
  connection: {
    qrprintShopId: "qrp_shop_1",
    customerUrl: "https://print.livocal.tech/s/shop-a4943803/",
    connectedAt: "2026-12-29T09:00:00.000Z",
    webhookConfigured: true,
  },
  summary: {
    date: "2026-12-29",
    orders: 3,
    byStatus: { done: 2, cancelled: 1 },
    incomeTaka: 120,
    incomeQueuedTaka: 20,
    photos: 2,
    docPages: 4,
    aiEdits: 1,
    aiIncomeTaka: 5,
  },
  orders: [
    {
      orderId: "ord_1001",
      kind: "photo",
      status: "done",
      count: 8,
      pages: 0,
      copies: 8,
      aiUsed: false,
      priceTaka: 40,
      createdAt: "2026-12-29T10:00:00.000Z",
      updatedAt: "2026-12-29T10:00:00.000Z",
      source: "live",
    },
    {
      orderId: "ord_1002",
      kind: "doc",
      status: "cancelled",
      count: 0,
      pages: 2,
      copies: 1,
      aiUsed: true,
      priceTaka: 20,
      createdAt: "2026-12-29T10:05:00.000Z",
      updatedAt: null,
      source: "live",
    },
  ],
  ordersSource: "live",
  settings: {
    pricesTaka: { "4": 20, "8": 40, "12": 55, "16": 70, "20": 85, "24": 100 },
    docBwPriceTaka: 5,
    docColourPriceTaka: 20,
    aiEditPriceTaka: 2,
    webhookUrl: "https://api.example.test/hooks/qrprint",
  },
  webhookConfigured: true,
  warnings: [],
};

const connectResult: QrPrintConnectResult = {
  shop: { id: shop.id, name: shop.name },
  connection: connectedOverview.connection!,
  pairingToken: "pair_secret_token_123",
  warnings: [],
};

beforeEach(() => {
  getQrPrintOverview.mockReset();
  connectQrPrintShop.mockReset();
  rotateQrPrintApiKey.mockReset();
  saveQrPrintSettings.mockReset();
  createQrPrintLink.mockReset();
});

describe("QrPrintPanel", () => {
  it("connects a shop, shows the pairing token only once, then shows the customer QR and link", async () => {
    getQrPrintOverview
      .mockResolvedValueOnce(notConnectedOverview)
      .mockResolvedValue(connectedOverview);
    connectQrPrintShop.mockResolvedValue(connectResult);

    render(<QrPrintPanel shops={[shop]} organizationName="Alpha Agency" />);

    expect(await screen.findByText("QR Print চালু করুন", { selector: "h2" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("QR Print-এ দোকানের নাম"), {
      target: { value: "My Shop" },
    });
    fireEvent.click(screen.getByRole("button", { name: "QR Print চালু করুন" }));

    await waitFor(() =>
      expect(connectQrPrintShop).toHaveBeenCalledWith("shop-1", { shopName: "My Shop" }),
    );

    expect(await screen.findByText("pair_secret_token_123")).toBeInTheDocument();
    expect(screen.getByText("Pairing Token")).toBeInTheDocument();
    expect(screen.getByText(/ডেস্কটপ অ্যাপ খুলুন/)).toBeInTheDocument();

    // After the reload the customer QR/link card is visible alongside the one-time token card.
    expect(
      await screen.findByRole("img", { name: "QR Print customer QR code" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "কাস্টমার পেজ খুলুন" })).toHaveAttribute(
      "href",
      "https://print.livocal.tech/s/shop-a4943803/",
    );

    // Dismissing hides the pairing token permanently.
    fireEvent.click(screen.getByRole("button", { name: "দেখেছি, টোকেন লুকিয়ে ফেলুন" }));
    expect(screen.queryByText("pair_secret_token_123")).not.toBeInTheDocument();
  });

  it("shows today's summary and orders, and saves validated price settings", async () => {
    getQrPrintOverview.mockResolvedValue(connectedOverview);
    saveQrPrintSettings.mockResolvedValue({
      settings: connectedOverview.settings,
      webhookConfigured: true,
      warnings: [],
    });

    render(<QrPrintPanel shops={[shop]} />);

    const summary = await screen.findByLabelText("আজকের QR Print সারসংক্ষেপ");
    expect(within(summary).getByText("3")).toBeInTheDocument();
    expect(within(summary).getByText("৳120")).toBeInTheDocument();
    expect(within(summary).getByText("কিউতে ৳20")).toBeInTheDocument();
    expect(within(summary).getByText("4")).toBeInTheDocument();
    expect(screen.getByText("ord_1001")).toBeInTheDocument();
    expect(screen.getByText("ord_1002")).toBeInTheDocument();
    expect(screen.getAllByText("সম্পন্ন").length).toBeGreaterThan(0);
    expect(screen.getByText("বাতিল")).toBeInTheDocument();

    await waitFor(() => expect(screen.getByLabelText("১২ কপি ছবি (৳)")).toHaveValue(55));
    const price12 = screen.getByLabelText("১২ কপি ছবি (৳)");
    fireEvent.change(price12, { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "দাম সেভ করুন" }));

    await waitFor(() =>
      expect(saveQrPrintSettings).toHaveBeenCalledWith("shop-1", {
        pricesTaka: { "4": 20, "8": 40, "12": 60, "16": 70, "20": 85, "24": 100 },
        docBwPriceTaka: 5,
        docColourPriceTaka: 20,
        aiEditPriceTaka: 2,
      }),
    );
    expect(
      await screen.findByText("দাম সেভ হয়েছে। কাস্টমার পেজে নতুন দাম দেখা যাবে।"),
    ).toBeInTheDocument();

    // Invalid values are rejected in the browser with a Bangla message and never reach the API.
    saveQrPrintSettings.mockClear();
    fireEvent.change(screen.getByLabelText("১২ কপি ছবি (৳)"), { target: { value: "-5" } });
    fireEvent.click(screen.getByRole("button", { name: "দাম সেভ করুন" }));
    expect(await screen.findByText(/সব দাম ০-এর বেশি সংখ্যায় দিন/)).toBeInTheDocument();
    expect(saveQrPrintSettings).not.toHaveBeenCalled();
  });

  it("creates a one-time customer print link with the selected expiry", async () => {
    getQrPrintOverview.mockResolvedValue(connectedOverview);
    createQrPrintLink.mockResolvedValue({
      printUrl: "https://print.livocal.tech/s/shop-a4943803/?pl=pl_1",
      expiresAt: "2026-12-29T11:30:00.000Z",
    });

    render(<QrPrintPanel shops={[shop]} />);

    const ttl = await screen.findByLabelText("প্রিন্ট লিংকের মেয়াদ");
    fireEvent.change(ttl, { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "একবারের প্রিন্ট লিংক তৈরি করুন" }));

    await waitFor(() => expect(createQrPrintLink).toHaveBeenCalledWith("shop-1", 60));
    expect(
      await screen.findByText("https://print.livocal.tech/s/shop-a4943803/?pl=pl_1"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "লিংক খুলুন" })).toHaveAttribute(
      "href",
      "https://print.livocal.tech/s/shop-a4943803/?pl=pl_1",
    );
    expect(screen.getByText(/একবারই ব্যবহার করা যাবে/)).toBeInTheDocument();
  });

  it("asks for confirmation before rotating the QR Print key", async () => {
    getQrPrintOverview.mockResolvedValue(connectedOverview);
    rotateQrPrintApiKey.mockResolvedValue(undefined);

    render(<QrPrintPanel shops={[shop]} />);

    fireEvent.click(await screen.findByRole("button", { name: "QR Print কী রোটেট করুন" }));
    expect(rotateQrPrintApiKey).not.toHaveBeenCalled();
    expect(screen.getByText(/পুরোনো কী সাথে সাথে বাতিল হয়ে যাবে/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "হ্যাঁ, কী রোটেট করুন" }));
    await waitFor(() => expect(rotateQrPrintApiKey).toHaveBeenCalledWith("shop-1"));
    expect(
      await screen.findByText("QR Print কী রোটেট হয়েছে। পুরোনো কী এখন কাজ করবে না।"),
    ).toBeInTheDocument();
  });

  it("shows warnings and falls back to local ledger orders when QR Print data is unavailable", async () => {
    getQrPrintOverview.mockResolvedValue({
      ...connectedOverview,
      summary: null,
      settings: null,
      ordersSource: "local",
      orders: [{ ...connectedOverview.orders[1]!, source: "local" }],
      warnings: ["আজকের সারসংক্ষেপ আনা যায়নি। QR Print সার্ভারে সময়মতো সাড়া পাওয়া যায়নি।"],
    });

    render(<QrPrintPanel shops={[shop]} />);

    expect(await screen.findByText("নোটিশ")).toBeInTheDocument();
    expect(screen.getByText(/আজকের সারসংক্ষেপ আনা যায়নি/)).toBeInTheDocument();
    expect(
      screen.getByText(/FormPilot-এ ওয়েবহুক থেকে সংরক্ষিত অর্ডার দেখানো হচ্ছে/),
    ).toBeInTheDocument();
    expect(screen.getByText("ord_1002")).toBeInTheDocument();
    expect(screen.queryByLabelText("আজকের QR Print সারসংক্ষেপ")).not.toBeInTheDocument();
    expect(screen.getByLabelText("৪ কপি ছবি (৳)")).toHaveValue(null);
  });

  it("shows a retryable error when the overview fails to load", async () => {
    getQrPrintOverview
      .mockRejectedValueOnce(new Error("সার্ভারে সমস্যা হচ্ছে।"))
      .mockResolvedValueOnce(notConnectedOverview);

    render(<QrPrintPanel shops={[shop]} />);

    expect(await screen.findByText("সার্ভারে সমস্যা হচ্ছে।")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "আবার চেষ্টা করুন" }));
    expect(await screen.findByText("QR Print চালু করুন", { selector: "h2" })).toBeInTheDocument();
  });
});
