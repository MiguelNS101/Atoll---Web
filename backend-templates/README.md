# Templates BYOB (Bring Your Own Backend) — Atoll

O Atoll sincroniza suas ilhas de abas e bookmarks diretamente no **seu próprio projeto** Supabase ou Firebase, com criptografia ponta-a-ponta (E2EE) opcional. Nenhum servidor central do Atoll recebe seus dados.

---

## Opção A: Supabase (PostgreSQL + Realtime)

1. **Crie ou abra seu projeto** no [Supabase](https://supabase.com/dashboard) e habilite o login por **Email/Password** em *Authentication → Providers*.
2. **Execute a migração SQL:** abra o *SQL Editor*, copie todo o conteúdo de `supabase-migration.sql` e clique em **Run**. O script é idempotente e cria a tabela `public.vault_records`, o trigger LWW com `server_seq`, as políticas RLS por usuário e ativa o Realtime automaticamente.
3. **Conecte no Atoll:** em *Project Settings → API*, copie a **Project URL** e a **anon public key**, cole na configuração do driver Supabase do Atoll e faça login com o e-mail/senha da sua conta.

---

## Opção B: Firebase (Cloud Firestore + Auth)

1. **Crie ou abra seu projeto** no [Firebase Console](https://console.firebase.google.com/), ative o **Cloud Firestore** e habilite **Email/Password** em *Authentication → Sign-in method*.
2. **Publique as regras de segurança:** em *Firestore Database → Rules*, substitua o conteúdo pelo arquivo `firestore.rules` desta pasta e clique em **Publish**. As regras restringem cada usuário a `/users/{uid}/vault_records/*`, validam os tipos obrigatórios e impedem regressão de timestamps (LWW).
3. **Conecte no Atoll:** em *Project Settings → General*, copie o **Project ID** e a **Web API Key**, cole na configuração do driver Firebase do Atoll e entre com seu e-mail e senha.

> **Segurança:** o QR Code / payload de pareamento do Atoll exporta apenas os identificadores públicos do backend (`url`/`anonKey` ou `projectId`/`apiKey`) e **nunca** inclui senhas de conta, tokens de acesso ou sua senha mestra E2EE.
