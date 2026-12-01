CREATE TABLE public.rider_location_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rider_id text NOT NULL,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m double precision CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  captured_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rider_location_logs_rider_captured_unique UNIQUE (rider_id, captured_at)
);

CREATE INDEX rider_location_logs_rider_captured_idx
  ON public.rider_location_logs (rider_id, captured_at DESC);

ALTER TABLE public.rider_location_logs ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON public.rider_location_logs TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.rider_location_logs_id_seq TO authenticated;

CREATE POLICY rider_location_logs_select_own
  ON public.rider_location_logs
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles AS profile
      WHERE lower(profile.email) = lower((SELECT auth.jwt() ->> 'email'))
        AND profile.rider_id::text = rider_location_logs.rider_id
    )
  );

CREATE POLICY rider_location_logs_insert_own
  ON public.rider_location_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.profiles AS profile
      WHERE lower(profile.email) = lower((SELECT auth.jwt() ->> 'email'))
        AND profile.rider_id::text = rider_location_logs.rider_id
    )
  );

CREATE EXTENSION IF NOT EXISTS pg_cron;

DELETE FROM public.rider_location_logs
WHERE captured_at < now() - interval '7 days';

DO $$
DECLARE
  existing_job record;
BEGIN
  FOR existing_job IN
    SELECT jobid
    FROM cron.job
    WHERE jobname = 'delete-expired-rider-location-logs'
  LOOP
    PERFORM cron.unschedule(existing_job.jobid);
  END LOOP;

  PERFORM cron.schedule(
    'delete-expired-rider-location-logs',
    '*/15 * * * *',
    $job$DELETE FROM public.rider_location_logs WHERE captured_at < now() - interval '7 days';$job$
  );
END;
$$;
