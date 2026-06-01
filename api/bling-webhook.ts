import { createClient } from '@supabase/supabase-js';

export default async function handler(req: any, res: any) {
  // Lida com redirecionamento de OAuth caso o usuário tenha configurado a callback do Bling para essa URL do Webhook
  if (req.method === 'GET' && req.query && req.query.code) {
    const qs = new URLSearchParams(req.query as Record<string, string>).toString();
    return res.redirect(`/?${qs}`);
  }

  // Apenas aceita POST para eventos do Webhook
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    // Validar assinatura HMAC - No ambiente de produção, certifique-se de validar usando seu Client Secret!
    const signature = req.headers['x-bling-signature-256'];
    
    const payload = req.body;
    const { event, data } = payload;
    
    // Variáveis de ambiente configuradas na Vercel (Adicione lá no painel da Vercel)
    // Para funcionar corretamente, você precisará ir no Dashboard da Vercel -> Settings -> Environment Variables
    // e adicionar SUPABASE_URL e SUPABASE_ANON_KEY (com os mesmos valores do seu .env)
    const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
    
    if (!supabaseUrl || !supabaseKey) {
      console.error('Missing Supabase variables');
      return res.status(500).json({ error: 'Faltando variáveis do Supabase na Vercel' });
    }

    const supabase = createClient(supabaseUrl, supabaseKey);

    // Lida com exclusão de Produtos do Bling
    if (event === 'product.deleted') {
       const existing = await supabase.from('produtos').select('id, nome').eq('id_bling', String(data.id)).single();
       if (existing.data && !existing.data.nome.startsWith('[EXCLUÍDO]')) {
          await supabase.from('produtos').update({
             nome: '[EXCLUÍDO] ' + existing.data.nome,
             id_rua: null,
             numero: 0,
             nivel: 0,
             lado: ''
          }).eq('id', existing.data.id);
       }
    }

    // Lida com atualização e criação de Produtos do Bling
    if (event === 'product.updated' || event === 'product.created') {
       // Buscar se o produto já existe pelo SKU
       const existing = await supabase.from('produtos').select('id').eq('sku_principal', data.codigo).single();
       
       if (existing.data) {
          // Atualizar o que já existe
          await supabase.from('produtos').update({
             id_bling: String(data.id),
             nome: data.nome,
             image_url: data.imagemURL || ''
          }).eq('id', existing.data.id);
       } else if (event === 'product.created') {
          // Criar novo produto se não existir e o evento for de criação
          await supabase.from('produtos').insert([{
             id: `pb_${Date.now()}_${Math.random().toString(36).substr(2,6)}`,
             id_bling: String(data.id),
             sku_principal: data.codigo,
             nome: data.nome,
             image_url: data.imagemURL || '',
             estoque_bling: 0,
             numero: 0,
             nivel: 0,
             lado: ''
          }]);
       }
    }

    // Lida com atualizações de Estoque Virtual (E-commerce) e Estoque Físico
    if (event === 'virtual_stock.updated' || event === 'stock.updated' || event === 'stock.created') {
       const idProdutoBling = String(data.produto.id);
       // Busca o produto correspondente no nosso banco atrelado ao ID do Bling
       const existing = await supabase.from('produtos').select('id').eq('id_bling', idProdutoBling).single();
       
       if (existing.data) {
          await supabase.from('produtos').update({
             estoque_bling: data.saldoVirtualTotal
          }).eq('id', existing.data.id);
       }
    }

    // Retorna status 2XX obrigatório em até 5 segundos para o Bling
    return res.status(200).json({ success: true });

  } catch (err: any) {
    console.error('Webhook Error:', err.message);
    return res.status(500).json({ error: err.message });
  }
}
