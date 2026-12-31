-- For psql from the repository root, with a direct or session pooler connection.
\set ON_ERROR_STOP on
select :'USER'='postgres.ltcibadxwkupwjikqzik' or :'HOST'='db.ltcibadxwkupwjikqzik.supabase.co' as correct_project \gset
\if :correct_project
\else
 select 1/0;
\endif
