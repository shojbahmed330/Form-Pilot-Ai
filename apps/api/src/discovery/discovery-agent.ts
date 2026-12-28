import {
  validateAiRequirementSuggestions,
  type AiRequirementSuggestion,
} from "@formpilot/shared/ai";
import {
  validateIntegrationSpec,
  type IntegrationAuthMethod,
  type IntegrationBlocker,
  type IntegrationFieldMapEntry,
  type IntegrationRiskTier,
  type IntegrationSelectorCheck,
  type IntegrationSpec,
  type IntegrationSuccessSignal,
} from "@formpilot/shared/integrations";
import { createHash } from "node:crypto";
import {
  DiscoveryError,
  createGuardedDiscoveryFetcher,
  isDiscoveryHostAllowed,
  type DiscoveryDnsLookup,
  type DiscoveryPageFetch,
} from "./ssrf-guard.js";

function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export type DiscoveryTarget = {
  startUrl: string;
  institutionHint?: string;
  programHint?: string;
  allowedHosts?: readonly string[];
  maxPages?: number;
  maxBytesPerPage?: number;
  timeoutMs?: number;
};

export type DiscoveryRequirementDraft = {
  kind: AiRequirementSuggestion["kind"];
  key: string;
  label: string;
  mandatory: boolean;
  sourceLocator: string;
  confidence: number;
  documentCategory?: AiRequirementSuggestion["documentCategory"];
  acceptedMimeTypes?: string[];
  maxSizeBytes?: number;
  formatHint?: string;
  allowExpired?: boolean;
  condition?: string;
};

export type DiscoveryPageInterpretation = {
  displayName?: string;
  institutionName?: string;
  programName?: string;
  authMethod?: IntegrationAuthMethod;
  riskTier?: IntegrationRiskTier;
  fields: IntegrationFieldMapEntry[];
  requirementSuggestions: DiscoveryRequirementDraft[];
  blockers: IntegrationBlocker[];
  selectors: IntegrationSelectorCheck[];
  successSignal?: IntegrationSuccessSignal;
  urlPatterns?: string[];
  links?: string[];
  tosNotes?: string;
};

export type DiscoveryPageInterpreter = (input: {
  page: DiscoveryPageFetch;
  target: DiscoveryTarget;
}) => DiscoveryPageInterpretation | Promise<DiscoveryPageInterpretation>;

export type DiscoveryAgentOptions = {
  fetchImpl?: typeof fetch;
  lookup?: DiscoveryDnsLookup;
  interpreter?: DiscoveryPageInterpreter;
  now?: () => Date;
  maxRedirects?: number;
};

export type DiscoveryEvidence = {
  sourceUrl: string;
  sourceLocator: string;
  sourceHash: string;
  fetchedAt: string;
};

export type DiscoveryResult = {
  status: "draft";
  tosStatus: "unreviewed";
  executionAllowed: false;
  requiresReview: true;
  draftSpec: IntegrationSpec;
  specHash: string;
  requirementSuggestions: AiRequirementSuggestion[];
  requirements: {
    status: "draft";
    items: AiRequirementSuggestion[];
  };
  evidence: DiscoveryEvidence[];
  pagesVisited: string[];
};

export type DiscoveryAgent = {
  discover(target: DiscoveryTarget): Promise<DiscoveryResult>;
};

const HIGH_RISK_PATTERN =
  /\b(visa|embassy|consulate|government|immigration|tax|bank|banking|financial)\b/i;
const AUTH_METHOD_RANK: Record<IntegrationAuthMethod, number> = {
  public: 0,
  oauth_sso: 1,
  account_login: 2,
  account_creation_required: 3,
  manual_assisted: 4,
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripHtml(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " "),
  ).trim();
}

function readAttribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(
    `\\b${escapeRegExp(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`,
    "i",
  ).exec(attributes);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value === undefined ? undefined : decodeHtmlEntities(value).trim();
}

