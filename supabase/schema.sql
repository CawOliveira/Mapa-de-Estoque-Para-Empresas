-- Schema SQL para criação das tabelas no Supabase (PostgreSQL)

CREATE TABLE IF NOT EXISTS public.ruas (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  descricao TEXT DEFAULT '',
  max_numeros INTEGER NOT NULL DEFAULT 10,
  max_niveis INTEGER NOT NULL DEFAULT 4
);

CREATE TABLE IF NOT EXISTS public.produtos (
  id TEXT PRIMARY KEY,
  sku_principal TEXT NOT NULL,
  nome TEXT NOT NULL,
  id_rua TEXT REFERENCES public.ruas(id) ON DELETE SET NULL,
  numero INTEGER DEFAULT 0,
  nivel INTEGER DEFAULT 0,
  lado TEXT DEFAULT '',
  ultima_contagem NUMERIC DEFAULT 0,
  data_ultima_contagem BIGINT,
  extras TEXT DEFAULT '',
  image_url TEXT,
  codigo_fornecedor TEXT,
  id_bling TEXT,
  estoque_bling NUMERIC DEFAULT 0,
  tipo_bling TEXT,
  formato_bling TEXT,
  estrutura_bling JSONB
);

CREATE INDEX IF NOT EXISTS idx_produtos_sku ON public.produtos (sku_principal);
CREATE INDEX IF NOT EXISTS idx_produtos_id_bling ON public.produtos (id_bling);
CREATE INDEX IF NOT EXISTS idx_produtos_id_rua ON public.produtos (id_rua);

CREATE TABLE IF NOT EXISTS public.composicoes_produtos (
  id BIGSERIAL PRIMARY KEY,
  id_bling_pai TEXT,
  sku_pai TEXT,
  id_bling_filho TEXT,
  sku_filho TEXT,
  nome_filho TEXT,
  quantidade NUMERIC DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_composicoes_pai_bling ON public.composicoes_produtos (id_bling_pai);
CREATE INDEX IF NOT EXISTS idx_composicoes_pai_sku ON public.composicoes_produtos (sku_pai);

CREATE TABLE IF NOT EXISTS public.usuarios (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'operador' CHECK (role IN ('admin', 'operador')),
  nome TEXT NOT NULL,
  foto TEXT
);

-- Usuário administrador inicial (altere a senha após o primeiro acesso)
INSERT INTO public.usuarios (id, email, password, role, nome)
VALUES ('u_admin', 'admin@empresa.com', '123456', 'admin', 'Administrador')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.movimentacoes (
  id TEXT PRIMARY KEY,
  id_produto TEXT,
  nome_produto TEXT,
  sku_produto TEXT,
  tipo TEXT NOT NULL,
  local_origem TEXT,
  local_destino TEXT,
  detalhes TEXT,
  usuario TEXT,
  id_usuario TEXT,
  data_hora BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_movimentacoes_data ON public.movimentacoes (data_hora DESC);

CREATE TABLE IF NOT EXISTS public.configuracoes_bling (
  id INTEGER PRIMARY KEY DEFAULT 1,
  client_id TEXT,
  client_secret TEXT,
  access_token TEXT,
  refresh_token TEXT,
  expires_at BIGINT
);
