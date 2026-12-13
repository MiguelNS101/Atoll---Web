# Atoll — Android Native Handoff Dossier

> **Fonte única de verdade (gerado diretamente do código-fonte atual da Extensão PC / Web).**
> Nenhum segredo ou credencial real está contido neste documento. Todos os contratos, constantes, regexes, rotas HTTP/WebSocket e tokens abaixo correspondem 1:1 à implementação em produção da extensão Web do Atoll.

---

## 1. Schema v2 & Tipos (`spec/schema-v2.json` + `extension/src/core/types.ts`)

- **Versão atual do Schema:** `schemaVersion: 2` (`BackupExportV2`, `PairingPayload.v = 2`, `CryptoEnvelope.v = 1`, `E2eeMeta.v = 1`).
- **Timestamps:** Unix epoch em milissegundos UTC (`integer >= 0`). Tombstones de soft-delete usam `deletedAt: number | null` (`null` = ativo; `>= 0` = deletado).

### Regras de Validação Globais
- **`UUIDv7` (RFC 9562):**
  - Regex oficial: `^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-7[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$`
  - Implementação em `extension/src/core/uuidv7.ts`: 48 bits big-endian de timestamp em ms (`bytes[0..5]`), versão `0x7` + contador monotônico de 12 bits (`rand_a` em `bytes[6..7]`, `0..4095`) garantindo ordenação estrita no mesmo milissegundo, variante RFC 9562 (`10xx` em `bytes[8]`) + 62 bits aleatórios.
- **`ColorToken` (enum exato — 8 valores):**
  `"blue" | "purple" | "green" | "orange" | "red" | "cyan" | "pink" | "yellow"`
- **`IslandStatus` (enum exato — 2 valores):**
  `"active" | "parked"`
- **`SyncEntityType` (entidades persistidas em banco local / outbox):**
  `"island" | "island_tab" | "bookmark"`
- **`SyncRecordEntityType` (registros trafegados no sync remoto):**
  `"island" | "island_tab" | "bookmark" | "e2ee_meta"`
- **`PairingDriver` (enum exato — 4 valores):**
  `"lan" | "supabase" | "firebase" | "gist"`
- **`folderPath`:**
  - Tipo `string`, obrigatório, `minLength: 1`, padrão `"Geral"` (`smartRules.defaultFolder`).
  - Hierarquia separada por `'/'` (ex.: `"Trabalho/Dev/Android"`). Na sanitização de edição (`updateBookmarkUseCase`), barras duplicadas e espaços nas extremidades de cada segmento são removidos; se vazio, fallback `"Geral"`.
- **`tags` (em `Bookmark`):**
  - `string[]`, `maxItems: 8`, `uniqueItems: true`, cada item `1..32` chars; schema pattern `^[a-z0-9][a-z0-9_-]*$` (em runtime, `normalizeTag` normaliza Unicode NFC + lowercase preservando `[\p{L}\p{N}_-]`).

### 1.1 `Island` (`additionalProperties: false` — todos os campos obrigatórios)

| Campo JSON | Tipo | Obrigatório | Restrições / Enum |
| :--- | :--- | :---: | :--- |
| `id` | `string` | Sim | `UUIDv7` |
| `name` | `string` | Sim | `minLength: 1`, `maxLength: 80` |
| `colorToken` | `string` | Sim | `ColorToken` (`blue\|purple\|green\|orange\|red\|cyan\|pink\|yellow`) |
| `icon` | `string` | Sim | `minLength: 1` (padrão `"layers"`) |
| `status` | `string` | Sim | `IslandStatus` (`active\|parked`) |
| `sortOrder` | `integer` | Sim | `minimum: 0` |
| `isPinned` | `boolean` | Sim | — |
| `createdAt` | `integer` | Sim | `TimestampMs` (`>= 0`) |
| `updatedAt` | `integer` | Sim | `TimestampMs` (`>= 0`) |
| `deletedAt` | `integer \| null` | Sim | `NullableTimestampMs` (`null` ou `>= 0`) |

### 1.2 `IslandTab` (`additionalProperties: false` — todos os campos obrigatórios)

| Campo JSON | Tipo | Obrigatório | Restrições / Enum |
| :--- | :--- | :---: | :--- |
| `id` | `string` | Sim | `UUIDv7` |
| `islandId` | `string` | Sim | `UUIDv7` (FK para `Island.id`) |
| `url` | `string` | Sim | URI (`http://` ou `https://`) |
| `canonicalUrl` | `string` | Sim | `minLength: 1` (único por `[islandId+canonicalUrl]` entre ativos) |
| `title` | `string` | Sim | — |
| `domain` | `string` | Sim | `minLength: 1` |
| `faviconUrl` | `string \| null` | Sim | — |
| `sortOrder` | `integer` | Sim | `minimum: 0` |
| `isPinned` | `boolean` | Sim | — |
| `sourceDevice` | `string` | Sim | `minLength: 1` |
| `createdAt` | `integer` | Sim | `TimestampMs` |
| `updatedAt` | `integer` | Sim | `TimestampMs` |
| `deletedAt` | `integer \| null` | Sim | `NullableTimestampMs` |

### 1.3 `Bookmark` (`additionalProperties: false` — todos os campos obrigatórios)

