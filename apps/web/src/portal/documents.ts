import type { PortalIconName } from "./components/PortalIcon";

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
