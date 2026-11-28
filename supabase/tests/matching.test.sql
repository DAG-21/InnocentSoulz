begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (id, instance_id, aud, role, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'near@example.com'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'far@example.com'),
  ('aaaaaaaa-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mid@example.com'),
  ('aaaaaaaa-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pend@example.com'),
  ('aaaaaaaa-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'am-east@example.com'),
  ('aaaaaaaa-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'am-west@example.com');

-- Blip A at (0, 0). 0.01 deg of longitude on the equator is about 1112 m.
insert into helpers (id, type, name, phone, base_location, status) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'volunteer', 'near', '+1', 'SRID=4326;POINT(0.009 0)'::extensions.geography, 'verified'),   -- ~1000 m
  ('aaaaaaaa-0000-0000-0000-000000000002', 'clinic',    'far',  '+2', 'SRID=4326;POINT(0.1 0)'::extensions.geography, 'verified'),     -- ~11 km
  ('aaaaaaaa-0000-0000-0000-000000000003', 'ngo',       'mid',  '+3', 'SRID=4326;POINT(0.036 0)'::extensions.geography, 'verified'),   -- ~4000 m
  ('aaaaaaaa-0000-0000-0000-000000000004', 'doctor',    'pend', '+4', 'SRID=4326;POINT(0.001 0)'::extensions.geography, 'pending');    -- close but not verified
insert into blips (id, location, animal_type, need, idempotency_key) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'm-a');

-- Blip B near the antimeridian at (179.995, 0); helpers on both sides of 180.
insert into helpers (id, type, name, phone, base_location, status) values
  ('aaaaaaaa-0000-0000-0000-000000000005', 'volunteer', 'am-east', '+5', 'SRID=4326;POINT(179.99 0)'::extensions.geography, 'verified'),
  ('aaaaaaaa-0000-0000-0000-000000000006', 'volunteer', 'am-west', '+6', 'SRID=4326;POINT(-179.995 0)'::extensions.geography, 'verified'); -- ~1 km from blip B across 180
insert into blips (id, location, animal_type, need, idempotency_key) values
  ('bbbbbbbb-0000-0000-0000-000000000002', 'SRID=4326;POINT(179.995 0)'::extensions.geography, 'cat', 'sick', 'm-b');

select is(
  (select array_agg(name order by name) from helpers_within('bbbbbbbb-0000-0000-0000-000000000001')),
  array['near'],
  'helper inside the default radius is returned (and verified-only, far and pending excluded)');

select ok(
  not exists (select 1 from helpers_within('bbbbbbbb-0000-0000-0000-000000000001') where name = 'far'),
  'helper outside it is not');

select ok(
  not exists (select 1 from helpers_within('bbbbbbbb-0000-0000-0000-000000000001') where name = 'mid'),
  'helper at 4000 m is outside the default 3000 m radius');

update settings set value = '5000' where key = 'alert_radius_m';
select ok(
  exists (select 1 from helpers_within('bbbbbbbb-0000-0000-0000-000000000001') where name = 'mid'),
  'setting alert_radius_m to 5000 includes a helper at 4000 m');
update settings set value = '3000' where key = 'alert_radius_m';

select is(
  (select array_agg(name order by name) from helpers_within('bbbbbbbb-0000-0000-0000-000000000001', 20000)),
  array['far', 'mid', 'near'],
  'explicit p_radius_m overrides the setting');

select is(
  (select array_agg(name order by name) from helpers_within('bbbbbbbb-0000-0000-0000-000000000002')),
  array['am-east', 'am-west'],
  'distance works across the antimeridian');

select is(
  (select count(*)::int from helpers_within('bbbbbbbb-0000-0000-0000-00000000dead')),
  0,
  'unknown blip matches nobody');

set local role anon;
select throws_ok(
  $$select * from helpers_within('bbbbbbbb-0000-0000-0000-000000000001')$$,
  '42501', null, 'anon cannot call helpers_within');

select * from finish();
rollback;
