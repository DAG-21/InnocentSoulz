begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, instance_id, aud, role, email) values
  ('99999999-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'u1@example.com'),
  ('99999999-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'u2@example.com');
insert into helpers (id, type, name, phone) values
  ('99999999-0000-0000-0000-000000000001', 'volunteer', 'u1', '+1'),
  ('99999999-0000-0000-0000-000000000002', 'clinic', 'u2', '+2');
insert into push_tokens (helper_id, token) values
  ('99999999-0000-0000-0000-000000000001', 'ExponentPushToken[one]'),
  ('99999999-0000-0000-0000-000000000002', 'ExponentPushToken[two]');

set local role anon;
select throws_ok($$select unregister_push_token('ExponentPushToken[one]')$$, '42501', null, 'anon cannot unregister');

reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"99999999-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select unregister_push_token('ExponentPushToken[two]')$$, 'unregistering another helper token does not error');
reset role;
select is((select count(*)::int from push_tokens where token = 'ExponentPushToken[two]'), 1, 'another helper token is not deleted');

set local role authenticated;
set local request.jwt.claims to '{"sub":"99999999-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select unregister_push_token('ExponentPushToken[one]')$$, 'a helper can unregister their own token');
select lives_ok($$select unregister_push_token('ExponentPushToken[one]')$$, 'unregistering twice is fine');
reset role;
select is((select count(*)::int from push_tokens where token = 'ExponentPushToken[one]'), 0, 'own token deleted');

-- format validation
set local role authenticated;
set local request.jwt.claims to '{"sub":"99999999-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select register_push_token('ExponentPushToken[abc-DEF_123]')$$, 'ExponentPushToken[...] accepted');
select lives_ok($$select register_push_token('ExpoPushToken[abc]')$$, 'ExpoPushToken[...] accepted');
select throws_ok($$select register_push_token('not-a-token')$$, '22023', 'invalid push token', 'wrong shape rejected');
select throws_ok($$select register_push_token('ExponentPushToken[]')$$, '22023', 'invalid push token', 'empty body rejected');
select throws_ok($$select register_push_token('ExponentPushToken[' || repeat('a', 300) || ']')$$, '22023', 'invalid push token', 'overlong token rejected');

reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"99999999-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select register_push_token('  ')$$, '22023', 'token required', 'blank still rejected');

select * from finish();
rollback;
