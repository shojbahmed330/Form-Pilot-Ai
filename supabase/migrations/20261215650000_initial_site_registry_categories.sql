-- Owner decisions 2026-12-27: initial launch categories are universities,
-- bank job circulars, BDJobs (private job portal), and passport services.
-- Global Website Registry management remains platform-Super-Admin-only
-- (the builder), not available to business Owners/Admins or staff.

insert into public.website_registry_categories (key, name, description, sort_order)
values
  (
    'bank_jobs',
    'Bank Job Circulars',
    'Verified bank recruitment circular and job application portals.',
    25
  ),
  (
    'passport_services',
    'Passport and E-Passport Services',
    'Official passport and e-passport application and appointment portals.',
    15
  )
on conflict (key) do nothing;