function hasBooleanAttribute(attributes: string, name: string): boolean {
  return new RegExp(`(?:^|\\s)${escapeRegExp(name)}(?:\\s|=|$)`, "i").test(attributes);
}

function readTitle(html: string): string | undefined {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = match?.[1] === undefined ? "" : stripHtml(match[1]);
  return title.length > 0 ? title.slice(0, 200) : undefined;
}

function friendlyLabel(name: string): string {
  return name
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function sanitizeFieldKey(raw: string): string {
  const trimmed = raw.trim();

  if (/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(trimmed)) {
    return trimmed;
  }

  const cleaned = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, 64);

  return cleaned.length > 0 ? cleaned : "field";
}

function semanticKeyFor(rawName: string, label: string): string {
  const combined = `${rawName} ${label}`.toLowerCase();

  if (/\b(full[_\s-]?name|applicant[_\s-]?name|name)\b/.test(combined)) {
    return "full_name";
  }
  if (/\b(dob|date[_\s-]?of[_\s-]?birth|birth[_\s-]?date)\b/.test(combined)) {
    return "date_of_birth";
  }
  if (/\b(email|e-mail)\b/.test(combined)) {
    return "email";
  }
  if (/\b(phone|mobile|telephone|tel)\b/.test(combined)) {
    return "phone";
  }
  if (/\b(address)\b/.test(combined)) {
    return "address";
  }

  const sanitized = rawName
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, 64);

  return sanitized.length > 0 ? sanitized : "field";
}

function findSelectorByIdPattern(html: string, pattern: RegExp): string | undefined {
  const elementRegex = /<[A-Za-z0-9]+\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;

  while ((match = elementRegex.exec(html)) !== null) {
    const id = match[1];

    if (id !== undefined && pattern.test(id)) {
      return `#${id}`;
    }
  }

  return undefined;
}

function extractTextForId(html: string, id: string): string | undefined {
  const elementRegex = new RegExp(
    `<([A-Za-z0-9]+)\\b[^>]*\\bid\\s*=\\s*["']${escapeRegExp(id)}["'][^>]*>([\\s\\S]*?)<\\/\\1>`,
    "i",
  );
  const match = elementRegex.exec(html);
  const text = match?.[2] === undefined ? "" : stripHtml(match[2]);
  return text.length > 0 ? text.slice(0, 300) : undefined;
}

