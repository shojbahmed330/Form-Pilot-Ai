import { SupabaseRestClient, type SupabaseServerConfig } from "../documents/supabase-rest.js";
import {
  parseAuditArchiveRpcResult,
  type AuditArchiveRecord,
  type AuditArchiveRepository,
} from "./service.js";

type ArchiveRow = {
  id: string;
  organization_id: string;
  period_start: string;
  period_end: string;
  event_count: number;
  events_sha256: string;
  created_at: string;
};

function query(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function mapRow(row: ArchiveRow): AuditArchiveRecord {
  return {
    archiveId: row.id,
    organizationId: row.organization_id,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    eventCount: row.event_count,
    eventsSha256: row.events_sha256,
    createdAt: row.created_at,
  };
}

export class SupabaseAuditArchiveRepository implements AuditArchiveRepository {
  private readonly client: SupabaseRestClient;

  constructor(config: SupabaseServerConfig) {
    this.client = new SupabaseRestClient(config);
  }

  async archiveRange(input: {
    organizationId: string;
    before: string;
    limit: number;
  }): Promise<AuditArchiveRecord> {
    const result = await this.client.json<unknown>(
      "/rest/v1/rpc/organization_audit_archive_range",
      {
        method: "POST",
        body: JSON.stringify({
          p_organization_id: input.organizationId,
          p_before: input.before,
          p_limit: input.limit,
        }),
      },
    );
    return parseAuditArchiveRpcResult(result);
  }

  async listArchives(organizationId: string): Promise<AuditArchiveRecord[]> {
    const rows = await this.client.json<ArchiveRow[]>(
      `/rest/v1/organization_audit_archives?${query({
        select: "id,organization_id,period_start,period_end,event_count,events_sha256,created_at",
        organization_id: `eq.${organizationId}`,
        order: "created_at.desc",
      })}`,
    );
    return Array.isArray(rows) ? rows.map(mapRow) : [];
  }
}
