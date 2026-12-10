import { getSupabaseAdmin } from "./supabase";
import { UserProfile } from "../src/types";

export interface ConsultativeSnapshotResult {
  snapshotText: string;
  dataSourcesUsed: string[];
}

function isHrOrSuperAdmin(role: string): boolean {
  const r = String(role || "").toLowerCase();
  return r === "super_admin" || r === "hr_manager";
}

function isLeaderRole(role: string): boolean {
  const r = String(role || "").toLowerCase();
  return r === "supervisor" || r === "gestor" || r === "lider";
}

function formatMoney(val: unknown): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return "R$ 0,00";
  return num.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/**
 * Gateway estritamente CONSULTIVO (SELECT-only) isolado por tenant (companyId) e RBAC.
 * Alinhado integralmente ao schema real do Supabase (supabase/schema_completo.sql).
 * Nunca seleciona senhas, hashes, tokens ou chaves de API.
 */
export async function buildConsultativeSnapshot(
  companyId: string,
  authUser: UserProfile
): Promise<ConsultativeSnapshotResult> {
  const admin = getSupabaseAdmin();
  const role = String(authUser.role || "").toLowerCase();
  const fullCompanyScope = isHrOrSuperAdmin(role);
  const leaderScope = isLeaderRole(role);
  const sources: string[] = [];
  const sections: string[] = [];

  sections.push(
    `Solicitante: ${authUser.name} | Perfil: ${authUser.role} | Departamento: ${authUser.department || "Não informado"} | Escopo de Leitura: ${
      fullCompanyScope
        ? "Empresa completa (somente leitura)"
        : leaderScope
          ? `Próprio + Setor (${authUser.department || "Não informado"})`
          : "Apenas registros próprios + comunicados públicos"
    }`
  );

  // 1. Empresa ativa (somente dados cadastrais públicos da organização)
  try {
    const { data: company } = await admin
      .from("companies")
      .select("id, name, segment, domain, cnpj, razao_social, active, plan_name, max_seats, created_at")
      .eq("id", companyId)
      .maybeSingle();

    if (company) {
      sources.push("Cadastro da Empresa");
      sections.push(
        `[Cadastro da Empresa]\nNome: ${company.name} | Razão Social: ${company.razao_social || "—"} | Segmento: ${company.segment || "—"} | Domínio: ${company.domain || "—"} | CNPJ: ${company.cnpj || "—"} | Plano: ${company.plan_name || "—"} (${company.max_seats ?? "—"} licenças) | Ativa: ${company.active !== false ? "Sim" : "Não"}`
      );
    }
  } catch {
    // ignore optional failure
  }

  // 2. Colaboradores (exclui sempre super_admin e nunca seleciona credenciais/senhas)
  let scopedUserIds: string[] = [authUser.id];
  const userNameById = new Map<string, string>();
  userNameById.set(authUser.id, authUser.name);

  try {
    let query = admin
      .from("users")
      .select("id, name, email, role, job_title, department, hire_date, active, onboarding_status, contract_status, base_salary")
      .eq("company_id", companyId)
      .neq("role", "super_admin");

    if (!fullCompanyScope) {
      if (leaderScope && authUser.department) {
        query = query.eq("department", authUser.department);
      } else {
        query = query.eq("id", authUser.id);
      }
    }

    const { data: usersData } = await query.limit(200);
    const rows = Array.isArray(usersData) ? usersData : [];
    for (const u of rows) {
      userNameById.set(String(u.id), String(u.name || u.email || u.id));
    }
    scopedUserIds = Array.from(new Set([authUser.id, ...rows.map((u: any) => String(u.id))]));

    if (rows.length > 0) {
      sources.push("Quadro de Colaboradores");
      const activeCount = rows.filter((u: any) => u.active !== false).length;
      const inactiveCount = rows.length - activeCount;
      const deptMap = new Map<string, number>();
      for (const u of rows) {
        const dep = String(u.department || "Sem departamento");
        deptMap.set(dep, (deptMap.get(dep) || 0) + 1);
      }
      const deptSummary = Array.from(deptMap.entries())
        .map(([d, c]) => `${d}: ${c}`)
        .join(" | ");

      const previewLines = rows.slice(0, 40).map((u: any) => {
        const salaryPart = fullCompanyScope || u.id === authUser.id
          ? ` | Salário Base: ${u.base_salary != null ? formatMoney(u.base_salary) : "Não informado"}`
          : "";
        return `- ${u.name} (${u.job_title || "Sem cargo"}, ${u.department || "Sem setor"}, perfil: ${u.role}, ativo: ${u.active !== false ? "Sim" : "Não"}, admissão: ${u.hire_date || "Não informada"}, onboarding: ${u.onboarding_status || "pendente"}${salaryPart})`;
      });

      sections.push(
        `[Quadro de Colaboradores (${rows.length} registros no escopo | Ativos: ${activeCount} | Inativos: ${inactiveCount})]\nDistribuição por departamento: ${deptSummary || "—"}\n${previewLines.join("\n")}`
      );
    }
  } catch {
    // ignore
  }

  // 3. Registros de Ponto (últimos 60 registros no escopo do usuário)
  try {
    let timeQuery = admin
      .from("time_records")
      .select("id, user_id, user_name, type, timestamp, status, capture_method, location_address")
      .eq("company_id", companyId)
      .order("timestamp", { ascending: false })
      .limit(60);

    if (!fullCompanyScope) {
      timeQuery = timeQuery.in("user_id", scopedUserIds);
    }

    const { data: timeRows } = await timeQuery;
    const records = Array.isArray(timeRows) ? timeRows : [];
    if (records.length > 0) {
      sources.push("Registros de Ponto");
      const pendingCount = records.filter((r: any) =>
        ["pending", "pendente", "waiting"].includes(String(r.status || "").toLowerCase())
      ).length;
      const lines = records.slice(0, 25).map((r: any) =>
        `- ${r.user_name || userNameById.get(String(r.user_id)) || r.user_id} | ${r.type} | ${r.timestamp} | status: ${r.status || "approved"} | captura: ${r.capture_method || "camera"}${r.location_address ? ` | local: ${String(r.location_address).slice(0, 60)}` : ""}`
      );
      sections.push(
        `[Registros de Ponto Recentes (${records.length} analisados | Pendentes: ${pendingCount})]\n${lines.join("\n")}`
      );
    }
  } catch {
    // ignore
  }

  // 4. Férias & Licenças (tabelas reais vacation_requests e license_requests)
  try {
    let vacQuery = admin
      .from("vacation_requests")
      .select("id, user_id, data_inicio, data_fim, dias_solicitados, abono_pecuniario, status")
      .eq("company_id", companyId)
      .order("data_inicio", { ascending: false })
      .limit(40);

    if (!fullCompanyScope) {
      vacQuery = vacQuery.in("user_id", scopedUserIds);
    }

    const { data: vacRows } = await vacQuery;
    const vacations = Array.isArray(vacRows) ? vacRows : [];

    let licQuery = admin
      .from("license_requests")
      .select("id, user_id, tipo, data_inicio, data_fim, dias_totais, status")
      .eq("company_id", companyId)
      .order("data_inicio", { ascending: false })
      .limit(30);

    if (!fullCompanyScope) {
      licQuery = licQuery.in("user_id", scopedUserIds);
    }

    const { data: licRows } = await licQuery;
    const licenses = Array.isArray(licRows) ? licRows : [];

    if (vacations.length > 0 || licenses.length > 0) {
      sources.push("Férias & Licenças");
      const vacLines = vacations.slice(0, 20).map((v: any) =>
        `- [Férias] ${userNameById.get(String(v.user_id)) || v.user_id} | ${v.data_inicio} a ${v.data_fim} (${v.dias_solicitados ?? "?"} dias${v.abono_pecuniario ? ", c/ abono" : ""}) | status: ${v.status}`
      );
      const licLines = licenses.slice(0, 15).map((l: any) =>
        `- [Licença ${l.tipo}] ${userNameById.get(String(l.user_id)) || l.user_id} | ${l.data_inicio} a ${l.data_fim} (${l.dias_totais ?? "?"} dias) | status: ${l.status}`
      );
      sections.push(
        `[Férias (${vacations.length}) e Licenças (${licenses.length})]\n${[...vacLines, ...licLines].join("\n")}`
      );
    }
  } catch {
    // ignore
  }

  // 5. Competências de Folha & Holerites (tabelas reais payroll_periods e payslips)
  try {
    const { data: periodsData } = await admin
      .from("payroll_periods")
      .select("id, reference_month, reference_year, status, totals_json, alerts_json, closed_at")
      .eq("company_id", companyId)
      .order("reference_year", { ascending: false })
      .order("reference_month", { ascending: false })
      .limit(12);

    const periods = Array.isArray(periodsData) ? periodsData : [];
    const periodLabelById = new Map<string, string>();
    for (const p of periods) {
      periodLabelById.set(
        String(p.id),
        `${String(p.reference_month).padStart(2, "0")}/${p.reference_year}`
      );
    }

    if (fullCompanyScope) {
      if (periods.length > 0) {
        sources.push("Folha de Pagamento (Consolidado)");
        const lines = periods.map((p: any) => {
          const totals = (p.totals_json || {}) as Record<string, any>;
          const alerts = Array.isArray(p.alerts_json) ? p.alerts_json.length : 0;
          return `- Competência ${String(p.reference_month).padStart(2, "0")}/${p.reference_year} | Status: ${p.status} | Bruto: ${formatMoney(totals.bruto)} | Descontos: ${formatMoney(totals.descontos)} | INSS: ${formatMoney(totals.inss)} | FGTS: ${formatMoney(totals.fgts)} | Líquido: ${formatMoney(totals.liquido)} | Alertas: ${alerts}`;
        });
        sections.push(`[Competências de Folha de Pagamento]\n${lines.join("\n")}`);
      }
    } else {
      const { data: ownPayslips } = await admin
        .from("payslips")
        .select("id, payroll_period_id, totals, status, generated_at")
        .eq("company_id", companyId)
        .eq("user_id", authUser.id)
        .neq("status", "rascunho")
        .order("generated_at", { ascending: false })
        .limit(6);

      if (Array.isArray(ownPayslips) && ownPayslips.length > 0) {
        sources.push("Meus Holerites");
        const lines = ownPayslips.map((p: any) => {
          const totals = (p.totals || {}) as Record<string, any>;
          const comp = periodLabelById.get(String(p.payroll_period_id)) || "Competência";
          return `- ${comp} | Bruto: ${formatMoney(totals.bruto)} | Descontos: ${formatMoney(totals.descontos)} | Líquido: ${formatMoney(totals.liquido)} | Status: ${p.status}`;
        });
        sections.push(`[Holerites do Solicitante]\n${lines.join("\n")}`);
      }
    }
  } catch {
    // ignore
  }

  // 6. Metas de PDI (tabela goals)
  try {
    let goalsQuery = admin
      .from("goals")
      .select("id, user_id, title, category, progress, status, deadline")
      .eq("company_id", companyId)
      .order("updated_at", { ascending: false })
      .limit(25);

    if (!fullCompanyScope) {
      goalsQuery = goalsQuery.in("user_id", scopedUserIds);
    }

    const { data: goalsRows } = await goalsQuery;
    const goals = Array.isArray(goalsRows) ? goalsRows : [];
    if (goals.length > 0) {
      sources.push("Metas de PDI");
      const lines = goals.slice(0, 15).map((g: any) =>
        `- ${userNameById.get(String(g.user_id)) || g.user_id} | ${g.title} (${g.category || "PDI"}) | progresso: ${g.progress ?? 0}% | status: ${g.status || "em_andamento"}${g.deadline ? ` | prazo: ${g.deadline}` : ""}`
      );
      sections.push(`[Metas de PDI (${goals.length})]\n${lines.join("\n")}`);
    }
  } catch {
    // ignore
  }

  // 7. Comunicados do Mural (leitura corporativa da empresa)
  try {
    const { data: posts } = await admin
      .from("posts")
      .select("id, user_name, category, content, is_pinned, created_at")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(10);

    if (Array.isArray(posts) && posts.length > 0) {
      sources.push("Mural Corporativo");
      const lines = posts.map((p: any) =>
        `- [${p.category || "aviso"}${p.is_pinned ? " · Fixado" : ""}] (por ${p.user_name || "RH"} em ${String(p.created_at || "").slice(0, 10)}): ${String(p.content || "").slice(0, 160)}`
      );
      sections.push(`[Comunicados Recentes do Mural]\n${lines.join("\n")}`);
    }
  } catch {
    // ignore
  }

  const snapshotText = `<DADOS_CONSULTIVOS_EMPRESA modo="SOMENTE_LEITURA" data_consulta="${new Date().toISOString()}">\n${sections.join("\n\n")}\n</DADOS_CONSULTIVOS_EMPRESA>`;
  return {
    snapshotText,
    dataSourcesUsed: sources
  };
}
