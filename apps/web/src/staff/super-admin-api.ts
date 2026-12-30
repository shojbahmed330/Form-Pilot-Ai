import { supabase } from "../lib/supabase";

export class SuperAdminApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SuperAdminApiError";
  }
}

export type WorkerTokenSummary = {
  id: string;
  shopId: string;
  workerId: string | null;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  active: boolean;
};

export type WorkerTokenShop = {
  id: string;
  name: string;
  status: string;
  organizationId: string;
  organizationName: string;
  tokens: WorkerTokenSummary[];
};

export type WorkerTokenList = {
  shops: WorkerTokenShop[];
};

export type CreatedWorkerToken = {
  token: string;
  record: WorkerTokenSummary;
};

function readApiBaseUrl(): string {
  const raw = String(import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (raw.length === 0) {
    throw new SuperAdminApiError("Backend API ঠিক করা নেই, তাই Token তৈরি করা যাচ্ছে না।");
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new SuperAdminApiError("Backend API ঠিক করা নেই, তাই Token তৈরি করা যাচ্ছে না।");
  }
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))
  ) {
    throw new SuperAdminApiError("Backend API ঠিকানা নিরাপদ HTTPS নয়।");
  }
  return parsed.toString().replace(/\/+$/, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTokenSummary(value: unknown): WorkerTokenSummary | null {
  if (!isRecord(value)) return null;
  const { id, shopId, workerId, prefix, createdAt, lastUsedAt, revokedAt, expiresAt, active } =
    value;
  if (
    typeof id !== "string" ||
    typeof shopId !== "string" ||
    typeof prefix !== "string" ||
    typeof createdAt !== "string" ||
    typeof active !== "boolean"
  ) {
    return null;
  }
  if (workerId !== null && typeof workerId !== "string") return null;
  if (lastUsedAt !== null && typeof lastUsedAt !== "string") return null;
  if (revokedAt !== null && typeof revokedAt !== "string") return null;
  if (expiresAt !== null && typeof expiresAt !== "string") return null;
  return {
    id,
    shopId,
    workerId: workerId ?? null,
    prefix,
    createdAt,
    lastUsedAt: lastUsedAt ?? null,
    revokedAt: revokedAt ?? null,
    expiresAt: expiresAt ?? null,
    active,
  };
}

function parseShop(value: unknown): WorkerTokenShop | null {
  if (!isRecord(value)) return null;
  const { id, name, status, organizationId, organizationName, tokens } = value;
  if (
    typeof id !== "string" ||
    typeof name !== "string" ||
    typeof organizationId !== "string" ||
    typeof organizationName !== "string"
  ) {
    return null;
  }
  return {
    id,
    name,
    status: typeof status === "string" ? status : "active",
    organizationId,
    organizationName,
    tokens: Array.isArray(tokens)
      ? tokens.map(parseTokenSummary).filter((item): item is WorkerTokenSummary => item !== null)
      : [],
  };
}

function parseCreated(value: unknown): CreatedWorkerToken {
  if (!isRecord(value) || typeof value.token !== "string") {
    throw new SuperAdminApiError("সার্ভারের উত্তর ঠিক নেই। আবার চেষ্টা করুন।");
  }
  const record = parseTokenSummary(value.record);
  if (record === null) {
    throw new SuperAdminApiError("সার্ভারের উত্তর ঠিক নেই। আবার চেষ্টা করুন।");
  }
  return { token: value.token, record };
}

function localizedError(status: number): string {
  if (status === 401) return "সেশন শেষ হয়েছে। আবার সাইন ইন করুন।";
  if (status === 403) return "শুধু Platform Super Admin এই প্যানেল ব্যবহার করতে পারবেন।";
  if (status === 404) return "দোকান বা token পাওয়া যায়নি। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।";
  if (status === 429) return "খুব বেশি অনুরোধ করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।";
  return "কাজটি সম্পন্ন হয়নি। আবার চেষ্টা করুন।";
}

async function superAdminRequest<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const apiBase = readApiBaseUrl();
  if (supabase === null) {
    throw new SuperAdminApiError("Supabase ঠিক করা নেই, তাই সাইন-ইন করা যাচ্ছে না।");
  }
  const { data, error } = await supabase.auth.getSession();
  if (error !== null || data.session === null) {
    throw new SuperAdminApiError("সেশন শেষ হয়েছে। আবার সাইন ইন করুন।");
  }

  let response: Response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        Accept: "application/json",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      cache: "no-store",
    });
  } catch {
    throw new SuperAdminApiError("সার্ভারে সংযোগ করা যায়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন।");
  }

  let parsed: unknown = null;
  const text = await response.text();
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    throw new SuperAdminApiError(localizedError(response.status));
  }
  if (parsed === null) {
    throw new SuperAdminApiError("সার্ভারের উত্তর ঠিক নেই। আবার চেষ্টা করুন।");
  }
  return parsed as T;
}

export async function loadWorkerTokens(): Promise<WorkerTokenList> {
  const raw = await superAdminRequest<unknown>("/v1/platform/worker-tokens");
  if (!isRecord(raw) || !Array.isArray(raw.shops)) {
    throw new SuperAdminApiError("Token তালিকা লোড করা যায়নি। আবার চেষ্টা করুন।");
  }
  return {
    shops: raw.shops.map(parseShop).filter((shop): shop is WorkerTokenShop => shop !== null),
  };
}

export async function createWorkerToken(shopId: string): Promise<CreatedWorkerToken> {
  const raw = await superAdminRequest<unknown>("/v1/platform/worker-tokens", {
    method: "POST",
    body: { shopId },
  });
  return parseCreated(raw);
}

export async function revokeWorkerToken(tokenId: string): Promise<WorkerTokenSummary> {
  const raw = await superAdminRequest<unknown>(
    `/v1/platform/worker-tokens/${encodeURIComponent(tokenId)}/revoke`,
    { method: "POST" },
  );
  if (!isRecord(raw)) {
    throw new SuperAdminApiError("সার্ভারের উত্তর ঠিক নেই। আবার চেষ্টা করুন।");
  }
  const record = parseTokenSummary(raw.record);
  if (record === null) {
    throw new SuperAdminApiError("সার্ভারের উত্তর ঠিক নেই। আবার চেষ্টা করুন।");
  }
  return record;
}

export async function rotateWorkerToken(tokenId: string): Promise<CreatedWorkerToken> {
  const raw = await superAdminRequest<unknown>(
    `/v1/platform/worker-tokens/${encodeURIComponent(tokenId)}/rotate`,
    { method: "POST" },
  );
  return parseCreated(raw);
}
