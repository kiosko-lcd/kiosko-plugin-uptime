/**
 * Samples for the gallery, the editor and the README: two real incidents of
 * the providers' own pages (GitHub's of 7 December 2026, as it stood 13
 * minutes in, and Cloudflare's open one of that week), moved to `now`; Claude
 * and npm fine.
 */
import type { ProvidersData } from './providers.ts';

const MIN = 60_000;

export function demoProviders(now: number): ProvidersData {
  return {
    readAt: now,
    demo: true,
    providers: [
      {
        id: 'github',
        name: 'GitHub',
        indicator: 'major',
        description: 'Partial System Outage',
        readAt: now,
        incidents: [
          {
            id: 'demo-github',
            title: 'Disruption with GitHub Actions',
            impact: 'critical',
            status: 'investigating',
            since: now - 13 * MIN,
            updatedAt: now - 9 * MIN,
            update: 'Pages is experiencing degraded performance. We are continuing to investigate.',
            components: ['Actions', 'Pages'],
          },
        ],
      },
      {
        id: 'cloudflare',
        name: 'Cloudflare',
        indicator: 'minor',
        description: 'Partially Degraded Service',
        readAt: now,
        incidents: [
          {
            id: 'demo-cloudflare',
            title: 'Changes to Cloudflare Workers are not producing Event Subscription events',
            impact: 'minor',
            status: 'identified',
            since: now - 2 * 86_400_000 - 95 * MIN,
            updatedAt: now - 26 * 60 * MIN,
            update: 'The issue has been identified and a fix is being implemented.',
            components: ['Workers', 'Queues'],
          },
        ],
      },
      { id: 'claude', name: 'Claude', indicator: 'none', description: 'All Systems Operational', readAt: now, incidents: [] },
      { id: 'npm', name: 'npm', indicator: 'none', description: 'All Systems Operational', readAt: now, incidents: [] },
    ],
  };
}
