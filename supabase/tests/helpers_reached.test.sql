begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

select has_column('public', 'blips', 'helpers_reached', 'blips.helpers_reached exists');
select hasnt_column('public', 'public_blips', 'helpers_reached', 'public_blips does not expose helpers_reached');
select is(
  (select am.amname from pg_class c join pg_am am on am.oid = c.relam
   where c.relname = 'blips_tracking_token_hashes_gin' and c.relnamespace = 'public'::regnamespace),
  'gin', 'tracking_token_hashes has a GIN index');

insert into blips (id, location, animal_type, need, tracking_token_hashes) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'dog', 'injured', '{h1}');
insert into admin_alerts (blip_id, kind) values ('bbbbbbbb-0000-0000-0000-000000000001', 'no_helper_reached');
select throws_ok(
  $$insert into admin_alerts (blip_id, kind) values ('bbbbbbbb-0000-0000-0000-000000000001', 'no_helper_reached')$$,
  '23505', null, 'only one no_helper_reached alert per blip');
select is((select helpers_reached from blips where id = 'bbbbbbbb-0000-0000-0000-000000000001'), null, 'helpers_reached starts NULL');

select * from finish();
rollback;
