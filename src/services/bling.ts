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

export const fetchBlingProductDetail = async (produtoId: number) => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    const res = await fetch(`${BLING_API_BASE}/produtos/${produtoId}`, {
        headers: {
            'Authorization': `Bearer ${token}`
        }
    });

    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Erro ao buscar produto no Bling (${res.status}): ${text.slice(0, 100)}`);
    }

    const json = await res.json();
    if (json.error) throw new Error(json.error.description || "Erro ao buscar detalhes do produto no Bling");

    return json.data;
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

export const updateBlingProduct = async (produtoId: number, data: { codigo?: string; nome?: string; codigo_fornecedor?: string }) => {
    const token = await refreshTokenIfNeeded();
    if (!token) throw new Error("Não autorizado. Conecte com o Bling na aba Integrações.");

    // Buscar dados atuais do produto no Bling para preservar preço, unidade, foto (mídia), estrutura, etc.
    let existingProduct: any = null;
    try {
        const getRes = await fetch(`${BLING_API_BASE}/produtos/${produtoId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (getRes.ok) {
            const getJson = await getRes.json();
            existingProduct = getJson?.data || null;
        }
    } catch (e) {
        console.warn("Não foi possível carregar dados prévios do produto no Bling:", e);
    }

    // BLOQUEIO RIGOROSO DE COMPOSIÇÃO (KITS): Se o produto for Composição/Kit no Bling, bloqueia qualquer alteração no cadastro do Bling
    const isComposition = existingProduct?.tipo === 'E' || 
                          existingProduct?.formato === 'E' || 
                          (existingProduct?.estrutura && existingProduct?.estrutura?.componentes && existingProduct?.estrutura?.componentes?.length > 0);

    if (isComposition) {
        throw new Error("🔒 CADASTRO BLOQUEADO: Este produto é uma COMPOSIÇÃO (Kit) no Bling. Alterações de SKU ou Nome foram bloqueadas para proteger a estrutura e fotos do kit.");
    }

    // Verificar se o nome ou o código (SKU) realmente mudaram no Bling
    const nameChanged = data.nome && existingProduct?.nome && data.nome.trim() !== existingProduct.nome.trim();
    const codeChanged = data.codigo && existingProduct?.codigo && data.codigo.trim() !== existingProduct.codigo.trim();

    // Se o produto já existe no Bling e nem o nome nem o código mudaram, não chamamos o PUT no cadastro do produto
    // Apenas vinculamos o código do fornecedor se necessário
    if (existingProduct && !nameChanged && !codeChanged) {
        if (data.codigo_fornecedor && data.codigo_fornecedor.trim()) {
            await linkBlingSupplierCode(produtoId, data.codigo_fornecedor);
        }
        return existingProduct;
    }

    const payload: any = {
        tipo: existingProduct?.tipo || 'P',
        situacao: existingProduct?.situacao || 'A',
        formato: existingProduct?.formato || 'S'
    };

    if (data.nome) payload.nome = data.nome;
    else if (existingProduct?.nome) payload.nome = existingProduct.nome;

    if (data.codigo) payload.codigo = data.codigo;
    else if (existingProduct?.codigo) payload.codigo = existingProduct.codigo;

    if (existingProduct) {
        if (existingProduct.preco !== undefined && existingProduct.preco !== null && !isNaN(Number(existingProduct.preco))) {
            payload.preco = Number(existingProduct.preco);
        }
        if (existingProduct.precoCusto !== undefined && existingProduct.precoCusto !== null && !isNaN(Number(existingProduct.precoCusto))) {
            payload.precoCusto = Number(existingProduct.precoCusto);
        }
        if (existingProduct.unidade) payload.unidade = existingProduct.unidade;
        if (existingProduct.categoria?.id) payload.categoria = { id: existingProduct.categoria.id };

        // PRESERVAR MÍDIA / IMAGENS / FOTOS PARA NÃO APAGAR DO BLING
        if (existingProduct.midia) payload.midia = existingProduct.midia;

        // PRESERVAR ESTRUTURA / COMPONENTES (KITS)
        if (existingProduct.estrutura) payload.estrutura = existingProduct.estrutura;

        // PRESERVAR OUTRAS INFORMAÇÕES IMPORTANTES DO CADASTRO
        if (existingProduct.marca) payload.marca = existingProduct.marca;
        if (existingProduct.descricaoCurta) payload.descricaoCurta = existingProduct.descricaoCurta;
        if (existingProduct.descricaoComplementar) payload.descricaoComplementar = existingProduct.descricaoComplementar;
        if (existingProduct.observacoes) payload.observacoes = existingProduct.observacoes;
        if (existingProduct.pesoLiq !== undefined && existingProduct.pesoLiq !== null) payload.pesoLiq = existingProduct.pesoLiq;
        if (existingProduct.pesoBruto !== undefined && existingProduct.pesoBruto !== null) payload.pesoBruto = existingProduct.pesoBruto;
        if (existingProduct.volumes !== undefined && existingProduct.volumes !== null) payload.volumes = existingProduct.volumes;
        if (existingProduct.gtin) payload.gtin = existingProduct.gtin;
        if (existingProduct.gtinEmbalagem) payload.gtinEmbalagem = existingProduct.gtinEmbalagem;
        if (existingProduct.dimensoes) payload.dimensoes = existingProduct.dimensoes;
        if (existingProduct.linhaProduto?.id) payload.linhaProduto = { id: existingProduct.linhaProduto.id };
        if (existingProduct.condicao !== undefined && existingProduct.condicao !== null) payload.condicao = existingProduct.condicao;
        if (existingProduct.freteGratis !== undefined) payload.freteGratis = existingProduct.freteGratis;
        if (existingProduct.linkExterno) payload.linkExterno = existingProduct.linkExterno;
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
