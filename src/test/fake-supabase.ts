/**
 * Tiny in-memory stand-in for the Supabase query builder, enough to exercise the
 * outbox end to end in tests. Supports the filters the messaging code uses.
 */
type Row = Record<string, any>;
type Filter = (r: Row) => boolean;

export function fakeSupabase(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = Object.fromEntries(
    Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]),
  );
  // Real candidates always have org_id; older fixture shorthand omitted this required field.
  for (const candidate of tables["candidates"] ?? []) {
    if (candidate["org_id"] !== undefined) continue;
    const orgs = [...new Set((tables["applications"] ?? []).filter(a => a["candidate_id"] === candidate["id"]).map(a => a["org_id"]))];
    if (orgs.length === 1) candidate["org_id"] = orgs[0];
  }
  let n = 0;
  const id = () => `id-${++n}`;

  function from(table: string) {
    tables[table] ??= [];
    const rows = () => tables[table]!;
    const filters: Filter[] = [];
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: Row | Row[] | null = null;
    let conflict: string[] = [];
    let order: { col: string; asc: boolean } | null = null;
    let limit = Infinity;
    let returning = false;

    const run = () => {
      if (op === "insert") {
        const list = (Array.isArray(payload) ? payload : [payload!]).map((r) => ({
          id: id(),
          created_at: new Date().toISOString(),
          ...r,
        }));
        rows().push(...list);
        return list;
      }
      if (op === "upsert") {
        const r = payload as Row;
        const hit = rows().find((x) => conflict.every((c) => x[c] === r[c]));
        if (hit) Object.assign(hit, r);
        else rows().push({ id: id(), ...r });
        return [hit ?? r];
      }
      let matched = rows().filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        matched.forEach((r) => Object.assign(r, payload));
        return matched;
      }
      if (op === "delete") {
        tables[table] = rows().filter((r) => !matched.includes(r));
        return matched;
      }
      if (order) {
        const { col, asc } = order;
        matched = [...matched].sort((a, b) => (a[col] > b[col] ? 1 : -1) * (asc ? 1 : -1));
      }
      return matched.slice(0, limit);
    };
    const result = (single: "one" | "maybe" | null) => {
      const data = run();
      if (op !== "select" && !returning && !single) return { data: null, error: null };
      if (single === "one")
        return data[0]
          ? { data: data[0], error: null }
          : { data: null, error: { message: "not found" } };
      if (single === "maybe") return { data: data[0] ?? null, error: null };
      return { data, error: null };
    };
    const q: any = {
      select: () => ((returning = op !== "select"), q),
      insert: (p: any) => ((op = "insert"), (payload = p), q),
      update: (p: any) => ((op = "update"), (payload = p), q),
      upsert: (p: any, o?: { onConflict?: string }) => (
        (op = "upsert"),
        (payload = p),
        (conflict = (o?.onConflict ?? "id").split(",")),
        q
      ),
      delete: () => ((op = "delete"), q),
      eq: (c: string, v: any) => (filters.push((r) => r[c] === v), q),
      in: (c: string, v: any[]) => (filters.push((r) => v.includes(r[c])), q),
      lte: (c: string, v: any) => (filters.push((r) => r[c] != null && r[c] <= v), q),
      gte: (c: string, v: any) => (filters.push((r) => r[c] != null && r[c] >= v), q),
      range: (a: number, b: number) => ((limit = b - a + 1), q),
      is: (c: string, v: any) => (filters.push((r) => (r[c] ?? null) === v), q),
      not: (c: string, _op: string, v: any) => (filters.push((r) => r[c] !== v && r[c] != null), q),
      or: (expression: string) => {
        filters.push((row) => expression.split(",").some((clause) => {
          const [column = "", op, expected] = clause.split(".");
          const parts = column.split(/->>?/);
          let value: unknown = row;
          for (const part of parts) value = value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined;
          if (op === "is" && expected === "null") return value == null;
          if (op === "eq") return value === expected;
          if (op === "lt") return value != null && Number(value) < Number(expected);
          throw new Error(`Unsupported fake filter ${clause}`);
        }));
        return q;
      },
      order: (col: string, o?: { ascending?: boolean }) => (
        (order = { col, asc: o?.ascending !== false }),
        q
      ),
      limit: (k: number) => ((limit = k), q),
      single: () => Promise.resolve(result("one")),
      maybeSingle: () => Promise.resolve(result("maybe")),
      then: (res: any, rej: any) => Promise.resolve(result(null)).then(res, rej),
    };
    return q;
  }
  async function rpc(name: string, p: Row) {
    if (name === "save_applicant_inbound") {
      const prior = (tables["messages"] ?? []).find(m => p["_provider_id"] && m["provider_message_id"] === p["_provider_id"] && m["org_id"] === p["_org"] && m["channel"] === p["_channel"]);
      if (prior) return { data: null, error: null };
      const app = (tables["applications"] ?? []).find(a => a["id"] === p["_app"] && a["org_id"] === p["_org"]);
      if (!app) return { data: null, error: { message: "Applicant unavailable" } };
      const row = await from("messages").insert({ org_id: p["_org"], application_id: p["_app"], party: p["_party"], direction: "in", channel: p["_channel"], body: p["_body"], purpose: p["_source"], provider_message_id: p["_provider_id"], sender_name: p["_sender"], status: "received", unread_for: app["assigned_recruiter"] ?? null, read_at: null }).select().single();
      return { data: row.data?.id ?? null, error: row.error };
    }
    return { data: null, error: { message: `Unsupported fake RPC ${name}` } };
  }
  return { client: { from, rpc } as any, tables };
}
