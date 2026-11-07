import type { ReactNode } from "react";

export function PageFrame({
  header,
  children,
  footer,
}: {
  header?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {header ? <div className="shrink-0 space-y-4">{header}</div> : null}
      <div className="pane-scroll min-h-0 flex-1 overflow-auto">{children}</div>
      {footer ? <div className="shrink-0">{footer}</div> : null}
    </div>
  );
}