| Campo JSON | Tipo | Obrigatório | Restrições / Enum |
| :--- | :--- | :---: | :--- |
| `id` | `string` | Sim | `UUIDv7` |
| `url` | `string` | Sim | URI (`http://` ou `https://`) |
| `canonicalUrl` | `string` | Sim | `minLength: 1` (deduplicação entre ativos) |
| `title` | `string` | Sim | — |
| `domain` | `string` | Sim | `minLength: 1` |
| `subdomain` | `string` | Sim | `minLength: 1`, padrão `"@"` |
| `folderPath` | `string` | Sim | `minLength: 1`, padrão `"Geral"` |
| `tags` | `string[]` | Sim | `maxItems: 8`, `uniqueItems: true` |
| `notes` | `string` | Sim | padrão `""` |
| `faviconUrl` | `string \| null` | Sim | — |
| `isFavorite` | `boolean` | Sim | — |
| `aiCategorized` | `boolean` | Sim | — |
| `createdAt` | `integer` | Sim | `TimestampMs` |
| `updatedAt` | `integer` | Sim | `TimestampMs` |
| `deletedAt` | `integer \| null` | Sim | `NullableTimestampMs` |

### 1.4 `SyncRecord` (`additionalProperties: false` — todos os campos obrigatórios)

| Campo JSON | Tipo | Obrigatório | Restrições / Enum |
| :--- | :--- | :---: | :--- |
| `id` | `string` | Sim | `UUIDv7` OU constante exata `"_e2ee_meta"` |
| `entityType` | `string` | Sim | `"island" \| "island_tab" \| "bookmark" \| "e2ee_meta"` |
| `updatedAt` | `integer` | Sim | `TimestampMs` (`>= 0`) |
| `deletedAt` | `integer \| null` | Sim | `NullableTimestampMs` |
| `encrypted` | `boolean` | Sim | `true` = `payload` contém JSON de `CryptoEnvelope`; `false` = JSON da entidade ou `E2eeMeta` |
| `payload` | `string` | Sim | String JSON serializada |

### 1.5 `CryptoEnvelope` (`additionalProperties: false` — todos os campos obrigatórios)

| Campo JSON | Tipo | Obrigatório | Restrições |
| :--- | :--- | :---: | :--- |
| `v` | `integer` | Sim | Constante `1` |
| `iv` | `string` | Sim | Base64 padrão (`^[A-Za-z0-9+/]+={0,2}$`), 12 bytes decodificados |
| `ct` | `string` | Sim | Base64 padrão (`^[A-Za-z0-9+/]+={0,2}$`), ciphertext + tag GCM 16 bytes concatenada ao final |

### 1.6 `E2eeMeta` (`extension/src/sync/cryptoVault.ts`)

| Campo JSON | Tipo | Obrigatório | Restrições |
| :--- | :--- | :---: | :--- |
| `v` | `integer` | Sim | Constante `1` |
| `kdf` | `string` | Sim | Constante `"PBKDF2-SHA256"` |
| `iterations` | `integer` | Sim | Padrão produção `600000` |
| `salt` | `string` | Sim | Base64 padrão, 16 bytes decodificados |
| `verifier` | `CryptoEnvelope` | Sim | Cifragem AES-256-GCM da string exata `"atoll-e2ee-v1"` |

### 1.7 `PairingPayload` (`additionalProperties: false` — todos os campos obrigatórios)

| Campo JSON | Tipo | Obrigatório | Restrições |
| :--- | :--- | :---: | :--- |
| `v` | `integer` | Sim | Constante `2` |
| `driver` | `string` | Sim | `"lan" \| "supabase" \| "firebase" \| "gist"` |
| `config` | `Record<string, string>` | Sim | Apenas valores `string`. Proibidas quaisquer chaves de segredo/senha/token/PIN/E2EE |

### 1.8 `BackupExportV2` (`additionalProperties: false` — todos os campos obrigatórios)

| Campo JSON | Tipo | Obrigatório | Restrições |
| :--- | :--- | :---: | :--- |
| `schemaVersion` | `integer` | Sim | Constante `2` |
| `exportedAt` | `integer` | Sim | `TimestampMs` |
| `islands` | `Island[]` | Sim | Ordenado por `sortOrder ASC, createdAt ASC, id ASC` |
| `islandTabs` | `IslandTab[]` | Sim | Ordenado por `islandId ASC, sortOrder ASC, createdAt ASC, id ASC` |
| `bookmarks` | `Bookmark[]` | Sim | Ordenado por `createdAt DESC, canonicalUrl ASC, id ASC` |

---

## 2. Regras de Paridade do Core (`extension/src/core/`)

Toda lógica de normalização, categorização, merge e import/export no Android deve bater 100% com os vetores em `spec/test-vectors/`.

### 2.1 `urlNormalizer.ts` (`normalizeUrl`, `extractUrlFromText`, `inferTitleFromUrl`)
- **Esquema:** faz `trim()`. Se vazio, lança erro. Se não iniciar com `^[a-zA-Z][a-zA-Z0-9+.-]*://`, prefixa `https://`. Aceita **somente** `http:` e `https:` (outros protocolos lançam erro).
- **Tracking Params (carregados de `spec/smart-rules.json`):**
  - Padrões com `*` no final (ex.: `utm_*`) removem qualquer query param cujo nome em lowercase comece com o prefixo (`utm_`).
  - Padrões exatos (`fbclid`, `gclid`, `yclid`, `mc_cid`, `mc_eid`, `si`, `ref_src`, `igshid`, `spm`, `aff_fcid`, `aff_fsk`) são comparados em lowercase.
