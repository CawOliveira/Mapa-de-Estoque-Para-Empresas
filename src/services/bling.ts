import { supabase } from '../lib/supabase';

export interface BlingConfig {
  id: number;
  client_id: string;
  client_secret: string;
  access_token: string;
  refresh_token: string;
  expires_at: number;
}

const BLING_API_BASE = '/bling-api/v3';
const BLING_OAUTH_BASE = '/bling-oauth/Api/v3';

if (typeof window !== 'undefined') {
  // Hack to use current host in vercel without relying on relative path if we want
  // But relative path is fine since vercel.json proxies it to the exact same origin
}

const getBasicAuth = (clientId: string, clientSecret: string) => {
  return btoa(`${clientId}:${clientSecret}`); 
};

export const getBlingConfig = async (): Promise<Partial<BlingConfig> | null> => {
    const { data } = await supabase.from('configuracoes_bling').select('*').eq('id', 1).single();
    return data;
}

export const saveBlingConfig = async (config: Partial<BlingConfig>) => {
    await supabase.from('configuracoes_bling').upsert({ id: 1, ...config });
}

export const exchangeCode = async (code: string) => {
    const config = await getBlingConfig();
    if (!config || !config.client_id || !config.client_secret) {
      throw new Error("Credenciais do Bling não configuradas.");
    }

    const res = await fetch(`${BLING_OAUTH_BASE}/oauth/token`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Authorization': `Basic ${getBasicAuth(config.client_id, config.client_secret)}`,
            'Accept': '1.0'
        },
        body: new URLSearchParams({
            grant_type: 'authorization_code',
            code
        })
    });
    
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Erro na API Bling (${res.status}): ${text.slice(0, 100)}`);
    }

    const data = await res.json();
    if (data.error) throw new Error(data.error.description || data.error);

    await saveBlingConfig({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: Date.now() + (data.expires_in * 1000)
    });
}

export const refreshTokenIfNeeded = async () => {
    let config = await getBlingConfig();
    if (!config || !config.refresh_token) return null;

    if (!config.access_token || Date.now() > (config.expires_at || 0) - 60000) { 
        if(!config.client_id || !config.client_secret) throw new Error("Client ID ou Secret ausentes");

        const res = await fetch(`${BLING_OAUTH_BASE}/oauth/token`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Authorization': `Basic ${getBasicAuth(config.client_id, config.client_secret)}`,
                'Accept': '1.0'
            },
            body: new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: config.refresh_token
            })
        });
        
        if (!res.ok) {
            const text = await res.text();
            throw new Error(`Erro atualizar token (${res.status}): ${text.slice(0, 100)}`);
        }

        const data = await res.json();
        if (data.error) throw new Error("A autorização do Bling expirou ou é inválida. Autorize novamente.");

        config = {
            ...config,
            access_token: data.access_token,
            refresh_token: data.refresh_token,
            expires_at: Date.now() + (data.expires_in * 1000)
        };
        await saveBlingConfig(config);
    }
    return config.access_token;
}

export const fetchBlingProducts = async (onProgress?: (page: number, total: number) => void) => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    let allProducts: any[] = [];
    let page = 1;
    let hasMore = true;
    const delay = (ms: number) => new Promise(res => setTimeout(res, ms));

    while (hasMore) {
        if (page > 1) {
            await delay(350); // Previne 429 Too Many Requests (Limite 3/sec Bling)
        }
        
        const res = await fetch(`${BLING_API_BASE}/produtos?pagina=${page}&limite=100`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });
        
        if (res.status === 429) {
            console.warn("Bling Rate Limit hit. Waiting 2 seconds...");
            await delay(2000);
            continue; // Tenta a mesma página novamente
        }

        if (!res.ok) {
            const text = await res.text();
            throw new Error(`Erro ao buscar produtos (${res.status}): ${text.slice(0, 100)}`);
        }
        const json = await res.json();
        if (json.error && json.error.type !== "WARNING") {
             if (json.error.type === 'VALIDATION_ERROR' || json.error.description) {
                 console.error(json.error);
                 throw new Error(json.error.description || "Erro do Bling");
             }
        }
        
        const data = json.data || [];
        allProducts = [...allProducts, ...data];
        
        if (onProgress) {
             onProgress(page, allProducts.length);
        }
        
        if (data.length < 100) {
            hasMore = false;
        } else {
            page++;
        }
    }
    return allProducts;
}

export const fetchBlingCompositionProducts = async (onProgress?: (page: number, total: number) => void) => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    const mapById = new Map<number, any>();
    const delay = (ms: number) => new Promise(res => setTimeout(res, ms));

    const fetchByFilter = async (queryParam: string) => {
        let page = 1;
        let hasMore = true;

        while (hasMore) {
            await delay(350);
            const res = await fetch(`${BLING_API_BASE}/produtos?pagina=${page}&limite=100&${queryParam}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });

            if (res.status === 429) {
                await delay(2000);
                continue;
            }

            if (!res.ok) {
                break;
            }

            const json = await res.json();
            const data = json.data || [];
            for (const item of data) {
                if (item && item.id) {
                    mapById.set(item.id, item);
                }
            }

            if (onProgress) {
                onProgress(page, mapById.size);
            }

            if (data.length < 100) {
                hasMore = false;
            } else {
                page++;
            }
        }
    };

    // Tenta buscar por tipo=E, formato=E, criterio=5
    try { await fetchByFilter('tipo=E'); } catch (e) { console.warn("Erro ao buscar tipo=E:", e); }
    try { await fetchByFilter('formato=E'); } catch (e) { console.warn("Erro ao buscar formato=E:", e); }
    try { await fetchByFilter('criterio=5'); } catch (e) { console.warn("Erro ao buscar criterio=5:", e); }

    return Array.from(mapById.values());
}

