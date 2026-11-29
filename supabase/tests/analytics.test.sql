begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

delete from blips;
delete from helpers;

insert into auth.users (id, instance_id, aud, role, email) values
  ('ffffffff-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a1@example.com'),
  ('ffffffff-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a2@example.com'),
  ('ffffffff-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a3@example.com'),
  ('ffffffff-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a4@example.com');
insert into helpers (id, type, name, phone, base_location) values
  ('ffffffff-0000-0000-0000-0000000000a1', 'volunteer', 'H1', '+15550000001', 'SRID=4326;POINT(72.9512 19.0764)'::extensions.geography),
  ('ffffffff-0000-0000-0000-0000000000a2', 'volunteer', 'H2', '+15550000002', 'SRID=4326;POINT(72.9588 19.0791)'::extensions.geography),
  ('ffffffff-0000-0000-0000-0000000000a3', 'clinic',    'H3', '+15550000003', 'SRID=4326;POINT(77.5946 12.9716)'::extensions.geography),
  ('ffffffff-0000-0000-0000-0000000000a4', 'ngo',       'H4', '+15550000004', null);

-- Fixture: all blips created 2 UTC days ago at 01:00.
-- First response minutes: A 10 (a later 90 is ignored), B 20, C 60 (odd count, median 20); D has none.
-- Attended minutes: A 100, B 200 (even count, median 150).
create temp table t0 as
  select (date_trunc('day', now() at time zone 'utc') at time zone 'utc') - interval '2 days' + interval '1 hour' as t;
grant select on t0 to public;
insert into blips (id, location, animal_type, need, status, created_at, attended_by, attended_at, contact_phone) values
  ('cdcdcdcd-0000-0000-0000-00000000000a', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'attended', (select t from t0), 'ffffffff-0000-0000-0000-0000000000a1', (select t from t0) + interval '100 minutes', '+15559999999'),
  ('cdcdcdcd-0000-0000-0000-00000000000b', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'attended', (select t from t0), 'ffffffff-0000-0000-0000-0000000000a1', (select t from t0) + interval '200 minutes', null),
  ('cdcdcdcd-0000-0000-0000-00000000000c', 'SRID=4326;POINT(0 0)'::extensions.geography, 'cat', 'sick', 'responding', (select t from t0), null, null, null),
  ('cdcdcdcd-0000-0000-0000-00000000000d', 'SRID=4326;POINT(0 0)'::extensions.geography, 'cat', 'sick', 'open', (select t from t0), null, null, null);
insert into blip_responses (blip_id, helper_id, created_at) values
  ('cdcdcdcd-0000-0000-0000-00000000000a', 'ffffffff-0000-0000-0000-0000000000a1', (select t from t0) + interval '10 minutes'),
  ('cdcdcdcd-0000-0000-0000-00000000000a', 'ffffffff-0000-0000-0000-0000000000a2', (select t from t0) + interval '90 minutes'),
  ('cdcdcdcd-0000-0000-0000-00000000000b', 'ffffffff-0000-0000-0000-0000000000a1', (select t from t0) + interval '20 minutes'),
  ('cdcdcdcd-0000-0000-0000-00000000000c', 'ffffffff-0000-0000-0000-0000000000a1', (select t from t0) + interval '60 minutes');
insert into admin_alerts (blip_id, kind) values
  ('cdcdcdcd-0000-0000-0000-00000000000c', 'no_helper_in_range'),
  ('cdcdcdcd-0000-0000-0000-00000000000d', 'other'),
  (null, 'no_helper_in_range');

-- ---- non-admin gets nothing (an error, not an empty set) while data exists
set local role anon;
select throws_ok($$select * from analytics_blips_per_day(30)$$, '42501', null, 'non-admin cannot read analytics: anon blips per day');
select throws_ok($$select * from analytics_response_time(30)$$, '42501', null, 'non-admin cannot read analytics: anon response time');
select throws_ok($$select * from analytics_attended_rate(30)$$, '42501', null, 'non-admin cannot read analytics: anon attended rate');
select throws_ok($$select * from analytics_no_helper_blips(30)$$, '42501', null, 'non-admin cannot read analytics: anon no-helper blips');
select throws_ok($$select * from analytics_helpers_by_type_area()$$, '42501', null, 'non-admin cannot read analytics: anon helpers by type/area');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok($$select * from analytics_blips_per_day(30)$$, '42501', 'admin only', 'non-admin cannot read analytics: authenticated blips per day');
select throws_ok($$select * from analytics_response_time(30)$$, '42501', 'admin only', 'non-admin cannot read analytics: authenticated response time');
select throws_ok($$select * from analytics_attended_rate(30)$$, '42501', 'admin only', 'non-admin cannot read analytics: authenticated attended rate');
select throws_ok($$select * from analytics_no_helper_blips(30)$$, '42501', 'admin only', 'non-admin cannot read analytics: authenticated no-helper blips');
select throws_ok($$select * from analytics_helpers_by_type_area()$$, '42501', 'admin only', 'non-admin cannot read analytics: authenticated helpers by type/area');
select throws_ok($$select analytics_window_start(30)$$, '42501', null, 'grants: the internal window function is not callable by authenticated');
reset role;
select is((select count(*)::int from blips), 4, 'data existed during the non-admin checks');

set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-0000000000a1","role":"authenticated","app_metadata":{"role":"admin"}}';

-- ---- medians
select is((select median_first_response_minutes from analytics_response_time(30)), 20::float8,
  'median response time is correct for a fixed fixture (odd count, earliest response, blip without response excluded)');
select is((select median_attended_minutes from analytics_response_time(30)), 150::float8,
  'median time to attended (even count) is the mean of the middle two');
select is((select responded from analytics_response_time(30)), 3, 'blips with no response are excluded from the first-response count');

-- ---- attended rate
select results_eq($$select total, attended, rate from analytics_attended_rate(30)$$, $$values (4, 2, 0.5::float8)$$,
  'attended rate counts correctly');

-- ---- no-helper blips
select is((select sum(blips)::int from analytics_no_helper_blips(30)), 1, 'no-helper blips counts only blips with that alert, (blips with other alerts or no blip excluded)');

-- ---- blips per day
select is((select sum(blips)::int from analytics_blips_per_day(30)), 4, 'blips per day totals the blips');
select is((select count(*)::int from analytics_blips_per_day(7)), 7, 'blips per day is zero-filled over the window');

-- ---- helpers by type and area
select results_eq(
  $$select type, area_lat, area_lng, helpers from analytics_helpers_by_type_area() order by type$$,
  $$values ('clinic'::text, 13.0::float8, 77.6::float8, 1), ('ngo', null, null, 1), ('volunteer', 19.1, 73.0, 2)$$,
  'helpers_by_type_area groups by rounded cell and never exposes exact coordinates');

-- ---- window validation
select throws_ok($$select * from analytics_blips_per_day(0)$$, '22023', null, 'window validation rejects 0');
select throws_ok($$select * from analytics_attended_rate(366)$$, '22023', null, 'window validation rejects 366');
reset role;

-- ---- empty: attended rate is 0, not an error
delete from blips;
set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-0000000000a1","role":"authenticated","app_metadata":{"role":"admin"}}';
select results_eq($$select total, attended, rate from analytics_attended_rate(30)$$, $$values (0, 0, 0::float8)$$,
  'attended rate is 0 with no blips (no divide-by-zero)');
reset role;

select * from finish();
rollback;