- **Ordenação de Query Params:** os parâmetros mantidos são ordenados lexicograficamente por `(key ASC, value ASC)` usando comparação ordinal padrão (`<` / `>`) e re-serializados com `URLSearchParams` (espaço como `+`, percent-encoding UTF-8).
- **Pathname (`/` vs subpath):**
  - Se pathname for vazio ou `"/"`, mantém `"/"`.
  - Se `pathname.length > 1`, remove todas as barras finais (`/+$`) — se sobrar vazio, volta para `"/"`.
- **Fragmento (`#hash`):** remove `#` vazio (`hash.length <= 1`), preserva fragmentos reais (ex.: `#section-2`).
- **`canonicalUrl`:** `${parsed.origin}${normalizedPathname}${normalizedSearch}${normalizedHash}` (onde `origin` já vem em lowercase sem porta padrão `80`/`443`).
- **`url`:** `parsed.href` (URL normalizada mantendo a query original antes do strip de tracking, porém com esquema/host normalizados).
- **Extração de `domain` e `subdomain` via PSL (`tldts` com `{ allowPrivateDomains: false }`):**
  - **Nota crítica para Android (Guava `InternetDomainName`):** usar apenas a seção **ICANN / registry** (equivalente a `allowPrivateDomains: false` — ex.: `foo.github.io` tem `domain = "github.io"` e `subdomain = "foo"`, NÃO `foo.github.io` como registrable domain).
  - **IPs, `localhost` ou sem registrable domain:** `domain = hostname.toLowerCase()`, `subdomain = "@"`.
  - **Caso especial `www.<publicSuffix>` (ex.: `www.co.uk` onde `domainWithoutSuffix === 'www'` e `!psl.subdomain`):** `domain = publicSuffix.toLowerCase()`, `subdomain = "@"`.
  - **Caso geral:** `domain = psl.domain.toLowerCase()`. Para `subdomain`: toma `psl.subdomain.toLowerCase()`; se igual a `"www"` vira `""`; se começar com `"www."` remove o prefixo `"www."` (4 chars); se vazio vira `"@"`.
- **`extractUrlFromText(rawText)`:** encontra primeira URL `https?://[^\s"'<>]+` (case-insensitive), remove pontuação final (`. , ; ! ? :`, além de `)` ou `]` desbalanceados), e retorna `{ url, residualText }` onde `residualText` colapsa espaços, remove separadores finais `[\s:\-–—|]+` e trunca em **100 caracteres**.
- **`inferTitleFromUrl(normalized)`:** pega o último segmento não vazio de `pathSegments`, faz `decodeURIComponent` seguro, troca `[-_]+` por espaço, capitaliza a primeira letra e retorna `"${Segment} — ${domain}"`; se não houver path, retorna `capitalizeFirst(domain)`.

### 2.2 `smartCategorizer.ts` (`normalizeTag`, `tokenizeText`, `categorizeBookmark`)
- **Normalização Unicode:**
  - `normalizeTag(raw)`: `raw.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '')`.
  - `tokenizeText(raw)`: `raw.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()`, depois `split(/\s+/)`.
  - Stop words (`smartRules.stopWords.pt + en + technical`) carregadas em `Set` com `NFC + lowercase`.
- **Camada 1 — Regra de Categoria (`spec/smart-rules.json`):**
  1. **Precedência de Domínio:** percorre `categories` na ordem do JSON; match se `domain === target || domain.endsWith("." + target) || fullHost === target || fullHost.endsWith("." + target)` (onde `fullHost = subdomain !== '@' ? "${subdomain}.${domain}" : domain`).
  2. **Fallback por Keyword:** se nenhum domínio casou, percorre `categories` na ordem e verifica se algum `kw` (`NFC + lowercase`) está presente em `Set(tokenizeText("${title} ${decodedPath}"))`.
- **Preservação de Pasta Personalizada:**
  - Se `currentFolderPath.trim()` for não vazio **e** diferente de `"Geral"` (`smartRules.defaultFolder`), **NUNCA sobrescreve** `folderPath`.
  - Caso contrário, usa `matchedCategory.folderName ?? "Geral"`.
- **Camada 2 — Tags Dinâmicas (ordem determinística exata):**
  1. **Base do domínio** (`domainWithoutSuffix` via PSL `allowPrivateDomains: false`, se não for IP e `length >= 3`).
  2. **Subdomínio relevante** (se `subdomain !== '@'` e `subdomain !== 'www'` e `normalizeTag(subdomain).length >= 2`).
  3. **Tag da pasta** (último segmento de `folderPath` separado por `/`, normalizado, excluindo `"geral"`, dentro de `[minFolderTagLength=3, maxFolderTagLength=18]`).
  4. **Até `maxDynamicKeywords` (3) tokens** de `tokenizeText("${title} ${decodedPath}")`, filtrando: `length` em `[minKeywordLength=4, maxKeywordLength=15]`, contém ao menos 1 letra Unicode (`\p{L}`), não está em `STOP_WORDS`, sem duplicatas.
- **Merge final de tags (teto estrito de 8 — `maxTagsPerBookmark = 8`):**
  - Ordem de prioridade: `[...existingTags, ...matchedCategory.baseTags, ...dynamicTags]`, normalizando via `normalizeTag`, deduplicando preservando primeira ocorrência e parando em 8 itens.

