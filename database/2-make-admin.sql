-- Run this after you create your user in Supabase > Authentication > Users.
-- Change the email below to the one you used, then press Run.
-- It must say 1 row. If it shows no rows, the email does not match.

insert into public.admins (user_id)
select id from auth.users where lower(email) = lower('YOUR-EMAIL@example.com')
on conflict do nothing
returning user_id;
