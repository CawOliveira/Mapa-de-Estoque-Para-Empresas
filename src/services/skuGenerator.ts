import { GoogleGenAI, Type } from "@google/genai";

const getApiKey = () => {
  const metaEnv = (import.meta as any).env;
  return (
    metaEnv.VITE_GEMINI_API_KEY || 
    metaEnv.GEMINI_API_KEY || 
    (typeof process !== 'undefined' ? process.env.GEMINI_API_KEY : '') ||
    (typeof process !== 'undefined' ? process.env.API_KEY : '')
  );
};

export const SKU_SYSTEM_INSTRUCTION = `Você é um Engenheiro de Logística e Especialista em E-commerce focado em padronização de SKUs. Sua única função é receber listas de produtos e devolver códigos SKU únicos, padronizados e lógicos.

REGRAS DE FORMATAÇÃO DE CÓDIGO (OBRIGATÓRIAS):
1. Estrutura Base: O código deve seguir uma lógica de composição decifrável, contendo informações relevantes (Categoria, Modelo, Marca/Variação).
2. Caracteres Permitidos: Utilize apenas letras maiúsculas, números e separe os blocos EXCLUSIVAMENTE com hifens (-). Nunca use pontos (.), espaços, acentos ou caracteres especiais.
3. Abreviações Claras: Ao invés de criar nomes comerciais ou resumir a função do produto, use abreviações literais e lógicas dos componentes principais da descrição (Ex: "Ligação" vira "LIGA", "Cromada" vira "CRO", "Parafuso" vira "PARAFUSO").

REGRAS DE NEGÓCIO PARA TIPOS DE PRODUTOS:
- Produtos com Variação: Crie o SKU Pai e adicione a variação no final. Ex: CX-10-GV-12-BRA.
- Produtos Flutuantes/Intercambiáveis (Marcas variadas no fornecedor): Utilize obrigatoriamente o sufixo genérico -GEN no final do código.
- Kits Simples (Múltiplas unidades do MESMO item): Inicie com KIT, seguido da quantidade e do código base. Ex: KIT-5X-CAN-HYDRA-GEN.
- Kits Mistos (Itens DIFERENTES no mesmo anúncio):
  * NÃO crie nomes comerciais genéricos (como "INST-VASO" ou "REFORMA").
  * Você deve construir o SKU unindo a palavra KIT às abreviações dos principais itens descritos.
  * Se houver apenas 1 unidade de cada item no kit, omita as quantidades (não use "1X").
  * Se os itens do kit forem genéricos/flutuantes, finalize com -GEN.
  * Exemplo de Regra: Se o produto for "Kit Instalação Vaso Ligação Cromada Metal + Anel + Parafusos", o SKU correto deve ser detalhado por itens: KIT-TUBO-LIGA-CRO-ANEL-PARAFUSO-GEN.`;

// Fallback rule-based SKU generator if Gemini AI is unavailable
export function generateLocalFallbackSKU(productName: string): string {
  if (!productName) return "PROD-GEN";

  const normalize = (str: string) =>
    str
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9\s\+\-]/g, " ");

  const cleanName = normalize(productName).trim();
  const isKit = cleanName.startsWith("KIT") || cleanName.includes(" KIT ");
  
  // Common word abbreviation dictionary
  const abbreviations: Record<string, string> = {
    "INSTALACAO": "INST",
    "LIGACAO": "LIGA",
    "CROMADA": "CRO",
    "CROMADO": "CRO",
    "PARAFUSO": "PARAFUSO",
    "PARAFUSOS": "PARAFUSO",
    "ANEL": "ANEL",
    "ANEIS": "ANEL",
    "TORNEIRA": "TORN",
    "LAVATORIO": "LAV",
    "BANHEIRO": "BANH",
    "COZINHA": "COZ",
    "METAL": "MET",
    "PLASTICO": "PLAST",
    "FLEXIVEL": "FLEX",
    "SIFAO": "SIFAO",
    "VALVULA": "VALV",
    "INX": "INOX",
    "INOX": "INOX",
    "DUCHA": "DUCHA",
    "SUPORTE": "SUP",
    "ENGATE": "ENG",
    "TUBO": "TUBO",
    "VASO": "VASO",
    "SACO": "SACO",
    "CAIXA": "CX",
    "REPARO": "REP",
    "REGISTRO": "REG",
    "GAVETA": "GV",
    "PRESSAO": "PRESS",
    "HYDRA": "HYDRA",
    "CANOPLA": "CAN",
    "BRANCO": "BRA",
    "BRANCA": "BRA",
    "PRETO": "PRE",
    "PRETA": "PRE",
  };

  const ignoreWords = new Set(["DE", "DA", "DO", "DAS", "DOS", "E", "COM", "PARA", "EM", "UM", "UMA", "SEM", "KIT"]);

  // Check if simple kit with quantity like "KIT 5X" or "KIT 10"
  const qtyMatch = cleanName.match(/KIT\s+(\d+)\s*X?\s+(.+)/i);

  let parts: string[] = [];

  if (isKit) {
    parts.push("KIT");
    
    if (qtyMatch) {
      const qty = qtyMatch[1];
      const rest = qtyMatch[2];
      parts.push(`${qty}X`);
      
      const restTokens = rest.split(/[\s\+\-]+/).filter(w => w && !ignoreWords.has(w));
      for (const t of restTokens.slice(0, 4)) {
        parts.push(abbreviations[t] || (t.length > 5 ? t.substring(0, 4) : t));
      }
    } else {
      const tokens = cleanName.split(/[\s\+\-]+/).filter(w => w && !ignoreWords.has(w));
      for (const t of tokens.slice(0, 6)) {
        parts.push(abbreviations[t] || (t.length > 5 ? t.substring(0, 4) : t));
      }
    }

    if (!parts.includes("GEN")) {
      parts.push("GEN");
    }
  } else {
    const tokens = cleanName.split(/[\s\+\-]+/).filter(w => w && !ignoreWords.has(w));
    for (const t of tokens.slice(0, 5)) {
      parts.push(abbreviations[t] || (t.length > 5 ? t.substring(0, 4) : t));
    }
    parts.push("GEN");
  }

  return parts.join("-");
}