### 2.3 `bookmarkMerge.ts` (`mergeBookmarkDuplicate`)
Política determinística ao salvar bookmark cujo `canonicalUrl` já existe ativo localmente:
- **Tags:** união `[...existing.tags, ...incoming.tags]`, normalizadas, deduplicadas, teto de **8**.
- **Pasta (`folderPath`):** preserva `existing.folderPath` se for personalizada (`!== ""` e `!== "Geral"`); caso contrário adota `incoming.folderPath` (fallback `"Geral"`).
- **Título:** só substitui `existing.title` se `existing.title.trim().length === 0` **ou** `(incoming.titleWasInferred === false && existing.titleWasInferred === true)`.
- **Notas:** preserva `existing.notes`; se `incoming.notes.trim()` for não vazio e não estiver contido em `existing.notes`, anexa com `"\n"` (`"${existingNotes}\n${incomingNotes}"`).
- **Demais campos:** preserva `id`, `url`, `canonicalUrl`, `domain`, `subdomain`, `createdAt`; `faviconUrl = existing.faviconUrl ?? incoming.faviconUrl ?? null`; `isFavorite = existing.isFavorite || Boolean(incoming.isFavorite)`; `aiCategorized = existing.aiCategorized || Boolean(incoming.aiCategorized)`; `updatedAt = nowMs`; `deletedAt = null`.

### 2.4 `netscapeHtml.ts` e `backupJson.ts`
- **`parseNetscapeHtml(html, nowMs)`:**
  - Parser baseado em tokens `<H3>`, `<A>`, `<DL>`, `</DL>` com pilha `dlStack` preservando hierarquia multinível.
  - Ignora wrappers genéricos de raiz quando no nível 0 (`PERSONAL_TOOLBAR_FOLDER="true"`, `UNFILED_BOOKMARKS_FOLDER="true"`, ou nomes em lowercase: `bookmarks`, `bookmarks bar`, `bookmarks toolbar`, `bookmarks menu`, `other bookmarks`, `mobile bookmarks`, `favorites`, `favorites bar`, `barra de favoritos`, `outros favoritos`, `menu de favoritos`, `favoritos`).
  - Sanitiza `'/'` dentro de nomes de pastas para `' - '`.
  - Ignora esquemas não-web (`javascript:`, `chrome:`, `edge:`, `about:`, `place:`, `data:`, `file:`, `vbscript:`, `mailto:`, `tel:`, `blob:`, `chrome-extension:`, `moz-extension:`) e qualquer `href` que não inicie com `https?://`.
  - Converte `ADD_DATE` (segundos Unix) para milissegundos (`seconds * 1000`; fallback `nowMs`).
  - Decodifica entidades HTML nomeadas (`amp`, `lt`, `gt`, `quot`, `apos`, `nbsp`), decimais (`&#123;`) e hex (`&#x1F;`) em passagem única.
- **`exportNetscapeHtml(bookmarks)`:**
  - Exporta apenas ativos (`deletedAt === null`), ordenando subpastas lexicograficamente e links por `(canonicalUrl ASC, title ASC, createdAt ASC)`. Itens em `"Geral"` vão na raiz do `<DL>`. Usa `canonicalUrl` no `HREF` e `Math.floor(createdAt / 1000)` no `ADD_DATE`.
- **`exportBackupV2` / `parseBackupJson` / `mergeImportedBookmarks`:**
  - Exporta `BackupExportV2` filtrando por padrão `deletedAt !== null` e `islandTabs` órfãs.
  - `parseBackupJson` aceita `schemaVersion === 2` (Atoll v2) **ou** `version === 1` (migração automática do NullVault v1, convertendo `tags` string CSV ou array para `string[]` sanitizado, gerando UUIDv7 e marcando `aiCategorized = tags.length > 0`).
  - `mergeImportedBookmarks` deduplica o lote recebido por `canonicalUrl` primeiro e depois mescla contra os registros ativos locais via `mergeBookmarkDuplicate`, mantendo tombstones existentes intocados.

---

## 3. Protocolo E2EE (`extension/src/sync/cryptoVault.ts` + `spec/test-vectors/e2ee-vectors.json`)

### Parâmetros Criptográficos Exatos
- **Versão (`E2EE_VERSION`):** `1`
- **Cifra simétrica:** `AES-GCM` **256 bits**, tag de autenticação **128 bits** (`16` bytes anexados ao final do ciphertext — comportamento padrão tanto da Web Crypto API quanto do `javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")` com `GCMParameterSpec(128, iv)` no Android!).
- **KDF:** `PBKDF2` com `HMAC-SHA256` (`kdf: "PBKDF2-SHA256"` — em Kotlin/Android: `SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")`, `PBEKeySpec(passphrase.toCharArray(), salt, iterations, 256)`).
- **Iterações padrão (`PBKDF2_ITERATIONS`):** `600_000` (o valor efetivo para unlock deve ser sempre lido de `meta.iterations`).
- **Tamanho do Salt (`SALT_BYTES`):** `16` bytes (128 bits).
- **Tamanho do IV (`IV_BYTES`):** `12` bytes (96 bits), gerado via CSPRNG (`SecureRandom`) em toda cifragem.
- **Formato Base64:** **Base64 padrão RFC 4648 COM padding `=`** (`[A-Za-z0-9+/]+={0,2}` — no Android: `Base64.NO_WRAP`, **NÃO** URL-safe).
- **Encoding de texto:** UTF-8 estrito (`fatal: true`).
- **Sentinela de Verificação (`VERIFIER_SENTINEL`):** string exata `"atoll-e2ee-v1"` (sem aspas extras nem newline).
- **Registro remoto do `E2eeMeta`:**
  - `id`: `"_e2ee_meta"` (`E2EE_META_RECORD_ID`)
  - `entityType`: `"e2ee_meta"`
  - `encrypted`: `false` (os metadados KDF + `verifier` cifrado ficam em JSON plano no campo `payload`)
  - `deletedAt`: `null`
