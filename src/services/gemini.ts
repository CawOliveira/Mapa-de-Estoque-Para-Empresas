import { GoogleGenAI, Type } from "@google/genai";

const getApiKey = () => {
  // Em ambientes Vite (como aqui e Vercel), o padrão é import.meta.env
  // O prefixo VITE_ é obrigatório para variáveis expostas ao cliente no Vercel
  const metaEnv = (import.meta as any).env;
  
  return (
    metaEnv.VITE_GEMINI_API_KEY || 
    metaEnv.GEMINI_API_KEY || 
    (typeof process !== 'undefined' ? process.env.GEMINI_API_KEY : '') ||
    (typeof process !== 'undefined' ? process.env.API_KEY : '')
  );
};

export interface ProductInfo {
  nome: string;
  sku_principal: string;
  extras: string;
  raw_text?: string;
}

export async function analyzeProductImage(base64Image: string, mimeType: string): Promise<ProductInfo> {
  const apiKey = getApiKey();
  
  if (!apiKey) {
    console.warn("Gemini AI not initialized. Missing API Key.");
    return { nome: "", sku_principal: "", extras: "" };
  }

  const ai = new GoogleGenAI({ apiKey });
  const model = "gemini-3-flash-preview";
  
  const prompt = `Você é um especialista em logística e identificação de produtos.
Sua tarefa é realizar OCR (Reconhecimento Óptico de Caracteres) em TODA a imagem fornecida e, em seguida, processar esse texto para preencher os campos de um sistema de estoque.

INSTRUÇÕES:
1. Extraia TODO o texto legível da imagem.
2. Identifique o Nome/Descrição comercial do produto.
3. Identifique o SKU principal ou Referência do Fabricante. 
   - IMPORTANTE: Remova prefixos como "REF", "REF:", "REFERÊNCIA", "MOD", "MODELO".
   - NÃO extraia o código de barras numérico (EAN/GTIN de 13 dígitos) como SKU principal, a menos que seja a única referência disponível.
4. O campo "extras" deve ser retornado SEMPRE vazio ("").
5. No campo "raw_text", coloque todo o texto bruto que você conseguiu ler na imagem, sem formatação.

Retorne APENAS o JSON no formato:
{
  "nome": "string",
  "sku_principal": "string",
  "extras": "",
  "raw_text": "string"
}`;

  try {
    console.log("Iniciando análise de imagem com Gemini...");
    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                data: base64Image,
                mimeType: mimeType,
              },
            },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            nome: { type: Type.STRING },
            sku_principal: { type: Type.STRING },
            extras: { type: Type.STRING },
            raw_text: { type: Type.STRING },
          },
          required: ["nome", "sku_principal", "extras", "raw_text"],
        },
      },
    });

    if (!response.text) {
      console.warn("Gemini retornou uma resposta vazia.");
      return { nome: "", sku_principal: "", extras: "", raw_text: "Resposta vazia da IA." };
    }

    const text = response.text;
    console.log("Resposta da IA recebida com sucesso.");
    return JSON.parse(text);
  } catch (error: any) {
    console.error("Erro detalhado na análise do Gemini:", error);
    // Se o erro for de autenticação, avisar no console
    if (error?.message?.includes("API_KEY_INVALID") || error?.message?.includes("403")) {
      console.error("ERRO DE CHAVE: A chave da API parece ser inválida ou não tem permissão.");
    }
    return {
      nome: "",
      sku_principal: "",
      extras: "",
      raw_text: `Erro: ${error?.message || "Erro desconhecido na análise"}`
    };
  }
}
