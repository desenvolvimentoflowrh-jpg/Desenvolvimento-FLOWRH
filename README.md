# Flow RH — Plataforma SaaS Multi-Tenant de Gestão de Pessoas

O **Flow RH** é uma plataforma SaaS corporativa de Recursos Humanos com arquitetura **multi-tenant** (isolamento estrito por `company_id`), autenticação e banco de dados **Supabase (PostgreSQL + Auth + Storage + Realtime)**, controle de acessos **RBAC** e central corporativa de agentes de inteligência artificial (**Flow IA**).

---

## Principais Módulos

1. **Dashboard & Gestão de Colaboradores**
   - Indicadores de quadro ativo, admissões, convites com link único e expiração (`48h`), limite de licenças (`max_seats`), restrição opcional de domínio de e-mail e revogação imediata de sessões.
2. **Onboarding (Admissão Digital)**
   - Acompanhamento percentual da integração, lista de tarefas, upload seguro de documentos civis no Supabase Storage (`onboarding-docs`) e contato direto com o Buddy via chat.
3. **Ponto Eletrônico (Compliance & Antifraude)**
   - Relógio em tempo real, geolocalização HTML5, validação obrigatória de foto real capturada pela câmera (`ponto-fotos`), trilha de auditoria (`ponto_audit_logs`) e ajustes com aprovação.
   - **Limitador mínimo de 10 minutos:** bloqueio no backend e em trigger no banco de dados contra marcações consecutivas em menos de 10 minutos.
   - **Alerta de proximidade (entre 10 e 20 minutos):** exige confirmação explícita de ciência do colaborador antes de concluir o registro.
4. **Folha de Pagamento & Holerites (CLT & eSocial)**
   - Gestão de competências (`payroll_periods`), holerites individuais (`payslips`), regras de verbas (`payroll_earning_rules`), mapeamento eSocial (`payroll_esocial_mapping`), configurações bancárias e remessa CNAB 240/400.
   - **Exclusão garantida de Super Admin:** usuários `super_admin` nunca aparecem na folha de pagamento (regra aplicada na UI, API e trigger de banco).
   - **Verificação Ponto × Cadastro pré-emissão:** identifica inconsistências cadastrais, faltas injustificadas, atrasos recorrentes e registros de ponto pendentes, exibindo alerta visual de **Dados Inconsistentes** antes do fechamento/emissão.
5. **Férias & Licenças**
   - Controle de períodos aquisitivos/concessivos, saldos (`vacation_balances`), solicitações de férias (`vacation_requests`), licenças/atestados (`license_requests`) e integração eSocial S-2230.
6. **Mural Corporativo & Chat Interno em Tempo Real**
   - Feed interno com reações, comentários, enquetes, reconhecimentos e sanitização contra XSS.
   - Chat em tempo real (SSE + Supabase) com canais de departamento e mensagens diretas (DMs) com deduplicação garantida por par de participantes na mesma empresa.
7. **Meu PDI (Plano de Desenvolvimento Individual)**
   - Metas com progresso, competências (Hard/Soft Skills), trilhas de treinamento e feedbacks de lideranças.
8. **Flow IA (Central Multi-Empresa de Agentes em Markdown `.md`)**
   - **Multi-Provedor por Empresa:** cada organização configura independentemente sua própria API Key (**Google Gemini**, **OpenAI** ou **Anthropic**), modelo e status de ativação. As chaves são armazenadas no servidor com criptografia **AES-256-GCM** e nunca retornam em texto claro ao navegador.
   - **Skills / Agentes em `.md`:** importação/exportação de arquivos Markdown (`.md`), editor com prévia segura (sem HTML bruto), modelos prontos e controle granular de acesso (`toda a empresa`, `perfis específicos` ou `colaboradores específicos`).
   - **Seleção Manual ou Modo Automático:** o usuário pode escolher um agente permitido ou usar o roteamento automático pela melhor skill disponível para o seu perfil.
   - **Diretrizes Imutáveis de Segurança:**
     - Acesso **estritamente somente leitura (consultivo)** filtrado por `company_id` e RBAC do solicitante (sem endpoints de escrita ou credenciais).
     - **Proibição de inventar dados:** responde apenas com base nos registros consultivos reais e no arquivo `.md` ativo.
     - **Encerramento automático e irreversível:** perguntas fora do escopo de análise de dados corporativos/RH ou qualquer tentativa de teste, simulação, alteração de regras ou ordem superior encerram a conversa permanentemente (travada também via trigger no PostgreSQL) e registram auditoria.
9. **LGPD & Painel Super Admin**
   - Portal do Titular (`lgpd_requests`), gestão de consentimentos (`user_consents`), trilha de auditoria com hash encadeado (`audit_logs`) e auditoria de Modo Suporte (`support_audit_logs`).

---

## Controle de Acesso (RBAC)

| Perfil (`user_role`) | Escopo de Acesso |
| :--- | :--- |
| **`super_admin`** | Acesso completo e multi-empresa (Modo Suporte), configuração de IA/API Keys, gestão de Skills `.md`, criação/gestão de empresas e auditoria. Não participa da folha de pagamento das empresas clientes. |
| **`hr_manager`** | Gestão completa da **própria empresa** (`company_id`), incluindo colaboradores, folha, ponto, férias, configuração de API Key do Flow IA e permissões de Skills `.md`. |
| **`supervisor`** | Visão de equipe/setor (ponto, férias, PDI) e uso das Skills do Flow IA liberadas para o seu perfil. |
| **`collaborator`** | Acesso restrito aos próprios registros (ponto, holerites, férias, PDI, onboarding), mural, chat e Skills do Flow IA liberadas para o seu perfil ou cadastro. |

---

## Stack Tecnológica

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Motion, jsPDF.
- **Backend:** Express (`server.ts` com `tsx` em dev e bundle Node em produção) + `@google/genai` (server-side) + adaptadores REST allowlisted para OpenAI e Anthropic.
- **Banco de Dados, Auth e Storage:** Supabase PostgreSQL (**38 tabelas** com Row Level Security estrito), Supabase Auth (JWT validado em todas as rotas privadas), Supabase Storage (**8 buckets**).

---

## Executando Localmente

### 1. Instalar dependências
```bash
npm install
```

### 2. Configurar variáveis de ambiente (`.env`)
Copie `.env.example` para `.env` e preencha:

```env
# Públicas (Frontend + Backend)
VITE_SUPABASE_URL=https://seu-projeto.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_...

# Privadas (Exclusivas do Servidor — NUNCA usar prefixo VITE_)
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
FLOW_AI_ENCRYPTION_SECRET=chave_secreta_forte_para_cofre_aes_256_gcm
GEMINI_API_KEY=opcional_para_rotas_legadas
```

### 3. Aplicar Migrations no Supabase
- **Projeto novo do zero:** execute `supabase/schema_completo.sql` no **SQL Editor** do Supabase (cria as 38 tabelas, triggers, índices, RLS e os 8 buckets).
- **Banco já existente:** execute as migrations incrementais mais recentes em `supabase/migrations/` na ordem cronológica (`2025_11_29_flow_ai_multitenant.sql` e `2025_12_09_ponto_interval_payroll_guard_chat_dm.sql`).
- Consulte [`supabase/README.md`](supabase/README.md) para detalhes completos das migrations e configuração do banco.

### 4. Iniciar em desenvolvimento e gerar build de produção
```bash
# Desenvolvimento (Express + Vite na porta 3000)
npm run dev

# Validação TypeScript
npm run lint

# Build de produção
npm run build
npm run start
```
