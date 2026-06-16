import { createClient } from '@supabase/supabase-js';

export default async function handler(req: any, res: any) {
  // Configura cabeçalhos de CORS para permitir consultas de qualquer origem/outro sistema
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  // Trata requisições de preflight (OPTIONS)
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Apenas aceita GET e POST
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      message: 'Método não permitido. Utilize GET ou POST.'
    });
  }

  try {
    let skusToQuery: string[] = [];
    let isBatchQuery = false;

    // Extrai o SKU ou SKUS com base no método HTTP
    if (req.method === 'GET') {
      const rawSku = req.query?.sku || '';
      const rawSkus = req.query?.skus || '';
      
      if (rawSkus) {
        isBatchQuery = true;
        if (Array.isArray(rawSkus)) {
          skusToQuery = rawSkus.map((s: any) => String(s).trim());
        } else {
          skusToQuery = String(rawSkus).split(',').map((s: any) => String(s).trim());
        }
      } else if (rawSku) {
        if (String(rawSku).includes(',')) {
          isBatchQuery = true;
          skusToQuery = String(rawSku).split(',').map((s: any) => String(s).trim());
        } else {
          skusToQuery = [String(rawSku).trim()];
        }
      }
    } else if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch (e) {}
      }
      
      const rawSku = body?.sku;
      const rawSkus = body?.skus;

      if (rawSkus) {
        isBatchQuery = true;
        if (Array.isArray(rawSkus)) {
          skusToQuery = rawSkus.map((s: any) => String(s).trim());
        } else {
          skusToQuery = String(rawSkus).split(',').map((s: any) => String(s).trim());
        }
      } else if (rawSku) {
        if (Array.isArray(rawSku)) {
          isBatchQuery = true;
          skusToQuery = rawSku.map((s: any) => String(s).trim());
        } else if (String(rawSku).includes(',')) {
          isBatchQuery = true;
          skusToQuery = String(rawSku).split(',').map((s: any) => String(s).trim());
        } else {
          skusToQuery = [String(rawSku).trim()];
        }
      }
    }

    skusToQuery = skusToQuery.map(s => s.trim()).filter(Boolean);

    if (skusToQuery.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Por favor, informe o parâmetro "sku" ou "skus" para a consulta.'
      });
    }

    // Inicializa a conexão com o Supabase usando as variáveis de ambiente
    const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
      console.error('Missing Supabase variables');
      return res.status(500).json({
        success: false,
        message: 'Erro de infraestrutura: Configurações do banco de dados ausentes.'
      });
    }

    const supabase = createClient(supabaseUrl, supabaseKey);

    // 1. Busca todas as ruas cadastradas para criarmos um dicionário de tradução rápido de ID_RUA para NOME_RUA
    const { data: ruasData, error: ruasError } = await supabase
      .from('ruas')
      .select('id, nome, descricao');

    if (ruasError) {
      console.error('Erro ao buscar ruas:', ruasError.message);
    }

    const ruasMap: Record<string, string> = {};
    if (ruasData) {
      ruasData.forEach((r: any) => {
        ruasMap[r.id] = String(r.nome).trim().toUpperCase();
      });
    }

    // Se for uma requisição em lote (Batch / Lista de SKUs)
    if (isBatchQuery) {
      // Cria variações de maiúsculo/minúsculo para a consulta ficar extremamente performática e segura no Supabase (.in)
      const queryVariations = new Set<string>();
      skusToQuery.forEach(sku => {
        queryVariations.add(sku);
        queryVariations.add(sku.toLowerCase());
        queryVariations.add(sku.toUpperCase());
      });

      const { data: prodsData, error: prodsError } = await supabase
        .from('produtos')
        .select('*')
        .in('sku_principal', Array.from(queryVariations));

      if (prodsError) {
        return res.status(500).json({
          success: false,
          message: 'Erro ao consultar banco de dados: ' + prodsError.message
        });
      }

      // Filtra produtos excluídos (cujo nome começa com [EXCLUÍDO])
      const activeProducts = (prodsData || []).filter((p: any) => {
        const nomeUpper = String(p.nome || '').toUpperCase();
        return !nomeUpper.startsWith('[EXCLUÍDO]');
      });

      // Estrutura o mapa de resultados
      const resultadosPorSku: Record<string, any> = {};
      skusToQuery.forEach(sku => {
        resultadosPorSku[sku] = {
          success: false,
          match_type: 'nenhum',
          total_resultados: 0,
          resultados: []
        };
      });

      let totalGlobalMatches = 0;

      activeProducts.forEach((p: any) => {
        const pSkuNorm = String(p.sku_principal || '').toLowerCase();
        
        skusToQuery.forEach(originalSku => {
          if (originalSku.toLowerCase() === pSkuNorm) {
            const resultEntry = resultadosPorSku[originalSku];
            resultEntry.success = true;
            resultEntry.match_type = 'exato';
            
            const ruaNome = p.id_rua ? (ruasMap[p.id_rua] || 'Desconhecida') : null;
            let localDefinido = false;
            let formatado = 'Sem localização cadastrada';
            
            if (p.id_rua) {
              localDefinido = true;
              const partes = [`RUA ${ruaNome}`, `P${p.numero}`, `N${p.nivel}`];
              if (p.lado) {
                partes.push(`(${p.lado})`);
              }
              formatado = partes.join(' - ');
            }

            resultEntry.resultados.push({
              id: p.id,
              nome: p.nome,
              sku_principal: p.sku_principal,
              id_bling: p.id_bling || null,
              estoque_bling: p.estoque_bling !== undefined && p.estoque_bling !== null ? Number(p.estoque_bling) : null,
              ultima_contagem: p.ultima_contagem !== undefined && p.ultima_contagem !== null ? Number(p.ultima_contagem) : null,
              localizacao: {
                alocado: localDefinido,
                id_rua: p.id_rua || null,
                rua_nome: ruaNome,
                numero: p.id_rua ? Number(p.numero) : null,
                nivel: p.id_rua ? Number(p.nivel) : null,
                lado: p.id_rua ? p.lado || null : null,
                formatado: formatado
              }
            });

            resultEntry.total_resultados = resultEntry.resultados.length;
            totalGlobalMatches++;
          }
        });
      });

      return res.status(200).json({
        success: true,
        query_skus: skusToQuery,
        total_resultados: totalGlobalMatches,
        resultados_por_sku: resultadosPorSku
      });
    }

    // Caso contrário, executa consulta de SKU único com suporte a fallback de pesquisa parcial (retrocompatível)
    const skuNormalized = skusToQuery[0];

    let { data: prodsData, error: prodsError } = await supabase
      .from('produtos')
      .select('*')
      .ilike('sku_principal', skuNormalized);

    let matchType = 'exato';

    if (prodsError) {
      return res.status(500).json({
        success: false,
        message: 'Erro ao consultar banco de dados: ' + prodsError.message
      });
    }

    // Se não encontrou por correspondência exata de SKU, tenta busca parcial (contém)
    if (!prodsData || prodsData.length === 0) {
      const { data: partialProds, error: partialError } = await supabase
        .from('produtos')
        .select('*')
        .ilike('sku_principal', `%${skuNormalized}%`);

      if (!partialError && partialProds && partialProds.length > 0) {
        prodsData = partialProds;
        matchType = 'parcial';
      } else {
        matchType = 'nenhum';
      }
    }

    // Filtra produtos excluídos (cujo nome começa com [EXCLUÍDO])
    const activeProducts = (prodsData || []).filter((p: any) => {
      const nomeUpper = String(p.nome || '').toUpperCase();
      return !nomeUpper.startsWith('[EXCLUÍDO]');
    });

    if (activeProducts.length === 0) {
      return res.status(200).json({
        success: false,
        query_sku: skuNormalized,
        match_type: 'nenhum',
        message: 'Nenhum produto ativo localizado com este SKU.',
        total_resultados: 0,
        resultados: []
      });
    }

    // Formata os resultados e as localizações físicas
    const resultadosFormatted = activeProducts.map((p: any) => {
      const ruaNome = p.id_rua ? (ruasMap[p.id_rua] || 'Desconhecida') : null;
      
      let localDefinido = false;
      let formatado = 'Sem localização cadastrada';
      
      if (p.id_rua) {
        localDefinido = true;
        const partes = [`RUA ${ruaNome}`, `P${p.numero}`, `N${p.nivel}`];
        if (p.lado) {
          partes.push(`(${p.lado})`);
        }
        formatado = partes.join(' - ');
      }

      return {
        id: p.id,
        nome: p.nome,
        sku_principal: p.sku_principal,
        id_bling: p.id_bling || null,
        estoque_bling: p.estoque_bling !== undefined && p.estoque_bling !== null ? Number(p.estoque_bling) : null,
        ultima_contagem: p.ultima_contagem !== undefined && p.ultima_contagem !== null ? Number(p.ultima_contagem) : null,
        localizacao: {
          alocado: localDefinido,
          id_rua: p.id_rua || null,
          rua_nome: ruaNome,
          numero: p.id_rua ? Number(p.numero) : null,
          nivel: p.id_rua ? Number(p.nivel) : null,
          lado: p.id_rua ? p.lado || null : null,
          formatado: formatado
        }
      };
    });

    return res.status(200).json({
      success: true,
      query_sku: skuNormalized,
      match_type: matchType,
      total_resultados: resultadosFormatted.length,
      resultados: resultadosFormatted
    });

  } catch (err: any) {
    console.error('Internal API Error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Erro interno ao processar requisição: ' + err.message
    });
  }
}
