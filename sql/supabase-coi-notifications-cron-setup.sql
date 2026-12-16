create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'send-coi-reminders-daily',
  '0 12 * * *',
  $$
  select net.http_post(
    url := 'https://ostaqjuawieqpwuhrvsm.supabase.co/functions/v1/send-coi-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'coi_reminders_service_role_key'
      )
    ),
    body := '{}'::jsonb
  );
  $$
);
