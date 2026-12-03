-- set_member_roles (20261120090000) logs 'roles_changed' to access_audit_log,
-- but the table's action check only ever allowed the three original actions.
-- Every role change was rejected by that check and rolled back, so the
-- Member roles dialog could never save. Found by the multi-role integration
-- test on its first run against a real database.
ALTER TABLE public.access_audit_log
  DROP CONSTRAINT IF EXISTS access_audit_log_action_check;
ALTER TABLE public.access_audit_log
  ADD CONSTRAINT access_audit_log_action_check
  CHECK (action IN ('membership_approved', 'membership_rejected', 'access_revoked', 'roles_changed'));
