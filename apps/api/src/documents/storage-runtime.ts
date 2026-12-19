import { AzureBlobClient } from "@formpilot/shared/azure-blob";

export type DocumentStorageProvider = "supabase" | "azure";

export type DocumentStorageRuntimeConfig =
  | { provider: "supabase" }
  | { provider: "azure"; client: AzureBlobClient };

export type DocumentStorageRuntimeOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

/**
 * Selects the private document storage provider. Supabase Storage remains the
 * default for local compatibility; Azure Blob requires account name + account
 * key (from Key Vault in production) and fails startup when partially set.
 */
export function parseDocumentStorageProvider(
  env: Record<string, string | undefined>,
): DocumentStorageProvider {
  const raw = env.DOCUMENT_STORAGE_PROVIDER?.trim().toLowerCase() ?? "";
  if (raw.length === 0 || raw === "supabase") return "supabase";
  if (raw === "azure") return "azure";
  throw new Error("DOCUMENT_STORAGE_PROVIDER must be supabase or azure.");
}

export function loadDocumentStorageRuntime(
  env: Record<string, string | undefined>,
  options: DocumentStorageRuntimeOptions = {},
): DocumentStorageRuntimeConfig {
  const provider = parseDocumentStorageProvider(env);
  if (provider === "supabase") return { provider: "supabase" };

  const accountName = env.AZURE_STORAGE_ACCOUNT_NAME?.trim() ?? "";
  const accountKey = env.AZURE_STORAGE_ACCOUNT_KEY?.trim() ?? "";
  const accountUrl = env.AZURE_STORAGE_ACCOUNT_URL?.trim();

  if (accountName.length === 0 || accountKey.length === 0) {
    throw new Error(
      "AZURE_STORAGE_ACCOUNT_NAME and AZURE_STORAGE_ACCOUNT_KEY are required when DOCUMENT_STORAGE_PROVIDER=azure.",
    );
  }

  const client = new AzureBlobClient({
    accountName,
    accountKey,
    ...(accountUrl === undefined || accountUrl.length === 0 ? {} : { accountUrl }),
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  return { provider: "azure", client };
}
