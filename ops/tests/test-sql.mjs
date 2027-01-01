import {readFileSync as file} from 'node:fs'
const migration=(file('ops/sql/direct-chat.sql','utf8')+'\n'+file('ops/sql/seller.sql','utf8')+'\n'+file('ops/sql/studio.sql','utf8'))
.replace(/^alter publication.*$|^select cron.schedule.*$|^grant select \(id,.*$/gm,'')
.replace(/insert into storage.buckets[^;]+;/g,'')
.replaceAll('public.', 'fixture.').replaceAll("'public'::regnamespace","'fixture'::regnamespace")
.replaceAll('net.', 'test_net.').replaceAll('storage.objects','fixture.objects').replaceAll('auth.uid()', "current_setting('rltest.actor',true)")
.replaceAll('auth.email()', "'test@example.invalid'::text").replace(/\brl\b/g,'rltest').replaceAll('rltest-images','rl-images').replaceAll('rltest-banners','rl-banners')
const test=file('ops/tests/flow.sql','utf8').replace('-- MIGRATION',()=>migration)
console.log('begin; set local plpgsql.check_asserts=on;\n'+test+'\nrollback;')
