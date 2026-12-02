begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

insert into auth.users (id, instance_id, aud, role, email) values
  ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm1@example.com'),
  ('c1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm2@example.com'),
  ('c1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm3-nothelper@example.com'),
  ('c1000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm4@example.com');
insert into helpers (id, type, name, phone, base_location, status) values
  ('c1000000-0000-0000-0000-000000000001', 'volunteer', 'm1', '+1', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'verified'),
  ('c1000000-0000-0000-0000-000000000002', 'clinic', 'm2', '+2', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'verified'),
  ('c1000000-0000-0000-0000-000000000004', 'ngo', 'm4', '+4', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'pending');

-- (a) need = lost
select lives_ok(
  $$insert into blips (id, location, animal_type, need, contact_phone, reporter_name, urgent, animal_count, condition, landmark)
    values ('d1000000-0000-0000-0000-000000000001', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'dog', 'lost', '+555', 'Asha', true, 2, '{conscious,can_move}', 'Near the tea stall')$$,
  'need = lost is accepted');
select throws_ok(
  $$insert into blips (location, animal_type, need) values ('SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'dog', 'bogus')$$,
  '23514', null, 'need = bogus is rejected');
select is((select count(*)::int from blips where id = 'd1000000-0000-0000-0000-000000000001' and still_there is null and can_stay is null), 1, 'still_there and can_stay are nullable');
select is((select count(*)::int from blips where need = 'lost' and urgent and animal_count = 2), 1, 'new blip columns store values');
insert into blips (id, location, animal_type, need) values
  ('d1000000-0000-0000-0000-000000000002', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'cat', 'sick');
select is((select urgent from blips where id = 'd1000000-0000-0000-0000-000000000002'), false, 'urgent defaults to false');
select is((select animal_count from blips where id = 'd1000000-0000-0000-0000-000000000002'), 1, 'animal_count defaults to 1');
select is((select condition from blips where id = 'd1000000-0000-0000-0000-000000000002'), '{}'::text[], 'condition defaults to empty');

-- (b) public_blips columns
select has_column('public', 'public_blips', 'landmark', 'public_blips has landmark');
select has_column('public', 'public_blips', 'urgent', 'public_blips has urgent');
select has_column('public', 'public_blips', 'animal_count', 'public_blips has animal_count');
select has_column('public', 'public_blips', 'condition', 'public_blips has condition');
select hasnt_column('public', 'public_blips', 'contact_phone', 'public_blips has no contact_phone');
select hasnt_column('public', 'public_blips', 'reporter_name', 'public_blips has no reporter_name');

-- (c) anon cannot read the tables
insert into helper_live_locations (helper_id, location) values
  ('c1000000-0000-0000-0000-000000000004', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography);
set local role anon;
select throws_ok($$select * from blips$$, '42501', null, 'anon cannot select blips');
select throws_ok($$select * from helper_live_locations$$, '42501', null, 'anon cannot select helper_live_locations');
select is((select count(*)::int from public_live_helpers), 0, 'a pending helper is not in public_live_helpers');
select throws_ok($$select * from blip_contact('d1000000-0000-0000-0000-000000000001')$$, '42501', null, 'anon cannot call blip_contact');
reset role;

-- (g) non-helper cannot share
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select share_live_location(19.0, 72.8)$$, '42501', 'only helpers can do this', 'non-helper cannot share location');

-- (d) helper shares
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select share_live_location(19.01, 72.81)$$, 'helper shares location');
select lives_ok($$select share_live_location(19.02, 72.82)$$, 'sharing twice upserts');
reset role;
select is((select count(*)::int from helper_live_locations where helper_id = 'c1000000-0000-0000-0000-000000000001'), 1, 'one row per helper');

set local role anon;
select is((select type from public_live_helpers), 'volunteer', 'view shows helper type');
select is((select lat from public_live_helpers), 19.02::float8, 'view shows the latest lat');
select columns_are('public', 'public_live_helpers', array['type', 'lat', 'lng', 'updated_at'], 'view exposes type and coordinates only');
reset role;

-- (e) stale rows
update helper_live_locations set updated_at = now() - interval '20 minutes' where helper_id = 'c1000000-0000-0000-0000-000000000001';
set local role anon;
select is((select count(*)::int from public_live_helpers), 0, 'a 20 minute old row is not shown');
reset role;
update helper_live_locations set updated_at = now() - interval '14 minutes' where helper_id = 'c1000000-0000-0000-0000-000000000001';
set local role anon;
select is((select count(*)::int from public_live_helpers), 1, 'a 14 minute old row is still shown');
reset role;

-- (f) stop sharing
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select share_live_location(91, 72.8)$$, '22023', 'invalid coordinates', 'lat 91 is rejected');
select throws_ok($$select share_live_location(19.0, 181)$$, '22023', 'invalid coordinates', 'lng 181 is rejected');
select throws_ok($$select share_live_location(null, null)$$, '22023', 'invalid coordinates', 'null coordinates are rejected');
select lives_ok($$select stop_sharing_location()$$, 'helper stops sharing');
reset role;
select is((select count(*)::int from helper_live_locations where helper_id = 'c1000000-0000-0000-0000-000000000001'), 0, 'stop removes the row');

-- (h) blip_contact is claim-gated
insert into blip_responses (blip_id, helper_id) values
  ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001');
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq($$select contact_phone, reporter_name from blip_contact('d1000000-0000-0000-0000-000000000001')$$,
  $$values ('+555'::text, 'Asha'::text)$$, 'claiming helper gets phone and name');
select is((select landmark from blips_in_my_area() where id = 'd1000000-0000-0000-0000-000000000001'), 'Near the tea stall', 'blips_in_my_area returns landmark');
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from blip_contact('d1000000-0000-0000-0000-000000000001')), 0, 'a helper who has not claimed gets no rows');

-- admin list
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-000000000003","role":"authenticated","app_metadata":{"role":"admin"}}';
select is((select reporter_name from admin_list_blips('all') where id = 'd1000000-0000-0000-0000-000000000001'), 'Asha', 'admin_list_blips returns reporter_name');
select is((select landmark from admin_list_blips('all') where id = 'd1000000-0000-0000-0000-000000000001'), 'Near the tea stall', 'admin_list_blips returns landmark');

select * from finish();
rollback;