export function createLocalDiscoveryInterpreter(): DiscoveryPageInterpreter {
  return ({ page }) => {
    const html = page.text;
    const text = stripHtml(html);
    const title = readTitle(html);
    const labels = new Map<string, string>();
    const labelRegex = /<label\b([^>]*)>([\s\S]*?)<\/label>/gi;
    let labelMatch: RegExpExecArray | null;

    while ((labelMatch = labelRegex.exec(html)) !== null) {
      const attributes = labelMatch[1] ?? "";
      const body = labelMatch[2] ?? "";
      const forId = readAttribute(attributes, "for");
      const labelText = stripHtml(body);

      if (forId !== undefined && forId.length > 0 && labelText.length > 0) {
        labels.set(forId, labelText.slice(0, 200));
      }
    }

    const fields: IntegrationFieldMapEntry[] = [];
    const selectors: IntegrationSelectorCheck[] = [];
    const requirementSuggestions: DiscoveryRequirementDraft[] = [];
    const seenRequirementKeys = new Set<string>();
    const fieldTagRegex = /<(input|select|textarea)\b([^>]*)>/gi;
    let fieldMatch: RegExpExecArray | null;

    while ((fieldMatch = fieldTagRegex.exec(html)) !== null) {
      const tag = (fieldMatch[1] ?? "").toLowerCase();
      const attributes = fieldMatch[2] ?? "";
      const type = (
        readAttribute(attributes, "type") ?? (tag === "input" ? "text" : tag)
      ).toLowerCase();

      if (
        tag === "input" &&
        ["hidden", "submit", "button", "reset", "image", "file"].includes(type)
      ) {
        continue;
      }

      const name = readAttribute(attributes, "name") ?? readAttribute(attributes, "id");

      if (name === undefined || name.length === 0) {
        continue;
      }

      const id = readAttribute(attributes, "id");
      const selector =
        id !== undefined && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id)
          ? `#${id}`
          : `[name="${name.replace(/"/g, "")}"]`;
      const externalKey = sanitizeFieldKey(name);
      const label =
        readAttribute(attributes, "aria-label") ??
        readAttribute(attributes, "placeholder") ??
        (id === undefined ? undefined : labels.get(id)) ??
        friendlyLabel(name);
      const required =
        hasBooleanAttribute(attributes, "required") ||
        readAttribute(attributes, "aria-required") === "true";
      const semanticKey = semanticKeyFor(name, label);

      if (fields.some((field) => field.externalKey === externalKey)) {
        continue;
      }

      fields.push({
        externalKey,
        label: label.slice(0, 200),
        semanticKey,
        source: "profile",
        required,
        selector,
        inputType: type.slice(0, 40),
      });

      if (!selectors.some((check) => check.name === externalKey)) {
        selectors.push({ name: externalKey, selector, required, kind: "field" });
      }

      if (!seenRequirementKeys.has(semanticKey)) {
        seenRequirementKeys.add(semanticKey);
        requirementSuggestions.push({
          kind: "field",
          key: semanticKey,
          label: label.slice(0, 200),
          mandatory: required,
          sourceLocator: selector,
          confidence: required ? 0.85 : 0.7,
        });
      }
    }

    // Submit control.
    const submitRegex = /<(button|input)\b([^>]*)>/gi;
    let submitMatch: RegExpExecArray | null;

    while ((submitMatch = submitRegex.exec(html)) !== null) {
      const tag = (submitMatch[1] ?? "").toLowerCase();
      const attributes = submitMatch[2] ?? "";
      const type = (readAttribute(attributes, "type") ?? "").toLowerCase();

      if (tag === "input" && type !== "submit") {
        continue;
      }

      const id = readAttribute(attributes, "id");
      const selector =
        id !== undefined && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) ? `#${id}` : "button";

      if (!selectors.some((check) => check.name === "submit")) {
        selectors.push({ name: "submit", selector, required: true, kind: "submit" });
      }

      break;
    }

    if (selectors.length === 0) {
      selectors.push({ name: "page", selector: "body", required: true, kind: "success" });
    }

    const blockers: IntegrationBlocker[] = [];

    if (/\bcaptcha\b/i.test(text)) {
      const captchaSelector = findSelectorByIdPattern(html, /captcha/i);
      blockers.push({
        type: "captcha",
        ...(captchaSelector === undefined ? {} : { selector: captchaSelector }),
      });
    }
    if (/\b(otp|one[- ]time|mfa|2fa|verification code)\b/i.test(text)) {
      blockers.push({ type: "otp_mfa" });
    }
    if (/\b(payment|application fee|pay fee)\b/i.test(text)) {
      blockers.push({ type: "payment" });
    }
    if (/\b(identity verification|verify your identity)\b/i.test(text)) {
      blockers.push({ type: "identity_verification" });
    }

    let authMethod: IntegrationAuthMethod = "public";
    if (/\bcreate (an )?account\b|\bregister (an )?account\b/i.test(text)) {
      authMethod = "account_creation_required";
    } else if (/\b(sign in|log in|login)\b/i.test(text)) {
      authMethod = "account_login";
    }

    const successSelector = findSelectorByIdPattern(html, /confirmation|success/i);
    let successSignal: IntegrationSuccessSignal;

    if (successSelector !== undefined) {
      const successText = extractTextForId(html, successSelector.slice(1));
      successSignal = {
        selector: successSelector,
        ...(successText === undefined ? {} : { textPattern: successText }),
        receiptFormat: "unknown",
      };
    } else {
      successSignal = { selector: "body", receiptFormat: "unknown" };
    }

    if (/\bpassport\b/i.test(text)) {
      requirementSuggestions.push({
        kind: "document",
        key: "passport",
        label: "Passport",
        mandatory: /passport[^.]*required|required[^.]*passport/i.test(text),
        documentCategory: "passport",
        sourceLocator: "text:passport",
        confidence: 0.82,
      });
    }

    if (/\bproof of address\b/i.test(text)) {
      requirementSuggestions.push({
        kind: "document",
        key: "proof_of_address",
        label: "Proof of address",
        mandatory: /proof of address[^.]*required|required[^.]*proof of address/i.test(text),
        documentCategory: "proof_of_address",
        sourceLocator: "text:proof_of_address",
        confidence: 0.75,
      });
    }

    if (/\b(cv|resume|curriculum vitae)\b/i.test(text)) {
      requirementSuggestions.push({
        kind: "document",
        key: "cv",
        label: "CV / Resume",
        mandatory:
          /(cv|resume|curriculum vitae)[^.]*required|required[^.]*(cv|resume|curriculum vitae)/i.test(
            text,
          ),
        documentCategory: "cv",
        sourceLocator: "text:cv",
        confidence: 0.8,
      });
    }

    if (/\b(national id|id card)\b/i.test(text)) {
      requirementSuggestions.push({
        kind: "document",
        key: "id_card",
        label: "ID card",
        mandatory: /(national id|id card)[^.]*required|required[^.]*(national id|id card)/i.test(
          text,
        ),
        documentCategory: "id_card",
        sourceLocator: "text:id_card",
        confidence: 0.72,
      });
    }

    const links: string[] = [];
    const linkRegex = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi;
    let linkMatch: RegExpExecArray | null;

    while ((linkMatch = linkRegex.exec(html)) !== null) {
      const href = decodeHtmlEntities(linkMatch[1] ?? "").trim();

      if (href.length > 0 && !href.startsWith("#") && !/^(mailto|tel):/i.test(href)) {
        links.push(href);
      }
    }

    return {
      ...(title === undefined ? {} : { displayName: title }),
      authMethod,
      riskTier: HIGH_RISK_PATTERN.test(text) ? "high" : "standard",
      fields,
      requirementSuggestions,
      blockers,
      selectors,
      successSignal,
      links,
      tosNotes: "AI-discovered draft; human ToS/legal review required before live execution.",
    };
  };
}