- **Regra de Segurança:** a senha mestra e a `CryptoKey` derivada **NUNCA** são persistidas em disco nem exportadas em `atoll://pair`.

### Vetor de Teste Determinístico para JUnit (copiado de `spec/test-vectors/e2ee-vectors.json`)
> Para validação completa, o arquivo `spec/test-vectors/e2ee-vectors.json` também contém o vetor de produção `prod_600k_island_payload` com `600000` iterações.

```json
{
  "id": "fast_10k_utf8_bookmark",
  "passphrase": "atoll-senha-mestra-teste-2026!",
  "saltBase64": "AQIDBAUGBwgJCgsMDQ4PEA==",
  "ivBase64": "oaKjpKWmp6ipqqus",
  "verifierIvBase64": "sbKztLW2t7i5uru8",
  "iterations": 10000,
  "plaintext": "{\"id\":\"01942d8e-7a10-7000-8000-000000000001\",\"title\":\"Documentação Secreta — Intranet\",\"url\":\"https://intranet.empresa.com/segredo\",\"tags\":[\"segurança\",\"e2ee\"]}",
  "expectedEnvelope": {
    "v": 1,
    "iv": "oaKjpKWmp6ipqqus",
    "ct": "UcgS6bsD9T2Pd3XCVHnVgnOVAENFwGfcgE37WImlwc2OrBqr2gNO3ryMwIbLZeHYcAy8NErMHce6/596Q+UFDEo5vBrKcppzhZyh9JCtlhxHtkI8J+cbG6X4j+7Lj3lX8dnoBJVimhUH19NUdhlV145aiR0ix5YEW7HdDDsruYdpYyY6Ll9UWgamrAas0UkL9WbnaA6JMUh6D4N9lZ3kA63aH6Oy+/Ct2VlEBctz5FfUNTB0Cg=="
  },
  "expectedMeta": {
    "v": 1,
    "kdf": "PBKDF2-SHA256",
    "iterations": 10000,
    "salt": "AQIDBAUGBwgJCgsMDQ4PEA==",
    "verifier": {
      "v": 1,
      "iv": "sbKztLW2t7i5uru8",
      "ct": "36UqdXqIyIrHlCPKqrrfUnRQAt3L5oWkmLFjGtE="
    }
  }
}
```

---

## 4. Contrato Exato do Servidor LAN v2 (`extension/src/sync/adapters/lanSyncAdapter.ts`)

Base URL configurada pelo usuário (LAN ou Tailscale): ex. `http://192.168.1.50:8080` ou `http://100.x.y.z:8080` (sem barra final).
**Autenticação:** quando o servidor exigir PIN (`pinRequired: true`), todas as rotas protegidas validam o header HTTP **`x-auth-pin: <pin>`** e retornam **`401 Unauthorized`** (ex.: `{ "error": "PIN inválido" }`) caso ausente ou incorreto.

| Rota | Método / Proto | Autenticação | Query / Headers | Request Body | Response Esperado |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/api/v2/meta` | `GET` | Pública | `Accept: application/json` | — | `200 OK`: `{ "version": 2, "deviceName": "string", "pinRequired": boolean }` |
| `/api/v2/auth/verify` | `POST` | `x-auth-pin` | `x-auth-pin`, `Accept: application/json` | — | `200 OK`: `{ "ok": true }` ou `401` |
| `/api/v2/sync/push` | `POST` | `x-auth-pin` | `Content-Type: application/json`, `x-auth-pin` | `{ "records": SyncRecord[] }` | `200 OK` (ex.: `{ "ok": true }`) ou `401` |
| `/api/v2/sync/pull` | `GET` | `x-auth-pin` | Query: `?since=<cursor_ou_0>`, header `x-auth-pin` | — | `200 OK`: `{ "records": SyncRecord[], "nextCursor": "string" \| null, "hasMore": boolean }` |
| `/api/v2/sync/e2ee-meta` | `GET` | `x-auth-pin` | `x-auth-pin`, `Accept: application/json` | — | `200 OK`: `{ "meta": E2eeMeta \| null }` ou `E2eeMeta` direto (se `404`/`405`, extensão faz fallback via `/api/v2/sync/pull?since=0` buscando `id="_e2ee_meta"`) |
| `/api/v2/sync/e2ee-meta` | `PUT` | `x-auth-pin` | `Content-Type: application/json`, `x-auth-pin` | `{ "meta": E2eeMeta, "updatedAt": number }` | `200 OK` (se `404`/`405`, extensão faz fallback via `/api/v2/sync/push` com `SyncRecord` `id="_e2ee_meta"`, `entityType="e2ee_meta"`) |
| `/api/v2/ws` | `WebSocket` (`ws://` / `wss://`) | Query `?pin=<urlEncodedPin>` | Conecta em `ws(s)://<host>/api/v2/ws` (anexa `?pin=...` se PIN configurado) | — | Servidor envia mensagens texto JSON: `{ "type": "delta", "records": SyncRecord[] }` |
| `/api/v2/files` | `GET` | `x-auth-pin` | `x-auth-pin`, `Accept: application/json` | — | `200 OK`: `TransferFileMeta[]` ou `{ "files": TransferFileMeta[] }`, onde `TransferFileMeta = { "name": string, "size": number, "modified": number }` |
| `/api/v2/upload` | `POST` | `x-auth-pin` | `x-file-name: encodeURIComponent(fileName)`, `Content-Type: application/octet-stream`, `x-auth-pin` | Bytes crus binários do arquivo | `200 OK` |
| `/api/v2/download` | `GET` | `x-auth-pin` | Query: `?file=<encodeURIComponent(fileName)>`, `x-auth-pin` | — | `200 OK`: bytes binários (`application/octet-stream`) |
| `/api/v2/files` | `DELETE` | `x-auth-pin` | Query: `?file=<encodeURIComponent(fileName)>`, `x-auth-pin` | — | `200 OK` |
| `/api/v2/theme.css` | `GET` | Pública | `Accept: text/css` | — | `200 OK` (`Content-Type: text/css; charset=utf-8`): bloco `:root { --atoll-*: ...; }` com as variáveis exatas da Seção 7 para estilizar o Web Companion embutido no Android |

