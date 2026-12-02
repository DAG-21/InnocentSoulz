-- One lost_animal_report alert per blip, so raising it is idempotent.
create unique index admin_alerts_lost_report_once
  on public.admin_alerts (blip_id) where kind = 'lost_animal_report';
