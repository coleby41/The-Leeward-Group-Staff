do $$
begin
  if exists (select 1 from storage.buckets where id = 'workbooks') then
    execute 'drop policy if exists "workbooks_bucket_anon_all" on storage.objects';
    execute 'drop policy if exists "workbooks_authenticated" on storage.objects';
    execute $p$create policy "workbooks_authenticated" on storage.objects for all to authenticated
      using (bucket_id = 'workbooks')
      with check (bucket_id = 'workbooks')$p$;
  end if;
end $$;