> **Observações do cliente WebSocket (`lanSyncAdapter.ts`):**
> - Conversão de esquema: `http://` → `ws://`, `https://` → `wss://`.
> - Em desconexão inesperada, a extensão reconecta com backoff exponencial (`1s`, `2s`, `4s`, ... até `30s`), resetando ao abrir (`onopen`).
> - No `unsubscribe()`, fecha o socket com código `1000` (`"unsubscribe"`).
> - **CORS:** como a extensão/web preview chama o servidor LAN a partir de origens `chrome-extension://`, `moz-extension://` ou `http(s)://`, o servidor Ktor/HTTP no Android deve liberar CORS (`Access-Control-Allow-Origin: *`, métodos `GET, POST, PUT, DELETE, OPTIONS` e headers `Content-Type, Accept, x-auth-pin, x-file-name`).

---

## 5. Protocolo de Pareamento `atoll://pair` (`extension/src/sync/adapterFactory.ts`)

### Formato Exato da URI
```text
atoll://pair?v=2&d=<driver>&cfg=<base64url>
```
- **Esquema / Host:** `atoll:` / `pair` (`atoll://pair`).
- **`v`:** estritamente `"2"`.
- **`d`:** um dos 4 drivers válidos (`lan`, `supabase`, `firebase`, `gist`).
- **`cfg`:** `JSON.stringify(payload.config)` codificado em UTF-8 → **Base64URL SEM padding `=`** (`+`→`-`, `/`→`_`, remove `=` finais; validação estrita `^[A-Za-z0-9_-]+$`).

### Chaves Públicas Aceitas por Driver
| Driver (`d`) | Chaves obrigatórias em `cfg` | Chaves opcionais em `cfg` |
| :--- | :--- | :--- |
| `lan` | `baseUrl` | — |
| `supabase` | `url`, `anonKey` | — |
| `firebase` | `projectId`, `apiKey` | — |
| `gist` | `gistId` | `filename` (padrão `"atoll-vault.v2.json"`) |

### Chaves Estritamente Proibidas (Rejeitadas em Encode e Decode)
Regex exata aplicada em `extension/src/sync/adapterFactory.ts` (case-insensitive):
```regex
/^(pass(word|phrase)|token|access_?token|refresh_?token|id_?token|pin|auth_?pin|secret.*|e2ee.*|encryption.*key|master.*key)$/i
```
Qualquer chave que case com esse padrão (como `password`, `passphrase`, `token`, `accessToken`, `refreshToken`, `idToken`, `pin`, `authPin`, `e2ee*`, `masterKey`, `encryptionKey`, `secret*`) **MUST** lançar erro ao gerar ou importar a URI. Todas as chaves em `config` também devem ter valores `string` não vazios.

---

## 6. Contratos dos Drivers Cloud & Regras de Merge (`extension/src/sync/`)

### 6.1 `SyncEngine` (`extension/src/sync/syncEngine.ts`)
- **Regra Exata de LWW (`shouldApplyRemote(local, remote)`):**
  1. Se `!local`: **aplica** (`true`).
  2. Se `remote.updatedAt > local.updatedAt`: **aplica** (`true`).
  3. Se `remote.updatedAt === local.updatedAt`: **tombstone vence** — aplica somente se `remote.deletedAt !== null && local.deletedAt === null`.
  4. Caso contrário: **ignora** (`false`, contabiliza `skippedOlderCount`).
- **Ordem Referencial de Aplicação:**
  1. `island` (prioridade `0`)
  2. `island_tab` (prioridade `1`)
  3. `bookmark` (prioridade `2`)
  - Desempate dentro do mesmo tipo: `updatedAt ASC`.
  - Registros com `entityType === "e2ee_meta"` são interceptados antes da transação de banco (invocam callback opcional `onE2eeMetaRecord`) e **nunca** são gravados nas tabelas de entidades.
