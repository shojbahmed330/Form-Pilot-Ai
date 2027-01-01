import { describe, expect, it } from "vitest";
import {
  DEFAULT_QRPRINT_BASE_URL,
  DEFAULT_QRPRINT_PUBLIC_BASE_URL,
  normalizeQrPrintPublicBaseUrl,
  rebaseQrPrintPublicUrl,
} from "./client.js";

describe("QR Print public URL helpers", () => {
  it("defaults both the customer-facing base and API base to print.livocal.tech", () => {
    expect(DEFAULT_QRPRINT_PUBLIC_BASE_URL).toBe("https://print.livocal.tech");
    expect(DEFAULT_QRPRINT_BASE_URL).toBe("https://print.livocal.tech");
  });

  it("rebases old Render and upstream customer/print links onto the public base", () => {
    expect(
      rebaseQrPrintPublicUrl(
        "https://qr-print-cloud.onrender.com/s/shop-a4943803/",
        "https://print.livocal.tech",
      ),
    ).toBe("https://print.livocal.tech/s/shop-a4943803/");
    expect(
      rebaseQrPrintPublicUrl(
        "https://qr-print-cloud.onrender.com/s/shop-a4943803/?pl=abc123",
        "https://print.livocal.tech",
      ),
    ).toBe("https://print.livocal.tech/s/shop-a4943803/?pl=abc123");
    expect(
      rebaseQrPrintPublicUrl(
        "https://qrprint.test/shop/qrp_shop_1#prices",
        "https://print.livocal.tech",
      ),
    ).toBe("https://print.livocal.tech/shop/qrp_shop_1#prices");
    expect(rebaseQrPrintPublicUrl("http://127.0.0.1:8081/s/shop-1/", "http://localhost:9000")).toBe(
      "http://localhost:9000/s/shop-1/",
    );
  });

  it("normalizes the public base and rejects insecure or pathful values", () => {
    expect(normalizeQrPrintPublicBaseUrl("https://print.livocal.tech/")).toBe(
      "https://print.livocal.tech",
    );
    expect(() => normalizeQrPrintPublicBaseUrl("http://print.livocal.tech")).toThrow(/HTTPS/);
    expect(() => normalizeQrPrintPublicBaseUrl("https://print.livocal.tech/path")).toThrow(
      /origin/,
    );
    expect(() =>
      rebaseQrPrintPublicUrl("ftp://print.livocal.tech/s/shop-1/", "https://print.livocal.tech"),
    ).toThrow(/invalid customer URL/);
  });
});
