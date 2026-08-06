export interface Product {
  id: string;
  nome: string;
  sku_principal: string;
  codigo_fornecedor?: string;
  extras: string;
  id_rua: string | null;
  numero: number;
  nivel: number;
  lado: string;
  image_url?: string;
  ultima_contagem?: number;
  data_ultima_contagem?: number | string;
  id_bling?: string;
  estoque_bling?: number;
  tipo_bling?: string;
  formato_bling?: string;
  estrutura_bling?: any;
}

export interface User {
  id: string;
  email: string;
  username?: string;
  password?: string;
  role: 'admin' | 'operador';
  nome: string;
  foto?: string;
}

export interface Movement {
  id: string;
  id_produto: string;
  nome_produto?: string;
  sku_produto?: string;
  tipo: 'ENTRADA' | 'SAIDA' | 'CONTAGEM' | 'TRANSFERENCIA' | 'EXCLUÍDO' | 'EDIÇÃO';
  quantidade?: number;
  quantidade_anterior?: number;
  local_origem?: string;
  local_destino?: string;
  data_hora: number;
  usuario: string;
  id_usuario?: string;
  detalhes?: string;
}

export interface Street {
  id: string;
  nome: string;
  descricao: string;
  max_numeros: number;
  max_niveis: number;
}

export interface QueueItem {
  type: string;
  id?: string;
  payload?: any;
  data?: any;
  timestamp: number;
}