- **Decifragem Fora de Transação:** todos os `SyncRecord` com `encrypted === true` são decifrados **antes** de abrir a transação RW no banco local (evitando timeouts/locks de transação durante crypto). Se `encrypted === true` e `cryptoKey === null`, lança `E2eeKeyRequiredError`.
- **Regra Estrita Anti-Loop da `syncOutbox`:**
  - `applyRemoteRecords()` grava **exclusivamente** nas tabelas `islands`, `islandTabs` e `bookmarks` — **NUNCA** escreve em `syncOutbox`.
- **Segurança contra Race Condition no Push (`pushPending`):**
  - Lê `syncOutbox` ordenado por `updatedAt ASC` em lotes (`batchSize = 100`).
  - Após `adapter.pushDeltas(batch)` concluir com sucesso, remove cada entrada da `syncOutbox` **somente se** o registro atual na outbox ainda tiver `current.updatedAt <= Math.max(entry.updatedAt, pushedRecord.updatedAt)`. Mutações locais feitas durante o push permanecem na fila para o próximo ciclo.
- **Lock Interno:** `syncOnce()` executa `pushPending` → `pullChanges` sob lock (retornando a mesma `Promise`/job caso chamado concorrentemente).

### 6.2 Supabase (`extension/src/sync/adapters/supabaseAdapter.ts` + `backend-templates/supabase-migration.sql`)
- **Tabela:** `public.vault_records` (PK composta `(user_id, id)`).
- **Colunas exatas (`snake_case`):**
  - `user_id` (`uuid`, default `auth.uid()`)
  - `id` (`text`)
  - `entity_type` (`text`, check `in ('island', 'island_tab', 'bookmark', 'e2ee_meta')`)
  - `updated_at` (`bigint`)
  - `deleted_at` (`bigint`, nullable)
  - `encrypted` (`boolean`, default `false`)
  - `payload` (`text`)
  - `server_seq` (`bigint`, default `nextval('public.vault_records_seq')`)
- **Push:** `upsert(rows, { onConflict: 'user_id,id' })` em lotes de `500`. Trigger `BEFORE INSERT OR UPDATE` aplica LWW + Tombstone no servidor e avança `server_seq`.
- **Pull / Cursor:** query `SELECT id,entity_type,updated_at,deleted_at,encrypted,payload,server_seq FROM vault_records WHERE server_seq > <cursor> ORDER BY server_seq ASC LIMIT 500` (paginando até acabar); `nextCursor = String(maxServerSeq)`.
- **Realtime:** canal `postgres_changes` (`event: '*'`, `schema: 'public'`, `table: 'vault_records'`, `filter: "user_id=eq.${uid}"`).
- **E2EE Meta:** linha na mesma tabela `vault_records` com `id = "_e2ee_meta"`, `entity_type = "e2ee_meta"`, `encrypted = false`.

### 6.3 Firebase (`extension/src/sync/adapters/firebaseAdapter.ts` + `backend-templates/firestore.rules`)
- **Autenticação REST (sem dependência obrigatória de SDK pesado, compatível com Firestore Rules):**
  - Login: `POST https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}` (`{ email, password, returnSecureToken: true }`).
  - Refresh automático (em `401` ou 60s antes de expirar): `POST https://securetoken.googleapis.com/v1/token?key=${apiKey}` (`application/x-www-form-urlencoded`: `grant_type=refresh_token&refresh_token=...`).
- **Path exato do documento Firestore:**
  `projects/${projectId}/databases/(default)/documents/users/${uid}/vault_records/${recordId}`
- **Campos exatos no documento Firestore (`camelCase`):**
  - `id`: `stringValue` (deve ser igual a `recordId` nas Security Rules)
  - `entityType`: `stringValue` (`"island" | "island_tab" | "bookmark" | "e2ee_meta"`)
  - `updatedAt`: `integerValue` (inteiro Unix ms)
  - `deletedAt`: `nullValue: null` OU `integerValue`
  - `encrypted`: `booleanValue`
  - `payload`: `stringValue`
- **Push:** `POST .../documents:commit` em lotes de até `500` writes (`update` + `updateMask.fieldPaths = ['id','entityType','updatedAt','deletedAt','encrypted','payload']`).
- **Pull / Cursor:** `POST .../users/${uid}:runQuery` com `structuredQuery` em `collectionId: "vault_records"`, filtro `updatedAt GREATER_THAN_OR_EQUAL <sinceMs>`, `orderBy: [{ fieldPath: "updatedAt", direction: "ASCENDING" }]`; `nextCursor = String(maxUpdatedAt)`. O overlap seguro (`>=`) é deduplicado pelo LWW local do `SyncEngine`.
- **E2EE Meta:** documento em `users/${uid}/vault_records/_e2ee_meta` (`entityType: "e2ee_meta"`, `encrypted: false`).

