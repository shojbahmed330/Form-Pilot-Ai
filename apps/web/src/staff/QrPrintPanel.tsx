import { useCallback, useEffect, useState, type FormEvent } from "react";
import { encode as encodeQr } from "uqr";
import { Alert } from "../portal/components/Alert";
import { Badge, type BadgeTone } from "../portal/components/Badge";
import { Button } from "../portal/components/Button";
import { LoadingSkeletonCard } from "../portal/components/LoadingSkeleton";
import { PortalCard } from "../portal/components/PortalCard";
import { SelectField } from "../portal/components/SelectField";
import { TextField } from "../portal/components/TextField";
import {
  QRPRINT_PHOTO_QUANTITIES,
  QrPrintDataError,
  connectQrPrintShop,
  createQrPrintLink,
  getQrPrintOverview,
  rotateQrPrintApiKey,
  saveQrPrintSettings,
  type QrPrintOverview,
  type QrPrintPhotoQuantity,
  type QrPrintPrintLink,
  type QrPrintSettings,
  type QrPrintSettingsInput,
} from "./qrprint-api";

export type QrPrintShopOption = {
  id: string;
  name: string;
  status: string;
};

type Props = {
  shops: QrPrintShopOption[];
  organizationName?: string;
};

type Notice = { variant: "success" | "error" | "info"; message: string };

type PriceForm = {
  prices: Record<QrPrintPhotoQuantity, string>;
  docBw: string;
  docColour: string;
  aiEdit: string;
};

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: "অপেক্ষমাণ",
  queued: "কিউতে",
  printing: "প্রিন্ট হচ্ছে",
  done: "সম্পন্ন",
  failed: "ব্যর্থ",
  cancelled: "বাতিল",
};

const ORDER_STATUS_TONES: Record<string, BadgeTone> = {
  pending: "neutral",
  queued: "info",
  printing: "info",
  done: "success",
  failed: "danger",
  cancelled: "neutral",
};

const KIND_LABELS: Record<string, string> = {
  photo: "ছবি",
  photos: "ছবি",
  doc: "ডকুমেন্ট",
  document: "ডকুমেন্ট",
  documents: "ডকুমেন্ট",
};

const BANGLA_QUANTITY: Record<QrPrintPhotoQuantity, string> = {
  "4": "৪",
  "8": "৮",
  "12": "১২",
  "16": "১৬",
  "20": "২০",
  "24": "২৪",
};

const MAX_PRICE_TAKA = 100_000;

function emptyPriceForm(): PriceForm {
  return {
    prices: { "4": "", "8": "", "12": "", "16": "", "20": "", "24": "" },
    docBw: "",
    docColour: "",
    aiEdit: "",
  };
}

function settingsToForm(settings: QrPrintSettings): PriceForm {
  return {
    prices: {
      "4": String(settings.pricesTaka["4"]),
      "8": String(settings.pricesTaka["8"]),
      "12": String(settings.pricesTaka["12"]),
      "16": String(settings.pricesTaka["16"]),
      "20": String(settings.pricesTaka["20"]),
      "24": String(settings.pricesTaka["24"]),
    },
    docBw: String(settings.docBwPriceTaka),
    docColour: String(settings.docColourPriceTaka),
    aiEdit: String(settings.aiEditPriceTaka),
  };
}

function parsePriceInput(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0 || value > MAX_PRICE_TAKA) return null;
  const rounded = Math.round(value * 100) / 100;
  if (Math.abs(rounded - value) > 1e-6) return null;
  return rounded;
}

