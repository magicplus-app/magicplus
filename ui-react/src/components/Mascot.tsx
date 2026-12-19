export type MascotPose =
  | "idle"
  | "wave"
  | "happy"
  | "sad"
  | "angry"
  | "search"
  | "thinking"
  | "idea"
  | "not-found";

/**
 * Illustration de la mascotte MagicPlus, fournie en versions claire et sombre
 * à faible opacité afin de s'intégrer naturellement à tous les thèmes.
 */
export function Mascot({
  pose,
  size = 96,
  className = "",
  alt = "",
}: {
  pose: MascotPose;
  size?: number;
  className?: string;
  alt?: string;
}) {
  return (
    <span
      className={`mp-mascot inline-flex shrink-0 select-none items-center justify-center pointer-events-none ${className}`}
      style={{ width: size, height: size }}
      aria-hidden={alt === "" ? "true" : undefined}
    >
      <img
        src={`/mascot/light/${pose}.png`}
        alt={alt}
        width={size}
        height={size}
        draggable={false}
        className="mp-mascot-light h-full w-full object-contain opacity-90"
      />
      <img
        src={`/mascot/dark/${pose}.png`}
        alt={alt}
        width={size}
        height={size}
        draggable={false}
        className="mp-mascot-dark h-full w-full object-contain opacity-90"
      />
    </span>
  );
}
