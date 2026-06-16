# RBV LOG MAPA ESTOQUE - API de Consulta de SKU e Localizações

Esta API foi criada para permitir que outros sistemas consultem facilmente o SKU correto, estoques e as localizações físicas de produtos no mapa de estoque de maneira simples e rápida.

A API é acessível tanto via **GET** quanto via **POST**. Ela possui suporte completo a **CORS**, permitindo chamadas diretas de navegadores, serviços backend ou ferramentas integradoras (como n8n, Make/Integromat, Zapier, etc.).

---

## 📍 Endpoint de Consulta

```http
https://<seu-dominio-app>/api/consulta-sku
```

---

## ─── 📝 CONSULTA DE SKU ÚNICO ───

### 1. Método: GET (Consulta rápida por URL)
Envie o SKU no parâmetro `sku`.
`GET https://<seu-dominio-app>/api/consulta-sku?sku=ABC-123`

### 2. Método: POST (Envio estruturado)
`POST https://<seu-dominio-app>/api/consulta-sku`
**Cabeçalho:** `Content-Type: application/json`
**Corpo (JSON):**
```json
{
  "sku": "ABC-123"
}
```

### 📦 Resposta (JSON - SKU Único)
```json
{
  "success": true,
  "query_sku": "ABC-123",
  "match_type": "exato",
  "total_resultados": 2,
  "resultados": [
    {
      "id": "pb_16999999999_xyz123",
      "nome": "Produto Exemplo Premium",
      "sku_principal": "ABC-123",
      "id_bling": "153245621",
      "estoque_bling": 42,
      "ultima_contagem": 40,
      "localizacao": {
        "alocado": true,
        "id_rua": "rua_uuid_1",
        "rua_nome": "RUA A",
        "numero": 12,
        "nivel": 3,
        "lado": "A",
        "formatado": "RUA RUA A - P12 - N3 - (A)"
      }
    }
  ]
}
```

---

## ─── 🚀 CONSULTA DE LISTA DE SKUS (Vários SKUs ao mesmo tempo) ───

O sistema está preparado para receber múltiplos SKUs em uma única requisição. Você pode enviá-los de três formas fáceis:

### 1. Via GET (Lista separada por vírgulas)
Use o parâmetro `skus` com os SKUs separados por vírgula:
`GET https://<seu-dominio-app>/api/consulta-sku?skus=ABC-123,DEF-456,GHI-789`

*(Observação: se você usar o parâmetro `sku` normal com vírgula `sku=ABC-123,DEF-456`, o sistema também entenderá como consulta em lote automaticamente!)*

### 2. Via POST (Array JSON - Recomendado)
`POST https://<seu-dominio-app>/api/consulta-sku`
**Cabeçalho:** `Content-Type: application/json`
**Corpo (JSON):**
```json
{
  "skus": ["ABC-123", "DEF-456", "GHI-789"]
}
```

*(Também aceita `"sku": ["ABC-123", "DEF-456"]` ou `"skus": "ABC-123,DEF-456"`)*

---

### 📦 Resposta da Consulta em Lote (JSON - Lista de SKUs)

A resposta retorna um mapa no campo `resultados_por_sku`, onde cada SKU original que você enviou vira uma chave com seus respectivos produtos e localizações ativas:

```json
{
  "success": true,
  "query_skus": ["ABC-123", "DEF-456"],
  "total_resultados": 2,
  "resultados_por_sku": {
    "ABC-123": {
      "success": true,
      "match_type": "exato",
      "total_resultados": 1,
      "resultados": [
        {
          "id": "pb_16999999999_xyz123",
          "nome": "Produto Exemplo Premium",
          "sku_principal": "ABC-123",
          "id_bling": "153245621",
          "estoque_bling": 42,
          "ultima_contagem": 40,
          "localizacao": {
            "alocado": true,
            "id_rua": "rua_uuid_1",
            "rua_nome": "RUA A",
            "numero": 12,
            "nivel": 3,
            "lado": "A",
            "formatado": "RUA RUA A - P12 - N3 - (A)"
          }
        }
      ]
    },
    "DEF-456": {
      "success": false,
      "match_type": "nenhum",
      "total_resultados": 0,
      "resultados": []
    }
  }
}
```

---

## 🛠️ Exemplos Práticos de Implementação de Lote (Lista)

### 1. Chamada via curl (Batch)
```bash
curl -X POST https://<seu-dominio-app>/api/consulta-sku \
  -H "Content-Type: application/json" \
  -d '{"skus": ["ABC-123", "DEF-456"]}'
```

### 2. Código de Consulta em JavaScript (Batch Fetch)
```javascript
const consultarListaSkus = async (listaSkus) => {
  try {
    const response = await fetch('https://<seu-dominio-app>/api/consulta-sku', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skus: listaSkus })
    });
    
    const data = await response.json();
    
    if (data.success) {
      console.log("Resultados da busca em lote:");
      for (const [sku, info] of Object.entries(data.resultados_por_sku)) {
        if (info.success) {
          console.log(`SKU ${sku} encontrado! (${info.total_resultados} locais)`);
          info.resultados.forEach(res => {
            console.log(` -> ${res.nome} está na ${res.localizacao.formatado}`);
          });
        } else {
          console.log(`SKU ${sku}: Não localizado no estoque.`);
        }
      }
    }
  } catch (error) {
    console.error("Erro na busca de SKUs:", error);
  }
};

// Exemplo:
consultarListaSkus(["ABC-123", "DEF-456"]);
```

### 3. Código em Python (Batch Requests)
```python
import requests

def consultar_varios_skus(lista_skus):
    url = "https://<seu-dominio-app>/api/consulta-sku"
    payload = {"skus": lista_skus}
    
    try:
        response = requests.post(url, json=payload)
        data = response.json()
        
        if data.get("success"):
            print("=== CONSULTA DE ESTOQUE ===")
            for sku, info in data["resultados_por_sku"].items():
                if info["success"]:
                    print(f"\nSKU: {sku} ({info['total_resultados']} posições)")
                    for r in info["resultados"]:
                        print(f"  - Localização: {r['localizacao']['formatado']}")
                        print(f"  - Qtde: {r['ultima_contagem']} | Bling: {r['estoque_bling']}")
                else:
                    print(f"\nSKU: {sku} -> Não localizado.")
        else:
            print("Erro no formato:", data.get("message"))
    except Exception as e:
        print("Erro de conexão:", e)

# Teste com lista
consultar_varios_skus(["ABC-123", "DEF-456"])
```
