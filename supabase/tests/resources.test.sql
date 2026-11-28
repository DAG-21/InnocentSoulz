begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

-- Empty table first (clear any seed rows inside the transaction).
delete from resources;
select is(
  (select count(*)::int from nearest_resources(0, 0)),
  0,
  'works with an empty resources table (returns [])');

insert into resources (id, type, name, phone, address, location) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'clinic', 'near',  '+1', 'a', 'SRID=4326;POINT(0.01 0)'::extensions.geography),
  ('eeeeeeee-0000-0000-0000-000000000002', 'clinic', 'far',   '+2', 'b', 'SRID=4326;POINT(1 0)'::extensions.geography),
  ('eeeeeeee-0000-0000-0000-000000000003', 'ngo',    'mid',   '+3', 'c', 'SRID=4326;POINT(0.1 0)'::extensions.geography),
  ('eeeeeeee-0000-0000-0000-000000000004', 'ngo',    'noloc', '+4', 'd', null);

select is(
  (select array_agg(name order by distance_m) from nearest_resources(0, 0)),
  array['near', 'mid', 'far'],
  'returns resources ordered by distance (no radius limit, null locations skipped)');

select ok(
  (select min(distance_m) from nearest_resources(0, 0)) between 1100 and 1125,
  'distance_m is in metres');

select is(
  (select count(*)::int from nearest_resources(0, 0, 2)),
  2,
  'p_max limits the result');

select is(
  (select count(*)::int from nearest_resources(0, 0, 50)),
  3,
  'returns fewer than max when the table is small');

select is(
  (select count(*)::int from nearest_resources(0, 0, 0)),
  1,
  'p_max below 1 is clamped to 1');

select throws_ok(
  $$select * from nearest_resources(91, 0)$$,
  '22023', null, 'out-of-range latitude is rejected');

set local role anon;
select is(
  (select count(*)::int from nearest_resources(0, 0)),
  3,
  'anon can call nearest_resources');

select * from finish();
rollback;
