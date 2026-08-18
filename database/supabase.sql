-- Criar tabela de usuários
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  telefone TEXT,
  endereco TEXT,
  cidade TEXT,
  bio TEXT,
  foto TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS telefone TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS endereco TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS cidade TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS bio TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS foto TEXT;

-- Criar tabela de pedidos
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  cliente TEXT NOT NULL,
  telefone TEXT,
  pagamento TEXT DEFAULT 'Pix',
  entrega DATE,
  obs TEXT,
  itens JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'novo',
  foto TEXT,
  "criadoEm" BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW()) * 1000
);

CREATE INDEX IF NOT EXISTS idx_orders_user_id ON public.orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_criado_em ON public.orders("criadoEm");

-- Criação do bucket de imagens para pedidos e perfis
-- Acesse o painel do Supabase > Storage > Create bucket
-- bucket: order-images
-- public: true
-- Opcional: também pode usar o mesmo bucket para profiles e orders.

-- Políticas reais para o bucket order-images
CREATE POLICY "Public read access to order-images"
ON storage.objects FOR SELECT
USING (bucket_id = 'order-images');

CREATE POLICY "Authenticated upload to order-images"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'order-images' AND auth.role() = 'authenticated');

CREATE POLICY "Authenticated update to order-images"
ON storage.objects FOR UPDATE
USING (bucket_id = 'order-images' AND auth.role() = 'authenticated');

CREATE POLICY "Authenticated delete from order-images"
ON storage.objects FOR DELETE
USING (bucket_id = 'order-images' AND auth.role() = 'authenticated');

-- Tabela de configuração do WhatsApp e ajustes da loja
CREATE TABLE IF NOT EXISTS public.app_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, key)
);

CREATE INDEX IF NOT EXISTS idx_app_config_user_id ON public.app_config(user_id);

-- Políticas para usuários e pedidos (quando forem usados com Supabase Auth)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own profile"
ON public.users FOR SELECT
USING (auth.uid() = id);

CREATE POLICY "Users can insert own profile"
ON public.users FOR INSERT
WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can update own profile"
ON public.users FOR UPDATE
USING (auth.uid() = id);

CREATE POLICY "Users can view own orders"
ON public.orders FOR SELECT
USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own orders"
ON public.orders FOR INSERT
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own orders"
ON public.orders FOR UPDATE
USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own orders"
ON public.orders FOR DELETE
USING (auth.uid() = user_id);

CREATE POLICY "Users can view own config"
ON public.app_config FOR SELECT
USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own config"
ON public.app_config FOR INSERT
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own config"
ON public.app_config FOR UPDATE
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own config"
ON public.app_config FOR DELETE
USING (auth.uid() = user_id);
