begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

insert into auth.users (id, instance_id, aud, role, email) values
  ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'h1@example.com'),
  ('cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'h2@example.com'),
  ('cccccccc-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nothelper@example.com');
insert into helpers (id, type, name, phone) values
  ('cccccccc-0000-0000-0000-000000000001', 'volunteer', 'h1', '+1'),
  ('cccccccc-0000-0000-0000-000000000002', 'clinic', 'h2', '+2');
insert into blips (id, location, animal_type, need, status) values
  ('dddddddd-0000-0000-0000-000000000001', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'open'),
  ('dddddddd-0000-0000-0000-000000000002', 'SRID=4326;POINT(0 0)'::extensions.geography, 'cat', 'sick', 'open'),
  ('dddddddd-0000-0000-0000-000000000003', 'SRID=4326;POINT(0 0)'::extensions.geography, 'cow', 'trapped', 'attended'),
  ('dddddddd-0000-0000-0000-000000000004', 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'sick', 'open');

-- ---- anon
set local role anon;
select throws_ok($$select claim_blip('dddddddd-0000-0000-0000-000000000001')$$, '42501', null, 'anon cannot call claim_blip');
select throws_ok($$select mark_attended('dddddddd-0000-0000-0000-000000000001')$$, '42501', null, 'anon cannot call mark_attended');

-- ---- signed-in non-helper
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"cccccccc-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select claim_blip('dddddddd-0000-0000-0000-000000000001')$$, '42501', 'only helpers can do this', 'non-helper cannot claim');
select throws_ok($$select mark_attended('dddddddd-0000-0000-0000-000000000001')$$, '42501', 'only helpers can do this', 'non-helper cannot mark_attended');

-- ---- helper 1 claims
set local request.jwt.claims to '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select claim_blip('dddddddd-0000-0000-0000-000000000001')$$, 'a signed-in helper can claim');
select lives_ok($$select claim_blip('dddddddd-0000-0000-0000-000000000001')$$, 'claiming twice does not error');
reset role;
select is((select status from blips where id = 'dddddddd-0000-0000-0000-000000000001'), 'responding', 'claim moves open to responding');
select is((select count(*)::int from blip_responses where blip_id = 'dddddddd-0000-0000-0000-000000000001'), 1, 'claiming twice leaves one response row');

-- second helper claim adds a second row, status stays responding
set local role authenticated;
set local request.jwt.claims to '{"sub":"cccccccc-0000-0000-0000-000000000002","role":"authenticated"}';
select claim_blip('dddddddd-0000-0000-0000-000000000001');
reset role;
select is((select count(*)::int from blip_responses where blip_id = 'dddddddd-0000-0000-0000-000000000001'), 2, 'each helper gets their own response row');

-- claiming an attended blip is a no-op
set local role authenticated;
set local request.jwt.claims to '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select claim_blip('dddddddd-0000-0000-0000-000000000003')$$, 'claiming an attended blip does not error');
reset role;
select is((select status from blips where id = 'dddddddd-0000-0000-0000-000000000003'), 'attended', 'claiming an attended blip leaves it attended');

-- unknown blip
set local role authenticated;
set local request.jwt.claims to '{"sub":"cccccccc-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select claim_blip('99999999-0000-0000-0000-000000000000')$$, 'P0002', 'blip not found', 'unknown blip id raises for claim');
select throws_ok($$select mark_attended('99999999-0000-0000-0000-000000000000')$$, 'P0002', 'blip not found', 'unknown blip id raises for mark_attended');

-- mark_attended on an open (unclaimed) blip, then a second helper tries
select lives_ok($$select mark_attended('dddddddd-0000-0000-0000-000000000002', 'first note')$$, 'mark_attended on an open (unclaimed) blip works');
create temp table first_attend on commit drop as
  select attended_by, attended_at, attended_note, status from public.blips where false;
reset role;
insert into first_attend select attended_by, attended_at, attended_note, status from blips where id = 'dddddddd-0000-0000-0000-000000000002';
select is((select status || ':' || attended_by::text || ':' || attended_note from first_attend),
  'attended:cccccccc-0000-0000-0000-000000000001:first note', 'first call sets attended, attended_by and note');
set local role authenticated;
set local request.jwt.claims to '{"sub":"cccccccc-0000-0000-0000-000000000002","role":"authenticated"}';
select mark_attended('dddddddd-0000-0000-0000-000000000002', 'second note');
reset role;
select is((select row(attended_by, attended_at, attended_note) from blips where id = 'dddddddd-0000-0000-0000-000000000002'),
  (select row(attended_by, attended_at, attended_note) from first_attend),
  'second mark_attended keeps the first attended_by, attended_at and note');

-- deleting an attending helper
delete from auth.users where id = 'cccccccc-0000-0000-0000-000000000001';
select is((select attended_by from blips where id = 'dddddddd-0000-0000-0000-000000000002'), null,
  'deleting an attending helper does not fail and sets attended_by null');

-- identity check lives in one function
select ok(
  (select bool_and(prosrc like '%current_helper_id()%' and prosrc not ilike '%from helpers%' and prosrc not ilike '%public.helpers%')
     from pg_proc where proname in ('claim_blip', 'mark_attended') and pronamespace = 'public'::regnamespace),
  'identity check is centralized in current_helper_id()');
select ok(
  (select count(*) = 1 from pg_proc where proname = 'current_helper_id' and pronamespace = 'public'::regnamespace),
  'current_helper_id exists exactly once');

select * from finish();
rollback;
