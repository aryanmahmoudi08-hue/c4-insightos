/**
 * Setting up email: the workspace's sending domain in Resend, the DNS records
 * to add for it, and Resend's verdict on them. A workspace sends from one
 * domain (best a subdomain such as mail.theirbrand.com, so its MX record
 * for replies doesn't touch the main domain's mail). Email goes out only once
 * Resend reports the domain verified.
 *
 * Status comes from Resend itself, so "Verified" on the Integrations page
 * means Resend checked the DNS, not that someone ticked a box.
 */
import { memberRoles, db } from "./dialer.server";
import { publicBaseUrl, resendConfig } from "./comms-config.server";
import {
  resendCreateDomain,
  resendGetDomain,
  resendListDomains,
  resendVerifyDomain,
  testResend,
  type DnsRecord,
  type ResendDomain,
} from "./resend.server";
import { normalizeDomain, validLocalPart } from "./email-rules";

export const WEBHOOK_EVENTS = [
  "email.sent",
  "email.delivered",
  "email.delivery_delayed",
  "email.bounced",
  "email.complained",
  "email.opened",
  "email.clicked",
  "email.failed",
  "email.suppressed",
  "email.received",
];

type Row = {
  id: string;
  address_value: string;
  display_name: string | null;
  connection_status: string;
  external_account_id: string | null;
  settings: { domain?: string; status?: string; records?: DnsRecord[]; checked_at?: string } | null;
};

async function assertAdmin(orgId: string, userId: string) {
  const roles = await memberRoles(orgId, userId);
  if (!roles?.some((r) => r === "owner" || r === "admin"))
    throw new Error("Only owners and admins can change email.");
}

async function current(orgId: string): Promise<Row | null> {
  const { data } = await db
    .from("crm_communication_accounts")
    .select("id, address_value, display_name, connection_status, external_account_id, settings")
    .eq("org_id", orgId)
    .eq("provider", "resend")
    .neq("connection_status", "disabled")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data as Row | null) ?? null;
}

function view(row: Row) {
  return {
    id: row.id,
    domain: row.settings?.domain ?? row.address_value.split("@")[1],
    fromAddress: row.address_value,
    fromName: row.display_name,
    status: row.settings?.status ?? "not_started",
    verified: row.connection_status === "connected",
    records: (row.settings?.records ?? []).map((r) => ({
      purpose: r.record,
      type: r.type,
      name: r.name,
      value: r.value,
      priority: r.priority ?? null,
      status: r.status ?? null,
    })),
    checkedAt: row.settings?.checked_at ?? null,
  };
}

/** Stores what Resend says about the domain; connected once it's verified. */
async function saveDomainState(row: Row, d: ResendDomain) {
  const settings = {
    ...(row.settings ?? {}),
    domain: d.name,
    status: d.status,
    records: d.records ?? row.settings?.records ?? [],
    region: d.region,
    checked_at: new Date().toISOString(),
  };
  const connection_status = d.status === "verified" ? "connected" : "pending";
  await db
    .from("crm_communication_accounts")
    .update({ settings, connection_status, updated_at: new Date().toISOString() })
    .eq("id", row.id);
  return { ...row, settings, connection_status } as Row;
}

export async function emailSetup(orgId: string, userId: string) {
  const roles = await memberRoles(orgId, userId);
  if (!roles) throw new Error("Forbidden");
  const isAdmin = roles.some((r) => r === "owner" || r === "admin");
  const cfg = resendConfig();
  const base = publicBaseUrl();
  let row = await current(orgId);
  // Not verified yet: ask Resend again, so the page shows where DNS stands.
  if (row && cfg.ok && row.connection_status !== "connected" && row.external_account_id) {
    const r = await resendGetDomain(row.external_account_id);
    if (r.ok) row = await saveDomainState(row, r.data);
  }
  return {
    missingEnv: cfg.ok ? [] : cfg.missing,
    webhookUrl: base ? `${base}/api/public/resend` : null,
    webhookEvents: WEBHOOK_EVENTS,
    domain: row ? view(row) : null,
    isAdmin,
  };
}

