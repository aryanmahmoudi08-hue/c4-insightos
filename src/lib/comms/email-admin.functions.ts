import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Org = z.object({ orgId: z.string().uuid() });
const Sender = z.object({
  localPart: z.string().trim().min(1).max(64),
  fromName: z.string().trim().min(1).max(80),
});

export const getEmailSetupFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    const { emailSetup } = await import("./email-admin.server");
    return emailSetup(data.orgId, context.userId);
  });

export const testEmailConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    const { testEmailConnection } = await import("./email-admin.server");
    return testEmailConnection(data.orgId, context.userId);
  });

export const addEmailDomainFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    Org.merge(Sender)
      .extend({ domain: z.string().trim().min(3).max(253) })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { addEmailDomain } = await import("./email-admin.server");
    return addEmailDomain(data.orgId, context.userId, data);
  });

export const checkEmailDomainFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    const { checkEmailDomain } = await import("./email-admin.server");
    return checkEmailDomain(data.orgId, context.userId);
  });

export const updateEmailSenderFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.merge(Sender).parse(d))
  .handler(async ({ data, context }) => {
    const { updateEmailSender } = await import("./email-admin.server");
    await updateEmailSender(data.orgId, context.userId, data);
    return { ok: true };
  });

export const removeEmailDomainFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    const { removeEmailDomain } = await import("./email-admin.server");
    await removeEmailDomain(data.orgId, context.userId);
    return { ok: true };
  });
