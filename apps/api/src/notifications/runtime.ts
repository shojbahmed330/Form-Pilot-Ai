import { AuthEmailWorkflowService } from "./auth-email-workflows.js";
import { loadEmailWorkflowService, type EmailWorkflowService } from "./email-workflows.js";
import { ApplicationApprovalOtpService, parseOtpConfig } from "./otp-service.js";
import { loadSmsWorkflowService, type SmsWorkflowService } from "./sms-workflows.js";

export type EmailRuntimeDependencies = {
  emailWorkflows: EmailWorkflowService | undefined;
  authEmails: AuthEmailWorkflowService | undefined;
  smsWorkflows: SmsWorkflowService | undefined;
  otpService: ApplicationApprovalOtpService | undefined;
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
    return {
      emailWorkflows: undefined,
      authEmails: undefined,
      smsWorkflows: undefined,
      otpService: undefined,
    };
  }
  const smsWorkflows = loadSmsWorkflowService(env, options);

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

  let otpService: ApplicationApprovalOtpService | undefined;
  {
    const url = env.SUPABASE_URL?.trim() ?? "";
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
    if (url.length > 0 && serviceRoleKey.length > 0) {
      const otpConfig = parseOtpConfig(env);
      otpService = new ApplicationApprovalOtpService({
        supabase: {
          url,
          serviceRoleKey,
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        },
        emailWorkflows,
        ...(smsWorkflows === undefined ? {} : { smsWorkflows }),
        codeSecret: otpConfig.codeSecret ?? serviceRoleKey,
        ttlSeconds: otpConfig.ttlSeconds,
        maxAttempts: otpConfig.maxAttempts,
        ...(options.now === undefined ? {} : { now: options.now }),
      });
    }
  }

  return { emailWorkflows, authEmails, smsWorkflows, otpService };
}
