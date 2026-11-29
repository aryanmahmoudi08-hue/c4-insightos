/**
 * The browser dialer: one Twilio Voice Device for the whole app, so a rep can
 * start a call from any lead and keep talking while they move around.
 *
 * The SDK is loaded only when the first call is placed (it is ~1 MB and
 * browser-only). The token is fetched then too, and refreshed before it
 * expires. The browser never chooses the number: it asks the server to open
 * a call session for a lead, then connects with that session's id
 * (dialer.server.ts explains why).
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useCurrentOrg } from "@/hooks/use-auth";
import { getVoiceTokenFn, startDialerCallFn } from "@/lib/comms/dialer.functions";

type Phase = "idle" | "connecting" | "ringing" | "in-call" | "ended";

export type ActiveCall = {
  sessionId: string;
  leadId: string;
  leadName: string | null;
  to: string;
  phase: Phase;
  startedAt: number | null;
  endedAt: number | null;
  muted: boolean;
  error: string | null;
};

type Ctx = {
  call: ActiveCall | null;
  callLead: (leadId: string) => Promise<void>;
  hangUp: () => void;
  toggleMute: () => void;
  sendDigits: (d: string) => void;
  dismiss: () => void;
};

const DialerCtx = createContext<Ctx | null>(null);

export function useDialer(): Ctx {
  const ctx = useContext(DialerCtx);
  if (!ctx) throw new Error("useDialer must be used inside DialerProvider");
  return ctx;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK is loaded on demand; its types come with it
type AnyDevice = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyCall = any;

export function DialerProvider({ children }: { children: React.ReactNode }) {
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const getToken = useServerFn(getVoiceTokenFn);
  const startCall = useServerFn(startDialerCallFn);
  const deviceRef = useRef<AnyDevice>(null);
  const twCallRef = useRef<AnyCall>(null);
  const [call, setCall] = useState<ActiveCall | null>(null);

  const patch = (p: Partial<ActiveCall>) => setCall((c) => (c ? { ...c, ...p } : c));

  const device = useCallback(async () => {
    if (deviceRef.current) return deviceRef.current;
    if (!orgId) throw new Error("No workspace");
    const [{ Device }, { token }] = await Promise.all([
      import("@twilio/voice-sdk"),
      getToken({ data: { orgId } }),
    ]);
    const d = new Device(token, {
      codecPreferences: ["opus", "pcmu"] as never,
      closeProtection: true,
    });
    d.on("tokenWillExpire", async () => {
      try {
        const fresh = await getToken({ data: { orgId } });
        d.updateToken(fresh.token);
      } catch {
        /* the next call will fetch a new one */
      }
    });
    d.on("error", (e: { message?: string }) => console.error("[dialer]", e));
    deviceRef.current = d;
    return d;
  }, [orgId, getToken]);

  // Release the microphone and signalling if the user leaves the app.
  useEffect(
    () => () => {
      deviceRef.current?.destroy?.();
      deviceRef.current = null;
    },
    [],
  );

  const callLead = useCallback(
    async (leadId: string) => {
      if (!orgId) return;
      if (twCallRef.current) {
        toast.error("Finish the current call first.");
        return;
      }
      let session: { sessionId: string; to: string; leadName: string | null };
      try {
        session = await startCall({ data: { orgId, leadId } });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not start the call");
        return;
      }
      setCall({
        ...session,
        leadId,
        phase: "connecting",
        startedAt: null,
        endedAt: null,
        muted: false,
        error: null,
      });
      try {
        const d = await device();
        const c = await d.connect({ params: { sessionId: session.sessionId } });
        twCallRef.current = c;
        c.on("ringing", () => patch({ phase: "ringing" }));
        // With answerOnBridge the browser's call is only accepted once the
        // lead picks up, so "accept" is the moment the conversation starts.
        c.on("accept", () => patch({ phase: "in-call", startedAt: Date.now() }));
        const end = () => {
          twCallRef.current = null;
          setCall((cur) => (cur ? { ...cur, phase: "ended", endedAt: Date.now() } : cur));
        };
        c.on("disconnect", end);
        c.on("cancel", end);
        c.on("reject", end);
        c.on("error", (e: { message?: string }) => {
          patch({ error: e?.message ?? "Call error" });
        });
      } catch (e) {
        twCallRef.current = null;
        const msg = e instanceof Error ? e.message : "Could not connect";
        const denied = /permission|NotAllowed/i.test(msg);
        patch({
          phase: "ended",
          endedAt: Date.now(),
          error: denied ? "Allow microphone access in your browser to call." : msg,
        });
      }
    },
    [orgId, startCall, device],
  );

  const hangUp = useCallback(() => {
    twCallRef.current?.disconnect();
    deviceRef.current?.disconnectAll?.();
  }, []);
  const toggleMute = useCallback(() => {
    const c = twCallRef.current;
    if (!c) return;
    const next = !c.isMuted();
    c.mute(next);
    patch({ muted: next });
  }, []);
  const sendDigits = useCallback((d: string) => twCallRef.current?.sendDigits(d), []);
  const dismiss = useCallback(() => setCall(null), []);

  return (
    <DialerCtx.Provider value={{ call, callLead, hangUp, toggleMute, sendDigits, dismiss }}>
      {children}
    </DialerCtx.Provider>
  );
}
