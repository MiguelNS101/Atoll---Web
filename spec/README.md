# Atoll — Single Source of Truth (`spec/`)

> **Regra de ouro:** `spec/` é a fonte única da verdade do projeto **Atoll**.

Todos os contratos de dados, tokens visuais, regras de categorização offline e vetores de teste compartilhados entre a **Extensão PC (TypeScript)** e o **App Android (Kotlin)** nascem e são versionados exclusivamente aqui.

## Estrutura

- `schema-v2.json` — Contratos JSON Schema (Draft 2020-12) para entidades (`Island`, `IslandTab`, `Bookmark`), sincronização (`SyncRecord`, `CryptoEnvelope`, `PairingPayload`) e backup (`BackupExportV2`).
- `theme-tokens.schema.json` — Contrato `AtollThemePack` para temas e skins visuais.
- `smart-rules.schema.json` — Contrato das regras do Smart Organizer e higienização de URLs.
- `themes/` — Presets oficiais de tema (`clean_light`, `clean_dark`, `cyber_neon`).
- `smart-rules.json` — Regras oficiais do motor offline do Smart Organizer.
- `test-vectors/` — Golden Test Vectors usados para garantir paridade exata entre TypeScript e Kotlin (normalização de URL, UUIDv7, criptografia E2EE e categorização).
- `scripts/` — Scripts automatizados de validação dos schemas e ativos de especificação (`npm run validate:spec`).

## Regra de modificação

Nenhuma alteração em formatos de dados, tokens de tema ou regras do Smart Organizer deve ser implementada diretamente em `extension/` ou `android/` antes de ser especificada, versionada e validada em `spec/`.
