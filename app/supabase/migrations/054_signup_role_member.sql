-- A new account must never choose its own role. Migration 019 already said so,
-- but production ran an older handle_new_auth_user_profile that took the role
-- from the sign-up data (user-editable metadata). This puts 019's version back
-- and closes the second way in: a client inserting its own profile row.

begin;

create or replace function public.handle_new_auth_user_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  parsed_first_name text;
  parsed_last_name text;
  parsed_instrument text;
  parsed_role text;
begin
  parsed_first_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'firstName'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'first_name'), '')
  );
  parsed_last_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'lastName'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'last_name'), '')
  );
  parsed_instrument := public.canonicalize_instrument_label(
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'instrument'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'primaryInstrument'), '')
    )
  );
  -- Role comes only from app metadata (admin-controlled) or defaults to member.
  parsed_role := public.normalize_profile_role(
    coalesce(
      nullif(trim(new.raw_app_meta_data ->> 'role'), ''),
      'member'
    )
  );

  if parsed_first_name is null or parsed_last_name is null or parsed_instrument is null then
    raise exception 'Missing required user metadata: firstName, lastName, instrument.';
  end if;

  insert into public.profiles (id, first_name, last_name, full_name, instrument, role)
  values (
    new.id,
    parsed_first_name,
    parsed_last_name,
    trim(parsed_first_name || ' ' || parsed_last_name),
    parsed_instrument::public.oragh_instrument,
    parsed_role
  )
  on conflict (id) do update
    set first_name = excluded.first_name,
        last_name = excluded.last_name,
        full_name = excluded.full_name,
        instrument = excluded.instrument,
        updated_at = now();

  return new;
end;
$$;

create or replace function public.force_member_role_on_client_insert()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.role := 'member';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_force_member_on_insert on public.profiles;
create trigger trg_profiles_force_member_on_insert
before insert on public.profiles
for each row
execute function public.force_member_role_on_client_insert();

commit;

-- Check: both must be true.
select position('raw_app_meta_data' in prosrc) > 0 as role_from_app_metadata,
       position('raw_user_meta_data ->> ''role''' in prosrc) = 0 as sign_up_data_ignored
from pg_proc where proname = 'handle_new_auth_user_profile';
