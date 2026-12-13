import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { navigate } from "../../lib/navigate";

type LinkProps = {
  href: string;
  children: ReactNode;
  className?: string;
  onClick?: (() => void) | undefined;
  style?: CSSProperties | undefined;
  title?: string | undefined;
};

export function Link({ href, children, className, onClick, style, title }: LinkProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    event.preventDefault();
    onClick?.();
    navigate(href);
  };

  return (
    <a href={href} className={className} style={style} title={title} onClick={handleClick}>
      {children}
    </a>
  );
}
