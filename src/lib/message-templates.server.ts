/**
 * Saved texts and emails a rep drops into the Inbox reply box, with the same
 * {fields} automations use. Managers write them; anyone who can see a lead's
 * thread gets them filled in for that lead (their name, their next call).
 */
import { MANAGER_ROLES } from "./lead-claims";
import { allRoles } from "./permissions";
import {
  FIELDS,
  TEMPLATE_FIELDS,
  callVars,
  fieldsIn,
  renderTemplate,
  type Vars,
} from "./automations";
import { accessFor } from "./lead-claims.server";
import { parseStoredSettings } from "./workspace-settings.functions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- message_templates is ahead of the generated types
type Db = any;

export type TemplateInput = {
  id?: string;
  name: string;
  channel: "sms" | "email";
  subject?: string | null;
  body: string;
};

async function assertManager(db: Db, orgId: string, userId: string) {
  const { data } = await db
    .from("memberships")
    .select("role, additional_roles")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  const roles = data ? allRoles(data.role, data.additional_roles) : [];
  if (!roles.some((r) => (MANAGER_ROLES as readonly string[]).includes(r)))
    throw new Error("Only owners, admins and managers can change templates.");
}

export async function listTemplates(db: Db, orgId: string) {
  const { data, error } = await db
    .from("message_templates")
    .select("id, name, channel, subject, body, updated_at")
    .eq("org_id", orgId)
    .order("channel")
    .order("name");
  if (error) throw new Error(error.message);
  return (data ?? []) as Array<{
    id: string;
    name: string;
    channel: "sms" | "email";
    subject: string | null;
    body: string;
  }>;
}

export async function saveTemplate(db: Db, orgId: string, userId: string, t: TemplateInput) {
  await assertManager(db, orgId, userId);
  const name = t.name.trim();
  const body = t.body.trim();
  const subject = t.channel === "email" ? (t.subject ?? "").trim() : null;
  if (!name) throw new Error("Name the template.");
  if (!body) throw new Error("Write the message.");
  if (t.channel === "email" && !subject) throw new Error("Add a subject.");
  const allowed = new Set<string>(TEMPLATE_FIELDS);
  const unknown = fieldsIn(`${subject ?? ""} ${body}`).filter((f) => !allowed.has(f));
  if (unknown.length)
    throw new Error(
      unknown[0] in FIELDS
        ? `Templates can't fill {${unknown[0]}}: it's only known inside an automation.`
        : `There's no {${unknown[0]}} field.`,
    );
  const row = {
    org_id: orgId,
    name,
    channel: t.channel,
    subject,
    body,
    updated_at: new Date().toISOString(),
  };
  const { error } = t.id
    ? await db.from("message_templates").update(row).eq("org_id", orgId).eq("id", t.id)
    : await db.from("message_templates").insert({ ...row, created_by: userId });
  if (error) throw new Error(error.message);
}

export async function deleteTemplate(db: Db, orgId: string, userId: string, id: string) {
  await assertManager(db, orgId, userId);
  const { error } = await db.from("message_templates").delete().eq("org_id", orgId).eq("id", id);
  if (error) throw new Error(error.message);
}

/** The workspace's templates filled in for one lead. Fields with nothing to fill stay as {field}. */
export async function templatesForLead(
  db: Db,
  input: { orgId: string; leadId: string; userId: string },
  now: Date = new Date(),
) {
  const { access } = await accessFor(db, input.orgId, input.leadId, input.userId, now);
  if (!access.canView) throw new Error(access.reason ?? "You can't see this lead.");
  const [templates, { data: lead }, { data: call }, { data: org }] = await Promise.all([
    listTemplates(db, input.orgId),
    db
      .from("leads")
      .select("full_name")
      .eq("org_id", input.orgId)
      .eq("id", input.leadId)
      .maybeSingle(),
    db
      .from("calls")
      .select("scheduled_for, closer_name, meeting_link")
      .eq("org_id", input.orgId)
      .eq("lead_id", input.leadId)
      .eq("status", "booked")
      .eq("cancelled", false)
      .gt("scheduled_for", now.toISOString())
      .order("scheduled_for")
      .limit(1)
      .maybeSingle(),
    db.from("organizations").select("name, settings").eq("id", input.orgId).maybeSingle(),
  ]);
  const stored = parseStoredSettings((org?.settings ?? {}) as Record<string, unknown>);
  const vars: Vars = {
    booking_link: stored.scheduling.calendlyUrl || null,
    ...callVars({
      leadName: lead?.full_name ?? null,
      businessName: org?.name ?? null,
      closerName: call?.closer_name ?? null,
      meetingLink: call?.meeting_link ?? null,
      scheduledFor: call?.scheduled_for ?? null,
      timeZone: stored.notifications.timeZone,
    }),
  };
  return templates.map((t) => {
    const body = renderTemplate(t.body, vars);
    const subject = renderTemplate(t.subject ?? "", vars);
    return {
      id: t.id,
      name: t.name,
      channel: t.channel,
      subject: subject.text,
      body: body.text,
      missing: [...new Set([...body.missing, ...subject.missing])],
    };
  });
}
