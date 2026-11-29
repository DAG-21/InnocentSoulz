begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

-- fixtures (as postgres, bypasses RLS)
insert into auth.users (id, instance_id, aud, role, email)
values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'h1@example.com'),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'h2@example.com');

insert into helpers (id, type, name, phone, status) values
  ('11111111-1111-1111-1111-111111111111', 'volunteer', 'Helper One', '+10000000001', 'pending'),
  ('22222222-2222-2222-2222-222222222222', 'clinic', 'Helper Two', '+10000000002', 'verified');

insert into blips (id, location, animal_type, need, description, contact_phone, tracking_token_hashes, idempotency_key)
values ('33333333-3333-3333-3333-333333333333',
        'SRID=4326;POINT(77.2 28.6)'::extensions.geography,
        'dog', 'injured', 'hurt leg', '+19999999999', array['hash-a'], 'idem-1');
insert into blip_photos (blip_id, path, kind) values ('33333333-3333-3333-3333-333333333333', 'a.jpg', 'animal');
insert into admin_alerts (blip_id, kind) values ('33333333-3333-3333-3333-333333333333', 'stale');

select hasnt_column('public', 'public_blips', 'contact_phone', 'public_blips has no contact_phone column');
select hasnt_column('public', 'public_blips', 'tracking_token_hashes', 'public_blips has no token hashes');
select hasnt_column('public', 'public_blips', 'idempotency_key', 'public_blips has no idempotency key');

-- anon
set local role anon;
select throws_ok($$select * from blips$$, '42501', null, 'anon cannot select blips table');
select lives_ok($$select * from public_blips$$, 'anon can select public_blips');
select is((select count(*)::int from public_blips), 1, 'anon sees the blip through public_blips');
select lives_ok($$select * from resources$$, 'anon can select resources');
select throws_ok($$insert into resources (type, name) values ('clinic', 'x')$$, '42501', null, 'anon cannot write resources');
select is((select (value)::int from settings where key = 'alert_radius_m'), 3000, 'anon reads alert_radius_m setting');
select is((select (value)::int from settings where key = 'duplicate_radius_m'), 50, 'anon reads duplicate_radius_m setting');
select throws_ok($$update settings set value = '1' where key = 'alert_radius_m'$$, '42501', null, 'anon cannot write settings');

-- helper 1
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select throws_ok($$update helpers set status = 'verified' where id = '11111111-1111-1111-1111-111111111111'$$,
  '42501', 'only admins can change helper status', 'helper cannot update own status to verified');
select is((select count(*)::int from helpers where id = '22222222-2222-2222-2222-222222222222'), 0, 'helper cannot read another helper row');
select is((select count(*)::int from helpers), 1, 'helper reads only own row');
select lives_ok($$update helpers set name = 'Renamed' where id = '11111111-1111-1111-1111-111111111111'$$, 'helper can update own name');

select is((select count(*)::int from blips), 0, 'helper cannot select blips');
select is((select count(*)::int from blip_photos), 0, 'helper cannot select blip_photos');
select is((select count(*)::int from admin_alerts), 0, 'helper cannot select admin_alerts');
select throws_ok($$insert into settings (key, value) values ('x', '1')$$, '42501', null, 'helper cannot write settings');
select throws_ok($$insert into resources (type, name) values ('clinic', 'x')$$, '42501', null, 'helper cannot write resources');

-- admin
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated","app_metadata":{"role":"admin"}}', true);
select is((select count(*)::int from helpers), 2, 'admin reads all helpers');
select is((select count(*)::int from blips), 1, 'admin can read blips');

-- service_role (no app_metadata in its JWT)
reset role;
select set_config('request.jwt.claims', '', true);
set local role service_role;
select lives_ok($$update helpers set status = 'verified' where id = '11111111-1111-1111-1111-111111111111'$$, 'service_role can change helper status');
select is((select status from helpers where id = '11111111-1111-1111-1111-111111111111'), 'verified', 'service_role status change took effect');

select * from finish();
rollback;

