begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users (id, instance_id, aud, role, email) values
  ('eeeeeeee-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'i1@example.com'),
  ('eeeeeeee-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'i2@example.com'),
  ('eeeeeeee-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'i3-nothelper@example.com'),
  ('eeeeeeee-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'i4-nobase@example.com');
insert into helpers (id, type, name, phone, base_location) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'volunteer', 'i1', '+1', 'SRID=4326;POINT(0 0)'::extensions.geography),
  ('eeeeeeee-0000-0000-0000-000000000002', 'clinic', 'i2', '+2', 'SRID=4326;POINT(10 10)'::extensions.geography),
  ('eeeeeeee-0000-0000-0000-000000000004', 'ngo', 'i4', '+4', null);
-- 0.01 deg of latitude is about 1.1 km. Blip 2 is about 5.5 km away: outside 3 km, inside 8 km.
insert into blips (id, location, animal_type, need, status, contact_phone, created_at) values
  ('ffffffff-0000-0000-0000-000000000001', 'SRID=4326;POINT(0 0.01)'::extensions.geography, 'dog', 'injured', 'open', '+999', now() - interval '2 hours'),
  ('ffffffff-0000-0000-0000-000000000002', 'SRID=4326;POINT(0 0.05)'::extensions.geography, 'cat', 'sick', 'open', null, now() - interval '1 hour'),
  ('ffffffff-0000-0000-0000-000000000003', 'SRID=4326;POINT(0 0.005)'::extensions.geography, 'cow', 'trapped', 'attended', null, now()),
  ('ffffffff-0000-0000-0000-000000000004', 'SRID=4326;POINT(0 0.002)'::extensions.geography, 'dog', 'sick', 'responding', null, now() - interval '10 minutes');
insert into blip_photos (blip_id, path, kind) values ('ffffffff-0000-0000-0000-000000000001', 'x/a b.jpg', 'animal');
update settings set value = '3000'::jsonb where key = 'alert_radius_m';

-- ---- anon
set local role anon;
select throws_ok($$select register_push_token('ExponentPushToken[a]')$$, '42501', null, 'anon cannot register a token');
select throws_ok($$select * from blips_in_my_area()$$, '42501', null, 'anon cannot call blips_in_my_area');

-- ---- signed-in non-helper
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"eeeeeeee-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select register_push_token('ExponentPushToken[a]')$$, '42501', 'only helpers can do this', 'non-helper cannot register a token');
select throws_ok($$select * from blips_in_my_area()$$, '42501', 'only helpers can do this', 'non-helper cannot call blips_in_my_area');

-- ---- helper 1: tokens
set local request.jwt.claims to '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select register_push_token('ExponentPushToken[a]')$$, 'helper registers a token');
select lives_ok($$select register_push_token('ExponentPushToken[a]')$$, 'registering twice does not error');
select throws_ok($$select register_push_token('  ')$$, '22023', 'token required', 'blank token rejected');
reset role;
select is((select count(*)::int from push_tokens where token = 'ExponentPushToken[a]'), 1, 'one row after two registrations');

-- helper 2 takes over the same device
set local role authenticated;
set local request.jwt.claims to '{"sub":"eeeeeeee-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select register_push_token('ExponentPushToken[a]')$$, 'a second helper can re-register the same device token');
reset role;
select is((select helper_id from push_tokens where token = 'ExponentPushToken[a]'), 'eeeeeeee-0000-0000-0000-000000000002'::uuid, 'the token moved to the caller, still a single row');

-- ---- inbox
set local role authenticated;
set local request.jwt.claims to '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select array_agg(id order by created_at desc) from blips_in_my_area()),
  array['ffffffff-0000-0000-0000-000000000004', 'ffffffff-0000-0000-0000-000000000001']::uuid[],
  'inside the radius, open/responding only, newest first');
select ok((select distance_m from blips_in_my_area() where id = 'ffffffff-0000-0000-0000-000000000001') between 1000 and 1200, 'distance_m is metres from the base');
select is((select photo_paths from blips_in_my_area() where id = 'ffffffff-0000-0000-0000-000000000001'), array['x/a b.jpg'], 'photo paths included');
select ok(not exists (select 1 from information_schema.routines r join information_schema.parameters p on p.specific_name = r.specific_name
  where r.routine_name = 'blips_in_my_area' and p.parameter_name in ('contact_phone', 'tracking_token_hashes', 'idempotency_key')),
  'blips_in_my_area returns no contact or token columns');

reset role;
update settings set value = '8000'::jsonb where key = 'alert_radius_m';
set local role authenticated;
set local request.jwt.claims to '{"sub":"eeeeeeee-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*)::int from blips_in_my_area()), 3, 'raising settings.alert_radius_m widens the result');

set local request.jwt.claims to '{"sub":"eeeeeeee-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from blips_in_my_area()), 0, 'a helper without a base location sees nothing');

select * from finish();
rollback;
