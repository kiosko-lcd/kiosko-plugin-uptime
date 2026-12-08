/**
 * For the tests: a Statuspage's recorded history (`incidents.json`) replayed
 * as `incidents/unresolved.json` would have answered at a moment of it.
 */
interface SpUpdate {
  status: string;
  created_at: string;
  display_at?: string;
}
interface SpIncident {
  name: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
  incident_updates: SpUpdate[];
}
/** A page's incidents as `incidents/unresolved.json` would have given them at `at`: open then, with the updates made by then. */
export function asOf(body: unknown, at: number): { incidents: SpIncident[] } {
  const list = (body as { incidents: SpIncident[] }).incidents;
  const open = list.filter((i) => Date.parse(i.created_at) <= at && (!i.resolved_at || Date.parse(i.resolved_at) > at));
  return {
    incidents: open.map((i) => {
      const updates = i.incident_updates.filter((u) => Date.parse(u.display_at ?? u.created_at) <= at);
      return { ...i, status: updates[0]?.status ?? 'investigating', resolved_at: null, incident_updates: updates };
    }),
  };
}
