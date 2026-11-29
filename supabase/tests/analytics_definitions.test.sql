begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

delete from blips;
delete from helpers;
insert into auth.users (id, instance_id, aud, role, email) values
  ('ffffffff-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b1@example.com');
insert into helpers (id, type, name, phone) values ('ffffffff-0000-0000-0000-0000000000b1', 'volunteer', 'B1', '+1');

create temp table t0 as
  select (date_trunc('day', now() at time zone 'utc') at time zone 'utc') - interval '2 days' + interval '2 hours' as t;
grant select on t0 to public;
-- X: attended, attended_at null.  Y: attended after 30 min.  Z: open, response 10 min BEFORE creation.
-- Z2: attended, attended_at 5 min BEFORE creation.  W: open, response after 40 min.
insert into blips (id, location, animal_type, need, status, created_at, attended_at) values
  ('cdcdcdcd-0000-0000-0000-0000000000e1', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'attended', (select t from t0), null),
  ('cdcdcdcd-0000-0000-0000-0000000000e2', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'attended', (select t from t0), (select t from t0) + interval '30 minutes'),
  ('cdcdcdcd-0000-0000-0000-0000000000e3', 'SRID=4326;POINT(0 0)'::extensions.geography, 'cat', 'sick', 'open', (select t from t0), null),
  ('cdcdcdcd-0000-0000-0000-0000000000e4', 'SRID=4326;POINT(0 0)'::extensions.geography, 'cat', 'sick', 'attended', (select t from t0), (select t from t0) - interval '5 minutes'),
  ('cdcdcdcd-0000-0000-0000-0000000000e5', 'SRID=4326;POINT(0 0)'::extensions.geography, 'cat', 'sick', 'open', (select t from t0), null);
insert into blip_responses (blip_id, helper_id, created_at) values
  ('cdcdcdcd-0000-0000-0000-0000000000e3', 'ffffffff-0000-0000-0000-0000000000b1', (select t from t0) - interval '10 minutes'),
  ('cdcdcdcd-0000-0000-0000-0000000000e5', 'ffffffff-0000-0000-0000-0000000000b1', (select t from t0) + interval '40 minutes');

-- ---- privileges: anon has no EXECUTE, authenticated does; the refusal for non-admins comes from the check itself
select ok(not has_function_privilege('anon', 'public.analytics_response_time(int)', 'execute'), 'anon has no EXECUTE on analytics_response_time');
select ok(not has_function_privilege('anon', 'public.analytics_helpers_by_type_area()', 'execute'), 'anon has no EXECUTE on analytics_helpers_by_type_area');
select ok(has_function_privilege('authenticated', 'public.analytics_response_time(int)', 'execute'), 'authenticated has EXECUTE on analytics_response_time');
select ok(has_function_privilege('authenticated', 'public.analytics_attended_rate(int)', 'execute'), 'authenticated has EXECUTE on analytics_attended_rate');

set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$select * from analytics_response_time(30)$$, '42501', 'admin only',
  'an authenticated non-admin with EXECUTE is still refused by the admin check (42501)');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-0000000000b1","role":"authenticated","app_metadata":{"role":"admin"}}';

-- ---- one definition of attended
select results_eq($$select total, attended, rate from analytics_attended_rate(30)$$, $$values (5, 3, 0.6::float8)$$,
  'attended rate counts status = attended, including a blip with null attended_at');
select is((select attended from analytics_response_time(30)), 3, 'response_time attended count uses the same definition as the rate');
select is((select attended_timed from analytics_response_time(30)), 1, 'only the attended blip with a non-negative attended_at is timed');
select is((select median_attended_minutes from analytics_response_time(30)), 30::float8,
  'attended with null attended_at and negative attended_at are excluded from the attended median');

-- ---- negative durations
select is((select median_first_response_minutes from analytics_response_time(30)), 40::float8,
  'a response before creation (negative duration) is excluded from the first-response median');
select is((select responded from analytics_response_time(30)), 1, 'negative first-response durations are not counted');
select ok((select median_first_response_minutes >= 0 and median_attended_minutes >= 0 from analytics_response_time(30)), 'medians are never negative');
reset role;

select * from finish();
rollback;