export async function generateStandardizedSKU(productName: string): Promise<string> {
  const apiKey = getApiKey();
  if (!apiKey) {
    return generateLocalFallbackSKU(productName);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: "gemini-3.6-flash",
      contents: `Gere o SKU padronizado exatamente no padrão das regras para o seguinte produto:\n\nNome do produto: "${productName}"`,
      config: {
        systemInstruction: SKU_SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            sku: {
              type: Type.STRING,
              description: "O código SKU gerado no padrão exigido, ex: KIT-TUBO-LIGA-CRO-ANEL-PARAFUSO-GEN",
            },
            tipo: {
              type: Type.STRING,
              description: "Tipo do produto (Simples, Variação, Kit Simples, Kit Misto)",
            },
          },
          required: ["sku"],
        },
      },
    });

    if (response.text) {
      const parsed = JSON.parse(response.text);
      if (parsed.sku) {
        // Clean any accidental spaces or special characters
        const cleaned = parsed.sku.trim().toUpperCase().replace(/[^A-Z0-9\-]/g, "-").replace(/-+/g, "-");
        return cleaned;
      }
    }
  } catch (error) {
    console.warn("Erro ao gerar SKU via Gemini AI, usando fallback local:", error);
  }

  return generateLocalFallbackSKU(productName);
}

export interface BatchSKUResult {
  id: string;
  nome: string;
  old_sku: string;
  new_sku: string;
  tipo?: string;
}

export async function generateBatchSKUs(
  products: { id: string; nome: string; sku_principal: string }[]
): Promise<BatchSKUResult[]> {
  const apiKey = getApiKey();
  
  if (!apiKey) {
    return products.map(p => ({
      id: p.id,
      nome: p.nome,
      old_sku: p.sku_principal,
      new_sku: generateLocalFallbackSKU(p.nome),
      tipo: "Gerado Localmente"
    }));
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const inputList = products.map((p, idx) => `Item ${idx + 1} (ID: ${p.id}): "${p.nome}"`).join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-3.6-flash",
      contents: `Gere o SKU padronizado para cada um dos produtos listados abaixo seguindo estritamente as regras do manual:\n\n${inputList}`,
      config: {
        systemInstruction: SKU_SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              nome: { type: Type.STRING },
              sku: { type: Type.STRING },
              tipo: { type: Type.STRING },
            },
            required: ["id", "sku"],
          },
        },
      },
    });

    if (response.text) {
      const parsedArray = JSON.parse(response.text);
      if (Array.isArray(parsedArray)) {
        return products.map(p => {
          const found = parsedArray.find((item: any) => item.id === p.id || item.nome === p.nome);
          const generatedSku = found?.sku 
            ? found.sku.trim().toUpperCase().replace(/[^A-Z0-9\-]/g, "-").replace(/-+/g, "-") 
            : generateLocalFallbackSKU(p.nome);
          return {
            id: p.id,
            nome: p.nome,
            old_sku: p.sku_principal,
            new_sku: generatedSku,
            tipo: found?.tipo || "Normal"
          };
        });
      }
    }
  } catch (error) {
    console.warn("Erro ao gerar SKUs em lote com Gemini, usando fallback local:", error);
  }

  return products.map(p => ({
    id: p.id,
    nome: p.nome,
    old_sku: p.sku_principal,
    new_sku: generateLocalFallbackSKU(p.nome),
    tipo: "Fallback"
  }));
}
