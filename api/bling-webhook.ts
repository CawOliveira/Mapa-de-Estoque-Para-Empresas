import { createClient } from '@supabase/supabase-js';

export default async function handler(req: any, res: any) {
  // Se o Bling testar a URL via GET ou enviar callback de OAuth
  if (req.method === 'GET') {
    if (req.query && req.query.code) {
      const qs = new URLSearchParams(req.query as Record<string, string>).toString();
      return res.redirect(`/?${qs}`);
    }
    return res.status(200).json({ status: 'ok', message: 'Webhook endpoint do Bling ativo e operacional!' });
  }

  // Apenas aceita POST para eventos do Webhook
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
    
    if (!supabaseUrl || !supabaseKey) {
      console.error('Missing Supabase variables for Bling Webhook');
      return res.status(500).json({ error: 'Faltando variáveis do Supabase na Vercel (SUPABASE_URL e SUPABASE_ANON_KEY)' });
    }

    const supabase = createClient(supabaseUrl, supabaseKey);

    // Normalizar body (pode vir como string ou objeto)
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (e) {
        // Tentar parsear se vier como urlencoded data=...
        if (body.includes('data=')) {
          const params = new URLSearchParams(body);
          const dataStr = params.get('data');
          if (dataStr) {
            try { body = JSON.parse(dataStr); } catch (_) {}
          }
        }
      }
    }

    // Suporta array de eventos ou evento único
    let eventsList: any[] = [];
    if (Array.isArray(body)) {
      eventsList = body;
    } else if (body && Array.isArray(body.events)) {
      eventsList = body.events;
    } else if (body && (body.event || body.type || body.data)) {
      eventsList = [body];
    } else {
      // Retorna 200 para testes de validação do Bling mesmo com body vazio
      return res.status(200).json({ success: true, message: 'Nenhum evento detectado' });
    }

    for (const item of eventsList) {
      const eventName = String(item.event || item.type || '').toLowerCase();
      const data = item.data || item;

      if (!data) continue;

      // 1. Lida com Exclusão de Produtos
      if (eventName === 'product.deleted' || eventName === 'produto.excluido') {
        const blingId = String(data.id || data.idBling || '');
        if (blingId) {
          const { data: existing } = await supabase.from('produtos').select('id, nome').eq('id_bling', blingId).single();
          if (existing && !existing.nome.startsWith('[EXCLUÍDO]')) {
            await supabase.from('produtos').update({
              nome: '[EXCLUÍDO] ' + existing.nome,
              id_rua: null,
              numero: 0,
              nivel: 0,
              lado: ''
            }).eq('id', existing.id);
          }
        }
      }

      // 2. Lida com Criação/Atualização de Produtos (incluindo Kits/Composições)
      if (
        eventName === 'product.updated' || eventName === 'product.created' ||
        eventName === 'produto.alterado' || eventName === 'produto.criado' ||
        eventName === 'produtos'
      ) {
        const blingId = String(data.id || '');
        const sku = String(data.codigo || data.sku || '').trim();
        const nome = String(data.nome || '').trim();
        const imageUrl = data.imagemURL || data.image_url || '';
        const tipo = String(data.tipo || '').toUpperCase();
        const formato = String(data.formato || '').toUpperCase();
        const isComp = tipo === 'E' || formato === 'E' || tipo === 'KIT' || formato === 'KIT';

        if (sku || blingId) {
          // Busca por id_bling primeiro, depois por sku_principal
          let { data: existing } = await supabase.from('produtos').select('id, nome, tipo_bling, formato_bling').eq('id_bling', blingId).single();
          if (!existing && sku) {
            const { data: bySku } = await supabase.from('produtos').select('id, nome, tipo_bling, formato_bling').eq('sku_principal', sku).single();
            existing = bySku;
          }

          if (existing) {
            const updatePayload: any = {
              id_bling: blingId || undefined,
              nome: nome || undefined,
              image_url: imageUrl || undefined
            };
            if (isComp) {
              updatePayload.tipo_bling = 'E';
              updatePayload.formato_bling = 'E';
            }
            await supabase.from('produtos').update(updatePayload).eq('id', existing.id);
          } else if (eventName.includes('created') || eventName.includes('criado') || eventName === 'produtos') {
            await supabase.from('produtos').insert([{
              id: `pb_${Date.now()}_${Math.random().toString(36).substr(2,6)}`,
              id_bling: blingId,
              sku_principal: sku,
              nome: nome || 'Novo Produto Bling',
              image_url: imageUrl,
              estoque_bling: data.estoque?.saldoVirtualTotal || 0,
              tipo_bling: isComp ? 'E' : (tipo || 'S'),
              formato_bling: isComp ? 'E' : (formato || 'S'),
              numero: 0,
              nivel: 0,
              lado: ''
            }]);
          }
        }
      }

      // 3. Lida com Atualizações de Estoque
      if (
        eventName === 'virtual_stock.updated' || eventName === 'stock.updated' || eventName === 'stock.created' ||
        eventName === 'estoque.alterado' || eventName === 'estoques'
      ) {
        const idProdutoBling = String(data.produto?.id || data.idProduto || data.id || '');
        const saldoVirtual = data.saldoVirtualTotal ?? data.saldoVirtual ?? data.saldoFisicoTotal ?? data.saldo;

        if (idProdutoBling && saldoVirtual !== undefined) {
          const { data: existing } = await supabase.from('produtos').select('id').eq('id_bling', idProdutoBling).single();
          if (existing) {
            await supabase.from('produtos').update({
              estoque_bling: Number(saldoVirtual)
            }).eq('id', existing.id);
          }
        }
      }
    }

    // Retorna status 200 OK obrigatório em até 5s para o Bling
    return res.status(200).json({ success: true, processed: eventsList.length });

  } catch (err: any) {
    console.error('Webhook Error:', err.message);
    // Sempre responder com 200 ou 500 sem travar
    return res.status(200).json({ success: false, error: err.message });
  }
}
