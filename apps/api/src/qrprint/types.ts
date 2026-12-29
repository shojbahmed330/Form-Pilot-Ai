export const PHOTO_QUANTITIES = ["4", "8", "12", "16", "20", "24"] as const;
export type PhotoQuantity = (typeof PHOTO_QUANTITIES)[number];

export const QRPRINT_ORDER_STATUSES = [
  "pending",
  "queued",
  "printing",
  "done",
  "failed",
  "cancelled",
] as const;
export type QrPrintOrderStatus = (typeof QRPRINT_ORDER_STATUSES)[number];

export type QrPrintShopCredentials = {
  shopId: string;
  customerUrl: string;
  pairingToken: string;
  apiKey: string;
};

export type QrPrintShopInfo = {
  shopId: string;
  shopName: string | null;
};

export type QrPrintOrderData = {
  orderId: string;
  kind: string;
  status: QrPrintOrderStatus;
  count: number;
  pages: number;
  copies: number;
  aiUsed: boolean;
  priceTaka: number;
  createdAt: string | null;
  updatedAt: string | null;
};

export type QrPrintSummaryData = {
  date: string;
  orders: number;
  byStatus: Record<string, number>;
  incomeTaka: number;
  incomeQueuedTaka: number;
  photos: number;
  docPages: number;
  aiEdits: number;
  aiIncomeTaka: number;
};

export type QrPrintSettingsData = {
  pricesTaka: Record<PhotoQuantity, number>;
  docBwPriceTaka: number;
  docColourPriceTaka: number;
  aiEditPriceTaka: number;
  webhookUrl: string | null;
};

export type QrPrintSettingsInput = {
  pricesTaka: Record<PhotoQuantity, number>;
  docBwPriceTaka: number;
  docColourPriceTaka: number;
  aiEditPriceTaka: number;
};

export type QrPrintClientSettingsResult = {
  settings: QrPrintSettingsData;
  webhookSecret: string | null;
};

export type QrPrintPrintLinkData = {
  printUrl: string;
  expiresAt: string | null;
};
