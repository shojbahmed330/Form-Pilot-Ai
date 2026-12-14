import type { PortalIconName } from "./components/PortalIcon";

export type PortalNavItem = {
  href: string;
  label: string;
  shortLabel: string;
  icon: PortalIconName;
  description: string;
  comingSoon: boolean;
};

export const portalNavItems: readonly PortalNavItem[] = [
  {
    href: "/portal",
    label: "Overview",
    shortLabel: "Overview",
    icon: "overview",
    description: "Your account at a glance",
    comingSoon: false,
  },
  {
    href: "/portal/profile",
    label: "My Profile",
    shortLabel: "Profile",
    icon: "profile",
    description: "Personal details and profile completeness",
    comingSoon: false,
  },
  {
    href: "/portal/documents",
    label: "My Documents",
    shortLabel: "Documents",
    icon: "documents",
    description: "Reusable documents in your secure vault",
    comingSoon: false,
  },
  {
    href: "/portal/access",
    label: "Access & consent",
    shortLabel: "Access",
    icon: "shield",
    description: "Businesses and purposes you have authorized",
    comingSoon: false,
  },
  {
    href: "/portal/applications",
    label: "Applications",
    shortLabel: "Applications",
    icon: "applications",
    description: "Applications prepared on your behalf",
    comingSoon: false,
  },
  {
    href: "/portal/activity",
    label: "Activity",
    shortLabel: "Activity",
    icon: "activity",
    description: "Recent account and application events",
    comingSoon: false,
  },
  {
    href: "/portal/notifications",
    label: "Notifications",
    shortLabel: "Notifications",
    icon: "bell",
    description: "Application status updates and alerts",
    comingSoon: false,
  },
  {
    href: "/portal/settings",
    label: "Settings",
    shortLabel: "Settings",
    icon: "settings",
    description: "Account access and preferences",
    comingSoon: false,
  },
  {
    href: "/portal/support",
    label: "Support",
    shortLabel: "Support",
    icon: "mail",
    description: "Help with your account, documents, or applications",
    comingSoon: false,
  },
];

export function findPortalNavItem(pathname: string): PortalNavItem {
  if (pathname === "/portal" || pathname === "/portal/overview") {
    return portalNavItems[0] as PortalNavItem;
  }

  return (
    portalNavItems.find((item) => item.href !== "/portal" && pathname.startsWith(item.href)) ??
    (portalNavItems[0] as PortalNavItem)
  );
}

export function isPortalComingSoon(pathname: string): boolean {
  return findPortalNavItem(pathname).comingSoon;
}
