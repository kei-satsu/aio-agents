export const VIA_AGENT_STATUS = 'Via-Agent';
export const AT_AGENT_STATUS = 'At-Agent';

export function getLatestTransitDestination(transit: unknown): string | null {
  if (!Array.isArray(transit)) return null;

  let latestTimestamp = Number.NEGATIVE_INFINITY;
  let destination: string | null = null;
  for (const entry of transit) {
    if (!entry || typeof entry !== 'object') continue;

    const record = entry as Record<string, unknown>;
    const transitTo = typeof record.transit_to === 'string'
      ? record.transit_to.trim().toUpperCase()
      : '';
    const transitDate = typeof record.transit_date === 'string'
      ? Date.parse(record.transit_date)
      : Number.NaN;
    if (!transitTo || !Number.isFinite(transitDate) || transitDate < latestTimestamp) continue;

    latestTimestamp = transitDate;
    destination = transitTo;
  }

  return destination;
}
