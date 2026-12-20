import { AuthEmailWorkflowService } from "./auth-email-workflows.js";
import { loadEmailWorkflowService, type EmailWorkflowService } from "./email-workflows.js";

export type EmailRuntimeDependencies = {
  emailWorkflows: EmailWorkflowService | undefined;
  authEmails: AuthEmailWorkflowService | undefined;
};

export function loadEmailRuntimeDependencies(
  env: Record<string, string | undefined>,
  options: {
    fetchImpl?: typeof fetch;
    now?: () => Date;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): EmailRuntimeDependencies {
  const emailWorkflows = loadEmailWorkflowService(env, options);
  if (emailWorkflows === undefined) {
    return { emailWorkflows: undefined, authEmails: undefined };
  }

  const appPublicUrl = env.APP_PUBLIC_URL?.trim() ?? "";
  const providerRaw = env.EMAIL_PROVIDER?.trim().toLowerCase() ?? "";
  const liveRequested =
    env.EMAIL_ENABLED?.trim().toLowerCase() === "true" ||
    (providerRaw.length > 0 && providerRaw !== "disabled" && providerRaw !== "none");
  if (liveRequested && appPublicUrl.length === 0) {
    throw new Error("APP_PUBLIC_URL is required when email delivery is configured.");
  }

  let authEmails: AuthEmailWorkflowService | undefined;
  if (appPublicUrl.length > 0) {
    const url = env.SUPABASE_URL?.trim() ?? "";
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
    if (url.length > 0 && serviceRoleKey.length > 0) {
      authEmails = new AuthEmailWorkflowService({
        supabase: {
          url,
          serviceRoleKey,
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        },
        emailWorkflows,
        appBaseUrl: appPublicUrl,
        ...(options.now === undefined ? {} : { now: options.now }),
      });
    }
  }

  return { emailWorkflows, authEmails };
}