function resolveCandidateLink(
  rawLink: string,
  baseUrl: string,
  allowedHosts: readonly string[],
): string | undefined {
  let resolved: URL;

  try {
    resolved = new URL(rawLink, baseUrl);
  } catch {
    return undefined;
  }

  if (
    resolved.protocol !== "https:" ||
    resolved.username.length > 0 ||
    resolved.password.length > 0 ||
    !isDiscoveryHostAllowed(resolved.hostname, allowedHosts)
  ) {
    return undefined;
  }

  return resolved.toString();
}

function validateSpecOrThrow(input: unknown): IntegrationSpec {
  try {
    return validateIntegrationSpec(input);
  } catch {
    throw new DiscoveryError(
      "discovery_invalid_spec",
      "Discovery draft Integration Spec failed schema validation.",
    );
  }
}

function validateRequirementsOrThrow(
  suggestions: readonly AiRequirementSuggestion[],
): AiRequirementSuggestion[] {
  try {
    return validateAiRequirementSuggestions({ suggestions }).suggestions;
  } catch {
    throw new DiscoveryError(
      "discovery_invalid_requirements",
      "Discovery requirement suggestions failed schema validation.",
    );
  }
}

export function createDiscoveryAgent(options: DiscoveryAgentOptions = {}): DiscoveryAgent {
  const now = options.now ?? (() => new Date());
  const interpreter = options.interpreter ?? createLocalDiscoveryInterpreter();

  return {
    async discover(target) {
      let startParsed: URL;

      try {
        startParsed = new URL(target.startUrl);
      } catch {
        throw new DiscoveryError("discovery_url_invalid", "Discovery URL is invalid.");
      }

      const allowedHosts =
        target.allowedHosts !== undefined && target.allowedHosts.length > 0
          ? target.allowedHosts.map((entry) => entry.trim().toLowerCase())
          : [startParsed.hostname.toLowerCase()];
      const maxPages = Math.min(Math.max(Math.trunc(target.maxPages ?? 3), 1), 10);
      const fetcher = createGuardedDiscoveryFetcher({
        ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        ...(options.lookup === undefined ? {} : { lookup: options.lookup }),
        allowedHosts,
        maxBytes: target.maxBytesPerPage ?? 1_048_576,
        timeoutMs: target.timeoutMs ?? 10_000,
        maxRedirects: options.maxRedirects ?? 3,
        now,
      });

      const startPage = await fetcher.fetchPage(target.startUrl);
      const queue: string[] = [];
      const visited = new Set<string>();
      const pagesVisited: string[] = [];
      const evidence: DiscoveryEvidence[] = [];
      const fieldMapByKey = new Map<string, IntegrationFieldMapEntry>();
      const selectorsByName = new Map<string, IntegrationSelectorCheck>();
      const blockersByKey = new Map<string, IntegrationBlocker>();
      const requirementsByKey = new Map<string, AiRequirementSuggestion>();
      const urlPatterns = new Set<string>();
      let authMethod: IntegrationAuthMethod = "public";
      let riskTier: IntegrationRiskTier = "standard";
      let successSignal: IntegrationSuccessSignal | undefined;
      let displayName: string | undefined;
      let institutionName: string | undefined = target.institutionHint;
      let programName: string | undefined = target.programHint;
      let tosNotes: string | undefined;

      let nextPage: DiscoveryPageFetch | null = startPage;

      while (nextPage !== null && pagesVisited.length < maxPages) {
        const page = nextPage;
        nextPage = null;

        visited.add(page.requestedUrl);
        pagesVisited.push(page.requestedUrl);
        evidence.push({
          sourceUrl: page.requestedUrl,
          sourceLocator: "page",
          sourceHash: page.sha256,
          fetchedAt: page.fetchedAt,
        });

        const pagePath = new URL(page.finalUrl).pathname || "/";

        if (/^\/[A-Za-z0-9._~!$&()+,;=:@%/?*-]*$/.test(pagePath)) {
          urlPatterns.add(pagePath);
        }

        if (HIGH_RISK_PATTERN.test(stripHtml(page.text))) {
          riskTier = "high";
        }

        let interpretation: DiscoveryPageInterpretation;

        try {
          interpretation = await interpreter({ page, target });
        } catch (error) {
          if (error instanceof DiscoveryError) {
            throw error;
          }

          throw new DiscoveryError(
            "discovery_interpreter_failed",
            "Discovery page interpretation failed.",
          );
        }

        for (const field of interpretation.fields) {
          if (!fieldMapByKey.has(field.externalKey)) {
            fieldMapByKey.set(field.externalKey, field);
          }
        }

        for (const selector of interpretation.selectors) {
          if (!selectorsByName.has(selector.name)) {
            selectorsByName.set(selector.name, selector);
          }
        }

        for (const blocker of interpretation.blockers) {
          const key = `${blocker.type}|${blocker.selector ?? ""}`;

          if (!blockersByKey.has(key)) {
            blockersByKey.set(key, blocker);
          }
        }

        for (const draft of interpretation.requirementSuggestions) {
          if (requirementsByKey.has(draft.key)) {
            continue;
          }

          const suggestion: AiRequirementSuggestion = {
            kind: draft.kind,
            key: draft.key,
            label: draft.label,
            mandatory: draft.mandatory,
            sourceUrl: page.requestedUrl,
            sourceLocator: draft.sourceLocator,
            confidence: draft.confidence,
            origin: "inferred",
            ...(draft.documentCategory === undefined
              ? {}
              : { documentCategory: draft.documentCategory }),
            ...(draft.acceptedMimeTypes === undefined
              ? {}
              : { acceptedMimeTypes: draft.acceptedMimeTypes }),
            ...(draft.maxSizeBytes === undefined ? {} : { maxSizeBytes: draft.maxSizeBytes }),
            ...(draft.formatHint === undefined ? {} : { formatHint: draft.formatHint }),
            ...(draft.allowExpired === undefined ? {} : { allowExpired: draft.allowExpired }),
            ...(draft.condition === undefined ? {} : { condition: draft.condition }),
          };

          requirementsByKey.set(draft.key, suggestion);
        }

        if (interpretation.urlPatterns !== undefined) {
          for (const pattern of interpretation.urlPatterns) {
            urlPatterns.add(pattern);
          }
        }

        if (interpretation.authMethod !== undefined) {
          if (AUTH_METHOD_RANK[interpretation.authMethod] > AUTH_METHOD_RANK[authMethod]) {
            authMethod = interpretation.authMethod;
          }
        }

        if (interpretation.riskTier === "high") {
          riskTier = "high";
        }

        if (successSignal === undefined && interpretation.successSignal !== undefined) {
          successSignal = interpretation.successSignal;
        }

        if (displayName === undefined && interpretation.displayName !== undefined) {
          displayName = interpretation.displayName;
        }

        if (institutionName === undefined && interpretation.institutionName !== undefined) {
          institutionName = interpretation.institutionName;
        }

        if (programName === undefined && interpretation.programName !== undefined) {
          programName = interpretation.programName;
        }

        if (tosNotes === undefined && interpretation.tosNotes !== undefined) {
          tosNotes = interpretation.tosNotes;
        }

        for (const rawLink of interpretation.links ?? []) {
          const candidate = resolveCandidateLink(rawLink, page.finalUrl, allowedHosts);

          if (
            candidate !== undefined &&
            !visited.has(candidate) &&
            !pagesVisited.includes(candidate) &&
            !queue.includes(candidate)
          ) {
            queue.push(candidate);
          }
        }

        while (queue.length > 0 && nextPage === null && pagesVisited.length < maxPages) {
          const candidate = queue.shift();

          if (candidate === undefined || visited.has(candidate)) {
            continue;
          }

          try {
            nextPage = await fetcher.fetchPage(candidate);
          } catch (error) {
            if (
              error instanceof DiscoveryError &&
              (error.code === "discovery_ssrf_blocked" ||
                error.code === "discovery_host_not_allowed")
            ) {
              continue;
            }
          }
        }
      }

      const canonicalUrl = new URL(startPage.finalUrl).toString();
      const canonicalDomain = new URL(startPage.finalUrl).hostname.toLowerCase();
      const requirements = [...requirementsByKey.values()];
      const specInput = {
        canonicalDomain,
        canonicalUrl,
        displayName: displayName ?? institutionName ?? programName ?? canonicalDomain,
        ...(institutionName === undefined ? {} : { institutionName }),
        ...(programName === undefined ? {} : { programName }),
        urlPatterns: urlPatterns.size > 0 ? [...urlPatterns] : ["/"],
        fieldMap: [...fieldMapByKey.values()],
        requirementRefs: requirements.map((requirement) => requirement.key),
        authMethod,
        blockers: [...blockersByKey.values()],
        successSignal: successSignal ?? { selector: "body", receiptFormat: "unknown" },
        selectors:
          selectorsByName.size > 0
            ? [...selectorsByName.values()]
            : [{ name: "page", selector: "body", required: true, kind: "success" }],
        testTargetUrl: canonicalUrl,
        riskTier,
        ...(tosNotes === undefined ? {} : { tosNotes }),
      };
      const draftSpec = validateSpecOrThrow(specInput);
      const requirementSuggestions = validateRequirementsOrThrow(requirements);
      const specHash = sha256Hex(JSON.stringify(draftSpec));

      return {
        status: "draft",
        tosStatus: "unreviewed",
        executionAllowed: false,
        requiresReview: true,
        draftSpec,
        specHash,
        requirementSuggestions,
        requirements: {
          status: "draft",
          items: requirementSuggestions,
        },
        evidence,
        pagesVisited,
      };
    },
  };
}
