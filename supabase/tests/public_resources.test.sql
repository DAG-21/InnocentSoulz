begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

delete from resources;
insert into resources (id, type, name, phone, address, location, source) values
  ('eeeeeeee-0000-0000-0000-0000000000a1', 'clinic', 'has loc', '+1', 'a', 'SRID=4326;POINT(72.5 19.25)'::extensions.geography, 'seed'),
  ('eeeeeeee-0000-0000-0000-0000000000a2', 'ngo', 'no loc', '+2', 'b', null, 'seed');

set local role anon;
select is((select count(*)::int from public_resources), 1, 'anon sees resources that have a location only');
select is((select lat from public_resources), 19.25::float8, 'lat is exposed as a plain number');
select is((select lng from public_resources), 72.5::float8, 'lng is exposed as a plain number');
select is((select name from public_resources), 'has loc', 'name is exposed');
select throws_ok($$select source from public_resources$$, '42703', null, 'source is not exposed');
select lives_ok($$select id, type, name, phone, address, lat, lng from public_resources$$, 'expected columns are readable');

select * from finish();
rollback;
