-- More money rails a payment can arrive on: Venmo, Zelle, Interac
-- e-Transfer, Solana / Ethereum / Bitcoin wallets and bank wires. None has a
-- webhook here; they come in through the ingest endpoint (Zapier or a custom
-- post). 'fanbasis' stays the stored key for Commas (its new name).
--
-- The original CHECK was declared inline on `add column`, so its name was
-- generated; drop whichever check on payments constrains `processor`.
do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'payments'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%processor%'
  loop
    execute format('alter table public.payments drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.payments
  add constraint payments_processor_check check (
    processor in (
      'wise', 'paypal', 'fanbasis', 'whop', 'stripe',
      'venmo', 'zelle', 'etransfer', 'solana', 'ethereum', 'bitcoin',
      'wire', 'bank_transfer', 'other'
    )
  );
