-- Planification des notifications : appelle la fonction fam-push toutes les 5 minutes.
-- À exécuter APRÈS avoir déployé la fonction (étape 7 du guide).
-- Remplace les deux valeurs entre < > avant de cliquer sur Run :
--   <REF_DU_PROJET>  : la partie avant .supabase.co dans l'adresse de ton projet
--   <SECRET_CRON>    : le même texte que le secret CRON_SECRET donné à la fonction

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Remplace une éventuelle planification précédente
select cron.unschedule(jobid) from cron.job where jobname = 'fam-push-5min';

select cron.schedule(
  'fam-push-5min',
  '*/5 * * * *',
  $$
  select net.http_post(
    url     := 'https://<REF_DU_PROJET>.supabase.co/functions/v1/fam-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', '<SECRET_CRON>'),
    body    := '{}'::jsonb
  );
  $$
);
