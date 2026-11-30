begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

insert into auth.users (id, instance_id, aud, role, email) values
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'f1@example.com'),
  ('e1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'f2@example.com'),
  ('e1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'f3@example.com');
-- f1 near the blips, f2 far away (about 1100 km), f3 has no base location.
insert into helpers (id, type, name, phone, base_location, status) values
  ('e1000000-0000-0000-0000-000000000001', 'volunteer', 'f1', '+1', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'verified'),
  ('e1000000-0000-0000-0000-000000000002', 'volunteer', 'f2', '+2', 'SRID=4326;POINT(77.2 28.6)'::extensions.geography, 'verified'),
  ('e1000000-0000-0000-0000-000000000003', 'volunteer', 'f3', '+3', null, 'verified');

insert into blips (id, location, animal_type, need, status, contact_phone, reporter_name, still_there, can_stay, attended_at) values
  ('d2000000-0000-0000-0000-000000000001', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'dog', 'injured', 'responding', '+555', 'Asha', true, false, null),
  ('d2000000-0000-0000-0000-000000000002', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'dog', 'injured', 'attended', '+556', 'Bo', null, null, now() - interval '25 hours'),
  ('d2000000-0000-0000-0000-000000000003', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, 'dog', 'injured', 'attended', '+557', 'Cy', null, null, now() - interval '1 hour');
insert into blip_responses (blip_id, helper_id)
select b.id, h.id
from (values ('d2000000-0000-0000-0000-000000000001'::uuid), ('d2000000-0000-0000-0000-000000000002'), ('d2000000-0000-0000-0000-000000000003')) b(id),
     (values ('e1000000-0000-0000-0000-000000000001'::uuid), ('e1000000-0000-0000-0000-000000000002'), ('e1000000-0000-0000-0000-000000000003')) h(id);

-- ---- blip_contact gate
set local role authenticated;
set local request.jwt.claims to '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq($$select contact_phone, reporter_name from blip_contact('d2000000-0000-0000-0000-000000000001')$$,
  $$values ('+555'::text, 'Asha'::text)$$, 'in-range claimed helper gets the contact row');
select results_eq($$select still_there, can_stay from blip_contact('d2000000-0000-0000-0000-000000000001')$$,
  $$values (true, false)$$, 'blip_contact returns still_there and can_stay');
select is((select count(*)::int from blip_contact('d2000000-0000-0000-0000-000000000002')), 0, 'attended 25 h ago: no rows');
select is((select count(*)::int from blip_contact('d2000000-0000-0000-0000-000000000003')), 1, 'attended 1 h ago: still a row');
select is((select count(*)::int from blip_contact('d2000000-0000-0000-0000-000000000001') where still_there is null), 0, 'set value is not null');
set local request.jwt.claims to '{"sub":"e1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from blip_contact('d2000000-0000-0000-0000-000000000001')), 0, 'out-of-range claimed helper gets zero rows');
select is((select count(*)::int from blip_contact('d2000000-0000-0000-0000-000000000003')), 0, 'out-of-range helper gets zero rows for a recent attended blip too');
set local request.jwt.claims to '{"sub":"e1000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from blip_contact('d2000000-0000-0000-0000-000000000001')), 0, 'helper without a base location gets zero rows');
reset role;
set local role anon;
select throws_ok($$select * from blip_contact('d2000000-0000-0000-0000-000000000001')$$, '42501', null, 'anon cannot call blip_contact');
reset role;

-- ---- admin_list_blips returns still_there and can_stay
set local role authenticated;
set local request.jwt.claims to '{"sub":"e1000000-0000-0000-0000-000000000003","role":"authenticated","app_metadata":{"role":"admin"}}';
select results_eq($$select still_there, can_stay from admin_list_blips('all') where id = 'd2000000-0000-0000-0000-000000000001'$$,
  $$values (true, false)$$, 'admin_list_blips returns still_there and can_stay');
select is((select still_there from admin_list_blips('all') where id = 'd2000000-0000-0000-0000-000000000002'), null, 'null still_there stays null');
reset role;

-- ---- public_live_helpers.updated_at is rounded to the minute, TTL uses the real value
insert into helper_live_locations (helper_id, location, updated_at) values
  ('e1000000-0000-0000-0000-000000000001', 'SRID=4326;POINT(72.8 19.0)'::extensions.geography, date_trunc('minute', now()) - interval '2 minutes' + interval '37 seconds'),
  ('e1000000-0000-0000-0000-000000000002', 'SRID=4326;POINT(77.2 28.6)'::extensions.geography, now() - interval '16 minutes');
set local role anon;
select is((select count(*)::int from public_live_helpers), 1, 'only the fresh row is visible');
select is((select updated_at from public_live_helpers), date_trunc('minute', now()) - interval '2 minutes', 'updated_at is truncated to the minute');
select columns_are('public', 'public_live_helpers', array['type', 'lat', 'lng', 'updated_at'], 'view columns unchanged');
reset role;

-- ---- purge_live_locations
select is(public.purge_live_locations(), 1, 'purge_live_locations deletes the 16 minute old row');
select is((select count(*)::int from helper_live_locations), 1, 'the fresh row is kept');
select is(public.purge_live_locations(), 0, 'purge_live_locations is idempotent');
select ok(not has_function_privilege('authenticated', 'public.purge_live_locations()', 'execute'), 'authenticated cannot run purge_live_locations');
select ok(has_function_privilege('service_role', 'public.purge_live_locations()', 'execute'), 'service_role can run purge_live_locations');

-- ---- lost excluded from stale flagging and analytics
delete from blip_responses;
delete from blips;
insert into blips (id, location, animal_type, need, status, created_at) values
  ('d2000000-0000-0000-0000-0000000000a1', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'lost', 'open', now() - interval '60 hours'),
  ('d2000000-0000-0000-0000-0000000000a2', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'open', now() - interval '60 hours'),
  ('d2000000-0000-0000-0000-0000000000a3', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'lost', 'attended', now() - interval '3 hours'),
  ('d2000000-0000-0000-0000-0000000000a4', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'attended', now() - interval '3 hours');
select is(public.flag_stale_blips(), 1, 'only the non-lost old blip is flagged stale');
select is((select flagged_stale from blips where id = 'd2000000-0000-0000-0000-0000000000a1'), false, 'lost blip is not flagged stale after 60 h');
insert into blip_responses (blip_id, helper_id, created_at) values
  ('d2000000-0000-0000-0000-0000000000a3', 'e1000000-0000-0000-0000-000000000001', now() - interval '2 hours');
set local role authenticated;
set local request.jwt.claims to '{"sub":"e1000000-0000-0000-0000-000000000003","role":"authenticated","app_metadata":{"role":"admin"}}';
select results_eq($$select total, attended from analytics_attended_rate(30)$$, $$values (2, 1)$$, 'attended rate counts only non-lost blips');
select results_eq($$select blips, responded from analytics_response_time(30)$$, $$values (2, 0)$$, 'response time counts only non-lost blips (lost response ignored)');
reset role;

select * from finish();
rollback;
