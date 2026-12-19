/**
 * Logo officiel MagicPlus (« interstice aligné ») sur grille 100x100 :
 * deux formes symétriques séparées par un interstice de 10 unités.
 * En mode `animated`, trace progressivement les contours puis remplit les formes.
 */
export function MagicPlusLogo({
  size = 20,
  className = "",
  animated = false,
}: {
  size?: number;
  className?: string;
  animated?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="-4 -4 108 108"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M0 0H60V30H30V70L0 100Z"
        className={animated ? "mp-logo-piece mp-logo-piece-a" : undefined}
        fill={animated ? undefined : "currentColor"}
        stroke={animated ? "currentColor" : undefined}
        strokeWidth={animated ? 4 : undefined}
        strokeLinejoin={animated ? "miter" : undefined}
      />
      <path
        d="M100 100H40V70H70V30L100 0Z"
        className={animated ? "mp-logo-piece mp-logo-piece-b" : undefined}
        fill={animated ? undefined : "currentColor"}
        stroke={animated ? "currentColor" : undefined}
        strokeWidth={animated ? 4 : undefined}
        strokeLinejoin={animated ? "miter" : undefined}
      />
    </svg>
  );
}

/**
 * Marque carrée arrondie contrastée pour le rail, la page de connexion et l'icône d'app.
 */
export function MagicPlusMark({
  size = 36,
  animated = false,
  className = "",
}: {
  size?: number;
  animated?: boolean;
  className?: string;
}) {
  const logoSize = Math.round(size * 0.56);
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-[var(--mp-ink)] text-[var(--mp-canvas)] ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.27),
      }}
    >
      <MagicPlusLogo size={logoSize} animated={animated} />
    </span>
  );
}
