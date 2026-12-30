import type { EmailWorkflowPurpose } from "./email-workflows.js";

type Theme = {
  header: string;
  accent: string;
  badgeBg: string;
  link: string;
  softBg: string;
  softBorder: string;
};

type RenderInput = {
  purpose: EmailWorkflowPurpose;
  subject: string;
  data: Record<string, string>;
  actionUrl?: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeHtmlMultiline(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, "<br />");
}

function createValues(data: Record<string, string>) {
  const raw = (key: string, fallback = ""): string => data[key] ?? fallback;
  return {
    raw,
    text: (key: string, fallback = ""): string => escapeHtml(data[key] ?? fallback),
    multi: (key: string, fallback = ""): string => escapeHtmlMultiline(data[key] ?? fallback),
  };
}

function detailCard(theme: Theme, rows: Array<{ label: string; valueHtml: string }>): string {
  const body = rows
    .map(
      (row, index) => `
        <tr>
          <td style="padding:${index === 0 ? "0" : "12px"} 0 0;font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:#64748b;">${row.label}</td>
        </tr>
        <tr>
          <td style="padding:4px 0 0;font-size:14px;line-height:22px;font-weight:600;color:#0f172a;">${row.valueHtml}</td>
        </tr>`,
    )
    .join("");
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0;background-color:${theme.softBg};border:1px solid ${theme.softBorder};border-radius:14px;">
      <tr>
        <td style="padding:16px 18px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${body}</table>
        </td>
      </tr>
    </table>`;
}

function pill(label: string, background: string, color: string): string {
  return `<span style="display:inline-block;padding:4px 10px;border-radius:999px;background-color:${background};color:${color};font-size:12px;line-height:16px;font-weight:700;">${label}</span>`;
}

function noticeBox(
  innerHtml: string,
  background = "#fff7ed",
  border = "#fed7aa",
  color = "#9a3412",
): string {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0;background-color:${background};border:1px solid ${border};border-radius:12px;">
      <tr>
        <td style="padding:12px 15px;font-size:12.5px;line-height:20px;color:${color};">${innerHtml}</td>
      </tr>
    </table>`;
}

function otpBox(theme: Theme, codeHtml: string, caption = "ONE-TIME CODE"): string {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 0;background-color:${theme.softBg};border:2px dashed ${theme.softBorder};border-radius:16px;">
      <tr>
        <td align="center" style="padding:20px 14px;">
          <p style="margin:0 0 8px;font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.6px;color:${theme.header};">${caption}</p>
          <p style="margin:0;padding-left:10px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:36px;line-height:44px;font-weight:800;letter-spacing:10px;color:#0f172a;">${codeHtml}</p>
        </td>
      </tr>
    </table>`;
}

function expiryPill(text: string, color: string): string {
  return `
    <p style="margin:14px 0 0;text-align:center;">
      <span style="display:inline-block;padding:6px 12px;border-radius:999px;background-color:#f1f5f9;color:${color};font-size:12px;line-height:18px;font-weight:700;">${text}</span>
    </p>`;
}

function ctaBlock(theme: Theme, actionUrl: string | undefined, label: string): string {
  if (actionUrl === undefined) return "";
  const url = escapeHtml(actionUrl);
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0;">
      <tr>
        <td style="border-radius:12px;background-color:${theme.link};">
          <a href="${url}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 24px;font-size:14px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;">${label} &rarr;</a>
        </td>
      </tr>
    </table>
    <p style="margin:14px 0 0;font-size:11.5px;line-height:18px;color:#64748b;">
      Button not working? Paste this link into your browser:<br />
      <a href="${url}" target="_blank" rel="noopener noreferrer" style="color:${theme.link};text-decoration:underline;word-break:break-all;">${url}</a>
    </p>`;
}

