import { Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDialer } from "./dialer-provider";
import { useFeatureReady } from "@/hooks/use-server-features";

/** Calls a lead from the browser through Twilio. */
export function CallLeadButton({
  leadId,
  phone,
  size = "sm",
}: {
  leadId: string;
  phone: string | null;
  size?: "sm" | "default";
}) {
  const { call, callLead } = useDialer();
  const busy = !!call && call.phase !== "ended";
  const ready = useFeatureReady("calling");
  return (
    <Button
      size={size}
      variant="outline"
      disabled={!ready || !phone || busy}
      title={
        !ready
          ? "Calling isn't set up yet — an admin sets it up on Integrations"
          : !phone
            ? "This lead has no phone number"
            : busy
              ? "You're on a call"
              : "Call from your browser"
      }
      onClick={() => callLead(leadId)}
    >
      <Phone className="h-3.5 w-3.5" />
      <span className="ml-1.5">Call</span>
    </Button>
  );
}
