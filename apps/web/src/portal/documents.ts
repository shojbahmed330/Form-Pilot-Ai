import type { PortalIconName } from "./components/PortalIcon";

const KNOWN_CATEGORY_LABELS: Record<string, string> = {
  passport: "Passport / identity",
  id_card: "ID card",
  proof_of_address: "Proof of address",
  cv: "CV / Résumé",
  other: "Other document",
};

export function vaultDocumentCategoryLabel(category: string): string {
  const known = KNOWN_CATEGORY_LABELS[category];
  if (known !== undefined) return known;
  const humanized = category
    .split("_")
    .filter((part) => part.length > 0)
    .map((part) => `${part[0]!.toUpperCase()}${part.slice(1)}`)
    .join(" ");
  return humanized.length > 0 ? humanized : category;
}

export type DocumentCategory = {
  id: string;
  title: string;
  description: string;
  examples: readonly string[];
  icon: PortalIconName;
};

export const DOCUMENT_CATEGORIES: readonly DocumentCategory[] = [
  {
    id: "identity",
    title: "Identity & Personal Documents",
    description:
      "Identity and personal information documents used to support your service requests.",
    examples: ["Identity documents", "Personal information documents"],
    icon: "shield",
  },
  {
    id: "education",
    title: "Education Documents",
    description: "Academic certificates, transcripts, and education-related supporting files.",
    examples: ["Academic certificates", "Educational transcripts"],
    icon: "graduationCap",
  },
  {
    id: "employment",
    title: "Employment & CV Documents",
    description:
      "Employment certificates, experience letters, and CV/résumé files (PDF or Word .docx).",
    examples: ["CV / Résumé (.pdf, .docx)", "Experience letters", "Employment certificates"],
    icon: "briefcase",
  },
  {
    id: "address",
    title: "Address & Residence Documents",
    description: "Address verification and residence-related supporting documents.",
    examples: ["Address verification", "Residence documents"],
    icon: "home",
  },
  {
    id: "other",
    title: "Other Supporting Documents",
    description: "Additional documents requested for a specific application or service.",
    examples: ["Application-specific requests", "Additional supporting files"],
    icon: "folder",
  },
];
