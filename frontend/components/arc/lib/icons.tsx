import type { AppIcon } from "@/components/icons";

/** Decorative icon. Put the accessible name on the enclosing control. */
export function Icon({ icon: Glyph, size = 16, className }: { icon: AppIcon; size?: 14 | 16 | 18 | 20; className?: string }) {
  return <Glyph size={size} className={className} aria-hidden="true" />;
}