export const fetchBlingDeposits = async () => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    const res = await fetch(`${BLING_API_BASE}/depositos?pagina=1&limite=100`, {
        headers: {
            'Authorization': `Bearer ${token}`
        }
    });

    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Erro ao buscar depósitos (${res.status}): ${text.slice(0, 100)}`);
    }

    const json = await res.json();
    if (json.error) throw new Error(json.error.description || "Erro ao buscar depósitos");

    return json.data || [];
}

export const fetchBlingStockBalances = async (onProgress?: (page: number, total: number) => void) => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    let page = 1;
    let hasMore = true;
    const allBalances: any[] = [];
    const delay = (ms: number) => new Promise(res => setTimeout(res, ms));

    while (hasMore) {
        try {
            const res = await fetch(`${BLING_API_BASE}/estoques/saldos?pagina=${page}&limite=100`, {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (res.status === 429) {
                console.warn(`Bling Rate Limit (429) na busca de saldos página ${page}. Aguardando...`);
                await delay(1500);
                continue;
            }

            if (!res.ok) {
                const text = await res.text();
                // Se a rota falhar por qualquer motivo na paginação, interrompe
                console.warn(`Aviso na busca de saldos página ${page}:`, text);
                break;
            }

            const json = await res.json();
            const data = json.data || [];
            allBalances.push(...data);

            if (onProgress) {
                onProgress(page, allBalances.length);
            }

            if (data.length < 100) {
                hasMore = false;
            } else {
                page++;
                await delay(250); // Respeita limites de requisição do Bling
            }
        } catch (err) {
            console.error(`Erro ao buscar saldos página ${page}:`, err);
            break;
        }
    }

    return allBalances;
};

export const fetchBlingProductDetail = async (produtoId: number, retries = 5): Promise<any> => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    const delay = (ms: number) => new Promise(res => setTimeout(res, ms));

    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const res = await fetch(`${BLING_API_BASE}/produtos/${produtoId}`, {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (res.status === 429) {
                console.warn(`Bling Rate Limit (429) no ID ${produtoId}. Aguardando ${1500 * (attempt + 1)}ms...`);
                await delay(1500 * (attempt + 1));
                continue;
            }

            if (!res.ok) {
                const text = await res.text();
                throw new Error(`Erro ao buscar produto no Bling (${res.status}): ${text.slice(0, 100)}`);
            }

            const json = await res.json();
            if (json.error) throw new Error(json.error.description || "Erro ao buscar detalhes do produto no Bling");

            return json.data;
        } catch (err: any) {
            if (attempt === retries) throw err;
            await delay(1000);
        }
    }
}

export const postBlingStock = async (produtoId: number, depositoId: number, quantidade: number, observacoes?: string) => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    const payload: any = {
        produto: { id: produtoId },
        deposito: { id: depositoId },
        operacao: "B",
        quantidade: quantidade
    };

    if (observacoes) {
        payload.observacoes = observacoes;
    }

    const res = await fetch(`${BLING_API_BASE}/estoques`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
    });

    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Erro ao atualizar estoque (${res.status}): ${text.slice(0, 100)}`);
    }

    const json = await res.json();
    if (json.error) throw new Error(json.error.description || "Erro ao atualizar estoque");

    return json.data;
}