function formatTaka(value: number): string {
  return `৳${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function formatDateTime(iso: string): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return "—";
  return new Date(timestamp).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTime(iso: string): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return "";
  return new Date(timestamp).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof QrPrintDataError || error instanceof Error) {
    if (error.message.trim().length > 0) return error.message;
  }
  return fallback;
}

function SummaryCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string | undefined;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-slate-950">{value}</p>
      {hint === undefined ? null : <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

function CustomerQr({ value }: { value: string }) {
  let qr: ReturnType<typeof encodeQr>;
  try {
    qr = encodeQr(value, { ecc: "M", border: 2 });
  } catch {
    return null;
  }
  const segments: string[] = [];
  for (let y = 0; y < qr.data.length; y += 1) {
    const row = qr.data[y]!;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x]) segments.push(`M${x} ${y}h1v1h-1z`);
    }
  }
  return (
    <svg
      role="img"
      aria-label="QR Print customer QR code"
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      className="h-40 w-40 shrink-0 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm"
      shapeRendering="crispEdges"
    >
      <rect width={qr.size} height={qr.size} fill="#ffffff" />
      <path d={segments.join("")} fill="#0f172a" />
    </svg>
  );
}

export function QrPrintPanel({ shops, organizationName }: Props) {
  const [selectedShopId, setSelectedShopId] = useState<string>(() => {
    const active = shops.find((shop) => shop.status === "active");
    return active?.id ?? shops[0]?.id ?? "";
  });
  const [overview, setOverview] = useState<QrPrintOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{ token: string; shopName: string } | null>(null);
  const [connectName, setConnectName] = useState("");
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [priceForm, setPriceForm] = useState<PriceForm>(emptyPriceForm);
  const [ttlMinutes, setTtlMinutes] = useState("30");
  const [printLink, setPrintLink] = useState<QrPrintPrintLink | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!shops.some((shop) => shop.id === selectedShopId)) {
      const active = shops.find((shop) => shop.status === "active");
      setSelectedShopId(active?.id ?? shops[0]?.id ?? "");
    }
  }, [shops, selectedShopId]);

  const load = useCallback(async (shopId: string) => {
    if (shopId.length === 0) {
      setOverview(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getQrPrintOverview(shopId);
      setOverview(data);
      // Populate the price form in the same update as the overview so the
      // inputs never render empty between two effects.
      setPriceForm(data.settings ? settingsToForm(data.settings) : emptyPriceForm());
    } catch (error) {
      setLoadError(errorMessage(error, "QR Print তথ্য লোড করা যায়নি। একটু পরে আবার চেষ্টা করুন।"));
      setOverview(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setNotice(null);
    setLoadError(null);
    setPairing(null);
    setPrintLink(null);
    setConfirmRotate(false);
    setConfirmReplace(false);
    setConnectName("");
    setPriceForm(emptyPriceForm());
    void load(selectedShopId);
  }, [selectedShopId, load]);

  const selectedShop = shops.find((shop) => shop.id === selectedShopId) ?? null;

  const copyText = async (key: string, text: string) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
        await navigator.clipboard.writeText(text);
        setCopied(key);
        window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 1500);
      }
    } catch {
      // Clipboard access may be unavailable; ignore silently.
    }
  };

  const handleConnect = async (replace: boolean) => {
    const shopId = selectedShopId;
    if (shopId.length === 0 || busy !== null) return;
    setBusy(replace ? "replace" : "connect");
    setNotice(null);
    try {
      const shopName = connectName.trim();
      const result = await connectQrPrintShop(shopId, {
        ...(shopName.length > 0 ? { shopName } : {}),
        ...(replace ? { replace: true } : {}),
      });
      setPairing({ token: result.pairingToken, shopName: selectedShop?.name ?? result.shop.name });
      setConfirmReplace(false);
      setConnectName("");
      setNotice({
        variant: "success",
        message: "QR Print চালু হয়েছে। নিচের pairing token ডেস্কটপ অ্যাপে বসান।",
      });
      await load(shopId);
    } catch (error) {
      setNotice({
        variant: "error",
        message: errorMessage(error, "QR Print চালু করা যায়নি। আবার চেষ্টা করুন।"),
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRotate = async () => {
    const shopId = selectedShopId;
    if (shopId.length === 0 || busy !== null) return;
    setBusy("rotate");
    setNotice(null);
    try {
      await rotateQrPrintApiKey(shopId);
      setConfirmRotate(false);
      setNotice({
        variant: "success",
        message: "QR Print কী রোটেট হয়েছে। পুরোনো কী এখন কাজ করবে না।",
      });
      await load(shopId);
    } catch (error) {
      setNotice({
        variant: "error",
        message: errorMessage(error, "কী রোটেট করা যায়নি। আবার চেষ্টা করুন।"),
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const shopId = selectedShopId;
    if (shopId.length === 0 || busy !== null) return;
    setNotice(null);

    const prices = {} as Record<QrPrintPhotoQuantity, number>;
    for (const quantity of QRPRINT_PHOTO_QUANTITIES) {
      const parsed = parsePriceInput(priceForm.prices[quantity]);
      if (parsed === null) {
        setNotice({
          variant: "error",
          message: "সব দাম ০-এর বেশি সংখ্যায় দিন (সর্বোচ্চ ২ দশমিক ঘর, সর্বোচ্চ ১০০০০০ টাকা)।",
        });
        return;
      }
      prices[quantity] = parsed;
    }
    const docBw = parsePriceInput(priceForm.docBw);
    const docColour = parsePriceInput(priceForm.docColour);
    const aiEdit = parsePriceInput(priceForm.aiEdit);
    if (docBw === null || docColour === null || aiEdit === null) {
      setNotice({
        variant: "error",
        message: "ডকুমেন্ট ও AI এডিটের দাম ০-এর বেশি সংখ্যায় দিন (সর্বোচ্চ ২ দশমিক ঘর)।",
      });
      return;
    }

    const payload: QrPrintSettingsInput = {
      pricesTaka: prices,
      docBwPriceTaka: docBw,
      docColourPriceTaka: docColour,
      aiEditPriceTaka: aiEdit,
    };

    setBusy("settings");
    try {
      const result = await saveQrPrintSettings(shopId, payload);
      if (result.warnings.length > 0) {
        setNotice({ variant: "info", message: result.warnings.join(" ") });
      } else {
        setNotice({
          variant: "success",
          message: "দাম সেভ হয়েছে। কাস্টমার পেজে নতুন দাম দেখা যাবে।",
        });
      }
      await load(shopId);
    } catch (error) {
      setNotice({
        variant: "error",
        message: errorMessage(error, "দাম সেভ করা যায়নি। আবার চেষ্টা করুন।"),
      });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateLink = async () => {
    const shopId = selectedShopId;
    if (shopId.length === 0 || busy !== null) return;
    const ttl = Number(ttlMinutes);
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > 1440) {
      setNotice({ variant: "error", message: "লিংকের মেয়াদ ১ থেকে ১৪৪০ মিনিটের মধ্যে হতে হবে।" });
      return;
    }
    setBusy("link");
    setNotice(null);
    try {
      const link = await createQrPrintLink(shopId, ttl);
      setPrintLink(link);
      setNotice({ variant: "success", message: "একবারের প্রিন্ট লিংক তৈরি হয়েছে।" });
    } catch (error) {
      setNotice({
        variant: "error",
        message: errorMessage(error, "প্রিন্ট লিংক তৈরি করা যায়নি। আবার চেষ্টা করুন।"),
      });
    } finally {
      setBusy(null);
    }
  };

  const setPhotoPrice = (quantity: QrPrintPhotoQuantity, value: string) => {
    setPriceForm((current) => ({ ...current, prices: { ...current.prices, [quantity]: value } }));
  };

  const connection = overview?.connection ?? null;

  return (
    <div className="space-y-6">
      <Alert variant="info" title="QR Print ম্যানেজমেন্ট">
        এই অংশ থেকে দোকানের QR Print সংযোগ, কাস্টমার QR/লিংক, আজকের হিসাব, অর্ডার তালিকা, দাম ও
        একবারের প্রিন্ট লিংক দেখুন। প্রিন্ট কিউ, AI এডিট অনুমোদন ও প্রিন্টার নিয়ন্ত্রণ দোকানের
        কম্পিউটারের QR Print ডেস্কটপ অ্যাপেই থাকে।
      </Alert>

      {notice === null ? null : (
        <Alert
          variant={
            notice.variant === "error" ? "error" : notice.variant === "success" ? "success" : "info"
          }
          title="QR Print"
        >
          {notice.message}
        </Alert>
      )}

      {pairing === null ? null : (
        <PortalCard
          title="Pairing token — শুধু একবার দেখানো হচ্ছে"
          description="নিরাপত্তার জন্য টোকেনটি এখনই কপি করে ডেস্কটপ অ্যাপে বসান। পেজ রিফ্রেশ করলে বা বন্ধ করলে এটি আর দেখানো হবে না।"
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <code className="select-all break-all rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 font-mono text-sm text-amber-950">
                {pairing.token}
              </code>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void copyText("pairing", pairing.token)}
              >
                {copied === "pairing" ? "কপি হয়েছে" : "কপি করুন"}
              </Button>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-sm leading-6 text-slate-700">
              <li>
                দোকানের কম্পিউটারে <strong>QR Print</strong> ডেস্কটপ অ্যাপ খুলুন।
              </li>
              <li>
                <strong>Settings</strong>-এ গিয়ে <strong>Pairing Token</strong> ঘরে উপরের টোকেনটি
                পেস্ট করুন।
              </li>
              <li>Save চাপুন — ডেস্কটপ অ্যাপটি {pairing.shopName} দোকানের সাথে যুক্ত হয়ে যাবে।</li>
            </ol>
            <Button type="button" variant="secondary" onClick={() => setPairing(null)}>
              দেখেছি, টোকেন লুকিয়ে ফেলুন
            </Button>
          </div>
        </PortalCard>
      )}

      {shops.length === 0 ? (
        <Alert variant="info" title="দোকান নেই">
          আগে Settings → Shops থেকে একটি দোকান তৈরি করুন, তারপর QR Print চালু করুন।
        </Alert>
      ) : (
        <>
          {shops.length > 1 ? (
            <SelectField
              label="দোকান"
              value={selectedShopId}
              onChange={(event) => setSelectedShopId(event.target.value)}
              disabled={busy !== null}
              options={shops.map((shop) => ({
                value: shop.id,
                label: `${shop.name}${shop.status === "active" ? "" : " (বন্ধ)"}`,
              }))}
              hint={
                organizationName === undefined
                  ? undefined
                  : `${organizationName} প্রতিষ্ঠানের দোকান`
              }
              className="max-w-sm"
            />
          ) : null}

          {loading && overview === null ? (
            <LoadingSkeletonCard label="QR Print তথ্য লোড হচ্ছে" />
          ) : null}

          {loadError === null ? null : (
            <div className="space-y-3">
              <Alert variant="error" title="QR Print">
                {loadError}
              </Alert>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void load(selectedShopId)}
                disabled={loading}
              >
                আবার চেষ্টা করুন
              </Button>
            </div>
          )}

          {overview !== null && !overview.connected ? (
            <PortalCard
              title="QR Print চালু করুন"
              description="আপনার দোকানের জন্য QR Print অ্যাকাউন্ট তৈরি করুন। এটি QR Print ডেস্কটপ অ্যাপের সাথে যুক্ত হবে।"
            >
              <div className="space-y-4">
                <TextField
                  label="QR Print-এ দোকানের নাম"
                  value={connectName}
                  onChange={(event) => setConnectName(event.target.value)}
                  placeholder={selectedShop?.name ?? ""}
                  hint={`খালি রাখলে "${selectedShop?.name ?? ""}" ব্যবহার হবে।`}
                  maxLength={120}
                  disabled={busy !== null}
                />
                <Button
                  type="button"
                  variant="portal"
                  loading={busy === "connect"}
                  disabled={busy !== null}
                  onClick={() => void handleConnect(false)}
                >
                  QR Print চালু করুন
                </Button>
                <p className="text-xs leading-5 text-slate-500">
                  চালু করলে একটি pairing token শুধু একবার দেখানো হবে — সেটি ডেস্কটপ অ্যাপের
                  Settings-এ বসাতে হবে। API key কখনো ব্রাউজারে দেখানো হয় না।
                </p>
              </div>
            </PortalCard>
          ) : null}

          {overview !== null && overview.connected && connection !== null ? (
            <>
              {overview.warnings.length === 0 ? null : (
                <Alert variant="info" title="নোটিশ">
                  <ul className="list-disc space-y-1 pl-4">
                    {overview.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </Alert>
              )}

              <PortalCard
                title="কাস্টমার QR ও লিংক"
                description="এই QR দোকানের দেয়ালে বা কাউন্টারে লাগান — কাস্টমার স্ক্যান করে নিজেই প্রিন্ট অর্ডার করতে পারবে।"
              >
                <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                  <CustomerQr value={connection.customerUrl} />
                  <div className="min-w-0 flex-1 space-y-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        কাস্টমার লিংক
                      </p>
                      <p className="mt-1 break-all rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800">
                        {connection.customerUrl}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void copyText("customer", connection.customerUrl)}
                      >
                        {copied === "customer" ? "কপি হয়েছে" : "লিংক কপি করুন"}
                      </Button>
                      <a
                        href={connection.customerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-sm transition hover:bg-slate-50"
                      >
                        কাস্টমার পেজ খুলুন
                      </a>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <Badge tone={overview.webhookConfigured ? "success" : "warning"}>
                        {overview.webhookConfigured ? "ওয়েবহুক সক্রিয়" : "ওয়েবহুক সেট করা হয়নি"}
                      </Badge>
                      <span>
                        QR Print Shop ID:{" "}
                        <code className="font-mono text-slate-700">{connection.qrprintShopId}</code>
                      </span>
                      <span>যুক্ত হয়েছে: {formatDateTime(connection.connectedAt)}</span>
                    </div>
                    <p className="text-xs leading-5 text-slate-500">
                      ডেস্কটপ অ্যাপের Settings-এ pairing token একবার বসালেই এটি কাজ করবে। Token
                      নিরাপত্তার কারণে আর কোথাও দেখানো হয় না।
                    </p>
                  </div>
                </div>
              </PortalCard>

              {overview.summary === null ? null : (
                <section aria-label="আজকের QR Print সারসংক্ষেপ" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold tracking-tight text-slate-900">
                      আজকের হিসাব
                      {overview.summary.date.length > 0 ? ` (${overview.summary.date})` : ""}
                    </h2>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <SummaryCard label="অর্ডার" value={String(overview.summary.orders)} />
                    <SummaryCard
                      label="আয় (সম্পন্ন)"
                      value={formatTaka(overview.summary.incomeTaka)}
                      hint={
                        overview.summary.incomeQueuedTaka > 0
                          ? `কিউতে ${formatTaka(overview.summary.incomeQueuedTaka)}`
                          : undefined
                      }
                    />
                    <SummaryCard label="ছবি প্রিন্ট" value={String(overview.summary.photos)} />
                    <SummaryCard label="ডকুমেন্ট পেজ" value={String(overview.summary.docPages)} />
                    <SummaryCard
                      label="AI এডিট"
                      value={String(overview.summary.aiEdits)}
                      hint={
                        overview.summary.aiIncomeTaka > 0
                          ? formatTaka(overview.summary.aiIncomeTaka)
                          : undefined
                      }
                    />
                  </div>
                </section>
              )}

              <PortalCard
                title="আজকের অর্ডার তালিকা"
                description={
                  overview.ordersSource === "live"
                    ? "QR Print থেকে লাইভ অর্ডার (কয়েক সেকেন্ড দেরিতে আপডেট হতে পারে; রিফ্রেশ করুন)।"
                    : overview.ordersSource === "local"
                      ? "লাইভ তালিকা পাওয়া যায়নি; FormPilot-এ ওয়েবহুক থেকে সংরক্ষিত অর্ডার দেখানো হচ্ছে।"
                      : "QR Print থেকে অর্ডারের তালিকা পাওয়া যায়নি। একটু পরে রিফ্রেশ করুন।"
                }
              >
                {overview.orders.length === 0 ? (
                  <p className="text-sm text-slate-600">আজ এখনো কোনো অর্ডার আসেনি।</p>
                ) : (
                  <ul className="divide-y divide-slate-200">
                    {overview.orders.map((order) => (
                      <li
                        key={order.orderId}
                        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3"
                      >
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                            <span className="break-all font-mono text-xs text-slate-600">
                              {order.orderId}
                            </span>
                            <Badge tone={ORDER_STATUS_TONES[order.status] ?? "neutral"}>
                              {ORDER_STATUS_LABELS[order.status] ?? order.status}
                            </Badge>
                            {order.aiUsed ? <Badge tone="info">AI এডিট</Badge> : null}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {KIND_LABELS[order.kind] ?? order.kind} ·{" "}
                            {order.count > 0 ? `${order.count} কপি` : `${order.pages} পেজ`}
                            {order.createdAt === null ? "" : ` · ${formatTime(order.createdAt)}`}
                          </p>
                        </div>
                        <p className="text-sm font-semibold tabular-nums text-slate-900">
                          {formatTaka(order.priceTaka)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </PortalCard>

              <PortalCard
                title="দাম সেটিংস"
                description="দাম টাকায় (৳), শূন্যের বেশি হতে হবে। ছবির কপি শুধু ৪, ৮, ১২, ১৬, ২০ ও ২৪টি হতে পারে।"
              >
                <form
                  className="space-y-5"
                  noValidate
                  onSubmit={(event) => void handleSaveSettings(event)}
                >
                  <fieldset>
                    <legend className="text-sm font-semibold text-slate-900">
                      ছবি প্রিন্টের দাম
                    </legend>
                    <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {QRPRINT_PHOTO_QUANTITIES.map((quantity) => (
                        <TextField
                          key={quantity}
                          label={`${BANGLA_QUANTITY[quantity]} কপি ছবি (৳)`}
                          type="number"
                          inputMode="decimal"
                          min="0.01"
                          max={String(MAX_PRICE_TAKA)}
                          step="0.01"
                          value={priceForm.prices[quantity]}
                          onChange={(event) => setPhotoPrice(quantity, event.target.value)}
                          disabled={busy !== null}
                          required
                        />
                      ))}
                    </div>
                  </fieldset>
                  <fieldset>
                    <legend className="text-sm font-semibold text-slate-900">
                      ডকুমেন্ট ও AI এডিট
                    </legend>
                    <div className="mt-2 grid gap-3 sm:grid-cols-3">
                      <TextField
                        label="ডকুমেন্ট সাদা-কালো (প্রতি পেজ ৳)"
                        type="number"
                        inputMode="decimal"
                        min="0.01"
                        max={String(MAX_PRICE_TAKA)}
                        step="0.01"
                        value={priceForm.docBw}
                        onChange={(event) =>
                          setPriceForm((current) => ({ ...current, docBw: event.target.value }))
                        }
                        disabled={busy !== null}
                        required
                      />
                      <TextField
                        label="ডকুমেন্ট রঙিন (প্রতি পেজ ৳)"
                        type="number"
                        inputMode="decimal"
                        min="0.01"
                        max={String(MAX_PRICE_TAKA)}
                        step="0.01"
                        value={priceForm.docColour}
                        onChange={(event) =>
                          setPriceForm((current) => ({ ...current, docColour: event.target.value }))
                        }
                        disabled={busy !== null}
                        required
                      />
                      <TextField
                        label="AI এডিট (প্রতি ছবি ৳)"
                        type="number"
                        inputMode="decimal"
                        min="0.01"
                        max={String(MAX_PRICE_TAKA)}
                        step="0.01"
                        value={priceForm.aiEdit}
                        onChange={(event) =>
                          setPriceForm((current) => ({ ...current, aiEdit: event.target.value }))
                        }
                        disabled={busy !== null}
                        required
                      />
                    </div>
                  </fieldset>
                  {overview.settings === null ? (
                    <p className="text-xs leading-5 text-slate-500">
                      QR Print থেকে বর্তমান দাম আনা যায়নি। মান বসিয়ে সেভ করলে আবার চেষ্টা করা হবে।
                    </p>
                  ) : null}
                  <Button
                    type="submit"
                    variant="portal"
                    loading={busy === "settings"}
                    disabled={busy !== null}
                  >
                    দাম সেভ করুন
                  </Button>
                </form>
              </PortalCard>

              <PortalCard
                title="কাস্টমার প্রিন্ট লিংক (একবারের)"
                description="কাস্টমারকে একটি লিংক পাঠান — তিনি একবার প্রিন্ট অর্ডার করতে পারবেন, এরপর লিংকটি আর কাজ করবে না।"
              >
                <div className="flex flex-wrap items-end gap-3">
                  <label className="text-sm">
                    <span className="block text-xs font-semibold text-slate-600">
                      লিংকের মেয়াদ
                    </span>
                    <select
                      aria-label="প্রিন্ট লিংকের মেয়াদ"
                      value={ttlMinutes}
                      onChange={(event) => setTtlMinutes(event.target.value)}
                      disabled={busy !== null}
                      className="mt-1 min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                    >
                      <option value="15">১৫ মিনিট</option>
                      <option value="30">৩০ মিনিট</option>
                      <option value="60">১ ঘণ্টা</option>
                      <option value="120">২ ঘণ্টা</option>
                    </select>
                  </label>
                  <Button
                    type="button"
                    variant="portal"
                    loading={busy === "link"}
                    disabled={busy !== null}
                    onClick={() => void handleCreateLink()}
                  >
                    একবারের প্রিন্ট লিংক তৈরি করুন
                  </Button>
                </div>
                {printLink === null ? null : (
                  <div className="mt-4 space-y-2 rounded-2xl border border-blue-200 bg-blue-50 p-4">
                    <p className="text-sm font-semibold text-blue-950">প্রিন্ট লিংক তৈরি হয়েছে</p>
                    <p className="break-all rounded-xl border border-blue-200 bg-white px-3 py-2 text-sm text-blue-900">
                      {printLink.printUrl}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void copyText("print", printLink.printUrl)}
                      >
                        {copied === "print" ? "কপি হয়েছে" : "লিংক কপি করুন"}
                      </Button>
                      <a
                        href={printLink.printUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-11 items-center justify-center rounded-xl border border-blue-300 bg-white px-4 py-2.5 text-sm font-semibold text-blue-800 shadow-sm transition hover:bg-blue-50"
                      >
                        লিংক খুলুন
                      </a>
                    </div>
                    <p className="text-xs leading-5 text-blue-800">
                      {printLink.expiresAt === null
                        ? ""
                        : `মেয়াদ শেষ: ${formatDateTime(printLink.expiresAt)} · `}
                      একবারই ব্যবহার করা যাবে — একটি অর্ডার হলে লিংকটি নিষ্ক্রিয় হয়ে যাবে।
                    </p>
                  </div>
                )}
              </PortalCard>

              <PortalCard
                title="সংযোগ ও নিরাপত্তা"
                description="API key, pairing token ও webhook secret কখনো ব্রাউজারে দেখানো হয় না।"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    loading={busy === "refresh" || (loading && overview !== null)}
                    disabled={busy !== null || loading}
                    onClick={() => void load(selectedShopId)}
                  >
                    রিফ্রেশ করুন
                  </Button>
                  {confirmRotate ? (
                    <>
                      <Button
                        type="button"
                        variant="danger"
                        loading={busy === "rotate"}
                        disabled={busy !== null}
                        onClick={() => void handleRotate()}
                      >
                        হ্যাঁ, কী রোটেট করুন
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy !== null}
                        onClick={() => setConfirmRotate(false)}
                      >
                        বাতিল
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy !== null}
                      onClick={() => setConfirmRotate(true)}
                    >
                      QR Print কী রোটেট করুন
                    </Button>
                  )}
                </div>
                {confirmRotate ? (
                  <p className="mt-2 text-xs font-medium text-rose-700">
                    রোটেট করলে পুরোনো কী সাথে সাথে বাতিল হয়ে যাবে। ডেস্কটপ অ্যাপের pairing token-এ
                    কোনো পরিবর্তন হবে না।
                  </p>
                ) : null}

                <div className="mt-4">
                  {confirmReplace ? (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
                      <p>
                        নতুন করে যুক্ত করলে QR Print-এ নতুন দোকান তৈরি হবে এবং ডেস্কটপ অ্যাপে নতুন
                        pairing token বসাতে হবে। FormPilot-এ আগের অর্ডারের হিসাব থেকে যাবে।
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="danger"
                          loading={busy === "replace"}
                          disabled={busy !== null}
                          onClick={() => void handleConnect(true)}
                        >
                          নতুন করে যুক্ত করুন
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={() => setConfirmReplace(false)}
                        >
                          বাতিল
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="text-xs font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-slate-800"
                      onClick={() => setConfirmReplace(true)}
                      disabled={busy !== null}
                    >
                      QR Print সার্ভারে দোকান হারিয়ে গেছে? নতুন করে যুক্ত করুন
                    </button>
                  )}
                </div>

                <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">
                  মনে রাখুন: QR Print সার্ভিসের ডেটা এখনো স্থায়ী ডাটাবেসে নয় — QR Print সার্ভার
                  রিস্টার্ট হলে দোকানের সংযোগ, দাম ও কিউ হারিয়ে যেতে পারে। FormPilot ওয়েবহুক থেকে
                  অর্ডারের নিজস্ব রেকর্ড রাখে, আর দোকান হারালে উপরের “নতুন করে যুক্ত করুন” দিয়ে
                  আবার চালু করা যায়।
                </p>
              </PortalCard>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