### 6.4 GitHub Gist (`extension/src/sync/adapters/gistAdapter.ts`)
- **API Base:** `https://api.github.com` com headers `Authorization: Bearer ${token}`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`.
- **Nome padrão do arquivo:** `"atoll-vault.v2.json"` (em Gist privado `public: false`).
- **Estrutura JSON do arquivo:**
  ```json
  {
    "schemaVersion": 2,
    "updatedAt": 1700000000000,
    "records": [ /* SyncRecord[] ordenados por (id ASC, entityType ASC) */ ]
  }
  ```
- **Pull / Cursor (`ETag` + `304`):** envia `GET /gists/${gistId}` com header `If-None-Match: ${sinceCursor}`. Em `304 Not Modified`, retorna `{ records: [], nextCursor: sinceCursor }`. Em `200 OK`, lê o novo header `ETag` como `nextCursor`. Se `file.truncated === true` e `file.raw_url` presente, faz `GET file.raw_url` (com `Authorization: Bearer ${token}`) antes de parsear o JSON.
- **Push (LWW Merge):** sempre faz `GET /gists/${gistId}` antes do `PATCH`, mescla o snapshot remoto com os registros locais via LWW + Tombstone e envia `PATCH /gists/${gistId}` com `records` ordenados deterministicamente.
- **E2EE Meta:** registro `id = "_e2ee_meta"`, `entityType = "e2ee_meta"` dentro do array `records` do mesmo arquivo.

---

## 7. Arquivos de `spec/` para Copiar Intactos & Variáveis CSS `--atoll-*`

### 7.1 Arquivos em `spec/` para copiar para `app/src/main/assets/spec/` no Android
Copie **exatamente estes arquivos** sem alterar chaves ou valores (mantendo a subestrutura de pastas):

```text
spec/schema-v2.json
spec/smart-rules.json
spec/smart-rules.schema.json
spec/theme-tokens.schema.json
spec/themes/clean_light.json
spec/themes/clean_dark.json
spec/themes/cyber_neon.json
spec/test-vectors/url-and-smart-vectors.json
spec/test-vectors/import-export-vectors.json
spec/test-vectors/e2ee-vectors.json
```

> **Nota:** copie os 3 arquivos `spec/test-vectors/*.json` também para os testes unitários JVM (`app/src/test/resources/spec/test-vectors/` ou carregando direto de `assets/spec/test-vectors/`) para garantir paridade 100% entre Kotlin e TypeScript no JUnit.

### 7.2 Variáveis CSS `--atoll-*` (`extension/src/styles/tokens.css` & `extension/src/theme/applyTheme.ts`)
O endpoint **`GET /api/v2/theme.css`** do servidor LAN Android deve emitir estas **32 variáveis CSS exatas** em `:root { ... }` mapeadas 1:1 do `AtollThemePack` ativo:

| Variável CSS | Origem em `spec/themes/*.json` | Formato / Unidade |
| :--- | :--- | :--- |
| `--atoll-bg` | `colors.background` | Hex (ex.: `#F8FAFC`) |
| `--atoll-surface` | `colors.surface` | Hex |
| `--atoll-surface-elevated` | `colors.surfaceElevated` | Hex |
| `--atoll-primary` | `colors.primary` | Hex |
| `--atoll-on-primary` | `colors.onPrimary` | Hex |
| `--atoll-secondary` | `colors.secondary` | Hex |
| `--atoll-tertiary` | `colors.tertiary` | Hex |
| `--atoll-error` | `colors.error` | Hex |
| `--atoll-text-primary` | `colors.textPrimary` | Hex |
| `--atoll-text-muted` | `colors.textMuted` | Hex |
| `--atoll-border` | `colors.border` | Hex |
| `--atoll-border-focus` | `colors.borderFocus` | Hex |
| `--atoll-island-blue` | `islandPalette.blue` | Hex |
| `--atoll-island-purple` | `islandPalette.purple` | Hex |
| `--atoll-island-green` | `islandPalette.green` | Hex |
| `--atoll-island-orange` | `islandPalette.orange` | Hex |
| `--atoll-island-red` | `islandPalette.red` | Hex |
| `--atoll-island-cyan` | `islandPalette.cyan` | Hex |
| `--atoll-island-pink` | `islandPalette.pink` | Hex |
| `--atoll-island-yellow` | `islandPalette.yellow` | Hex |
| `--atoll-font-ui` | `typography.fontStackWeb` | CSS font-family stack |
| `--atoll-font-size` | `typography.baseSizePx` | `${value}px` |
| `--atoll-heading-weight` | `typography.headingWeight` | Número (ex.: `600`) |
| `--atoll-radius-card` | `shape.cardRadiusDp` | `${value}px` |
| `--atoll-radius-btn` | `shape.buttonRadiusDp` | `${value}px` |
| `--atoll-radius-chip` | `shape.chipRadiusDp` | `${value}px` |
| `--atoll-radius-input` | `shape.inputRadiusDp` | `${value}px` |
| `--atoll-border-width` | `surface.borderWidthDp` | `${value}px` |
| `--atoll-elevation` | `surface.elevationDp` | Número sem unidade (ex.: `2`) |
| `--atoll-card-padding` | `density.cardPaddingDp` | `${value}px` |
| `--atoll-list-gap` | `density.listGapDp` | `${value}px` |
| `--atoll-item-min-height` | `density.itemMinHeightDp` | `${value}px` |

*(Total: 32 variáveis CSS `--atoll-*` exatas.)*
Atributos `data-*` opcionais aplicados em `document.documentElement` no Web Companion para paridade visual completa (especialmente para o modo TUI do `cyber_neon`):
- `data-theme-mode`: `theme.mode` (`"light"` | `"dark"`)
- `data-surface-style`: `theme.surface.style` (`"elevated"` | `"outlined"`)
- `data-terminal-chrome`: `String(theme.chrome.terminalChrome)` (`"true"` | `"false"`)