function layout(input: {
  subject: string;
  preheader: string;
  theme: Theme;
  badge: string;
  eyebrow: string;
  title: string;
  contentHtml: string;
  ctaHtml: string;
  footerNote: string;
}): string {
  const theme = input.theme;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light only" />
    <meta name="supported-color-schemes" content="light only" />
    <title>${escapeHtml(input.subject)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#eef2f7;color:#0f172a;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
    <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#eef2f7;">${escapeHtml(input.preheader)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:#eef2f7;">
      <tr>
        <td align="center" style="padding:28px 12px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden;border-collapse:separate;">
            <tr>
              <td bgcolor="${theme.header}" style="padding:26px 28px;background-color:${theme.header};background-image:linear-gradient(135deg, ${theme.accent} 0%, ${theme.header} 100%);">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td align="left" valign="middle">
                      <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                        <tr>
                          <td align="center" valign="middle" width="34" height="34" bgcolor="#ffffff" style="width:34px;height:34px;border-radius:10px;background-color:#ffffff;color:${theme.header};font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:34px;font-weight:800;letter-spacing:-0.3px;">FP</td>
                          <td valign="middle" style="padding-left:10px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:20px;font-weight:700;color:#ffffff;letter-spacing:0.1px;">FormPilot <span style="font-weight:500;color:rgba(255,255,255,0.82);">AI</span></td>
                        </tr>
                      </table>
                    </td>
                    <td align="right" valign="middle">
                      <span style="display:inline-block;padding:6px 11px;border-radius:999px;background-color:rgba(255,255,255,0.16);border:1px solid rgba(255,255,255,0.3);font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:14px;font-weight:700;letter-spacing:1.2px;color:#ffffff;">${escapeHtml(input.badge)}</span>
                    </td>
                  </tr>
                </table>
                <p style="margin:24px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.6px;color:rgba(255,255,255,0.72);">${escapeHtml(input.eyebrow)}</p>
                <h1 style="margin:8px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:26px;line-height:33px;font-weight:700;letter-spacing:-0.4px;color:#ffffff;">${input.title}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 28px 8px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:24px;color:#334155;">
                ${input.contentHtml}
                ${input.ctaHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:22px 28px 26px;">
                <hr style="border:0;border-top:1px solid #e2e8f0;margin:0 0 16px;" />
                <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:19px;color:#64748b;">${input.footerNote}</p>
                <p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:17px;color:#94a3b8;">This is an automated message from FormPilot AI. Please do not reply to this email.</p>
              </td>
            </tr>
          </table>
          <p style="margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:17px;color:#94a3b8;">FormPilot AI &middot; Secure business workspace &amp; customer portal</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function greeting(v: ReturnType<typeof createValues>): string {
  return `<p style="margin:0 0 14px;font-weight:700;color:#0f172a;">Hello ${v.text("recipient_name", "there")},</p>`;
}

function paragraph(innerHtml: string, marginTop = 0): string {
  return `<p style="margin:${marginTop}px 0 0;font-size:15px;line-height:24px;color:#334155;">${innerHtml}</p>`;
}

function subHeading(text: string): string {
  return `<p style="margin:20px 0 0;font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.1px;text-transform:uppercase;color:#64748b;">${escapeHtml(text)}</p>`;
}

function renderVerificationEmail(
  v: ReturnType<typeof createValues>,
  actionUrl: string | undefined,
): string {
  const theme: Theme = {
    header: "#0d9488",
    accent: "#134e4a",
    badgeBg: "#0d9488",
    link: "#0d9488",
    softBg: "#f0fdfa",
    softBorder: "#99f6e4",
  };
  const content = `
    ${greeting(v)}
    ${paragraph("Welcome to FormPilot! Your customer account is almost ready. Please confirm that this email address belongs to you.")}
    ${subHeading("What happens next")}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 0;background-color:${theme.softBg};border:1px solid ${theme.softBorder};border-radius:14px;">
      <tr><td style="padding:15px 18px;font-family:Arial,Helvetica,sans-serif;font-size:13.5px;line-height:22px;color:#134e4a;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr><td width="26" valign="top" style="padding:0 0 8px;font-weight:800;color:${theme.header};">1.</td><td style="padding:0 0 8px;color:#0f172a;"><strong>Verify your email</strong> using the secure button below.</td></tr>
          <tr><td width="26" valign="top" style="padding:0 0 8px;font-weight:800;color:${theme.header};">2.</td><td style="padding:0 0 8px;color:#0f172a;"><strong>Set up your profile</strong> with your details and documents.</td></tr>
          <tr><td width="26" valign="top" style="font-weight:800;color:${theme.header};">3.</td><td style="color:#0f172a;"><strong>Access your portal</strong> to follow requests and application updates.</td></tr>
        </table>
      </td></tr>
    </table>`;
  return layout({
    subject: v.raw("__subject"),
    preheader: "Confirm your email address to activate your FormPilot customer account.",
    theme,
    badge: "VERIFY EMAIL",
    eyebrow: "Welcome to FormPilot",
    title: "Confirm your email address",
    contentHtml: content,
    ctaHtml: ctaBlock(theme, actionUrl, "Verify email address"),
    footerNote:
      "If you did not create a FormPilot account, you can safely ignore this email. No account will be activated without verification.",
  });
}

function renderStaffInvitationEmail(
  v: ReturnType<typeof createValues>,
  actionUrl: string | undefined,
): string {
  const theme: Theme = {
    header: "#5b21b6",
    accent: "#1e1b4b",
    badgeBg: "#6d28d9",
    link: "#6d28d9",
    softBg: "#f5f3ff",
    softBorder: "#ddd6fe",
  };
  const content = `
    ${greeting(v)}
    ${paragraph(`<strong>${v.text("inviter_name", "A business owner")}</strong> invited you to join <strong>${v.text("organization_name", "a business")}</strong> on FormPilot.`)}
    ${detailCard(theme, [
      { label: "Business", valueHtml: v.text("organization_name", "Business") },
      {
        label: "Your role",
        valueHtml: pill(v.text("role", "Member"), "#ede9fe", "#5b21b6"),
      },
      { label: "Invited by", valueHtml: v.text("inviter_name", "Business owner") },
    ])}
    ${paragraph(
      "FormPilot is the workspace where your team connects customers, collects documents, and tracks applications. Open the invitation to join your team.",
      18,
    )}
    ${noticeBox(
      "This invitation link is single-use and expires. If you do not have a FormPilot account yet, you can create one using the same link.",
      "#f5f3ff",
      "#ddd6fe",
      "#4c1d95",
    )}`;
  return layout({
    subject: v.raw("__subject"),
    preheader: `${v.raw("inviter_name", "Your team")} invited you to join ${v.raw("organization_name", "the business")} as ${v.raw("role", "a team member")}.`,
    theme,
    badge: "TEAM INVITE",
    eyebrow: "You're invited",
    title: `Join ${v.text("organization_name", "your team")} on FormPilot`,
    contentHtml: content,
    ctaHtml: ctaBlock(theme, actionUrl, "Accept invitation"),
    footerNote:
      "Did not expect this invitation? You can safely ignore this email and no account will be created for you.",
  });
}

function renderCustomerInvitationEmail(
  v: ReturnType<typeof createValues>,
  actionUrl: string | undefined,
): string {
  const theme: Theme = {
    header: "#1d4ed8",
    accent: "#0c4a6e",
    badgeBg: "#2563eb",
    link: "#2563eb",
    softBg: "#eff6ff",
    softBorder: "#bfdbfe",
  };
  const content = `
    ${greeting(v)}
    ${paragraph(`<strong>${v.text("inviter_name", "Your business")}</strong> from <strong>${v.text("organization_name", "a business")}</strong> invited you to access your secure customer portal on FormPilot.`)}
    ${detailCard(theme, [
      { label: "Business", valueHtml: v.text("organization_name", "Business") },
      { label: "Invited by", valueHtml: v.text("inviter_name", "Business owner") },
      { label: "Portal", valueHtml: "FormPilot customer portal" },
    ])}
    ${paragraph(
      "Your portal lets you review requests, upload documents securely, and follow application updates in one place.",
      18,
    )}
    ${noticeBox(
      "Only use this link if you recognise this business and were expecting an invitation. If not, you can safely ignore this email.",
      "#eff6ff",
      "#bfdbfe",
      "#1e40af",
    )}`;
  return layout({
    subject: v.raw("__subject"),
    preheader: `${v.raw("inviter_name", "Your business")} invited you to your FormPilot customer portal.`,
    theme,
    badge: "PORTAL INVITE",
    eyebrow: "Customer portal",
    title: "Your customer portal is ready",
    contentHtml: content,
    ctaHtml: ctaBlock(theme, actionUrl, "Open customer portal"),
    footerNote:
      "This is a single-use invitation link for your customer account. If you were not expecting it, no action is needed.",
  });
}

function renderPasswordResetEmail(
  v: ReturnType<typeof createValues>,
  actionUrl: string | undefined,
): string {
  const theme: Theme = {
    header: "#b45309",
    accent: "#1f2937",
    badgeBg: "#d97706",
    link: "#b45309",
    softBg: "#fffbeb",
    softBorder: "#fde68a",
  };
  const content = `
    ${greeting(v)}
    ${paragraph("We received a request to reset the password for your FormPilot account. Click the button below to choose a new password.")}
    ${noticeBox(
      "<strong>Did not request this?</strong> You can safely ignore this email — your password will stay unchanged. This link works only once.",
      "#fffbeb",
      "#fde68a",
      "#92400e",
    )}`;
  return layout({
    subject: v.raw("__subject"),
    preheader: "Use this secure link to choose a new password for your FormPilot account.",
    theme,
    badge: "PASSWORD RESET",
    eyebrow: "Account security",
    title: "Reset your password",
    contentHtml: content,
    ctaHtml: ctaBlock(theme, actionUrl, "Choose a new password"),
    footerNote:
      "For your security, never forward this email or share this reset link with anyone. FormPilot staff will never ask for it.",
  });
}

function renderSecurityAlertEmail(v: ReturnType<typeof createValues>): string {
  const theme: Theme = {
    header: "#b91c1c",
    accent: "#450a0a",
    badgeBg: "#dc2626",
    link: "#b91c1c",
    softBg: "#fef2f2",
    softBorder: "#fecaca",
  };
  const content = `
    ${greeting(v)}
    ${paragraph("We noticed important security activity on your FormPilot account. Please review the details below.")}
    ${detailCard(theme, [
      { label: "Event", valueHtml: v.text("event_title", "Security alert") },
      { label: "Details", valueHtml: v.multi("event_summary") },
    ])}
    ${noticeBox(
      "<strong>Was this not you?</strong> Change your password immediately and contact FormPilot support so we can help secure your account.",
      "#fef2f2",
      "#fecaca",
      "#991b1b",
    )}`;
  return layout({
    subject: v.raw("__subject"),
    preheader: `Security alert: ${v.raw("event_title", "account activity")}`,
    theme,
    badge: "SECURITY ALERT",
    eyebrow: "Account security",
    title: "Security alert on your account",
    contentHtml: content,
    ctaHtml: "",
    footerNote:
      "If you recognise this activity, no action is needed. We will never ask for your password or one-time codes by email.",
  });
}

function renderConsentUpdateEmail(v: ReturnType<typeof createValues>): string {
  const theme: Theme = {
    header: "#047857",
    accent: "#064e3b",
    badgeBg: "#059669",
    link: "#059669",
    softBg: "#ecfdf5",
    softBorder: "#a7f3d0",
  };
  const content = `
    ${greeting(v)}
    ${paragraph("This is a record of a recent change to your consent settings on FormPilot.")}
    ${detailCard(theme, [
      { label: "Consent", valueHtml: v.text("consent_title", "Consent update") },
      { label: "Summary", valueHtml: v.multi("consent_summary") },
    ])}
    ${paragraph(
      `You can review or revoke your consent at any time from the customer portal under <strong>Access &amp; consent</strong>.`,
      18,
    )}`;
  return layout({
    subject: v.raw("__subject"),
    preheader: `Consent update: ${v.raw("consent_title", "your settings changed")}`,
    theme,
    badge: "CONSENT UPDATE",
    eyebrow: "Privacy & consent",
    title: "Your consent settings changed",
    contentHtml: content,
    ctaHtml: "",
    footerNote:
      "You are receiving this because your consent preferences changed. You can manage them anytime in the customer portal.",
  });
}

function renderApplicationStatusEmail(
  v: ReturnType<typeof createValues>,
  actionUrl: string | undefined,
): string {
  const theme: Theme = {
    header: "#1d4ed8",
    accent: "#0f172a",
    badgeBg: "#2563eb",
    link: "#1d4ed8",
    softBg: "#eff6ff",
    softBorder: "#bfdbfe",
  };
  const statusText = v.raw("status", "updated").replace(/_/g, " ");
  const content = `
    ${greeting(v)}
    ${paragraph("There is a new update on your application.")}
    ${detailCard(theme, [
      { label: "Application", valueHtml: v.text("application_title", "Application") },
      { label: "Current status", valueHtml: pill(escapeHtml(statusText), "#dbeafe", "#1e40af") },
      { label: "Summary", valueHtml: v.multi("status_summary") },
    ])}
    ${paragraph(
      "Sign in to the customer portal to review the latest details and any next steps for you.",
      18,
    )}`;
  return layout({
    subject: v.raw("__subject"),
    preheader: `${v.raw("application_title", "Your application")} is now ${statusText}.`,
    theme,
    badge: "APPLICATION UPDATE",
    eyebrow: "Application status",
    title: v.text("application_title", "Application update"),
    contentHtml: content,
    ctaHtml: ctaBlock(theme, actionUrl, "Open customer portal"),
    footerNote:
      "You are receiving application updates because you have an active application on FormPilot.",
  });
}

function renderBusinessNotificationEmail(v: ReturnType<typeof createValues>): string {
  const theme: Theme = {
    header: "#0f172a",
    accent: "#334155",
    badgeBg: "#334155",
    link: "#0f766e",
    softBg: "#f1f5f9",
    softBorder: "#cbd5e1",
  };
  const content = `
    ${greeting(v)}
    ${paragraph(`You have a new notification from <strong>${v.text("business_name", "your business")}</strong> on FormPilot.`)}
    ${detailCard(theme, [
      { label: "Notification", valueHtml: v.text("notification_title", "Notification") },
      { label: "Summary", valueHtml: v.multi("notification_summary") },
    ])}`;
  return layout({
    subject: v.raw("__subject"),
    preheader: v.raw("notification_title", "New business notification"),
    theme,
    badge: "BUSINESS NOTICE",
    eyebrow: v.raw("business_name", "Business workspace"),
    title: v.text("notification_title", "Business notification"),
    contentHtml: content,
    ctaHtml: "",
    footerNote:
      "This message was sent to business staff based on notification settings. You can manage notifications in your FormPilot workspace.",
  });
}

function renderApprovalOtpEmail(v: ReturnType<typeof createValues>): string {
  const theme: Theme = {
    header: "#4338ca",
    accent: "#1e1b4b",
    badgeBg: "#4f46e5",
    link: "#4338ca",
    softBg: "#eef2ff",
    softBorder: "#c7d2fe",
  };
  const content = `
    ${greeting(v)}
    ${paragraph("Use this one-time code to approve the application below. Only share it if you requested this approval.")}
    ${detailCard(theme, [
      { label: "Application", valueHtml: v.text("application_title", "Application") },
    ])}
    ${otpBox(theme, v.text("code", "------"), "APPROVAL CODE")}
    ${expiryPill(`Expires in ${v.text("expires_minutes", "10")} minutes`, "#3730a3")}
    ${noticeBox(
      "<strong>Keep this code private.</strong> Never share it with anyone. FormPilot staff will never ask you for this code.",
    )}`;
  return layout({
    subject: v.raw("__subject"),
    preheader: `Your one-time approval code for ${v.raw("application_title", "your application")}.`,
    theme,
    badge: "APPROVAL CODE",
    eyebrow: "Customer approval",
    title: "Your approval code",
    contentHtml: content,
    ctaHtml: "",
    footerNote:
      "Did not request this approval? Ignore this email and contact the business that requested your approval.",
  });
}

function renderConnectOtpEmail(v: ReturnType<typeof createValues>): string {
  const theme: Theme = {
    header: "#155e75",
    accent: "#083344",
    badgeBg: "#0e7490",
    link: "#0e7490",
    softBg: "#ecfeff",
    softBorder: "#a5f3fc",
  };
  const minutes = v.text("expires_minutes", "10");
  const content = `
    ${greeting(v)}
    ${paragraph(
      `A business operator wants to connect with your FormPilot customer account for <strong>${minutes} minutes</strong> to help you with an application. Give this one-time code to the operator to continue.`,
    )}
    ${detailCard(theme, [
      { label: "Business", valueHtml: v.text("organization_name", "Business") },
      { label: "Purpose", valueHtml: "Customer account connection" },
      { label: "Valid for", valueHtml: `${minutes} minutes` },
    ])}
    ${otpBox(theme, v.text("code", "------"), "CONNECTION CODE")}
    ${expiryPill(`This code expires in ${minutes} minutes`, "#155e75")}
    ${noticeBox(
      "<strong>Your account stays safe.</strong> Never share this code with anyone else. If you did not expect this request, ignore this email and contact the business.",
      "#ecfeff",
      "#a5f3fc",
      "#155e75",
    )}`;
  return layout({
    subject: v.raw("__subject"),
    preheader: `Your ${v.raw("organization_name", "business")} connection code expires in ${minutes} minutes.`,
    theme,
    badge: "CONNECTION CODE",
    eyebrow: "Secure connection",
    title: "Connect your FormPilot account",
    contentHtml: content,
    ctaHtml: "",
    footerNote:
      "You received this because a business operator requested a secure connection to your customer account. FormPilot staff will never ask for this code by email.",
  });
}

/**
 * Builds the branded HTML version of a transactional email. Every dynamic value
 * is HTML-escaped and templates use only inline styles/tables for Gmail,
 * Outlook and Apple Mail compatibility.
 */
export function renderEmailHtml(input: RenderInput): string {
  const data = { ...input.data, __subject: input.subject };
  const v = createValues(data);
  switch (input.purpose) {
    case "email_verification":
      return renderVerificationEmail(v, input.actionUrl);
    case "staff_invitation":
      return renderStaffInvitationEmail(v, input.actionUrl);
    case "customer_invitation":
      return renderCustomerInvitationEmail(v, input.actionUrl);
    case "password_reset":
      return renderPasswordResetEmail(v, input.actionUrl);
    case "security_alert":
      return renderSecurityAlertEmail(v);
    case "consent_update":
      return renderConsentUpdateEmail(v);
    case "application_status":
      return renderApplicationStatusEmail(v, input.actionUrl);
    case "business_notification":
      return renderBusinessNotificationEmail(v);
    case "approval_otp":
      return renderApprovalOtpEmail(v);
    case "connect_otp":
      return renderConnectOtpEmail(v);
    default: {
      const exhaustive: never = input.purpose;
      throw new Error(`Unsupported email purpose: ${String(exhaustive)}`);
    }
  }
}
