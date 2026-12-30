-- Admin login by username. Lets the /admin page accept the platform admin's username (e.g. «admin»)
-- as well as the e-mail. Returns the e-mail ONLY when the login belongs to a platform admin
-- (public.platform_admins); otherwise null. Never returns passwords, hashes or a list of users.
-- Schema only: no rows are changed.

create or replace function public.platform_admin_login_email(p_login text)
returns text
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_login text := lower(trim(coalesce(p_login, '')));
  v_email text;
begin
  if v_login = '' or length(v_login) > 200 then
    return null;
  end if;

  if position('@' in v_login) > 0 then
    select lower(u.email) into v_email
    from public.platform_admins p
    join auth.users u on u.id = p.user_id
    where lower(u.email) = v_login
    limit 1;
    return v_email;
  end if;

  select lower(u.email) into v_email
  from public.platform_admins p
  join auth.users u on u.id = p.user_id
  where exists (
      select 1 from public.staff_accounts s
      where s.user_id = p.user_id and lower(s.username) = v_login
    )
    or lower(coalesce(u.raw_user_meta_data->>'company_name', '')) = v_login
  limit 1;
  return v_email;
end;
$$;

revoke all on function public.platform_admin_login_email(text) from public;
grant execute on function public.platform_admin_login_email(text) to anon, authenticated;

notify pgrst, 'reload schema';
