import { describe, expect, it } from "vitest";
import type { EmailWorkflowPurpose } from "./email-workflows.js";
import { renderEmailHtml } from "./email-templates.js";

type Sample = {
  purpose: EmailWorkflowPurpose;
  badge: string;
  accent: string;
  cta?: string;
  data: Record<string, string>;
  expectHtml: string[];
};

const samples: Sample[] = [
  {
    purpose: "email_verification",
    badge: "VERIFY EMAIL",
    accent: "#0d9488",
    cta: "Verify email address",
    data: { recipient_name: "Shojib Ahmed" },
    expectHtml: ["Confirm your email address", "What happens next"],
  },
  {
    purpose: "staff_invitation",
    badge: "TEAM INVITE",
    accent: "#5b21b6",
    cta: "Accept invitation",
    data: {
      recipient_name: "New Operator",
      organization_name: "Example Business",
      inviter_name: "Owner Person",
      role: "Operator",
    },
    expectHtml: ["Join Example Business on FormPilot", "TEAM INVITE", "Owner Person"],
  },
  {
    purpose: "customer_invitation",
    badge: "PORTAL INVITE",
    accent: "#1d4ed8",
    cta: "Open customer portal",
    data: {
      recipient_name: "Customer Person",
      organization_name: "Example Business",
      inviter_name: "Owner Person",
    },
    expectHtml: ["Your customer portal is ready", "Example Business", "Owner Person"],
  },
  {
    purpose: "password_reset",
    badge: "PASSWORD RESET",
    accent: "#b45309",
    cta: "Choose a new password",
    data: { recipient_name: "Customer Person" },
    expectHtml: ["Reset your password", "Did not request this?"],
  },
  {
    purpose: "security_alert",
    badge: "SECURITY ALERT",
    accent: "#b91c1c",
    data: {
      recipient_name: "Customer Person",
      event_title: "New sign-in detected",
      event_summary: "A new device signed in from Dhaka.",
    },
    expectHtml: ["Security alert on your account", "New sign-in detected", "Was this not you?"],
  },
  {
    purpose: "consent_update",
    badge: "CONSENT UPDATE",
    accent: "#047857",
    data: {
      recipient_name: "Customer Person",
      consent_title: "Document access",
      consent_summary: "Document access was granted to Example Business.",
    },
    expectHtml: ["Your consent settings changed", "Document access", "Access &amp; consent"],
  },
  {
    purpose: "application_status",
    badge: "APPLICATION UPDATE",
    accent: "#1d4ed8",
    cta: "Open customer portal",
    data: {
      recipient_name: "Customer Person",
      application_title: "CSE Application",
      status: "ready_for_submission",
      status_summary: "Documents are ready for review.",
    },
    expectHtml: ["CSE Application", "ready for submission", "Documents are ready for review."],
  },
  {
    purpose: "business_notification",
    badge: "BUSINESS NOTICE",
    accent: "#0f172a",
    data: {
      recipient_name: "Operator Person",
      business_name: "Example Business",
      notification_title: "New document uploaded",
      notification_summary: "The customer uploaded their NID.",
    },
    expectHtml: ["New document uploaded", "Example Business", "BUSINESS NOTICE"],
  },
  {
    purpose: "approval_otp",
    badge: "APPROVAL CODE",
    accent: "#4338ca",
    data: {
      recipient_name: "Customer Person",
      code: "654321",
      application_title: "University application",
      expires_minutes: "10",
    },
    expectHtml: ["654321", "University application", "APPROVAL CODE", "Expires in 10 minutes"],
  },
  {
    purpose: "connect_otp",
    badge: "CONNECTION CODE",
    accent: "#155e75",
    data: {
      recipient_name: "Shojib Ahmed",
      code: "014521",
      organization_name: "Example Business",
      expires_minutes: "10",
    },
    expectHtml: [
      "014521",
      "Connect your FormPilot account",
      "Example Business",
      "expires in 10 minutes",
    ],
  },
];

describe("branded email templates", () => {
  it("renders a distinct, mobile-safe branded HTML email for every purpose", () => {
    const badges = new Set<string>();
    for (const sample of samples) {
      const html = renderEmailHtml({
        purpose: sample.purpose,
        subject: `Subject for ${sample.purpose}`,
        data: sample.data,
        ...(sample.cta === undefined
          ? {}
          : { actionUrl: "https://formpilot.test/action?token=a&b=c" }),
      });
      expect(html).toContain("<!doctype html>");
      expect(html).toContain("FormPilot");
      expect(html).toContain("max-width:600px");
      expect(html).toContain(`background-color:${sample.accent}`);
      expect(html).toContain(sample.badge);
      expect(html).toContain("Hello");
      expect(html).toContain("automated message from FormPilot AI");
      for (const text of sample.expectHtml) expect(html).toContain(text);
      if (sample.cta !== undefined) {
        expect(html).toContain(sample.cta);
        expect(html).toContain("https://formpilot.test/action?token=a&amp;b=c");
      } else {
        expect(html).not.toContain("Button not working?");
      }
      badges.add(sample.badge);
    }
    expect(badges.size).toBe(samples.length);
    expect(samples).toHaveLength(10);
  });

  it("escapes every dynamic value so user content cannot inject HTML", () => {
    const html = renderEmailHtml({
      purpose: "staff_invitation",
      subject: "Invitation <script>alert(1)</script>",
      data: {
        recipient_name: '<img src=x onerror="alert(1)">',
        organization_name: "A & B <b>Co</b>",
        inviter_name: "<i>Owner</i>",
        role: "<svg/onload=1>",
      },
      actionUrl: "https://formpilot.test/accept?token=x&y=<z>",
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<svg/onload");
    expect(html).not.toContain("<b>Co</b>");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("A &amp; B &lt;b&gt;Co&lt;/b&gt;");
    expect(html).toContain("&lt;svg/onload=1&gt;");
    expect(html).toContain("Invitation &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("https://formpilot.test/accept?token=x&amp;y=&lt;z&gt;");
  });

  it("keeps connect OTP and customer approval OTP visually different", () => {
    const connect = renderEmailHtml({
      purpose: "connect_otp",
      subject: "Connection code",
      data: {
        recipient_name: "Customer",
        code: "111222",
        organization_name: "Example Business",
        expires_minutes: "10",
      },
    });
    const approval = renderEmailHtml({
      purpose: "approval_otp",
      subject: "Approval code",
      data: {
        recipient_name: "Customer",
        code: "111222",
        application_title: "Operator Job",
        expires_minutes: "10",
      },
    });
    expect(connect).not.toBe(approval);
    expect(connect).toContain("CONNECTION CODE");
    expect(connect).toContain("#155e75");
    expect(approval).toContain("APPROVAL CODE");
    expect(approval).toContain("#4338ca");
  });
});
