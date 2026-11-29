import { Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDialer } from "./dialer-provider";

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
  return (
    <Button
      size={size}
      variant="outline"
      disabled={!phone || busy}
      title={
        !phone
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
