import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Plug } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { getServerFeaturesFn } from "@/lib/server-features.functions";
import type { ServerFeatures } from "@/lib/server-features.server";
import { cn } from "@/lib/utils";

/**
 * Whether a feature has what it needs on this deployment. `true` until we
 * know otherwise (still loading, or a dev preview with no session), so a
 * working feature never flickers off; `false` only when the server says so.
 */
export function useFeatureReady(feature: keyof ServerFeatures): boolean {
  const { user, devBypass } = useAuth();
  const fn = useServerFn(getServerFeaturesFn);
  const { data } = useQuery({
    queryKey: ["server-features"],
    enabled: !!user && !devBypass,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => fn(),
  });
  return data ? data[feature] : true;
}

export const FEATURE_OFF_TEXT: Record<keyof ServerFeatures, string> = {
  ai: "AI isn't set up yet",
  calling: "Calling isn't set up yet",
  texting: "Texting isn't set up yet",
  email: "Email isn't set up yet",
  metaAds: "Meta Ads isn't set up yet",
};

/** The standard "not set up" line, linking to where it gets set up. */
export function FeatureOff({
  feature,
  className,
}: {
  feature: keyof ServerFeatures;
  className?: string;
}) {
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 text-2xs text-muted-foreground", className)}
    >
      <Plug className="h-3 w-3 shrink-0" />
      {FEATURE_OFF_TEXT[feature]}
      {feature !== "ai" && (
        <Link to="/integrations" className="text-foreground underline-offset-2 hover:underline">
          Set up
        </Link>
      )}
    </span>
  );
}
