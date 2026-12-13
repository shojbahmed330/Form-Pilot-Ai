import { useEffect, useRef, type ReactNode } from "react";

type ResponsiveNavigationDrawerProps = {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
};

export function ResponsiveNavigationDrawer({
  open,
  onClose,
  children,
}: ResponsiveNavigationDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    panelRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 lg:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Portal navigation"
    >
      <button
        type="button"
        aria-label="Close navigation overlay"
        className="absolute inset-0 h-full w-full bg-navy-950/35 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className="portal-drawer-enter relative h-full w-[86%] max-w-sm overflow-y-auto bg-white shadow-2xl outline-none"
      >
        {children}
      </div>
    </div>
  );
}
