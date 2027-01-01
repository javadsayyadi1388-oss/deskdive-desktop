import type { ReactNode } from "react";
import { Icon } from "../icons";
import { useApp } from "../state/AppState";

/**
 * Honest placeholder for features whose Engine surface was removed in
 * v0.6.0-rc1. No controls are rendered here — a disabled-looking form that
 * silently does nothing would be worse than saying why it is gone and
 * where the capability lives now.
 */
export function UnsupportedNotice({
  titleEn,
  titleFa,
  bodyEn,
  bodyFa,
  children,
}: {
  titleEn: string;
  titleFa: string;
  bodyEn: string;
  bodyFa: string;
  children?: ReactNode;
}) {
  const { t } = useApp();
  return (
    <div className="empty" role="note">
      <Icon name="info" size={28} />
      <p className="empty-title hand">{t(titleEn, titleFa)}</p>
      <p className="empty-body">{t(bodyEn, bodyFa)}</p>
      {children}
    </div>
  );
}

/** Config v3 snippet shown wherever the old management CLI used to write
 *  Engine config. Desktop never writes this file itself. */
export function ConfigV3Snippet({ lines }: { lines: string }) {
  return (
    <pre className="output" dir="ltr">
      {lines}
    </pre>
  );
}
