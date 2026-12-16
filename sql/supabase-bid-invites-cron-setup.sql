create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'send-bid-reminders-daily';

select cron.schedule(
  'send-bid-reminders-daily',
  '0 13 * * *',
  $$
  select net.http_post(
    url := 'https://ostaqjuawieqpwuhrvsm.supabase.co/functions/v1/bid-reminders',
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
