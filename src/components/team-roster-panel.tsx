import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentOrg } from "@/hooks/use-auth";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, Power, Trash2, Pencil, Check, X, GripVertical } from "lucide-react";
import { toast } from "sonner";
import { CHIP_TONE_CLASSES } from "@/components/ui/badge";

type RoleKey = "dm_setter" | "inbound_dialer" | "closer";
type Member = {
  id: string;
  name: string;
  role: RoleKey;
  active: boolean;
  created_at: string;
  discord_user_id?: string | null;
  calendar_email?: string | null;
};

const ROLES: { value: RoleKey; label: string; accent: string }[] = [
  { value: "dm_setter", label: "DM Setter", accent: CHIP_TONE_CLASSES.default },
  { value: "inbound_dialer", label: "Inbound Dialer", accent: CHIP_TONE_CLASSES.info },
  { value: "closer", label: "Closer", accent: CHIP_TONE_CLASSES.success },
];

export function TeamRosterPanel() {
  const { data: org } = useCurrentOrg();
  const orgId = org?.org_id;
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [role, setRole] = useState<RoleKey>("dm_setter");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDiscord, setEditDiscord] = useState("");
  const [editCalendar, setEditCalendar] = useState("");
  const [dragOver, setDragOver] = useState<RoleKey | null>(null);

  const { data: members } = useQuery({
    queryKey: ["team_members_all", orgId],
    enabled: !!orgId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("team_members" as never)
        .select("id, name, role, active, created_at, discord_user_id, calendar_email")
        .eq("org_id", orgId!)
        .order("role")
        .order("name");
      if (error) throw error;
      return (data ?? []) as Member[];
    },
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["team_members_all"] });
    qc.invalidateQueries({ queryKey: ["team_members"] });
  };

  const add = useMutation({
    mutationFn: async () => {
      const clean = name.trim();
      if (!clean) throw new Error("Name required");
      const { error } = await supabase
        .from("team_members" as never)
        .insert({ org_id: orgId!, name: clean, role } as never);
      if (error) throw error;
      // Real Team Activity feed event (Sales Tracking Part 3) — same direct
      // client-side `events` insert pattern onboarding.tsx already uses, not
      // routed through dispatchEvent() (that's for outbound webhooks only).
      await supabase
        .from("events")
        .insert({
          org_id: orgId!,
          event_type: "team_member.added",
          subject_type: "team_members",
          payload: { name: clean, role },
        })
        .then(
          () => {},
          () => {},
        );
    },
    onSuccess: () => {
      toast.success("Added");
      setName("");
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const toggle = useMutation({
    mutationFn: async (m: Member) => {
      const { error } = await supabase
        .from("team_members" as never)
        .update({ active: !m.active } as never)
        .eq("id", m.id);
      if (error) throw error;
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to update"),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("team_members" as never)
        .delete()
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Removed");
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to remove"),
  });

  const updateMember = useMutation({
    mutationFn: async (vars: {
      id: string;
      patch: {
        name?: string;
        role?: RoleKey;
        discord_user_id?: string | null;
        calendar_email?: string | null;
      };
    }) => {
      const { error } = await supabase
        .from("team_members" as never)
        .update(vars.patch as never)
        .eq("id", vars.id);
      if (error) throw error;
      if (vars.patch.role) {
        const m = (members ?? []).find((x) => x.id === vars.id);
        await supabase
          .from("events")
          .insert({
            org_id: orgId!,
            event_type: "team_member.role_changed",
            subject_type: "team_members",
            subject_id: vars.id,
            payload: { name: m?.name ?? vars.id, from: m?.role, to: vars.patch.role },
          })
          .then(
            () => {},
            () => {},
          );
      }
    },
    onSuccess: () => {
      invalidate();
      setEditingId(null);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const savePatch = () => {
    const calendar = editCalendar.trim().toLowerCase();
    if (calendar && !/^\S+@\S+\.\S+$/.test(calendar)) {
      throw new Error("That calendar email doesn't look right.");
    }
    return {
      name: editName.trim(),
      discord_user_id: editDiscord.trim() || null,
      calendar_email: calendar || null,
    };
  };
  const save = (id: string) => {
    if (!editName.trim()) return;
    try {
      updateMember.mutate({ id, patch: savePatch() });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Check the fields");
    }
  };

  const onDropToRole = (targetRole: RoleKey) => (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    const id = e.dataTransfer.getData("text/plain");
    const m = (members ?? []).find((x) => x.id === id);
    if (!m || m.role === targetRole) return;
    updateMember.mutate({ id, patch: { role: targetRole } });
    toast.success(`Moved to ${ROLES.find((r) => r.value === targetRole)?.label}`);
  };

  const grouped = ROLES.map((r) => ({
    ...r,
    list: (members ?? []).filter((m) => m.role === r.value),
  }));

  return (
    <div className="rounded-lg border border-border bg-card overflow-hidden">
      <div className="px-4 py-2.5 border-b border-border bg-muted/30 flex items-center justify-between">
        <div className="text-xs font-semibold uppercase tracking-wider">
          Roster — Closers, Setters & Dialers
        </div>
        <div className="text-2xs text-muted-foreground">
          {members?.length ?? 0} total · drag cards between columns to reassign
        </div>
      </div>
      <form
        className="flex gap-2 p-3 border-b border-border bg-muted/10"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Input
          placeholder="Full name…"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="flex-1"
        />
        <Select value={role} onValueChange={(v) => setRole(v as RoleKey)}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="submit" size="sm" disabled={add.isPending}>
          <Plus className="h-4 w-4" />
          Add
        </Button>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border">
        {grouped.map((g) => (
          <div
            key={g.value}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(g.value);
            }}
            onDragLeave={() => setDragOver((prev) => (prev === g.value ? null : prev))}
            onDrop={onDropToRole(g.value)}
            className={`p-3 space-y-2 transition-colors ${dragOver === g.value ? "bg-accent/10" : ""}`}
          >
            <div className="flex items-center justify-between">
              <span
                className={`rounded px-1.5 py-0.5 text-3xs uppercase tracking-wide ${g.accent}`}
              >
                {g.label}
              </span>
              <span className="text-2xs text-muted-foreground">{g.list.length}</span>
            </div>
            <div className="space-y-1 min-h-[40px]">
              {g.list.map((m) => {
                const isEditing = editingId === m.id;
                return (
                  <div
                    key={m.id}
                    draggable={!isEditing}
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", m.id)}
                    className={`flex items-center gap-1.5 rounded-md border border-border/50 px-2 py-1.5 text-sm bg-background ${m.active ? "" : "opacity-50"} ${isEditing ? "flex-wrap" : "cursor-grab active:cursor-grabbing hover:border-primary/40"}`}
                  >
                    {!isEditing && (
                      <GripVertical className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    )}
                    {isEditing ? (
                      <>
                        <Input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="h-7 text-sm flex-1"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === "Enter") save(m.id);
                            if (e.key === "Escape") setEditingId(null);
                          }}
                        />
                        <Input
                          value={editDiscord}
                          onChange={(e) => setEditDiscord(e.target.value.replace(/\D/g, ""))}
                          placeholder="Discord user ID"
                          title="Right-click the rep in Discord → Copy User ID (Developer Mode on). Used to @ them in #todays-calls and #eod-no-show."
                          className="h-7 text-xs w-36"
                        />
                        {m.role === "closer" && (
                          <Input
                            type="email"
                            value={editCalendar}
                            onChange={(e) => setEditCalendar(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") save(m.id);
                              if (e.key === "Escape") setEditingId(null);
                            }}
                            placeholder="Calendar email"
                            aria-label="Calendar email"
                            title="The email on this closer's Calendly. Calls booked on it, and the payments from them, are credited to this closer."
                            className="h-7 text-xs w-44"
                          />
                        )}
                        <button
                          type="button"
                          className="text-[color:var(--color-success)]"
                          title="Save"
                          onClick={() => save(m.id)}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          className="text-muted-foreground"
                          title="Cancel"
                          onClick={() => setEditingId(null)}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="flex-1 truncate font-medium">{m.name}</span>
                        {m.role === "closer" && m.calendar_email ? (
                          <span
                            className="text-3xs text-muted-foreground"
                            title={`Calendar ${m.calendar_email}`}
                          >
                            calendar
                          </span>
                        ) : null}
                        {m.discord_user_id ? (
                          <span
                            className="text-3xs text-muted-foreground"
                            title={`Discord user ${m.discord_user_id}`}
                          >
                            @discord
                          </span>
                        ) : null}
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground"
                          title="Edit name"
                          onClick={() => {
                            setEditName(m.name);
                            setEditDiscord(m.discord_user_id ?? "");
                            setEditCalendar(m.calendar_email ?? "");
                            setEditingId(m.id);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground"
                          title={m.active ? "Deactivate" : "Activate"}
                          onClick={() => toggle.mutate(m)}
                        >
                          <Power className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-destructive"
                          title="Remove"
                          onClick={() => {
                            if (confirm(`Remove ${m.name}?`)) remove.mutate(m.id);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
              {g.list.length === 0 && (
                <div className="text-2xs text-muted-foreground italic px-1 py-2">Drop here…</div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
