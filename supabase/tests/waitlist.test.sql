begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

delete from waitlist;

set local role anon;
select lives_ok($$select join_waitlist('  Person@Example.COM ')$$, 'anon can join the waitlist');
select throws_ok($$select * from waitlist$$, '42501', null, 'anon cannot read the list');
select throws_ok($$insert into waitlist (email) values ('direct@example.com')$$, '42501', null, 'anon cannot write the table directly');
reset role;

select is((select email from waitlist), 'person@example.com', 'the address is trimmed and lower-cased');

set local role anon;
select lives_ok($$select join_waitlist('PERSON@example.com')$$, 'joining twice is not an error');
select lives_ok($$select join_waitlist('bot@example.com', 'http://spam.example')$$, 'a filled honeypot looks like success');
select throws_ok($$select join_waitlist('not an email')$$, '22023', 'invalid email', 'a malformed address is rejected');
select throws_ok($$select join_waitlist('a@b')$$, '22023', 'invalid email', 'an address without a domain suffix is rejected');
reset role;

select is((select count(*)::int from waitlist), 1, 'duplicates and bots add nothing');

insert into waitlist (email) select 'flood' || g || '@example.com' from generate_series(1, 300) g;
set local role anon;
select throws_ok($$select join_waitlist('late@example.com')$$, '53400', 'busy', 'signups pause during a flood');
reset role;

select * from finish();
rollback;
