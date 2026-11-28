begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into blips (id, location, animal_type, need, status, report_count, tracking_token_hashes) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'dog', 'injured', 'open', 2, '{}'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'cat', 'sick', 'responding', 1, '{}'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'cow', 'trapped', 'attended', 1, '{}');

set local role anon;
select is((select count(*)::int from public_blips), 2, 'anon sees only open and responding blips');
select is((select count(*)::int from public_blips where status = 'attended'), 0, 'attended blips are not public');
select is((select report_count from public_blips where animal_type = 'dog'), 2, 'view exposes report_count');
select hasnt_column('public', 'public_blips', 'contact_phone', 'still no contact_phone');
select hasnt_column('public', 'public_blips', 'tracking_token_hashes', 'still no token hashes');

select * from finish();
rollback;
