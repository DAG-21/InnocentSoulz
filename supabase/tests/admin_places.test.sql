begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

delete from resources;

insert into resources (id, type, name, phone, address, location, source) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'clinic', 'Old Clinic', null, 'Parel, Mumbai (map pin is approximate)',
   'SRID=4326;POINT(72.8400 19.0000)'::extensions.geography, 'seed');

-- ---- only admins
set local role anon;
select throws_ok($$select admin_save_resource(null, 'clinic', 'X', null, null, 1, 1)$$, '42501', null, 'anon cannot save a place');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok($$select admin_save_resource(null, 'clinic', 'X', null, null, 1, 1)$$, '42501', 'admin only', 'a non-admin cannot save a place');
select throws_ok($$select admin_import_resources('[{"type":"hospital","name":"X","lat":1,"lng":1}]'::jsonb)$$, '42501', 'admin only', 'a non-admin cannot import');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-0000000000a1","role":"authenticated","app_metadata":{"role":"admin"}}';

-- ---- create
select lives_ok($$select admin_save_resource(null, 'adoption', '  Paws Home  ', ' 022 1234 ', 'Bandra West', 19.06, 72.83)$$, 'admin can add an adoption centre');
select is((select name from resources where type = 'adoption'), 'Paws Home', 'name is trimmed');
select is((select phone from resources where type = 'adoption'), '022 1234', 'phone is trimmed');
select is((select source from resources where type = 'adoption'), 'admin', 'new places are tagged as admin-created');
select lives_ok($$select admin_save_resource(null, 'hospital', 'City Animal Hospital', '', '', 19.0, 72.8)$$, 'admin can add a hospital with empty phone and address');
select is((select phone from resources where name = 'City Animal Hospital'), null, 'an empty phone is stored as null');

-- ---- validation
select throws_ok($$select admin_save_resource(null, 'pet shop', 'X', null, null, 1, 1)$$, '22023', 'invalid resource', 'unknown kind is rejected');
select throws_ok($$select admin_save_resource(null, 'clinic', '   ', null, null, 1, 1)$$, '22023', 'invalid resource', 'blank name is rejected');
select throws_ok($$select admin_save_resource(null, 'clinic', 'X', null, null, 91, 1)$$, '22023', 'invalid resource', 'out-of-range latitude is rejected');

-- ---- update: editing without moving keeps the approximate note, moving the pin drops it
select lives_ok($$select admin_save_resource('aaaaaaaa-0000-0000-0000-000000000001', 'hospital', 'Old Clinic Renamed', null,
  'Parel, Mumbai (map pin is approximate)', 19.0, 72.84)$$, 'admin can edit a place without moving it');
select is((select address from resources where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  'Parel, Mumbai (map pin is approximate)', 'the approximate note stays while the pin has not moved');
select lives_ok($$select admin_save_resource('aaaaaaaa-0000-0000-0000-000000000001', 'hospital', 'Old Clinic Renamed', null,
  'Parel, Mumbai (map pin is approximate)', 19.0123, 72.8456)$$, 'admin can move a pin');
select is((select address from resources where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  'Parel, Mumbai', 'moving the pin drops the approximate note');
select throws_ok($$select admin_save_resource('aaaaaaaa-0000-0000-0000-0000000000ff', 'clinic', 'Ghost', null, null, 1, 1)$$,
  'P0002', 'resource not found', 'updating a missing place reports not found');

select * from finish();
rollback;
