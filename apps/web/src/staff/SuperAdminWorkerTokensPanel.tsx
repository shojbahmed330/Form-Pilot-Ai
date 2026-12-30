import { useCallback, useEffect, useState } from "react";
import { Alert } from "../portal/components/Alert";
import { Button } from "../portal/components/Button";
import {
  SuperAdminApiError,
  createWorkerToken,
  loadWorkerTokens,
  revokeWorkerToken,
  rotateWorkerToken,
  type WorkerTokenShop,
  type WorkerTokenSummary,
} from "./super-admin-api";

type OneTimeToken = {
  token: string;
  prefix: string;
  shopName: string;
  mode: "created" | "rotated";
};

const dateFormatter = new Intl.DateTimeFormat("bn-BD", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Dhaka",
});

function formatDateTime(iso: string | null): string {
  if (iso === null) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return dateFormatter.format(new Date(ms));
  } catch {
    return iso;
  }
}

function tokenStatus(token: WorkerTokenSummary): { label: string; className: string } {
  if (token.active) {
    return { label: "চালু", className: "bg-emerald-50 text-emerald-800 border-emerald-200" };
  }
  if (token.revokedAt !== null) {
    return { label: "বাতিল", className: "bg-slate-100 text-slate-600 border-slate-200" };
  }
  return { label: "মেয়াদোত্তীর্ণ", className: "bg-amber-50 text-amber-900 border-amber-200" };
}

function errorMessage(error: unknown): string {
  if (error instanceof SuperAdminApiError) return error.message;
  return "কাজটি সম্পন্ন হয়নি। আবার চেষ্টা করুন।";
}

