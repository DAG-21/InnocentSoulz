begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- Start from empty tables inside this transaction (rolled back) so counts are exact.
delete from blips;
delete from rate_limits;

insert into auth.users (id, instance_id, aud, role, email) values
  ('ffffffff-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'h@example.com');
insert into helpers (id, type, name, phone) values
  ('ffffffff-0000-0000-0000-000000000001', 'volunteer', 'h', '+1');

insert into blips (id, location, animal_type, need, status, created_at) values
  ('abababab-0000-0000-0000-000000000047', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'open', now() - interval '47 hours'),
  ('abababab-0000-0000-0000-000000000049', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'open', now() - interval '49 hours'),
  ('abababab-0000-0000-0000-000000000050', 'SRID=4326;POINT(0 0)'::extensions.geography, 'cat', 'sick', 'responding', now() - interval '50 hours'),
  ('abababab-0000-0000-0000-000000000051', 'SRID=4326;POINT(0 0)'::extensions.geography, 'cow', 'sick', 'attended', now() - interval '60 hours');
insert into blip_responses (blip_id, helper_id) values
  ('abababab-0000-0000-0000-000000000050', 'ffffffff-0000-0000-0000-000000000001');

select is(public.flag_stale_blips(), 1, 'flag_stale_blips returns the number newly flagged');
select is((select flagged_stale from blips where id = 'abababab-0000-0000-0000-000000000047'), false, 'blip at 47h is not flagged');
select is((select flagged_stale from blips where id = 'abababab-0000-0000-0000-000000000049'), true, 'blip at 49h is flagged');
select is((select flagged_stale from blips where id = 'abababab-0000-0000-0000-000000000050'), false, 'responded blip is not flagged');
select is((select flagged_stale from blips where id = 'abababab-0000-0000-0000-000000000051'), false, 'attended blip is never flagged');
select is(public.flag_stale_blips(), 0, 'flag_stale_blips is idempotent (second call returns 0)');

-- ---- purge_rate_limits
insert into rate_limits (ip_hash, window_start, count) values
  ('old', now() - interval '3 days', 1),
  ('recent', now() - interval '1 day', 1),
  ('now', now(), 1);
select is(public.purge_rate_limits(), 1, 'purge_rate_limits returns the number deleted');
select is((select array_agg(ip_hash order by ip_hash) from rate_limits where ip_hash in ('old', 'recent', 'now')),
  array['now', 'recent'], 'purge_rate_limits deletes only old rows');

-- ---- grants
set local role anon;
select throws_ok($$select public.flag_stale_blips()$$, '42501', null, 'anon cannot run flag_stale_blips');
select throws_ok($$select public.purge_rate_limits()$$, '42501', null, 'anon cannot run purge_rate_limits');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"role":"admin"}}';
select throws_ok($$select public.flag_stale_blips()$$, '42501', null, 'authenticated (even admin) cannot run flag_stale_blips directly');
select throws_ok($$select public.purge_rate_limits()$$, '42501', null, 'authenticated cannot run purge_rate_limits');
reset role;

-- ---- admin_remove_blip / admin_resolve_alert
insert into blips (id, location, animal_type, need) values
  ('abababab-0000-0000-0000-0000000000a1', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured');
insert into blip_photos (blip_id, path, kind) values
  ('abababab-0000-0000-0000-0000000000a1', 'x/1.png', 'animal'),
  ('abababab-0000-0000-0000-0000000000a1', 'x/2.png', 'surroundings');
insert into blip_responses (blip_id, helper_id) values
  ('abababab-0000-0000-0000-0000000000a1', 'ffffffff-0000-0000-0000-000000000001');
insert into admin_alerts (id, blip_id, kind) values
  ('abababab-0000-0000-0000-0000000000b1', 'abababab-0000-0000-0000-0000000000a1', 'no_helper_in_range'),
  ('abababab-0000-0000-0000-0000000000b2', null, 'other');

set local role anon;
select throws_ok($$select admin_remove_blip('abababab-0000-0000-0000-0000000000a1')$$, '42501', null, 'admin_remove_blip refuses anon');
select throws_ok($$select admin_resolve_alert('abababab-0000-0000-0000-0000000000b2')$$, '42501', null, 'admin_resolve_alert refuses anon');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select admin_remove_blip('abababab-0000-0000-0000-0000000000a1')$$, '42501', 'admin only', 'admin_remove_blip refuses a non-admin');
select throws_ok($$select admin_resolve_alert('abababab-0000-0000-0000-0000000000b2')$$, '42501', 'admin only', 'admin_resolve_alert is admin-only');
reset role;
select is((select count(*)::int from blips where id = 'abababab-0000-0000-0000-0000000000a1'), 1, 'refused removal left the blip in place');

set local role authenticated;
set local request.jwt.claims to '{"sub":"ffffffff-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"role":"admin"}}';
select is((select array_agg(p order by p) from unnest(admin_remove_blip('abababab-0000-0000-0000-0000000000a1')) p),
  array['x/1.png', 'x/2.png'], 'admin_remove_blip returns the photo paths');
select lives_ok($$select admin_resolve_alert('abababab-0000-0000-0000-0000000000b2')$$, 'admin can resolve an alert');
reset role;
select is((select count(*)::int from blips b where b.id = 'abababab-0000-0000-0000-0000000000a1')
  + (select count(*)::int from blip_photos where blip_id = 'abababab-0000-0000-0000-0000000000a1')
  + (select count(*)::int from blip_responses where blip_id = 'abababab-0000-0000-0000-0000000000a1')
  + (select count(*)::int from admin_alerts where id = 'abababab-0000-0000-0000-0000000000b1'),
  0, 'admin_remove_blip deletes the blip and its dependents');
select is((select resolved from admin_alerts where id = 'abababab-0000-0000-0000-0000000000b2'), true, 'alert is marked resolved');

select * from finish();
rollback;
