create or replace function public.coi_notify_new_recipients()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  added_emails text[];
  removed_emails text[];
  service_role_key text;
  recipient_email text;
begin
  if TG_OP = 'INSERT' then
    select coalesce(array_agg(distinct trim(lower(e))), '{}') into added_emails
    from unnest(new.recipient_emails) as e
    where trim(e) <> '';
    removed_emails := '{}';
  else
    select coalesce(array_agg(e), '{}') into added_emails
    from (
      select distinct trim(lower(e)) as e
      from unnest(new.recipient_emails) as e
      where trim(e) <> ''
      except
      select distinct trim(lower(e))
      from unnest(old.recipient_emails) as e
      where trim(e) <> ''
    ) diff;

    select coalesce(array_agg(e), '{}') into removed_emails
    from (
      select distinct trim(lower(e)) as e
      from unnest(old.recipient_emails) as e
      where trim(e) <> ''
      except
      select distinct trim(lower(e))
      from unnest(new.recipient_emails) as e
      where trim(e) <> ''
    ) diff;
  end if;

  if (added_emails is null or array_length(added_emails, 1) is null)
     and (removed_emails is null or array_length(removed_emails, 1) is null) then
    return new;
  end if;

  select decrypted_secret into service_role_key
  from vault.decrypted_secrets
  where name = 'coi_reminders_service_role_key';

  if service_role_key is null then
    return new;
  end if;

  if added_emails is not null then
    foreach recipient_email in array added_emails loop
      perform net.http_post(
        url := 'https://ostaqjuawieqpwuhrvsm.supabase.co/functions/v1/send-coi-confirmation',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || service_role_key
        ),
        body := jsonb_build_object('email', recipient_email, 'phase', new.phase, 'action', 'added')
      );
    end loop;
  end if;

  if removed_emails is not null then
    foreach recipient_email in array removed_emails loop
      perform net.http_post(
        url := 'https://ostaqjuawieqpwuhrvsm.supabase.co/functions/v1/send-coi-confirmation',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || service_role_key
        ),
        body := jsonb_build_object('email', recipient_email, 'phase', new.phase, 'action', 'removed')
      );
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists coi_notification_settings_notify_new on public.coi_notification_settings;
create trigger coi_notification_settings_notify_new
  after insert or update of recipient_emails on public.coi_notification_settings
  for each row
  execute function public.coi_notify_new_recipients();
