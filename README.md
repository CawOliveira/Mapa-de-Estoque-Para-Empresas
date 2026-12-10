# 📦 WMS Mapa de Estoque — Gestão Inteligente de Armazém

<div align="center">

![React](https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3FCF8E?style=for-the-badge&logo=supabase&logoColor=white)
![Google Gemini](https://img.shields.io/badge/Google_Gemini-AI_%26_OCR-4285F4?style=for-the-badge&logo=googlegemini&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-Serverless_API-000000?style=for-the-badge&logo=vercel&logoColor=white)

**Sistema completo de WMS (Warehouse Management System) para controle de endereçamento físico, padronização inteligente de SKUs com IA e integração bidirecional com ERP Bling (API v3).**

[🚀 Testar Demo Online](https://ais-pre-b6l2n6kdhmyoeczw2aih6q-68564395666.us-west2.run.app) · [🔌 Documentação da API REST](./API_CONSULTA_SKU.md) · [🗄️ Schema SQL](./supabase/schema.sql)

</div>

---

## 🎯 Problema Resolvido & Diferenciais Técnicos

Empresas de e-commerce e centros de distribuição frequentemente sofrem com **produtos sem localização física padronizada**, **SKUs inconsistentes** entre fornecedores e anúncios, e **divergências entre contagem física e saldo do ERP**.

Este sistema resolve o ciclo operacional completo:
1. **Endereçamento Físico Granular**: Mapeamento por **Rua → Posição (`P`) → Nível (`N`) → Lado (`A`/`B`)**, permitindo múltiplas posições para o mesmo SKU (estoque pulmão + picking).
2. **Padronização Automatizada de SKUs**: Motor híbrido que combina **IA Generativa (Google Gemini)** e **algoritmo determinístico offline** para gerar códigos padronizados para produtos simples, variações, originais vs. genéricos (`-GEN`) e kits compostos.
3. **Sincronização Segura com ERP Bling v3**: Fluxo completo **OAuth 2.0**, atualização parcial rápida de saldos de estoque, proteção contra sobrescrita de kits/descrições no Bling, tratamento de *Rate Limit* (`429`) com *backoff* e webhooks em tempo real.
4. **Modo Demonstração Out-of-the-Box**: Se as variáveis de ambiente do Supabase não estiverem presentes, a aplicação inicia com dados fictícios persistidos em `localStorage`, permitindo avaliar todas as telas imediatamente.

---

## 🏗️ Arquitetura do Sistema

```mermaid
flowchart LR
    U[Operador / Admin] --> FE[Frontend React + TypeScript + Tailwind]
    FE -->|Drag & Drop| DND[Mapa 2D dnd-kit]
    FE -->|OCR & SKU AI| GEM[Google Gemini SDK]
    FE -->|CRUD & Realtime| SUPA[(Supabase PostgreSQL)]
    FE -->|Sync & Balanços| PROXY[Proxy /bling-api & /bling-oauth]
    PROXY --> BLING[Bling API v3]
    BLING -->|Webhooks & Callback| WH[Vercel Function /api/bling-webhook]
    WH --> SUPA
    EXT[Sistemas Externos / n8n / Coletores] -->|GET / POST Batch| SKUAPI[Vercel Function /api/consulta-sku]
    SKUAPI --> SUPA
```

---

## ✨ Principais Módulos e Funcionalidades

| Módulo | Descrição Técnica |
| :--- | :--- |
| **📊 Painel Geral (Dashboard)** | Visão executiva com total de produtos, pendentes de alocação, ocupação percentual por rua, divergências ERP vs. contagem física e últimas movimentações. |
| **🗺️ Mapa Visual Interativo (2D)** | Grade interativa por Rua/Posição com movimentação *Drag & Drop* (`@dnd-kit/core`) e registro automático de transferência no histórico. |
| **🤖 Gerador de SKU com IA + Sandbox** | Geração unitária ou em lote usando `@google/genai` com regras logísticas estritas e *fallback* determinístico local caso não haja chave API. |
| **📷 Leitura de Etiquetas (OCR Vision)** | Extração de nome e referência do fabricante diretamente da foto do produto/caixa via Gemini Vision. |
| **🔗 Integração ERP Bling v3** | OAuth 2.0 com *refresh token* automático, sincronização completa de catálogo, composições/kits, atualização rápida de saldos de estoque e vinculação de código do fornecedor. |
| **🔌 API Serverless de Consulta SKU** | Endpoint REST (`/api/consulta-sku`) com suporte a lote (`GET`/`POST`), busca exata/parcial e CORS habilitado ([ver docs](./API_CONSULTA_SKU.md)). |
| **📋 Separação (Picking) & Relatórios** | Lista de coleta via query string (`?orderSkus=SKU1:10,SKU2:5`), filtro por inatividade de contagem, detecção de SKU duplicado, impressão e exportação CSV. |
| **🔐 RBAC & Fila Offline** | Perfis `admin` e `operador`, além de fila de sincronização em `localStorage` para resiliência em redes instáveis. |

---

## 🛠️ Stack Tecnológica

- **Frontend**: React 18, TypeScript, Vite 7, Tailwind CSS v4
- **UI & Interatividade**: `@dnd-kit/core`, Framer Motion, Lucide React
- **Banco de Dados**: Supabase (PostgreSQL) + `localStorage` (Modo Demo / Fila Offline)
- **Backend / Serverless**: Vercel Functions (`api/consulta-sku.ts`, `api/bling-webhook.ts`)
- **Inteligência Artificial**: Google GenAI SDK (`@google/genai`)
- **Integrações**: Bling ERP API v3 (OAuth 2.0, Webhooks, Produtos, Composições, Estoques e Depósitos)

---

## 🚀 Como Rodar Localmente

### Opção 1: Modo Demonstração (Sem configurar banco ou APIs)
```bash
git clone https://github.com/carllosaugusto/wms-mapa-estoque.git
cd wms-mapa-estoque
npm install
npm run dev
```
1. Acesse `http://localhost:3000`.
2. Na tela de login, clique em **"Entrar em Modo Demonstração"** (ou utilize `admin@demo.com` / senha `123`).
3. Todas as telas, mapa 2D, relatórios, histórico e gerador de SKUs estarão populados com dados fictícios.

### Opção 2: Ambiente Completo (Supabase + Gemini + Bling)
1. Crie um projeto no [Supabase](https://supabase.com) e execute [`supabase/schema.sql`](./supabase/schema.sql) no **SQL Editor**.
2. Copie o arquivo de variáveis de ambiente:
   ```bash
   cp .env.example .env
   ```
3. Preencha as chaves no `.env`:
   ```env
   VITE_SUPABASE_URL=https://seu-projeto.supabase.co
   VITE_SUPABASE_ANON_KEY=sua-anon-key
   VITE_GEMINI_API_KEY=sua-chave-gemini-opcional
   ```
4. *(Opcional)* Para integrar ao **Bling API v3**, acesse a aba **Integração Bling** como Administrador, informe `Client ID`, `Client Secret`, o nome do depósito desejado (ou deixe em branco para usar o depósito padrão) e clique em **Autorizar com Bling**.

---

## 🗂️ Estrutura de Pastas

```text
├── api/
│   ├── bling-webhook.ts        # Webhook em tempo real & callback OAuth do Bling
│   └── consulta-sku.ts         # API REST pública de consulta de SKUs e localizações
├── src/
│   ├── components/
│   │   ├── BlingSyncModal.tsx  # Painel de progresso e logs de sincronização
│   │   ├── PickingModal.tsx    # Modal de coleta/separação de pedidos (lista e mapa)
│   │   └── SkuGeneratorModal.tsx # Gerador em lote e sandbox de regras de SKU
│   ├── data/
│   │   └── demoSeed.ts         # Dados fictícios iniciais para o Modo Demonstração
│   ├── lib/
│   │   └── supabase.ts         # Cliente Supabase e detecção automática de ambiente
│   ├── services/
│   │   ├── bling.ts            # Cliente Bling API v3 (OAuth, retry 429, estoque, kits)
│   │   ├── gemini.ts           # OCR de etiquetas com Gemini Vision
│   │   └── skuGenerator.ts     # Regras de padronização SKU + IA + fallback offline
│   ├── App.tsx                 # Controlador principal e views do WMS
│   └── types.ts                # Interfaces TypeScript de domínio
├── supabase/
│   └── schema.sql              # DDL completa das tabelas e índices no PostgreSQL
├── API_CONSULTA_SKU.md         # Especificação e exemplos (cURL, JS, Python) da API
└── vercel.json                 # Proxy reverso para Bling API e roteamento SPA
```

---

## 👨‍💻 Sobre o Autor

**Carlos Augusto** — Desenvolvedor Full-Stack  
Focado na construção de aplicações web modernas, sistemas de gestão (WMS/ERP), APIs serverless e automações práticas com Inteligência Artificial.

- 📧 **E-mail**: [contato.carllosaugusto@gmail.com](mailto:contato.carllosaugusto@gmail.com)
- 🌐 **Demo do Projeto**: [Acessar Aplicação](https://ais-pre-b6l2n6kdhmyoeczw2aih6q-68564395666.us-west2.run.app)
- 💼 **Disponível para oportunidades**: Desenvolvedor Frontend / Full-Stack (React, TypeScript, Node.js, PostgreSQL/Supabase, Integrações REST & IA).
