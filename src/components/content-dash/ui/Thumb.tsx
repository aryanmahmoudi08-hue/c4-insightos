import { useState } from "react";

export default function Thumb({
  src,
  alt,
  color,
}: {
  src: string | null;
  alt: string;
  color: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-[10px] text-muted-foreground"
        style={{ borderTopColor: color }}
        aria-label={alt}
      >
        —
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      className="h-10 w-10 shrink-0 rounded-md border border-border object-cover"
      loading="lazy"
    />
  );
}