export const linkBlingSupplierCode = async (produtoId: number, codigoFornecedor: string) => {
    const token = await refreshTokenIfNeeded();
    if (!token || !codigoFornecedor || !codigoFornecedor.trim()) return;

    const cod = codigoFornecedor.trim();
    try {
        const getRes = await fetch(`${BLING_API_BASE}/produtos/fornecedores?idProduto=${produtoId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        let existingItem: any = null;
        if (getRes.ok) {
            const getJson = await getRes.json();
            const items = getJson.data || [];
            if (items && items.length > 0) {
                existingItem = items[0];
            }
        }

        if (existingItem && existingItem.id) {
            const payload: any = {
                id: existingItem.id,
                codigo: cod,
                padrao: true,
                produto: { id: produtoId }
            };
            if (existingItem.fornecedor) payload.fornecedor = existingItem.fornecedor;
            if (existingItem.descricao) payload.descricao = existingItem.descricao;
            if (existingItem.precoCusto !== undefined && existingItem.precoCusto !== null && !isNaN(Number(existingItem.precoCusto))) payload.precoCusto = Number(existingItem.precoCusto);
            if (existingItem.precoCompra !== undefined && existingItem.precoCompra !== null && !isNaN(Number(existingItem.precoCompra))) payload.precoCompra = Number(existingItem.precoCompra);

            const putRes = await fetch(`${BLING_API_BASE}/produtos/fornecedores/${existingItem.id}`, {
                method: 'PUT',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });

            if (!putRes.ok) {
                const putErrText = await putRes.text();
                console.warn(`Erro PUT fornecedor Bling (${putRes.status}):`, putErrText);
            }
        } else {
            const payload: any = {
                produto: { id: produtoId },
                codigo: cod,
                padrao: true
            };

            const postRes = await fetch(`${BLING_API_BASE}/produtos/fornecedores`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });

            if (!postRes.ok) {
                const postErrText = await postRes.text();
                console.warn(`Erro POST fornecedor Bling (${postRes.status}):`, postErrText);
            }
        }
    } catch (err) {
        console.warn("Aviso ao vincular código do fornecedor no Bling:", err);
    }
}

export const updateBlingProduct = async (produtoId: number, data: { codigo?: string; nome?: string; codigo_fornecedor?: string }, retries = 5) => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    const delay = (ms: number) => new Promise(res => setTimeout(res, ms));

    // 1. OBRIGATÓRIO: Buscar o cadastro completo e atual do produto no Bling com sistema de retry contra Rate Limit (429)
    let existingProduct: any = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const getRes = await fetch(`${BLING_API_BASE}/produtos/${produtoId}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });

            if (getRes.status === 429) {
                console.warn(`Bling Rate Limit (429) ao consultar produto ${produtoId}. Aguardando ${1500 * (attempt + 1)}ms...`);
                await delay(1500 * (attempt + 1));
                continue;
            }

            if (getRes.ok) {
                const getJson = await getRes.json();
                existingProduct = getJson?.data || null;
                if (existingProduct) break;
            }
        } catch (e) {
            console.warn(`Tentativa ${attempt} falhou ao carregar produto ${produtoId} no Bling:`, e);
            if (attempt === retries) throw e;
            await delay(1000);
        }
    }

    // TRAVA DE SEGURANÇA MÁXIMA: Se não conseguiu obter os dados originais do Bling, CANCELA O PUT para NUNCA apagar o cadastro!
    if (!existingProduct) {
        throw new Error(`🔒 OPERAÇÃO CANCELADA POR SEGURANÇA: Não foi possível obter o cadastro original do produto (ID Bling ${produtoId}). Para evitar perda de descrição, marca, medidas ou fotos, NENHUMA alteração foi enviada ao Bling.`);
    }

    // BLOQUEIO RIGOROSO DE COMPOSIÇÃO (KITS): Se o produto for Composição/Kit no Bling, bloqueia qualquer alteração no cadastro do Bling
    const isComposition = existingProduct?.tipo === 'E' || 
                          existingProduct?.formato === 'E' || 
                          (existingProduct?.estrutura && existingProduct?.estrutura?.componentes && existingProduct?.estrutura?.componentes?.length > 0);

    if (isComposition) {
        throw new Error("🔒 CADASTRO BLOQUEADO: Este produto é uma COMPOSIÇÃO (Kit) no Bling. Alterações de SKU ou Nome foram bloqueadas para proteger a estrutura e fotos do kit.");
    }

    // Verificar se o nome ou o código (SKU) realmente mudaram no Bling
    const currentName = String(existingProduct?.nome || '').trim();
    const currentCode = String(existingProduct?.codigo || '').trim();
    const targetName = data.nome ? String(data.nome).trim() : currentName;
    const targetCode = data.codigo ? String(data.codigo).trim() : currentCode;

    const nameChanged = targetName !== '' && targetName !== currentName;
    const codeChanged = targetCode !== '' && targetCode !== currentCode;

    // Se nem o nome nem o código mudaram no Bling, NÃO CHAMAMOS O PUT no cadastro do produto!
    // Apenas vinculamos o código do fornecedor se necessário. Isso garante ZERO risco ao cadastro!
    if (!nameChanged && !codeChanged) {
        if (data.codigo_fornecedor && data.codigo_fornecedor.trim()) {
            await linkBlingSupplierCode(produtoId, data.codigo_fornecedor);
        }
        return existingProduct;
    }

    // MONTAR PAYLOAD DE PUT PRESERVANDO 100% DOS DADOS ORIGINAIS DO BLING (Descrição, Marca, Medidas, Fotos, Tributação, etc.)
    const payload: any = JSON.parse(JSON.stringify(existingProduct));

    // Remover apenas campos internos / somente-leitura do Bling que impedem ou causam erro no PUT
    delete payload.id;
    delete payload.idProdutoPai;
    delete payload.estoque;
    delete payload.actionEstoque;
    delete payload.variacao;

    // Atualizar apenas o Nome e/ou o Código desejados
    if (nameChanged) payload.nome = targetName;
    if (codeChanged) payload.codigo = targetCode;

    // Ajustar referências de objetos se necessário
    if (payload.categoria && typeof payload.categoria === 'object') {
        if (payload.categoria.id) payload.categoria = { id: Number(payload.categoria.id) };
        else delete payload.categoria;
    }
    if (payload.linhaProduto && typeof payload.linhaProduto === 'object') {
        if (payload.linhaProduto.id) payload.linhaProduto = { id: Number(payload.linhaProduto.id) };
        else delete payload.linhaProduto;
    }

    const res = await fetch(`${BLING_API_BASE}/produtos/${produtoId}`, {
        method: 'PUT',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
    });

    let json: any = null;
    try {
        json = await res.json();
    } catch (e) {
        // payload was not JSON
    }

    if (!res.ok || (json && json.error)) {
        let errorDetails = `Status ${res.status}`;
        if (json && json.error) {
            if (json.error.description) {
                errorDetails = json.error.description;
            } else if (json.error.message) {
                errorDetails = json.error.message;
            }
            if (Array.isArray(json.error.fields) && json.error.fields.length > 0) {
                const fieldMsgs = json.error.fields.map((f: any) => f.msg || f.description || JSON.stringify(f)).join("; ");
                errorDetails += ` (${fieldMsgs})`;
            }
        }
        throw new Error(errorDetails);
    }

    if (data.codigo_fornecedor && data.codigo_fornecedor.trim()) {
        await linkBlingSupplierCode(produtoId, data.codigo_fornecedor);
    }

    return json?.data;
}

export const createBlingProduct = async (data: { codigo: string; nome: string; codigo_fornecedor?: string }) => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    const payload: any = {
        nome: data.nome,
        codigo: data.codigo,
        tipo: 'P',
        situacao: 'A',
        formato: 'S'
    };

    const res = await fetch(`${BLING_API_BASE}/produtos`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
    });

    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Erro ao criar produto no Bling (${res.status}): ${text.slice(0, 100)}`);
    }

    const json = await res.json();
    if (json.error) throw new Error(json.error.description || "Erro ao criar produto no Bling");

    if (json.data && json.data.id && data.codigo_fornecedor) {
        await linkBlingSupplierCode(json.data.id, data.codigo_fornecedor);
    }

    return json.data;
}
