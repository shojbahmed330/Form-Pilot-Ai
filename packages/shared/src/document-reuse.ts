import type { ApplicationId, CustomerId, RequirementId } from "./domain-ids.js";
import type { VaultDocument, VaultDocumentCategory } from "./document-vault.js";

export type DocumentRequirement = {
  requirementId: RequirementId;
  applicationId: ApplicationId;
  category: VaultDocumentCategory;
  required: boolean;
  allowExpired?: boolean;
};

export type DocumentReuseMatch = {
  requirement: DocumentRequirement;
  document: VaultDocument;
};

export type DocumentReuseResult = {
  reusable: DocumentReuseMatch[];
  outdated: DocumentReuseMatch[];
  missing: DocumentRequirement[];
  missingRequired: DocumentRequirement[];
};

export type MatchDocumentRequirementsInput = {
  customerId: CustomerId;
  requirements: DocumentRequirement[];
  documents: VaultDocument[];
  now?: Date;
};

/**
 * Selects only active, reusable vault documents. Temporary application files
 * and documents belonging to another customer are never reused.
 */
export function matchDocumentRequirements(
  input: MatchDocumentRequirementsInput,
): DocumentReuseResult {
  const now = (input.now ?? new Date()).getTime();
  const result: DocumentReuseResult = {
    reusable: [],
    outdated: [],
    missing: [],
    missingRequired: [],
  };

  for (const requirement of input.requirements) {
    const candidates = input.documents.filter(
      (document) =>
        document.customerId === input.customerId &&
        document.scope === "vault" &&
        document.reusable &&
        document.category === requirement.category &&
        (document.status === "active" || document.status === "expired"),
    );

    if (candidates.length === 0) {
      result.missing.push(requirement);

      if (requirement.required) {
        result.missingRequired.push(requirement);
      }

      continue;
    }

    const current = candidates.find(
      (document) =>
        document.status === "active" &&
        (document.expiresAt === undefined || Date.parse(document.expiresAt) > now),
    );

    if (current !== undefined) {
      result.reusable.push({ requirement, document: current });
      continue;
    }

    const expired = candidates[0];

    if (expired === undefined) {
      result.missing.push(requirement);

      if (requirement.required) {
        result.missingRequired.push(requirement);
      }

      continue;
    }

    if (requirement.allowExpired) {
      result.reusable.push({ requirement, document: expired });
    } else {
      result.outdated.push({ requirement, document: expired });
    }
  }

  return result;
}
