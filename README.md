# Atoll — Extensão Web (Desktop)

**Atoll** é um gerenciador universal de **Ilhas de Abas (Tab Islands / Tab Groups)** e **Favoritos** (*local-first*, privado e criptografado ponta-a-ponta), desenvolvido como extensão moderna para **Chrome, Opera / Opera GX, Edge, Brave e Firefox**, além de contar com um modo **Web Preview** para desenvolvimento rápido.

> **Versão Android (Mobile):** o aplicativo nativo do Atoll para Android, totalmente compatível com esta extensão (mesmo schema `v2`, mesma criptografia E2EE e sincronização direta via LAN/Tailscale ou nuvem), está disponível no repositório oficial:
> **[https://github.com/MiguelNS101/Atoll---Mobile](https://github.com/MiguelNS101/Atoll---Mobile)**

---

## Principais Recursos

### Ilhas de Abas & Vínculo ao Vivo (*Live Island Binding*)
- **Detecção automática de grupos do navegador:** identifica e separa automaticamente **Tab Islands (Opera / Opera GX)** e **Tab Groups (Chrome / Edge / Brave / Firefox)** ao capturar abas da janela.
- **Sincronização ao vivo da sessão:** ilhas ativas mantêm vínculo local com o grupo do navegador (`storage.session`, nunca enviado ao sync):
  - Abrir novas abas dentro da ilha (`Ctrl+Clique` ou botão `+` após navegar para um site) adiciona a aba automaticamente à ilha no Atoll.
  - Fechar ou redirecionar abas atualiza a ilha em tempo real.
  - Arrastar abas para dentro, para fora ou entre ilhas ativas move os registros automaticamente.
- **Estacionamento seguro (*Estacionar*):** reconcilia abas abertas/fechadas, fecha 100% das abas da ilha sem encerrar a janela do navegador (criando e desagrupando uma aba vazia de segurança quando necessário) e preserva intactas ilhas criadas no Android sem sessão local.
- **Organização visual:** reordenação de abas por **Drag-and-Drop** nativo, visualização em **Lista** ou **Grid** com miniaturas locais ultraleves (*event-driven*, salvas em `Blob` no IndexedDB e nunca sincronizadas) e **Import/Export** dedicado de Ilhas em JSON.

### Cofre de Favoritos (*Vault*) & Ponte Ilha ↔ Pasta
- Deduplicação inteligente por URL canônica (removendo parâmetros de rastreamento como `utm_*`).
- Regras locais de categorização automática (`spec/smart-rules.json`) e busca unificada entre ilhas e favoritos.
- Promoção de uma Ilha inteira para uma pasta de Favoritos e abertura de pastas de Favoritos como Ilhas de Abas.
- Importação e exportação em **Netscape HTML** e **Backup JSON v2**.

### Sincronização Multi-Dispositivo (Desktop ↔ Android)
Funciona 100% offline por padrão, com suporte opcional a sincronização criptografada ponta-a-ponta (E2EE — PBKDF2 + AES-GCM):
- **LAN / Tailscale (Android como Servidor Principal):** pareie com o [Atoll Mobile](https://github.com/MiguelNS101/Atoll---Mobile) via QR Code ou URI `atoll://pair`, com fallback automático Wi-Fi → Tailscale e reconexão inteligente.
- **Nuvem própria (*BYO Cloud*):** adaptadores prontos para **Supabase**, **Firebase Firestore** e **GitHub Gist** (templates de regras e migração em `backend-templates/`).

### Interface, Temas e Atualizações
- **Side Panel** nativo em navegadores Chromium e **Sidebar** no Firefox.
- Temas baseados em tokens semânticos (`spec/themes/`): **Clean Light**, **Clean Dark** e **Cyber Neon**.
- Verificador integrado de novas versões via **GitHub Releases** nas Configurações + script PowerShell de atualização em 1 comando no Windows (`scripts/update-extension.ps1`).

---

## Estrutura do Projeto

```text
.
├── extension/           # Extensão WXT + React + TypeScript + Tailwind CSS + Dexie (IndexedDB)
│   ├── src/browser/     # Adaptador de abas/grupos, Live Island Binding e captura de previews
│   ├── src/core/        # Normalização de URL, UUIDv7, Backup/Transfer JSON, Netscape HTML, SemVer
│   ├── src/db/          # Banco Dexie, outbox de sync, casos de uso e cache local de thumbnails
│   ├── src/sync/        # Motor de sync LWW, E2EE e adaptadores (LAN, Supabase, Firebase, Gist)
│   └── src/entrypoints/ # Background service worker e interface Side Panel
├── spec/                # Especificação compartilhada com o Atoll Android (schemas JSON, temas, vetores)
├── backend-templates/   # Regras Firestore e migration SQL para Supabase
└── scripts/             # Utilitários (ex.: update-extension.ps1 para atualizar build local no Windows)
```

---

## Pré-requisitos

- **Node.js 22+** (recomendado; compatível com npm)

---

## Como Rodar e Compilar

### 1. Instalar dependências

```bash
npm install
npm --prefix extension install
```

### 2. Desenvolvimento

- **Modo Web Preview** (interface da extensão no navegador em `http://localhost:3000`):
  ```bash
  npm run dev
  ```
- **Desenvolvimento da Extensão (Chromium / Chrome / Opera / Edge / Brave):**
  ```bash
  npm --prefix extension run dev
  ```
- **Desenvolvimento da Extensão (Firefox):**
  ```bash
  npm --prefix extension run dev:firefox
  ```

### 3. Builds de Produção e Empacotamento

```bash
# Build Chrome / Opera / Edge / Brave (MV3) -> extension/.output/chrome-mv3
npm --prefix extension run build

# Build Firefox (MV2) -> extension/.output/firefox-mv2
npm --prefix extension run build:firefox

# Build Web Preview -> extension/.output/web-preview
npm --prefix extension run build:preview

# Gerar arquivos .zip prontos para distribuição/releases
npm --prefix extension run zip
npm --prefix extension run zip:firefox
```

### 4. Validação Completa (Spec + Typecheck + Testes + Todos os Builds)

```bash
npm run check:web
```

---

## Como Carregar a Extensão Localmente

### Chrome, Opera / Opera GX, Edge e Brave
1. Execute `npm --prefix extension run build`.
2. Abra a página de extensões (`chrome://extensions` ou `opera://extensions`).
3. Ative o **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta `extension/.output/chrome-mv3`.

### Firefox
1. Execute `npm --prefix extension run build:firefox`.
2. Abra `about:debugging#/runtime/this-firefox`.
3. Clique em **Carregar extensão temporária** e selecione `extension/.output/firefox-mv2/manifest.json`.

### Atualização rápida no Windows (GitHub Releases)
Se você utiliza a extensão descompactada localmente a partir de releases do GitHub, pode atualizar a pasta local em um comando com o script auxiliar:

```powershell
.\scripts\update-extension.ps1
```

---

## Ecossistema Atoll

| Plataforma | Repositório | Descrição |
| --- | --- | --- |
| **Desktop (WebExtension)** | Este repositório | Extensão para Chrome, Opera GX, Edge, Brave e Firefox + Web Preview |
| **Android (Mobile)** | [MiguelNS101/Atoll---Mobile](https://github.com/MiguelNS101/Atoll---Mobile) | App Android nativo com sync LAN/Tailscale (servidor local), QR pairing e E2EE |

Ambos os projetos compartilham o contrato de dados `schema-v2.json`, as regras de normalização de URL, os temas semânticos e os vetores de teste de criptografia E2EE definidos em `spec/`.