export function SuperAdminWorkerTokensPanel() {
  const [shops, setShops] = useState<WorkerTokenShop[]>([]);
  const [selectedShopId, setSelectedShopId] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [oneTimeToken, setOneTimeToken] = useState<OneTimeToken | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [confirmRotateId, setConfirmRotateId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoadError(null);
    try {
      const result = await loadWorkerTokens();
      setShops(result.shops);
      setSelectedShopId((current) =>
        result.shops.some((shop) => shop.id === current) ? current : (result.shops[0]?.id ?? ""),
      );
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const selectedShop = shops.find((shop) => shop.id === selectedShopId) ?? null;

  const handleCreate = async () => {
    if (selectedShop === null || busy !== null) return;
    setBusy("create");
    setActionError(null);
    setCopied(false);
    setCopyError(false);
    setConfirmRevokeId(null);
    setConfirmRotateId(null);
    try {
      const created = await createWorkerToken(selectedShop.id);
      setOneTimeToken({
        token: created.token,
        prefix: created.record.prefix,
        shopName: selectedShop.name,
        mode: "created",
      });
      await reload();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const handleCopy = async () => {
    if (oneTimeToken === null) return;
    setCopyError(false);
    try {
      if (navigator.clipboard === undefined) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(oneTimeToken.token);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  };

  const handleRevoke = async (token: WorkerTokenSummary) => {
    if (busy !== null) return;
    setBusy(`revoke:${token.id}`);
    setActionError(null);
    try {
      await revokeWorkerToken(token.id);
      setConfirmRevokeId(null);
      if (oneTimeToken?.prefix === token.prefix) setOneTimeToken(null);
      await reload();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const handleRotate = async (token: WorkerTokenSummary) => {
    if (busy !== null) return;
    setBusy(`rotate:${token.id}`);
    setActionError(null);
    setCopied(false);
    setCopyError(false);
    try {
      const rotated = await rotateWorkerToken(token.id);
      setOneTimeToken({
        token: rotated.token,
        prefix: rotated.record.prefix,
        shopName: selectedShop?.name ?? "দোকান",
        mode: "rotated",
      });
      setConfirmRotateId(null);
      await reload();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <section
        aria-labelledby="worker-token-create-heading"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.25)] sm:p-6"
      >
        <h3 id="worker-token-create-heading" className="text-base font-semibold text-slate-900">
          দোকানের Worker Token
        </h3>
        {loading ? (
          <p className="mt-4 text-sm text-slate-500">লোড হচ্ছে...</p>
        ) : loadError !== null ? (
          <div className="mt-4 space-y-3">
            <Alert variant="error" title="তালিকা লোড হয়নি">
              {loadError}
            </Alert>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setLoading(true);
                void reload();
              }}
            >
              আবার চেষ্টা করুন
            </Button>
          </div>
        ) : shops.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">কোনো দোকান পাওয়া যায়নি।</p>
        ) : (
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <label
                htmlFor="worker-token-shop"
                className="block text-sm font-medium text-slate-700"
              >
                দোকান
              </label>
              <select
                id="worker-token-shop"
                value={selectedShopId}
                onChange={(event) => {
                  setSelectedShopId(event.target.value);
                  setActionError(null);
                  setConfirmRevokeId(null);
                  setConfirmRotateId(null);
                }}
                disabled={busy !== null}
                className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
              >
                {shops.map((shop) => (
                  <option key={shop.id} value={shop.id}>
                    {shop.name} — {shop.organizationName}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              variant="portal"
              loading={busy === "create"}
              disabled={busy !== null || selectedShop === null}
              onClick={() => void handleCreate()}
              className="shrink-0"
            >
              Token তৈরি করুন
            </Button>
          </div>
        )}
        {actionError === null ? null : (
          <div className="mt-4">
            <Alert variant="error" title="কাজটি সম্পন্ন হয়নি">
              {actionError}
            </Alert>
          </div>
        )}
      </section>

      {oneTimeToken === null ? null : (
        <section
          role="status"
          aria-live="polite"
          aria-labelledby="worker-token-onetime-heading"
          className="rounded-2xl border border-amber-300 bg-amber-50 p-5 sm:p-6"
        >
          <h3 id="worker-token-onetime-heading" className="text-base font-semibold text-amber-950">
            {oneTimeToken.mode === "rotated" ? "নতুন Token তৈরি হয়েছে" : "নতুন Token তৈরি হয়েছে"}
          </h3>
          <p className="mt-1.5 text-sm font-medium leading-6 text-amber-950">
            এই token আর দেখা যাবে না, এখনই copy করে দোকানকে দিন।
          </p>
          {oneTimeToken.mode === "rotated" ? (
            <p className="mt-1 text-sm leading-6 text-amber-900">
              পুরোনো token বাতিল হয়ে গেছে। দোকানের PC-তে এই নতুন token আবার বসাতে হবে।
            </p>
          ) : null}
          <div className="mt-4 flex flex-col gap-2 rounded-xl border border-amber-200 bg-white p-3 sm:flex-row sm:items-center">
            <code
              data-testid="one-time-worker-token"
              className="min-w-0 flex-1 break-all font-mono text-sm text-slate-900"
            >
              {oneTimeToken.token}
            </code>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleCopy()}
              className="shrink-0"
            >
              {copied ? "কপি হয়েছে" : "কপি করুন"}
            </Button>
          </div>
          {copyError ? (
            <p className="mt-2 text-xs font-medium text-rose-700">
              কপি করা যায়নি — token ম্যানুয়ালি সিলেক্ট করে কপি করুন।
            </p>
          ) : null}
          <p className="mt-3 text-xs leading-5 text-amber-900">
            পেজ রিলোড করলে পুরো token আর দেখা যাবে না; নিচের তালিকায় শুধু prefix থাকবে। (
            {oneTimeToken.shopName} / {oneTimeToken.prefix}…)
          </p>
        </section>
      )}

      <section
        aria-labelledby="worker-token-list-heading"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-18px_rgba(15,23,42,0.25)] sm:p-6"
      >
        <h3 id="worker-token-list-heading" className="text-base font-semibold text-slate-900">
          Token তালিকা{selectedShop === null ? "" : ` — ${selectedShop.name}`}
        </h3>
        {loading ? null : selectedShop === null ? (
          <p className="mt-4 text-sm text-slate-600">দোকান বাছুন।</p>
        ) : selectedShop.tokens.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">এই দোকানের জন্য এখনো কোনো token তৈরি হয়নি।</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="pb-2 pr-3">Prefix</th>
                  <th className="pb-2 pr-3">তৈরি</th>
                  <th className="pb-2 pr-3">শেষ ব্যবহার</th>
                  <th className="pb-2 pr-3">অবস্থা</th>
                  <th className="pb-2 text-right">কাজ</th>
                </tr>
              </thead>
              <tbody>
                {selectedShop.tokens.map((token) => {
                  const status = tokenStatus(token);
                  const revokeBusy = busy === `revoke:${token.id}`;
                  const rotateBusy = busy === `rotate:${token.id}`;
                  return (
                    <TokenRowGroup
                      key={token.id}
                      token={token}
                      status={status}
                      revokeBusy={revokeBusy}
                      rotateBusy={rotateBusy}
                      busy={busy !== null}
                      confirmRevoke={confirmRevokeId === token.id}
                      confirmRotate={confirmRotateId === token.id}
                      onAskRevoke={() => {
                        setConfirmRotateId(null);
                        setConfirmRevokeId(token.id);
                      }}
                      onCancelRevoke={() => setConfirmRevokeId(null)}
                      onConfirmRevoke={() => void handleRevoke(token)}
                      onAskRotate={() => {
                        setConfirmRevokeId(null);
                        setConfirmRotateId(token.id);
                      }}
                      onCancelRotate={() => setConfirmRotateId(null)}
                      onConfirmRotate={() => void handleRotate(token)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function TokenRowGroup({
  token,
  status,
  revokeBusy,
  rotateBusy,
  busy,
  confirmRevoke,
  confirmRotate,
  onAskRevoke,
  onCancelRevoke,
  onConfirmRevoke,
  onAskRotate,
  onCancelRotate,
  onConfirmRotate,
}: {
  token: WorkerTokenSummary;
  status: { label: string; className: string };
  revokeBusy: boolean;
  rotateBusy: boolean;
  busy: boolean;
  confirmRevoke: boolean;
  confirmRotate: boolean;
  onAskRevoke: () => void;
  onCancelRevoke: () => void;
  onConfirmRevoke: () => void;
  onAskRotate: () => void;
  onCancelRotate: () => void;
  onConfirmRotate: () => void;
}) {
  return (
    <>
      <tr className="border-b border-slate-100 last:border-b-0">
        <td className="py-3 pr-3 align-middle">
          <code className="font-mono text-xs text-slate-900">{token.prefix}…</code>
        </td>
        <td className="py-3 pr-3 align-middle text-xs text-slate-600">
          {formatDateTime(token.createdAt)}
        </td>
        <td className="py-3 pr-3 align-middle text-xs text-slate-600">
          {token.lastUsedAt === null ? "ব্যবহার হয়নি" : formatDateTime(token.lastUsedAt)}
        </td>
        <td className="py-3 pr-3 align-middle">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${status.className}`}
          >
            {status.label}
          </span>
        </td>
        <td className="py-3 align-middle">
          {token.active ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                loading={rotateBusy}
                disabled={busy}
                onClick={onAskRotate}
                className="min-h-9 px-3 py-1.5 text-xs"
              >
                নতুন Token
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={revokeBusy}
                disabled={busy}
                onClick={onAskRevoke}
                className="min-h-9 px-3 py-1.5 text-xs"
              >
                বাতিল
              </Button>
            </div>
          ) : (
            <span className="block text-right text-xs text-slate-400">—</span>
          )}
        </td>
      </tr>
      {confirmRevoke ? (
        <tr className="border-b border-slate-100">
          <td colSpan={5} className="pb-3 pt-0">
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-5 text-rose-950">
              <p>
                এই token বাতিল করলে এই দোকানের worker সঙ্গে সঙ্গে API-তে ঢুকতে পারবে না। নিশ্চিত?
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="danger"
                  loading={revokeBusy}
                  disabled={busy}
                  onClick={onConfirmRevoke}
                  className="min-h-9 px-3 py-1.5 text-xs"
                >
                  হ্যাঁ, বাতিল করুন
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={onCancelRevoke}
                  className="min-h-9 px-3 py-1.5 text-xs"
                >
                  থাক
                </Button>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
      {confirmRotate ? (
        <tr className="border-b border-slate-100">
          <td colSpan={5} className="pb-3 pt-0">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
              <p>
                নতুন token তৈরি হবে এবং পুরোনোটি বাতিল হয়ে যাবে। দোকানের PC-তে নতুন token আবার বসাতে
                হবে। চালিয়ে যাবেন?
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="portal"
                  loading={rotateBusy}
                  disabled={busy}
                  onClick={onConfirmRotate}
                  className="min-h-9 px-3 py-1.5 text-xs"
                >
                  হ্যাঁ, নতুন Token দিন
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={onCancelRotate}
                  className="min-h-9 px-3 py-1.5 text-xs"
                >
                  থাক
                </Button>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