export async function testEmailConnection(orgId: string, userId: string) {
  await assertAdmin(orgId, userId);
  return testResend();
}

export async function addEmailDomain(
  orgId: string,
  userId: string,
  input: { domain: string; localPart: string; fromName: string },
) {
  await assertAdmin(orgId, userId);
  const cfg = resendConfig();
  if (!cfg.ok) throw new Error(`Set up Resend first (missing ${cfg.missing.join(", ")}).`);
  const domain = normalizeDomain(input.domain);
  if (!domain) throw new Error("That isn't a domain. Something like mail.yourbrand.com.");
  const local = validLocalPart(input.localPart);
  if (!local) throw new Error("The part before the @ can use letters, numbers, dots and dashes.");
  const fromName = input.fromName.trim().slice(0, 80);
  if (!fromName) throw new Error("Add the name emails come from.");
  if (await current(orgId)) throw new Error("Remove the current sending domain first.");

  const { data: taken } = await db
    .from("crm_communication_accounts")
    .select("org_id")
    .eq("provider", "resend")
    .eq("settings->>domain", domain)
    .neq("connection_status", "disabled")
    .limit(1);
  if (taken?.length) throw new Error("Another workspace already sends from that domain.");

  let created = await resendCreateDomain(domain);
  if (!created.ok) {
    // Already in this Resend account (added by hand, or removed here earlier): reuse it.
    const all = await resendListDomains();
    const found = all.ok ? all.data.data?.find((d) => d.name === domain) : undefined;
    if (!found) throw new Error(`Resend didn't add the domain: ${created.error}`);
    created = await resendGetDomain(found.id);
    if (!created.ok) throw new Error(created.error);
  }
  const d = created.data;
  const { data: inserted, error } = await db
    .from("crm_communication_accounts")
    .insert({
      org_id: orgId,
      provider: "resend",
      channel: "email",
      external_account_id: d.id,
      address_value: `${local}@${domain}`,
      display_name: fromName,
      connection_status: d.status === "verified" ? "connected" : "pending",
      is_default: true,
      settings: { domain, status: d.status, records: d.records ?? [], region: d.region },
      created_by: userId,
    })
    .select("id, address_value, display_name, connection_status, external_account_id, settings")
    .single();
  if (error) throw new Error(error.message);
  if (d.status !== "verified") await resendVerifyDomain(d.id);
  return view(inserted as Row);
}

/** Asks Resend to look at the DNS again, and returns what it now says. */
export async function checkEmailDomain(orgId: string, userId: string) {
  await assertAdmin(orgId, userId);
  const row = await current(orgId);
  if (!row?.external_account_id) throw new Error("Add a sending domain first.");
  await resendVerifyDomain(row.external_account_id);
  const r = await resendGetDomain(row.external_account_id);
  if (!r.ok) throw new Error(r.error);
  return view(await saveDomainState(row, r.data));
}

export async function updateEmailSender(
  orgId: string,
  userId: string,
  input: { localPart: string; fromName: string },
) {
  await assertAdmin(orgId, userId);
  const row = await current(orgId);
  if (!row) throw new Error("Add a sending domain first.");
  const local = validLocalPart(input.localPart);
  if (!local) throw new Error("The part before the @ can use letters, numbers, dots and dashes.");
  const fromName = input.fromName.trim().slice(0, 80);
  if (!fromName) throw new Error("Add the name emails come from.");
  const domain = row.settings?.domain ?? row.address_value.split("@")[1];
  const { error } = await db
    .from("crm_communication_accounts")
    .update({
      address_value: `${local}@${domain}`,
      display_name: fromName,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) throw new Error(error.message);
}

/** Stops sending from it here. The domain stays in the Resend account. */
export async function removeEmailDomain(orgId: string, userId: string) {
  await assertAdmin(orgId, userId);
  const row = await current(orgId);
  if (!row) return;
  const { error } = await db
    .from("crm_communication_accounts")
    .update({
      connection_status: "disabled",
      is_default: false,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) throw new Error(error.message);
}
