# Pasta `/sql` (Scripts Legados)

> **Aviso Importante:** Os scripts oficiais e atualizados do **Flow RH** (com todas as **38 tabelas multi-tenant**, triggers de integridade do Ponto/Folha/Chat, módulo **Flow IA** com Skills `.md` e políticas **RLS** completas) estão agora centralizados em:
>
> - **Banco novo do zero (script único consolidado):** [`../supabase/schema_completo.sql`](../supabase/schema_completo.sql)
> - **Migrations incrementais cronológicas (01 a 11):** [`../supabase/migrations/`](../supabase/migrations/)
> - **Guia completo de migrations e Supabase:** [`../supabase/README.md`](../supabase/README.md)

Os arquivos presentes nesta pasta (`00_full_supabase_migration.sql` e `chat_schema.sql`) correspondem à versão inicial de 16 tabelas e são mantidos apenas para referência histórica. Para novos ambientes ou atualizações de produção, utilize exclusivamente os arquivos de `supabase/`.
