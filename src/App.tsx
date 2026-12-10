import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import * as Icons from 'lucide-react';
import { PickingModal } from './components/PickingModal';
import { 
  DndContext, 
  useDraggable, 
  useDroppable, 
  PointerSensor, 
  useSensor, 
  useSensors, 
  DragOverlay,
  DragEndEvent,
  DragStartEvent
} from '@dnd-kit/core';
import { analyzeProductImage } from './services/gemini';
import { generateStandardizedSKU } from './services/skuGenerator';
import { SkuGeneratorModal } from './components/SkuGeneratorModal';
import { BlingSyncModal, BlingSyncStats } from './components/BlingSyncModal';
import { supabase, isSupabaseConfigured } from './lib/supabase';
import { exchangeCode, fetchBlingProducts, fetchBlingProductDetail, fetchBlingDeposits, fetchBlingStockBalances } from './services/bling';
import { Product, Street, QueueItem, Movement, User } from './types';
import { DEMO_USERS, DEMO_STREETS, DEMO_PRODUCTS, DEMO_MOVEMENTS } from './data/demoSeed';

const findTargetBlingDeposit = (depositos: any[], preferredName?: string) => {
  if (!Array.isArray(depositos) || depositos.length === 0) return null;
  const normalizeStr = (str: string) =>
    str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[\s_]+/g, " ").trim();
  const target = normalizeStr(preferredName || "");
  if (target) {
    const exact = depositos.find((d: any) => normalizeStr(String(d.descricao || "")) === target);
    if (exact) return exact;
    const partial = depositos.find((d: any) => normalizeStr(String(d.descricao || "")).includes(target));
    if (partial) return partial;
    return null;
  }
  return depositos.find((d: any) => d.padrao) || depositos.find((d: any) => String(d.situacao || "").toUpperCase() === "A") || depositos[0];
};

const formatSKU = (val: any) => {
    if (!val) return "---";
    const s = String(val);
    if (s.includes("GMT") || s.includes("00:00:00")) return "VERIFICAR SKU";
    return s;
};

const isCompositionProduct = (p: Product) => {
  if (!p) return false;
  const t = String(p.tipo_bling || '').toUpperCase();
  const f = String(p.formato_bling || '').toUpperCase();
  if (t === 'E' || f === 'E' || t === 'KIT' || f === 'KIT') return true;
  if (p.estrutura_bling && Array.isArray(p.estrutura_bling.componentes) && p.estrutura_bling.componentes.length > 0) return true;
  return false;
};

interface PalletPositionProps {
  id: string;
  posNum: number;
  count: number;
  onClick: () => void;
}

const PalletPosition = ({ id, posNum, count, onClick }: PalletPositionProps) => {
  const {
    attributes,
    listeners,
    setNodeRef: setDraggableRef,
    transform,
    isDragging,
  } = useDraggable({ id });

  const { setNodeRef: setDroppableRef, isOver } = useDroppable({ id });

  const style: React.CSSProperties | undefined = transform ? {
    transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`,
    zIndex: 50,
  } : undefined;

  let bgColor = 'bg-white';
  let borderColor = 'border-slate-100';
  let textColor = 'text-slate-400';
  
  if (count > 0) {
    bgColor = count > 5 ? 'bg-indigo-600' : 'bg-indigo-100';
    borderColor = count > 5 ? 'border-indigo-700' : 'border-indigo-200';
    textColor = count > 5 ? 'text-white' : 'text-indigo-700';
  }

  if (isOver) {
    borderColor = 'border-dashed border-indigo-500 scale-105';
    bgColor = 'bg-indigo-50';
  }

  return (
    <div ref={setDroppableRef} className="relative">
      <button 
        ref={setDraggableRef}
        style={{ ...style, touchAction: 'none' }}
        {...listeners}
        {...attributes}
        onClick={onClick}
        className={`aspect-square w-full flex flex-col items-center justify-center rounded-xl border-2 transition-all hover:scale-110 hover:shadow-lg z-10 cursor-grab active:cursor-grabbing ${bgColor} ${borderColor} ${textColor} ${isDragging ? 'opacity-0' : ''}`}
      >
        <span className="text-[8px] font-black opacity-50">P</span>
        <span className="text-xs font-black leading-none">{posNum}</span>
        {count > 0 && <span className="text-[8px] font-bold mt-0.5">({count})</span>}
      </button>
    </div>
  );
};


const App: React.FC = () => {
  const [isLogged, setIsLogged] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [view, setView] = useState('dashboard');
  const [streets, setStreets] = useState<Street[]>([]);
  const [prods, setProds] = useState<Product[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [users, setUsers] = useState<User[]>([
    { id: 'u_admin', email: 'admin@demo.com', password: '123', role: 'admin', nome: 'Administrador' }
  ]);
  const [queue, setQueue] = useState<QueueItem[]>(() => {
    const saved = localStorage.getItem('wms_queue');
    return saved ? JSON.parse(saved) : [];
  });
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSearchLoading, setAiSearchLoading] = useState(false);
  const [filterWithCountOnly, setFilterWithCountOnly] = useState(false);
  const [reportInactivityFilter, setReportInactivityFilter] = useState('all');
  const [reportMonthFilter, setReportMonthFilter] = useState('');
  const [reportSort, setReportSort] = useState('name_asc');
  
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [displayLimit, setDisplayLimit] = useState(48);
  const [selStreet, setSelStreet] = useState('');
  const [selPos, setSelPos] = useState('');
  const [selLado, setSelLado] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [historyType, setHistoryType] = useState('all');
  const [historyUser, setHistoryUser] = useState('all');
  const [historyStart, setHistoryStart] = useState('');
  const [historyEnd, setHistoryEnd] = useState('');
  const [userHistorySku, setUserHistorySku] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isTransferMode, setIsTransferMode] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkDest, setBulkDest] = useState({ id_rua: '', numero: '', nivel: '', lado: '' });
  const [editItem, setEditItem] = useState<Product | null>(null);
  const [clonedProduct, setClonedProduct] = useState<Partial<Product> | null>(null);
  const [editStreet, setEditStreet] = useState<Street | null>(null);
  const [rawText, setRawText] = useState<string>("");
  const [showProdModal, setShowProdModal] = useState(false);
  const [showStreetModal, setShowStreetModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState<string | null>(null);
  const [showUserModal, setShowUserModal] = useState(false);
  const [showUserHistory, setShowUserHistory] = useState<User | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [showPickingModal, setShowPickingModal] = useState(false);
  const [pickingOrderItems, setPickingOrderItems] = useState<{product?: Product, suggestion?: Product, requestedQuantity: number, inputSku: string}[]>([]);
  const paramsProcessedRef = useRef(false);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<{ isOpen: boolean; message: string; onConfirm: () => void }>({ isOpen: false, message: '', onConfirm: () => {} });
  
  const [blingClientId, setBlingClientId] = useState('');
  const [blingClientSecret, setBlingClientSecret] = useState('');
  const [blingDepositName, setBlingDepositName] = useState(() => localStorage.getItem('wms_bling_deposit') || '');
  const [syncingBling, setSyncingBling] = useState(false);
  const [syncProgress, setSyncProgress] = useState('');
  const [syncingItemId, setSyncingItemId] = useState<string | null>(null);

  const [syncModalState, setSyncModalState] = useState<{
    isOpen: boolean;
    step: 'idle' | 'fetching_products' | 'updating_db' | 'fetching_kits' | 'saving_kits' | 'done' | 'error';
    progressPercent: number;
    currentMessage: string;
    logs: string[];
    stats: BlingSyncStats;
    syncKits: boolean;
    syncRemoved: boolean;
  }>({
    isOpen: false,
    step: 'idle',
    progressPercent: 0,
    currentMessage: '',
    logs: [],
    stats: {
      totalBlingProducts: 0,
      updatedProducts: 0,
      newProducts: 0,
      removedProducts: 0,
      kitsProcessed: 0
    },
    syncKits: true,
    syncRemoved: true
  });

  const [compositionModal, setCompositionModal] = useState<{
    isOpen: boolean;
    product: Product | null;
    overrideCount?: number;
    loading: boolean;
    isComposition: boolean;
    detail: any | null;
    components: any[];
    error: string | null;
  }>({
    isOpen: false,
    product: null,
    overrideCount: undefined,
    loading: false,
    isComposition: false,
    detail: null,
    components: [],
    error: null
  });

  const openCompositionCheck = async (p: Product, overrideCount?: number) => {
    setCompositionModal({
      isOpen: true,
      product: p,
      overrideCount,
      loading: true,
      isComposition: false,
      detail: null,
      components: [],
      error: null
    });

    try {
      const { fetchBlingProductDetail } = await import('./services/bling');
      const blingId = Number(p.id_bling);

      let detail: any = null;
      if (blingId > 0) {
        try {
          detail = await fetchBlingProductDetail(blingId);
        } catch (detailErr: any) {
          console.warn(`Erro ao buscar detalhe do produto no Bling (ID ${blingId}):`, detailErr);
        }
      }
      
      const rawComps = detail?.estrutura?.componentes ||
                       detail?.estrutura?.itens ||
                       detail?.estrutura?.produtos ||
                       detail?.componentes ||
                       [];

      const isComp = detail?.tipo === 'E' || 
                     detail?.formato === 'E' || 
                     rawComps.length > 0;

      if (!isComp || rawComps.length === 0) {
        setProds(prev => prev.map(item => item.id_bling === p.id_bling ? { ...item, tipo_bling: detail?.tipo || 'S', formato_bling: detail?.formato || 'S', estrutura_bling: null } : item));
        setCompositionModal({
          isOpen: false,
          product: null,
          overrideCount: undefined,
          loading: false,
          isComposition: false,
          detail: null,
          components: [],
          error: null
        });
        showToast(`ℹ️ "${p.nome}" é um produto simples no Bling (sem componentes/estrutura).`);
        return;
      }

      setProds(prev => prev.map(item => item.id_bling === p.id_bling ? { ...item, tipo_bling: 'E', formato_bling: 'E' } : item));

      const enrichedComps: any[] = [];
      for (let i = 0; i < rawComps.length; i++) {
        const comp = rawComps[i];
        const compId = comp.produto?.id || comp.id_produto || comp.idProduto || comp.id;
        let compCode = comp.produto?.codigo || comp.codigo || comp.sku || comp.sku_principal;
        let compName = comp.produto?.nome || comp.nome || comp.descricao;

        const localMatch = prods.find(
          item => (compId && String(item.id_bling) === String(compId)) ||
                  (compCode && item.sku_principal?.trim().toLowerCase() === String(compCode).trim().toLowerCase())
        );

        if (localMatch) {
          compCode = compCode || localMatch.sku_principal;
          compName = compName || localMatch.nome;
        }

        if (compId && (!compCode || !compName || compCode === 'N/A' || compName === 'Componente')) {
          try {
            if (i > 0) {
              await new Promise(r => setTimeout(r, 350));
            }
            const cDetail = await fetchBlingProductDetail(Number(compId));
            if (cDetail) {
              compCode = compCode || cDetail.codigo;
              compName = compName || cDetail.nome;

              if (!localMatch && cDetail.codigo) {
                const match2 = prods.find(item => item.sku_principal?.trim().toLowerCase() === String(cDetail.codigo).trim().toLowerCase());
                if (match2 && !compName) compName = match2.nome;
              }
            }
          } catch (e) {
            console.warn(`Erro ao buscar detalhe do componente Bling ID ${compId}:`, e);
          }
        }

        enrichedComps.push({
          ...comp,
          produto: {
            ...comp.produto,
            id: compId,
            codigo: compCode || 'SEM SKU',
            nome: compName || 'Componente sem nome'
          }
        });
      }

      const estruturaObj = { componentes: enrichedComps };

      // Atualiza estado local
      setProds(prev => prev.map(item => item.id_bling === p.id_bling || item.id === p.id ? { 
        ...item, 
        tipo_bling: 'E', 
        formato_bling: 'E', 
        estrutura_bling: estruturaObj 
      } : item));

      // Persiste no Supabase automaticamente
      if (isSupabaseConfigured) {
        (async () => {
          try {
            // 1. Atualiza na tabela principal 'produtos'
            await supabase.from('produtos').update({
              tipo_bling: 'E',
              formato_bling: 'E',
              estrutura_bling: estruturaObj
            }).eq('id', p.id);

            // 2. Salva relacionalmente na tabela 'composicoes_produtos'
            if (p.id_bling) {
              const rows = enrichedComps.map(c => ({
                id_bling_pai: String(p.id_bling),
                sku_pai: p.sku_principal || '',
                nome_pai: p.nome || '',
                id_bling_filho: String(c.produto?.id || ''),
                sku_filho: String(c.produto?.codigo || ''),
                nome_filho: String(c.produto?.nome || ''),
                quantidade: Number(c.quantidade || c.qtde || 1)
              }));

              await supabase.from('composicoes_produtos').delete().eq('id_bling_pai', String(p.id_bling));
              if (rows.length > 0) {
                await supabase.from('composicoes_produtos').insert(rows);
              }
            }
          } catch (e) {
            console.warn("Aviso ao salvar composição no Supabase:", e);
          }
        })();
      }

      setCompositionModal({
        isOpen: true,
        product: { ...p, tipo_bling: 'E', formato_bling: 'E', estrutura_bling: estruturaObj },
        overrideCount,
        loading: false,
        isComposition: true,
        detail,
        components: enrichedComps,
        error: null
      });
    } catch (err: any) {
      console.warn("Erro ao buscar detalhes da composição no Bling:", err);
      setCompositionModal({
        isOpen: true,
        product: p,
        overrideCount,
        loading: false,
        isComposition: p.tipo_bling === 'E',
        detail: null,
        components: [],
        error: err?.message || 'Não foi possível buscar a estrutura da composição no Bling'
      });
    }
  };

  const handleSyncItemBling = async (p: Product, overrideCount?: number, bypassCompositionCheck?: boolean) => {
      if (!p.id_bling) {
          showToast("Este produto não possui ID do Bling.");
          return;
      }

      if (!bypassCompositionCheck) {
        if (isCompositionProduct(p)) {
          openCompositionCheck(p, overrideCount);
          return;
        }

        try {
          const { fetchBlingProductDetail } = await import('./services/bling');
          const detail = await fetchBlingProductDetail(Number(p.id_bling));
          const rawComps = detail?.estrutura?.componentes || detail?.estrutura?.itens || detail?.componentes || [];
          const isComp = detail?.tipo === 'E' || detail?.formato === 'E' || rawComps.length > 0;
          if (isComp) {
            setProds(prev => prev.map(item => item.id_bling === p.id_bling ? { ...item, tipo_bling: 'E', formato_bling: 'E' } : item));
            openCompositionCheck(p, overrideCount);
            return;
          } else {
            setProds(prev => prev.map(item => item.id_bling === p.id_bling ? { ...item, tipo_bling: detail?.tipo || 'S', formato_bling: detail?.formato || 'S' } : item));
          }
        } catch (e) {
          console.warn("Não foi possível verificar se o produto é composição no Bling", e);
        }
      }

      setCompositionModal(prev => ({ ...prev, isOpen: false }));
      
      const allInstances = prods.filter(prod => prod.sku_principal === p.sku_principal && !prod.nome.startsWith('[EXCLUÍDO]'));
      let newCount = overrideCount !== undefined && !isNaN(overrideCount) ? overrideCount : (p.ultima_contagem || 0);

      setSyncingItemId(p.id);
      try {
          const { fetchBlingDeposits, postBlingStock } = await import('./services/bling');
          let targetDepositoId = 0;
          
          const depositos = await fetchBlingDeposits();
          const deposito = findTargetBlingDeposit(depositos, blingDepositName);

          if (deposito) {
              targetDepositoId = deposito.id;
              const obs = `Atualizado via WMS Mapa Estoque | SKU: ${p.sku_principal} | Cod. Fornecedor: ${p.codigo_fornecedor || 'N/A'} | Qtd anterior: ${p.estoque_bling || 0} | Qtd balanço: ${newCount}`;
              
              await postBlingStock(Number(p.id_bling), targetDepositoId, newCount, obs);

              const payload = { estoque_bling: newCount, ultima_contagem: newCount, data_ultima_contagem: Date.now() };
              
              for (const instance of allInstances) {
                 await supabase.from('produtos').update(payload).eq('id', instance.id);
              }
              
              setProds(prev => prev.map(x => {
                 if (x.sku_principal === p.sku_principal) {
                     return { ...x, ...payload };
                 }
                 return x;
              }));
              
              if (editItem && editItem.sku_principal === p.sku_principal) {
                  setEditItem(prev => {
                      if(!prev) return prev;
                      return { ...prev, ...payload };
                  });
              }
              
              const ucInput = document.querySelector('input[name="uc"]') as HTMLInputElement;
              if (ucInput) ucInput.value = String(newCount);

              showToast(`Balanço enviado para o Bling (${deposito.descricao}) e espelhado localmente!`);
          } else {
              // Deposit not found: save count locally ONLY
              const payload = { ultima_contagem: newCount, data_ultima_contagem: Date.now() };

              for (const instance of allInstances) {
                 await supabase.from('produtos').update(payload).eq('id', instance.id);
              }

              setProds(prev => prev.map(x => {
                 if (x.sku_principal === p.sku_principal) {
                     return { ...x, ...payload };
                 }
                 return x;
              }));

              if (editItem && editItem.sku_principal === p.sku_principal) {
                  setEditItem(prev => {
                      if(!prev) return prev;
                      return { ...prev, ...payload };
                  });
              }

              const depLabel = blingDepositName.trim() || 'Padrão';
              recordMovement({
                id_produto: p.id,
                nome_produto: p.nome,
                sku_produto: p.sku_principal,
                tipo: 'CONTAGEM',
                detalhes: `⚠️ [Pendente de Atualização no Bling] Contagem de ${newCount} salva apenas localmente. Depósito '${depLabel}' não encontrado no Bling. SKU Antigo (Fornecedor): ${p.codigo_fornecedor || 'N/A'}`
              });

              showToast(`⚠️ Depósito '${depLabel}' não encontrado no Bling. A contagem (${newCount}) foi salva apenas LOCALMENTE.`);
          }
      } catch(err: any) {
          showToast("Erro ao enviar: " + err.message);
      } finally {
          setSyncingItemId(null);
      }
  };

  const handleAuthorizeBling = async () => {
      if (!blingClientId || !blingClientSecret) {
         showToast("Preencha Client ID e Secret");
         return;
      }
      try {
          const { saveBlingConfig } = await import('./services/bling');
          await saveBlingConfig({ client_id: blingClientId, client_secret: blingClientSecret });
          
          const state = Math.random().toString(36).substring(7);
          const redirectUri = `${window.location.origin}/api/bling-webhook`;
          
          window.location.href = `https://www.bling.com.br/Api/v3/oauth/authorize?response_type=code&client_id=${encodeURIComponent(blingClientId)}&state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`;
      } catch (e: any) {
          showToast("Erro: " + e.message);
      }
  };

  const handleSyncTodayBlingProducts = async () => {
    const todayProds = prods.filter(p => {
      if (!p.id_bling || parseFloat(String(p.id_bling)) <= 0) return false;
      const ts = getProductCountTimestamp(p, movements);
      if (!ts) return false;
      const d = new Date(ts);
      const today = new Date();
      return d.getFullYear() === today.getFullYear() &&
             d.getMonth() === today.getMonth() &&
             d.getDate() === today.getDate();
    });

    const uniqueMap = new Map<string, Product>();
    for (const p of todayProds) {
      if (p.id_bling) uniqueMap.set(p.id_bling, p);
    }
    const uniqueTodayBling = Array.from(uniqueMap.values());

    if (uniqueTodayBling.length === 0) {
      showToast("Nenhum produto com ID do Bling foi contado no dia de hoje.");
      return;
    }

    if (!window.confirm(`Foram encontrados ${uniqueTodayBling.length} produto(s) com ID do Bling contados HOJE.\n\nDeseja enviar os novos SKUs e Códigos do Fornecedor para substituir no Bling agora?`)) {
      return;
    }

    setSyncingBling(true);
    let success = 0;
    let fail = 0;
    const errorsList: string[] = [];

    try {
      const { updateBlingProduct } = await import('./services/bling');
      for (let i = 0; i < uniqueTodayBling.length; i++) {
        const p = uniqueTodayBling[i];
        const statusMsg = `(${i + 1}/${uniqueTodayBling.length}) Processando: ${p.sku_principal} - ${p.nome}`;
        setSyncProgress(statusMsg);

        // Pause breve entre requisições para respeitar o limite da API do Bling e permitir atualização visual na tela
        await new Promise(resolve => setTimeout(resolve, 500));

        try {
          await updateBlingProduct(Number(p.id_bling), {
            codigo: p.sku_principal,
            nome: p.nome,
            codigo_fornecedor: p.codigo_fornecedor || p.extras || ''
          });
          success++;
        } catch (err: any) {
          console.error(`Erro ao atualizar produto no Bling (${p.sku_principal}):`, err);
          const msg = err?.message || 'Erro desconhecido';
          errorsList.push(`${p.sku_principal}: ${msg}`);
          fail++;
        }
      }
    } catch (err: any) {
      showToast("Erro no serviço do Bling: " + err.message);
    } finally {
      setSyncingBling(false);
      setSyncProgress('');
    }

    if (success > 0 && fail === 0) {
      showToast(`✅ ${success} produto(s) contados hoje foram atualizados com sucesso no Bling!`);
    } else if (success > 0) {
      showToast(`⚠️ ${success} atualizados no Bling. ${fail} falharam: ${errorsList.join(' | ')}`);
    } else {
      showToast(`❌ Todos os ${fail} itens falharam no Bling: ${errorsList.slice(0, 2).join(' | ')}`);
    }
  };

  const handleFullBlingSync = async (kitsOnly = false) => {
    setSyncModalState(prev => ({
      ...prev,
      isOpen: true,
      step: 'fetching_products',
      progressPercent: 5,
      currentMessage: kitsOnly ? 'Iniciando busca de kits no Bling...' : 'Conectando à API do Bling...',
      logs: [`[${new Date().toLocaleTimeString()}] Iniciando processo de sincronização...`],
      stats: { totalBlingProducts: 0, updatedProducts: 0, newProducts: 0, removedProducts: 0, kitsProcessed: 0 }
    }));
    setSyncingBling(true);

    const addLog = (msg: string) => {
      setSyncModalState(prev => ({
        ...prev,
        logs: [...prev.logs, `[${new Date().toLocaleTimeString()}] ${msg}`]
      }));
    };

    try {
      let blingProds: any[] = [];
      let updatedProdsList = [...prods];
      let added = 0;
      let updated = 0;
      let removed = 0;

      if (!kitsOnly) {
        addLog("Baixando catálogo completo de produtos do Bling...");
        blingProds = await fetchBlingProducts((page, total) => {
          setSyncModalState(prev => ({
            ...prev,
            progressPercent: Math.min(30, Math.round((total / 1000) * 30)),
            currentMessage: `Baixando do Bling: Página ${page} (${total} produtos encontrados)...`
          }));
        });

        addLog(`✅ Download do catálogo concluído: ${blingProds.length} produtos retornados pelo Bling.`);
        setSyncModalState(prev => ({
          ...prev,
          step: 'updating_db',
          progressPercent: 35,
          currentMessage: 'Comparando cadastro e atualizando o banco de dados Supabase...',
          stats: { ...prev.stats, totalBlingProducts: blingProds.length }
        }));

        const activeBlingIds = new Set(blingProds.map(bp => String(bp.id)));
        const toInsert: Product[] = [];
        const toUpsert: Product[] = [];

        for (let bp of blingProds) {
          const sku = String(bp.codigo || '').trim();
          if (!sku) continue;

          const blingId = String(bp.id);
          const existingList = updatedProdsList.filter(p =>
            !p.nome.startsWith('[EXCLUÍDO]') && (
              (p.id_bling && String(p.id_bling) === blingId) ||
              (p.sku_principal && p.sku_principal.trim().toLowerCase() === sku.toLowerCase())
            )
          );

          const bpTipo = String(bp.tipo || '').toUpperCase();
          const bpFormato = String(bp.formato || '').toUpperCase();
          const isCompBp = bpTipo === 'E' || bpFormato === 'E';

          if (existingList.length > 0) {
            for (const existing of existingList) {
              const isComp = isCompBp || String(existing.tipo_bling).toUpperCase() === 'E' || String(existing.formato_bling).toUpperCase() === 'E';
              toUpsert.push({
                id: existing.id,
                id_bling: blingId,
                sku_principal: sku,
                nome: bp.nome,
                image_url: bp.imagemURL || existing.image_url || '',
                estoque_bling: bp.estoque?.saldoVirtualTotal || 0,
                tipo_bling: isComp ? 'E' : (bp.tipo || existing.tipo_bling || 'S'),
                formato_bling: isComp ? 'E' : (bp.formato || existing.formato_bling || 'S'),
                estrutura_bling: existing.estrutura_bling || null,
                extras: existing.extras,
                id_rua: existing.id_rua,
                numero: existing.numero,
                nivel: existing.nivel,
                lado: existing.lado,
                ultima_contagem: existing.ultima_contagem,
                data_ultima_contagem: existing.data_ultima_contagem
              });
            }
          } else {
            toInsert.push({
              id: `pb_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
              id_bling: String(bp.id),
              sku_principal: sku,
              nome: bp.nome,
              image_url: bp.imagemURL || '',
              estoque_bling: bp.estoque?.saldoVirtualTotal || 0,
              tipo_bling: isCompBp ? 'E' : (bp.tipo || 'S'),
              formato_bling: isCompBp ? 'E' : (bp.formato || 'S'),
              estrutura_bling: null,
              extras: '',
              id_rua: null,
              numero: 0,
              nivel: 0,
              lado: '',
              ultima_contagem: 0
            });
          }
        }

        if (syncModalState.syncRemoved) {
          addLog("Verificando itens no catálogo local que não existem mais no Bling...");
          for (const existing of updatedProdsList) {
            if (existing.id_bling && !activeBlingIds.has(String(existing.id_bling)) && !existing.nome.startsWith('[EXCLUÍDO]')) {
              removed++;
              const markedProduct: Product = {
                ...existing,
                nome: `[EXCLUÍDO NO BLING] ${existing.nome}`,
                id_rua: null,
                numero: 0,
                nivel: 0,
                lado: ''
              };
              toUpsert.push(markedProduct);
              addLog(`⚠️ Item removido/desativado no Bling: SKU ${existing.sku_principal} (${existing.nome})`);
            }
          }
        }

        const BATCH_SIZE = 500;
        addLog(`Gravando ${toInsert.length} novos produtos e ${toUpsert.length} atualizações no Supabase...`);

        for (let i = 0; i < toInsert.length; i += BATCH_SIZE) {
          const chunk = toInsert.slice(i, i + BATCH_SIZE);
          await supabase.from('produtos').insert(chunk);
          added += chunk.length;
        }

        for (let i = 0; i < toUpsert.length; i += BATCH_SIZE) {
          const chunk = toUpsert.slice(i, i + BATCH_SIZE);
          await supabase.from('produtos').upsert(chunk);
          updated += chunk.length;
        }

        addLog(`✅ Sucesso! Novos: ${added} | Atualizados: ${updated} | Removidos do Bling marcados: ${removed}`);
        setSyncModalState(prev => ({
          ...prev,
          progressPercent: 55,
          stats: { ...prev.stats, newProducts: added, updatedProducts: updated, removedProducts: removed }
        }));
      }

      await load();
      const freshRes = await supabase.from('produtos').select('*');
      if (freshRes.data) updatedProdsList = freshRes.data as Product[];

      if (syncModalState.syncKits || kitsOnly) {
        addLog("Iniciando busca abrangente de kits e composições no Bling...");

        let blingKits: any[] = [];
        try {
          addLog("Consultando API do Bling para obter todos os produtos do tipo Estrutura/Composição...");
          const { fetchBlingCompositionProducts } = await import('./services/bling');
          blingKits = await fetchBlingCompositionProducts((page, total) => {
            setSyncModalState(prev => ({
              ...prev,
              progressPercent: Math.min(50, 10 + Math.round((total / 50) * 40)),
              currentMessage: `Buscando kits no Bling (encontrados ${total} kits até agora)...`
            }));
          });
          addLog(`✅ Bling retornou ${blingKits.length} produtos de estrutura/composição diretos.`);
        } catch (e: any) {
          addLog(`⚠️ Erro ao consultar lista de kits no Bling: ${e.message}`);
        }

        // Montar lista unificada de candidatos a kit (Bling + Banco local)
        const candidateMap = new Map<string, { id_bling: string; sku_principal: string; nome: string; localProd?: Product }>();

        for (const bk of blingKits) {
          const bId = String(bk.id);
          const local = updatedProdsList.find(x => String(x.id_bling) === bId || (x.sku_principal && bk.codigo && x.sku_principal.toLowerCase() === String(bk.codigo).toLowerCase()));
          candidateMap.set(bId, {
            id_bling: bId,
            sku_principal: bk.codigo || local?.sku_principal || '',
            nome: bk.nome || local?.nome || '',
            localProd: local
          });
        }

        for (const p of updatedProdsList) {
          if (!p.id_bling) continue;
          const bId = String(p.id_bling);
          const isComp = isCompositionProduct(p) || String(p.tipo_bling).toUpperCase() === 'E' || String(p.formato_bling).toUpperCase() === 'E';
          const nameOrSkuUpper = (p.nome + ' ' + p.sku_principal).toUpperCase();
          const looksLikeKit = nameOrSkuUpper.includes('KIT') || nameOrSkuUpper.includes('CONJUNTO') || nameOrSkuUpper.includes('JOGO');

          if (isComp || looksLikeKit) {
            if (!candidateMap.has(bId)) {
              candidateMap.set(bId, {
                id_bling: bId,
                sku_principal: p.sku_principal || '',
                nome: p.nome || '',
                localProd: p
              });
            }
          }
        }

        const compProds = Array.from(candidateMap.values());
        addLog(`📦 Total de ${compProds.length} kits identificados para baixar estrutura e componentes do Bling.`);

        if (compProds.length > 0) {
          setSyncModalState(prev => ({
            ...prev,
            step: 'fetching_kits',
            currentMessage: `Processando e salvando ${compProds.length} kits no banco...`
          }));

          let count = 0;
          let validKitsCount = 0;

          for (const p of compProds) {
            if (!p.id_bling) continue;
            count++;
            const progressVal = 50 + Math.round((count / compProds.length) * 45);
            setSyncModalState(prev => ({
              ...prev,
              progressPercent: progressVal,
              currentMessage: `Kit ${count}/${compProds.length}: ${p.nome.slice(0, 30)}...`
            }));

            try {
              if (count > 1) await new Promise(r => setTimeout(r, 200));
              const detail = await fetchBlingProductDetail(Number(p.id_bling));
              const rawComps = detail?.estrutura?.componentes || detail?.estrutura?.itens || detail?.componentes || detail?.itens || (Array.isArray(detail?.estrutura) ? detail.estrutura : []);

              if (rawComps && rawComps.length > 0) {
                validKitsCount++;
                const enrichedComps: any[] = [];
                const kitCompRows: any[] = [];

                for (const c of rawComps) {
                  const compId = c.produto?.id || c.id;
                  let compCode = c.produto?.codigo || c.codigo || '';
                  let compName = c.produto?.nome || c.nome || '';

                  const localMatch = updatedProdsList.find(x =>
                    (x.id_bling && String(x.id_bling) === String(compId)) ||
                    (x.sku_principal && compCode && x.sku_principal.toLowerCase() === compCode.toLowerCase())
                  );
                  if (localMatch) {
                    compCode = compCode || localMatch.sku_principal;
                    compName = compName || localMatch.nome;
                  }

                  enrichedComps.push({
                    produto: { id: compId, codigo: compCode, nome: compName },
                    quantidade: Number(c.quantidade || c.qtde || 1)
                  });

                  kitCompRows.push({
                    id_bling_pai: String(p.id_bling),
                    sku_pai: p.sku_principal || detail?.codigo || '',
                    nome_pai: p.nome || detail?.nome || '',
                    id_bling_filho: String(compId || ''),
                    sku_filho: compCode,
                    nome_filho: compName,
                    quantidade: Number(c.quantidade || c.qtde || 1)
                  });
                }

                const estObj = { componentes: enrichedComps };
                let prodToUpsert: Partial<Product>;

                if (p.localProd) {
                  prodToUpsert = {
                    ...p.localProd,
                    tipo_bling: 'E',
                    formato_bling: 'E',
                    estrutura_bling: estObj
                  };
                } else {
                  prodToUpsert = {
                    id: `pb_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
                    id_bling: String(p.id_bling),
                    sku_principal: p.sku_principal || detail?.codigo || '',
                    nome: p.nome || detail?.nome || '',
                    tipo_bling: 'E',
                    formato_bling: 'E',
                    estrutura_bling: estObj,
                    estoque_bling: detail?.estoque?.saldoVirtualTotal || 0,
                    extras: '',
                    numero: 0,
                    nivel: 0,
                    lado: ''
                  };
                }

                // 💾 SALVAMENTO IMEDIATO NO SUPABASE POR KIT (Não perde se a página fechar!)
                await supabase.from('produtos').upsert(prodToUpsert);
                await supabase.from('composicoes_produtos').delete().eq('id_bling_pai', String(p.id_bling));
                if (kitCompRows.length > 0) {
                  await supabase.from('composicoes_produtos').insert(kitCompRows);
                }

                addLog(`  ↳ Kit #${p.sku_principal || detail?.codigo}: Salvo no banco com ${enrichedComps.length} peças`);
              } else {
                addLog(`  ↳ Kit #${p.sku_principal || p.id_bling}: Nenhuma estrutura retornada pelo Bling`);
              }
            } catch (e: any) {
              addLog(`  ⚠️ Erro ao processar kit #${p.sku_principal || p.id_bling}: ${e.message}`);
            }
          }

          addLog(`✅ Sincronização concluída! ${validKitsCount} kits foram processados e salvos permanentemente no banco.`);
          setSyncModalState(prev => ({
            ...prev,
            stats: { ...prev.stats, kitsProcessed: validKitsCount }
          }));
        }
      }

      await load();
      setSyncModalState(prev => ({
        ...prev,
        step: 'done',
        progressPercent: 100,
        currentMessage: 'Sincronização concluída com sucesso!'
      }));
      addLog("🎉 Processo de sincronização finalizado!");
      showToast("✅ Sincronização geral com o Bling concluída!");

    } catch (err: any) {
      addLog(`❌ ERRO: ${err.message}`);
      setSyncModalState(prev => ({
        ...prev,
        step: 'error',
        currentMessage: `Erro: ${err.message}`
      }));
      showToast("Erro durante a sincronização: " + err.message);
    } finally {
      setSyncingBling(false);
    }
  };

  const handleSyncBling = () => handleFullBlingSync(false);
  const handleSyncCompositionsFromBling = () => handleFullBlingSync(true);

  const handleSyncStockBalancesOnly = async () => {
    setSyncingBling(true);
    setSyncModalState(prev => ({
      ...prev,
      isOpen: true,
      step: 'fetching_products',
      progressPercent: 10,
      currentMessage: 'Buscando saldos de estoque atualizados no Bling...',
      logs: [`[${new Date().toLocaleTimeString()}] Iniciando atualização rápida de saldos de estoque do Bling...`],
      stats: { totalBlingProducts: 0, updatedProducts: 0, newProducts: 0, removedProducts: 0, kitsProcessed: 0 }
    }));

    const addLog = (msg: string) => {
      setSyncModalState(prev => ({
        ...prev,
        logs: [...prev.logs, `[${new Date().toLocaleTimeString()}] ${msg}`]
      }));
    };

    try {
      addLog("Identificando depósito alvo no Bling...");
      let targetDepId: number | null = null;
      let targetDepName = "Padrão / Todos";
      try {
        const depositos = await fetchBlingDeposits();
        const targetDep = findTargetBlingDeposit(depositos, blingDepositName) || depositos[0];
        if (targetDep) {
          targetDepId = targetDep.id;
          targetDepName = targetDep.descricao || `Depósito #${targetDep.id}`;
          addLog(`✅ Depósito identificado: "${targetDepName}" (ID: ${targetDep.id})`);
        }
      } catch (depErr) {
        addLog("Aviso: Utilizando saldos virtuais totais retornados pelo Bling.");
      }

      addLog("Baixando saldos da API Bling v3...");
      const balances = await fetchBlingStockBalances((page, total) => {
        setSyncModalState(prev => ({
          ...prev,
          progressPercent: Math.min(60, 15 + Math.round((total / 500) * 45)),
          currentMessage: `Baixando saldos: página ${page} (${total} itens recebidos)...`
        }));
      });

      addLog(`✅ ${balances.length} saldos de estoque retornados pelo Bling.`);

      setSyncModalState(prev => ({
        ...prev,
        step: 'updating_db',
        progressPercent: 65,
        currentMessage: 'Mapeando e atualizando saldos de estoque no sistema...'
      }));

      // Cria mapa de saldos por ID e por SKU (caso exista)
      const stockMapByBlingId = new Map<string, number>();
      for (const item of balances) {
        if (!item || !item.produto?.id) continue;
        const blingId = String(item.produto.id);
        let stockVal = 0;
        if (targetDepId && Array.isArray(item.depositos) && item.depositos.length > 0) {
          const depItem = item.depositos.find((d: any) => Number(d.id) === Number(targetDepId));
          if (depItem) {
            stockVal = depItem.saldoFisico !== undefined ? Number(depItem.saldoFisico) : (depItem.saldoVirtual !== undefined ? Number(depItem.saldoVirtual) : 0);
          } else {
            stockVal = item.saldoVirtualTotal !== undefined ? Number(item.saldoVirtualTotal) : (item.saldoFisicoTotal !== undefined ? Number(item.saldoFisicoTotal) : 0);
          }
        } else {
          stockVal = item.saldoVirtualTotal !== undefined ? Number(item.saldoVirtualTotal) : (item.saldoFisicoTotal !== undefined ? Number(item.saldoFisicoTotal) : 0);
        }
        stockMapByBlingId.set(blingId, isNaN(stockVal) ? 0 : stockVal);
      }

      let updatedCount = 0;
      const updatedProds = prods.map(p => {
        if (p.id_bling && stockMapByBlingId.has(String(p.id_bling))) {
          const newEstoque = stockMapByBlingId.get(String(p.id_bling))!;
          if (p.estoque_bling !== newEstoque) {
            updatedCount++;
            return { ...p, estoque_bling: newEstoque };
          }
        }
        return p;
      });

      if (isSupabaseConfigured && updatedCount > 0) {
        addLog(`Gravando saldos de ${updatedCount} produtos no Supabase...`);
        const changedProds = updatedProds.filter(p => p.id_bling && stockMapByBlingId.has(String(p.id_bling)));
        const batchSize = 100;
        for (let i = 0; i < changedProds.length; i += batchSize) {
          const batch = changedProds.slice(i, i + batchSize).map(p => ({
            id: p.id,
            estoque_bling: p.estoque_bling
          }));
          await supabase.from('produtos').upsert(batch, { onConflict: 'id' });
          setSyncModalState(prev => ({
            ...prev,
            progressPercent: Math.min(98, 70 + Math.round(((i + batch.length) / changedProds.length) * 28))
          }));
        }
      }

      setProds(updatedProds);
      localStorage.setItem('wms_prods', JSON.stringify(updatedProds));

      setSyncModalState(prev => ({
        ...prev,
        step: 'done',
        progressPercent: 100,
        currentMessage: `Saldos atualizados com sucesso! (${updatedCount} alterados de ${balances.length} saldos Bling)`,
        stats: { ...prev.stats, updatedProducts: updatedCount, totalBlingProducts: balances.length }
      }));
      addLog(`🎉 Atualização concluída com sucesso! Depósito: ${targetDepName}.`);
      showToast(`✅ ${updatedCount} produtos tiveram o estoque atualizado do Bling!`);
    } catch (err: any) {
      addLog(`❌ ERRO: ${err.message}`);
      setSyncModalState(prev => ({
        ...prev,
        step: 'error',
        currentMessage: `Erro ao atualizar estoque: ${err.message}`
      }));
      showToast("Erro ao atualizar saldos de estoque: " + err.message);
    } finally {
      setSyncingBling(false);
    }
  };

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const code = urlParams.get('code');
    if (code) {
      exchangeCode(code).then(() => {
         showToast("Bling conectado com sucesso!");
         window.history.replaceState({}, document.title, window.location.pathname);
      }).catch(e => {
         showToast("Erro ao conectar Bling: " + e.message);
      });
    }
  }, []);

  useEffect(() => {
    // If no products yet, or already processed, don't run
    if (prods.length === 0 || paramsProcessedRef.current) return;
    
    const params = new URLSearchParams(window.location.search);
    const orderSkus = params.get('orderSkus'); // Format: SKU1:10,SKU2:5
    
    if (orderSkus) {
      paramsProcessedRef.current = true; // Mark as processed
      try {
        // Decode URL parameter to handle special characters like / and *
        const decodedSkus = decodeURIComponent(orderSkus);
        
        // Find products for the SKUs
        const parsedItems = decodedSkus.split(',').map(item => {
          const [sku, quantityStr] = item.split(':');
          const quantity = parseInt(quantityStr) || 0;
          
          if (!sku) return null;

          const product = prods.find(p => 
            p.sku_principal === sku || 
            (p.extras && p.extras.split(',').map(s => s.trim()).includes(sku))
          );
          
          if (product) {
              return { product, requestedQuantity: quantity, inputSku: sku };
          } else {
               // Fallback logic for suggestions
               const suggestion = prods.find(p => 
                 p.sku_principal.toLowerCase().includes(sku.toLowerCase()) || 
                 p.nome.toLowerCase().includes(sku.toLowerCase()) ||
                 (p.extras && p.extras.toLowerCase().split(',').map(s => s.trim()).includes(sku.toLowerCase()))
               );
               return { suggestion, requestedQuantity: quantity, inputSku: sku };
          }
        }).filter(item => item !== null) as {product?: Product, suggestion?: Product, requestedQuantity: number, inputSku: string}[];

        if (parsedItems.length > 0) {
          setPickingOrderItems(parsedItems);
          setShowPickingModal(true);
        }
      } catch (e) {
        console.error("Error parsing orderSkus:", e);
      }
    }
  }, [prods]);

  const confirmAction = (message: string, onConfirm: () => void) => {
    setConfirmDialog({ isOpen: true, message, onConfirm });
  };

  const handleUpdateProfile = (updatedUser: User) => {
    setCurrentUser(updatedUser);
    localStorage.setItem('wms_user', JSON.stringify(updatedUser));
    setUsers(prev => prev.map(u => u.id === updatedUser.id ? updatedUser : u));
    setQueue(prev => [...prev, {
      type: 'UPDATE_USER',
      payload: updatedUser,
      timestamp: Date.now()
    }]);
    setShowProfileModal(false);
    showToast("Perfil atualizado com sucesso!");
  };

  const goToProduct = (sku: string) => {
    setView('search');
    setSearch(sku);
    setShowUserHistory(null);
    setShowHistoryModal(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [expandedStreet, setExpandedStreet] = useState<string | null>(null);
  const [mapSidebarPosition, setMapSidebarPosition] = useState<{streetId: string, streetName: string, numero: number} | null>(null);

  const [showSkuGeneratorModal, setShowSkuGeneratorModal] = useState(false);
  const [generatingSkuInForm, setGeneratingSkuInForm] = useState(false);

  const menuItems = useMemo(() => {
    const items = [
      { id: 'search', label: 'Estoque', icon: 'Package' },
      { id: 'warehouse_map', label: 'Mapa', icon: 'Layout' },
      { id: 'view_streets', label: 'Ruas', icon: 'Map' },
      { id: 'reg_prod', label: 'Novo', icon: 'PlusCircle' },
      { id: 'sku_generator', label: 'Gerador SKU', icon: 'Sparkles' },
      { id: 'dashboard', label: 'Início', icon: 'LayoutDashboard' },
      { id: 'history', label: 'Histórico', icon: 'History' },
      { id: 'report', label: 'Relatório', icon: 'FileText' },
    ];
    if (currentUser?.role === 'admin') {
      items.push({ id: 'users', label: 'Usuários', icon: 'Users' });
      items.push({ id: 'bling', label: 'Integração Bling', icon: 'RefreshCw' });
    }
    return items;
  }, [currentUser]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    })
  );

  // Refs for form fields to update them with AI
  const nomeRef = useRef<HTMLInputElement>(null);
  const skuRef = useRef<HTMLInputElement>(null);
  const extrasRef = useRef<HTMLInputElement>(null);
  const codigoFornecedorRef = useRef<HTMLInputElement>(null);
  const isOriginalCheckboxRef = useRef<HTMLInputElement>(null);

  const handleGenerateSingleSkuInForm = async () => {
    const currentName = nomeRef.current?.value || '';
    const currentSku = skuRef.current?.value || editItem?.sku_principal || clonedProduct?.sku_principal || '';
    const isOriginal = isOriginalCheckboxRef.current ? isOriginalCheckboxRef.current.checked : true;

    if (!currentName.trim()) {
      showToast("Preencha a Descrição do produto primeiro para gerar o SKU!");
      return;
    }
    
    setGeneratingSkuInForm(true);
    try {
      const newSku = await generateStandardizedSKU(currentName, isOriginal);
      
      // Transform old SKU into supplier code / extras
      if (currentSku && currentSku !== newSku) {
        if (codigoFornecedorRef.current) {
          codigoFornecedorRef.current.value = currentSku;
        }
        if (extrasRef.current) {
          const existingExtras = extrasRef.current.value ? extrasRef.current.value.split(',').map(s => s.trim()).filter(Boolean) : [];
          if (!existingExtras.includes(currentSku)) {
            existingExtras.unshift(currentSku);
            extrasRef.current.value = existingExtras.join(', ');
          }
        }
        showToast(`SKU antigo ("${currentSku}") salvo como Código do Fornecedor / Vínculo!`);
      }

      if (skuRef.current) {
        skuRef.current.value = newSku;
      }
      showToast(`Novo SKU gerado: ${newSku}`);
    } catch (err: any) {
      showToast("Erro ao gerar SKU: " + (err?.message || err));
    } finally {
      setGeneratingSkuInForm(false);
    }
  };

  const handleApplyBulkSKUs = async (updates: { id: string; oldSku: string; newSku: string }[]) => {
    if (updates.length === 0) return;

    const newProds = prods.map(p => {
      const match = updates.find(u => u.id === p.id);
      if (match) {
        const existingExtras = p.extras ? p.extras.split(',').map(s => s.trim()).filter(Boolean) : [];
        if (match.oldSku && !existingExtras.includes(match.oldSku)) {
          existingExtras.unshift(match.oldSku);
        }
        return {
          ...p,
          sku_principal: match.newSku,
          codigo_fornecedor: p.codigo_fornecedor || match.oldSku || '',
          extras: existingExtras.join(', ')
        };
      }
      return p;
    });

    setProds(newProds);

    const queueUpdates = updates.map(u => {
      const updatedProd = newProds.find(p => p.id === u.id);
      return {
        type: 'UPDATE_PRODUCT',
        id: u.id,
        payload: updatedProd,
        timestamp: Date.now()
      };
    });
    setQueue(prev => [...prev, ...queueUpdates]);

    for (const u of updates) {
      const prod = newProds.find(p => p.id === u.id);
      recordMovement({
        id_produto: u.id,
        nome_produto: prod?.nome,
        sku_produto: u.newSku,
        tipo: 'EDIÇÃO',
        detalhes: `Padronização de SKU: ${u.oldSku} → ${u.newSku} (SKU antigo mantido como Cod. Fornecedor)`
      });
    }

    // Sync with Bling API directly (only updating existing products in Bling)
    let blingSuccessCount = 0;
    let blingFailCount = 0;
    try {
      const { updateBlingProduct } = await import('./services/bling');
      for (const u of updates) {
        const prod = prods.find(p => p.id === u.id);
        if (!prod) continue;
        const codForn = u.oldSku || prod.codigo_fornecedor || '';
        try {
          if (prod.id_bling && parseFloat(String(prod.id_bling)) > 0) {
            await updateBlingProduct(Number(prod.id_bling), {
              codigo: u.newSku,
              nome: prod.nome,
              codigo_fornecedor: codForn
            });
            blingSuccessCount++;
          }
        } catch (bErr: any) {
          console.error(`Erro ao sincronizar SKU no Bling para ${prod.nome}:`, bErr);
          blingFailCount++;
        }
      }
    } catch (importErr) {
      console.error("Erro ao carregar serviço do Bling:", importErr);
    }

    if (blingSuccessCount > 0 && blingFailCount === 0) {
      showToast(`✅ ${updates.length} produtos atualizados localmente e no Bling!`);
    } else if (blingSuccessCount > 0 && blingFailCount > 0) {
      showToast(`⚠️ ${blingSuccessCount} atualizados no Bling, ${blingFailCount} falharam. Atualizados no sistema.`);
    } else if (blingFailCount > 0) {
      showToast(`⚠️ Atualizados no sistema. Bling retornou erro para ${blingFailCount} item(ns).`);
    } else {
      showToast(`${updates.length} produtos atualizados com novos SKUs padronizados!`);
    }
  };

  const handleRestoreProduct = (productId?: string, skuProduto?: string, nomeProduto?: string) => {
    let product = prods.find(p => p.id === productId);
    if (!product && skuProduto) {
      product = prods.find(p => p.sku_principal && p.sku_principal.trim().toLowerCase() === skuProduto.trim().toLowerCase());
    }

    if (product) {
      if (!product.nome.startsWith('[EXCLUÍDO]')) {
        showToast(`O produto "${product.nome}" já está ativo no sistema!`);
        return;
      }
      const cleanName = product.nome.replace(/^\[EXCLUÍDO\]\s*/i, '').trim();
      const restoredProd: Product = {
        ...product,
        nome: cleanName
      };

      confirmAction(`Deseja restaurar o produto "${cleanName}" para o estoque?`, () => {
        setProds(prev => prev.map(p => p.id === product!.id ? restoredProd : p));
        recordMovement({
          id_produto: product!.id,
          nome_produto: cleanName,
          sku_produto: restoredProd.sku_principal,
          tipo: 'ENTRADA',
          local_destino: restoredProd.id_rua ? `RUA ${streets.find(s => s.id === restoredProd.id_rua)?.nome} - P${restoredProd.numero}` : 'Sem Posição',
          detalhes: `Produto restaurado do histórico`
        });
        setQueue(prev => [...prev, { type: 'UPDATE_PRODUCT', payload: restoredProd, timestamp: Date.now() }]);
        showToast(`✅ Produto "${cleanName}" restaurado com sucesso!`);
      });
    } else if (skuProduto || nomeProduto) {
      const cleanName = (nomeProduto || 'Produto Restaurado').replace(/^\[EXCLUÍDO\]\s*/i, '').trim();
      const restoredProd: Product = {
        id: productId || `p_${Date.now()}`,
        sku_principal: skuProduto || 'SKU-RESTAURADO',
        nome: cleanName,
        id_rua: null,
        numero: 0,
        nivel: 0,
        lado: '',
        ultima_contagem: 0,
        extras: ''
      };

      confirmAction(`Deseja recriar e restaurar o produto "${cleanName}" para o sistema?`, () => {
        setProds(prev => [...prev.filter(p => p.id !== restoredProd.id), restoredProd]);
        recordMovement({
          id_produto: restoredProd.id,
          nome_produto: cleanName,
          sku_produto: restoredProd.sku_principal,
          tipo: 'ENTRADA',
          local_destino: 'Sem Posição',
          detalhes: `Produto recriado e restaurado do histórico`
        });
        setQueue(prev => [...prev, { type: 'UPDATE_PRODUCT', payload: restoredProd, timestamp: Date.now() }]);
        showToast(`✅ Produto "${cleanName}" restaurado com sucesso!`);
      });
    } else {
      showToast('Não foi possível identificar o produto a ser restaurado.');
    }
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const recordMovement = (mov: Omit<Movement, 'id' | 'data_hora' | 'usuario'>) => {
    let user = currentUser;
    if (!user) {
      const saved = localStorage.getItem('wms_user');
      if (saved) {
        try {
          user = JSON.parse(saved);
        } catch (e) {
          console.error("Error parsing saved user for movement", e);
        }
      }
    }

    const product = prods.find(p => p.id === mov.id_produto);

    const newMov: Movement = {
      ...mov,
      nome_produto: mov.nome_produto || product?.nome,
      sku_produto: mov.sku_produto || product?.sku_principal,
      id: `mov_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      data_hora: Date.now(),
      usuario: user?.nome || user?.email || "Sistema",
      id_usuario: user?.id
    };
    setMovements(prev => [newMov, ...prev]);
    setQueue(prev => [...prev, { type: 'ADD_MOVEMENT', payload: newMov, timestamp: Date.now() }]);
  };


  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get('email')).toLowerCase().trim();
    const p = String(fd.get('p'));
    
    setLoading(true);
    try {
      if (!isSupabaseConfigured) {
        const savedDemoUsersRaw = localStorage.getItem('wms_demo_users');
        const demoUsers: User[] = savedDemoUsersRaw ? JSON.parse(savedDemoUsersRaw) : DEMO_USERS;
        const found = demoUsers.find(u => u.email.toLowerCase() === email && u.password === p);
        if (!found) {
          showToast("E-mail ou senha incorretos (Demo: admin@demo.com / 123)");
        } else {
          setIsLogged(true);
          setCurrentUser(found);
          localStorage.setItem('wms_auth', 'true');
          localStorage.setItem('wms_user', JSON.stringify(found));
          showToast(`Bem-vindo ao Modo Demo, ${found.nome}!`);
        }
        return;
      }

      // Busca o usuário diretamente no banco
      const { data, error } = await supabase
        .from('usuarios')
        .select('*')
        .eq('email', email)
        .eq('password', p)
        .single();

      if (error || !data) {
        showToast("E-mail ou senha incorretos");
      } else {
        setIsLogged(true);
        setCurrentUser(data);
        localStorage.setItem('wms_auth', 'true');
        localStorage.setItem('wms_user', JSON.stringify(data));
        showToast(`Bem-vindo, ${data.nome}!`);
      }
    } catch (err) {
      console.error("Erro no login:", err);
      showToast("Erro ao conectar com o servidor");
    } finally {
      setLoading(false);
    }
  };

  const handleEnterDemoMode = () => {
    const demoAdmin = DEMO_USERS[0];
    setIsLogged(true);
    setCurrentUser(demoAdmin);
    localStorage.setItem('wms_auth', 'true');
    localStorage.setItem('wms_user', JSON.stringify(demoAdmin));
    showToast(`Modo Demonstração ativado! Olá, ${demoAdmin.nome}`);
  };

  const handleResetDemoData = () => {
    localStorage.setItem('wms_demo_streets', JSON.stringify(DEMO_STREETS));
    localStorage.setItem('wms_demo_prods', JSON.stringify(DEMO_PRODUCTS));
    localStorage.setItem('wms_demo_users', JSON.stringify(DEMO_USERS));
    localStorage.setItem('wms_demo_movs', JSON.stringify(DEMO_MOVEMENTS));
    localStorage.removeItem('wms_queue');
    setStreets(DEMO_STREETS);
    setProds(DEMO_PRODUCTS);
    setUsers(DEMO_USERS);
    setMovements(DEMO_MOVEMENTS);
    setQueue([]);
    showToast("Dados fictícios de demonstração restaurados!");
  };

  useEffect(() => {
    const l = document.getElementById('loader');
    if (l) {
      setTimeout(() => {
        l.style.opacity = '0';
        setTimeout(() => l.remove(), 500);
      }, 800);
    }
    
    if (localStorage.getItem('wms_auth') === 'true') {
      setIsLogged(true);
      const savedUser = localStorage.getItem('wms_user');
      if (savedUser) {
        try {
          setCurrentUser(JSON.parse(savedUser));
        } catch (e) {
          console.error("Error parsing saved user", e);
        }
      }
    }
  }, []);

  useEffect(() => {
    if (isLogged) {
      load();
    }
  }, [isLogged]);

  useEffect(() => {
    if (!isSupabaseConfigured && isLogged) {
      if (streets.length > 0) localStorage.setItem('wms_demo_streets', JSON.stringify(streets));
      if (prods.length > 0) localStorage.setItem('wms_demo_prods', JSON.stringify(prods));
      if (users.length > 0) localStorage.setItem('wms_demo_users', JSON.stringify(users));
      localStorage.setItem('wms_demo_movs', JSON.stringify(movements));
    }
  }, [streets, prods, users, movements, isLogged]);

  useEffect(() => {
    if (!showHistoryModal && !showUserHistory && view !== 'history') {
      setHistoryStart('');
      setHistoryEnd('');
    }
  }, [showHistoryModal, showUserHistory, view]);

  useEffect(() => {
    localStorage.setItem('wms_queue', JSON.stringify(queue));
  }, [queue]);

  const load = async () => {
    setLoading(true);
    try {
      if (!isSupabaseConfigured) {
        const sStr = localStorage.getItem('wms_demo_streets');
        const pStr = localStorage.getItem('wms_demo_prods');
        const uStr = localStorage.getItem('wms_demo_users');
        const mStr = localStorage.getItem('wms_demo_movs');

        const demoStreets = sStr ? JSON.parse(sStr) : DEMO_STREETS;
        const demoProds = pStr ? JSON.parse(pStr) : DEMO_PRODUCTS;
        const demoUsers = uStr ? JSON.parse(uStr) : DEMO_USERS;
        const demoMovs = mStr ? JSON.parse(mStr) : DEMO_MOVEMENTS;

        if (!sStr) localStorage.setItem('wms_demo_streets', JSON.stringify(demoStreets));
        if (!pStr) localStorage.setItem('wms_demo_prods', JSON.stringify(demoProds));
        if (!uStr) localStorage.setItem('wms_demo_users', JSON.stringify(demoUsers));
        if (!mStr) localStorage.setItem('wms_demo_movs', JSON.stringify(demoMovs));

        setStreets(demoStreets);
        setProds(demoProds);
        setUsers(demoUsers);
        setMovements(demoMovs);
        setLoading(false);
        return;
      }

      try {
        const { data: ruasData, error: ruasError } = await supabase.from('ruas').select('*').limit(10000);
        if (ruasError) {
          console.warn("Erro ao buscar ruas:", ruasError.message);
        } else if (ruasData && ruasData.length > 0) {
          setStreets(ruasData);
        }
      } catch (errRuas) {
        console.warn("Exceção ao carregar ruas:", errRuas);
      }
      
      let allProds: any[] = [];
      let page = 0;
      let pageSize = 1000;
      let hasMoreProds = true;
      try {
        while(hasMoreProds) {
            const { data: pData, error: prodsError } = await supabase.from('produtos').select('*').range(page * pageSize, (page + 1) * pageSize - 1);
            if (prodsError) {
              console.warn("Erro ao buscar produtos:", prodsError.message);
              break;
            }
            if (pData && pData.length > 0) {
               allProds = [...allProds, ...pData];
               if (pData.length < pageSize) {
                   hasMoreProds = false;
               } else {
                   page++;
               }
            } else {
               hasMoreProds = false;
            }
        }
      } catch (errProds) {
        console.warn("Exceção ao carregar produtos:", errProds);
      }
      
      if (allProds.length > 0) {
        // Tenta carregar composições salvas no banco Supabase para hidratar kits
        try {
          const { data: compData } = await supabase.from('composicoes_produtos').select('*').limit(10000);
          if (compData && compData.length > 0) {
            const compMap = new Map<string, any[]>();
            for (const row of compData) {
              const keyBling = String(row.id_bling_pai || '');
              const keySku = String(row.sku_pai || '').toLowerCase();
              const compItem = {
                produto: { id: row.id_bling_filho, codigo: row.sku_filho, nome: row.nome_filho },
                quantidade: Number(row.quantidade || 1)
              };
              if (keyBling) {
                if (!compMap.has('id_' + keyBling)) compMap.set('id_' + keyBling, []);
                compMap.get('id_' + keyBling)!.push(compItem);
              }
              if (keySku) {
                if (!compMap.has('sku_' + keySku)) compMap.set('sku_' + keySku, []);
                compMap.get('sku_' + keySku)!.push(compItem);
              }
            }

            allProds = allProds.map(p => {
              const keyBling = p.id_bling ? 'id_' + String(p.id_bling) : '';
              const keySku = p.sku_principal ? 'sku_' + String(p.sku_principal).toLowerCase() : '';
              const components = (keyBling && compMap.get(keyBling)) || (keySku && compMap.get(keySku));
              if (components && components.length > 0) {
                return {
                  ...p,
                  tipo_bling: 'E',
                  formato_bling: 'E',
                  estrutura_bling: { componentes: components }
                };
              }
              return p;
            });
          }
        } catch (errComp) {
          console.warn("Aviso ao carregar composições salvas:", errComp);
        }

        // Filtra produtos que estão na fila para serem excluídos
        const pendingDeletes = queue.filter(q => q.type === 'DELETE_PRODUCT').map(q => q.id);
        const filteredProds = allProds.map(p => {
          if (pendingDeletes.includes(p.id)) {
            return { ...p, nome: p.nome.startsWith('[EXCLUÍDO]') ? p.nome : '[EXCLUÍDO] ' + p.nome, id_rua: null, numero: 0, nivel: 0, lado: '' };
          }
          return p;
        });
        setProds(filteredProds);
      }
      
      try {
        const { data: usersData, error: usersError } = await supabase.from('usuarios').select('*').limit(10000);
        if (!usersError && usersData && usersData.length > 0) setUsers(usersData);
      } catch (errUsers) {
        console.warn("Exceção ao carregar usuários:", errUsers);
      }

      try {
        const { data: movsData, error: movsError } = await supabase.from('movimentacoes').select('*').order('data_hora', { ascending: false }).limit(10000);
        if (!movsError && movsData) setMovements(movsData);
      } catch (errMovs) {
        console.warn("Exceção ao carregar movimentações:", errMovs);
      }

      try {
          const { data: config } = await supabase.from('configuracoes_bling').select('*').eq('id', 1).single();
          if (config) {
             setBlingClientId(config.client_id || '');
             setBlingClientSecret(config.client_secret || '');
          }
      } catch(e) { } // Ignore if not created yet
    } catch (e: any) { 
      console.warn("Erro genérico ao carregar dados:", e);
    }
    setLoading(false);
  };

  const upsertProductToSupabase = async (p: any) => {
    const cleanP: any = {};
    for (const [k, v] of Object.entries(p)) {
      if (v !== undefined) {
        cleanP[k] = v;
      }
    }
    if (cleanP.id_rua === '') cleanP.id_rua = null;

    let { error } = await supabase.from('produtos').upsert(cleanP);
    if (error) {
      console.warn("Primeira tentativa de upsert no Supabase falhou:", error.message, error.code);
      if (error.code === '42703' || error.code === 'PGRST204' || error.message?.toLowerCase().includes('column') || error.message?.toLowerCase().includes('schema')) {
        const fallbackP = { ...cleanP };
        delete fallbackP.codigo_fornecedor;
        let res2 = await supabase.from('produtos').upsert(fallbackP);
        if (!res2.error) return;

        delete fallbackP.id_bling;
        delete fallbackP.estoque_bling;
        delete fallbackP.data_ultima_contagem;
        delete fallbackP.image_url;
        let res3 = await supabase.from('produtos').upsert(fallbackP);
        if (res3.error) throw res3.error;
        return;
      }
      throw error;
    }
  };

  const isSyncing = useRef(false);

  const sync = async () => {
    if (queue.length === 0 || isSyncing.current) return;
    if (!isSupabaseConfigured) {
      setQueue([]);
      return;
    }
    isSyncing.current = true;
    setLoading(true);
    const deltas = [...queue];
    const syncedTimestamps: number[] = [];
    let hasError = false;
    
    try {
      for (const item of deltas) {
        if (item.type === 'UPDATE_PRODUCT') {
          const p = item.payload || item.data;
          // Evita que um update restaure um produto já excluído no servidor
          const { data: current } = await supabase.from('produtos').select('nome').eq('id', p.id).single();
          if (current && current.nome.startsWith('[EXCLUÍDO]')) {
            console.log(`Ignorando update para produto já excluído: ${p.id}`);
            syncedTimestamps.push(item.timestamp);
            continue;
          }
          await upsertProductToSupabase(p);
          syncedTimestamps.push(item.timestamp);
        } else if (item.type === 'DELETE_PRODUCT') {
          if (item.payload) {
            const newName = item.payload.nome.startsWith('[EXCLUÍDO]') ? item.payload.nome : '[EXCLUÍDO] ' + item.payload.nome;
            const { error } = await supabase.from('produtos').update({ nome: newName, id_rua: null, numero: 0, nivel: 0, lado: '' }).eq('id', item.id);
            if (error) throw error;
          } else {
            const { data, error: err1 } = await supabase.from('produtos').select('nome').eq('id', item.id).single();
            if (err1 && err1.code !== 'PGRST116') throw err1;
            if (data && !data.nome.startsWith('[EXCLUÍDO]')) {
              const { error: err2 } = await supabase.from('produtos').update({ nome: '[EXCLUÍDO] ' + data.nome, id_rua: null, numero: 0, nivel: 0, lado: '' }).eq('id', item.id);
              if (err2) throw err2;
            }
          }
          syncedTimestamps.push(item.timestamp);
        } else if (item.type === 'UPDATE_STREET') {
          const { error } = await supabase.from('ruas').upsert(item.payload);
          if (error) throw error;
          syncedTimestamps.push(item.timestamp);
        } else if (item.type === 'DELETE_STREET') {
          const { error } = await supabase.from('ruas').delete().eq('id', item.id);
          if (error) throw error;
          syncedTimestamps.push(item.timestamp);
        } else if (item.type === 'ADD_MOVEMENT') {
          const { error } = await supabase.from('movimentacoes').upsert(item.payload);
          if (error) throw error;
          syncedTimestamps.push(item.timestamp);
        } else if (item.type === 'UPDATE_USER') {
          const { error } = await supabase.from('usuarios').upsert(item.payload);
          if (error) throw error;
          syncedTimestamps.push(item.timestamp);
        } else if (item.type === 'DELETE_USER') {
          const { error } = await supabase.from('usuarios').delete().eq('id', item.id);
          if (error) throw error;
          syncedTimestamps.push(item.timestamp);
        }
      }
    } catch (e: any) { 
      console.error("Erro sync:", e);
      hasError = true;
      showToast(`⚠️ Salvo localmente e enviado ao Bling!`);
    } finally {
      if (syncedTimestamps.length > 0) {
        setQueue(prev => prev.filter(q => !syncedTimestamps.includes(q.timestamp)));
      }
      if (deltas.length > 0 && !hasError && syncedTimestamps.length === deltas.length) {
        load();
      }
      isSyncing.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    if (queue.length > 0) {
      const t = setInterval(sync, 3000);
      return () => clearInterval(t);
    }
  }, [queue]);

  const skuConflictMap = useMemo(() => {
    const map = new Map<string, Product[]>();
    const activeProds = prods.filter(p => p.sku_principal && !p.nome.startsWith('[EXCLUÍDO]'));
    
    for (const p of activeProds) {
      const key = p.sku_principal.trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(p);
    }

    const conflicts = new Map<string, Product[]>();
    for (const [key, items] of map.entries()) {
      if (items.length > 1) {
        const uniqueNames = new Set(items.map(i => i.nome.trim().toLowerCase()));
        if (uniqueNames.size > 1) {
          conflicts.set(key, items);
        }
      }
    }
    return conflicts;
  }, [prods]);

  const productLastCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < movements.length; i++) {
      const m = movements[i];
      if (m.data_hora) {
        if (m.id_produto) {
          const cur = map.get(m.id_produto) || 0;
          if (m.data_hora > cur) map.set(m.id_produto, m.data_hora);
        }
        if (m.sku_produto) {
          const key = m.sku_produto.trim().toLowerCase();
          const cur = map.get(key) || 0;
          if (m.data_hora > cur) map.set(key, m.data_hora);
        }
      }
    }
    return map;
  }, [movements]);

  const getProductCountTimestamp = useCallback((p: Product, _movs?: Movement[]): number | null => {
    if (p.data_ultima_contagem) {
      const t = typeof p.data_ultima_contagem === 'number' 
        ? p.data_ultima_contagem 
        : new Date(p.data_ultima_contagem).getTime();
      if (!isNaN(t) && t > 0) return t;
    }
    const fromMap = productLastCountMap.get(p.id) || productLastCountMap.get((p.sku_principal || '').trim().toLowerCase());
    if (fromMap && fromMap > 0) return fromMap;
    return null;
  }, [productLastCountMap]);

  const formatCountDate = useCallback((p: Product) => {
    const ts = getProductCountTimestamp(p);
    if (!ts) return { formatted: 'Sem registro', relative: 'Nunca contado', textClass: 'text-amber-700 bg-amber-50 border-amber-200', ts: null };

    const d = new Date(ts);
    const formatted = d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const daysAgo = Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24));

    let relative = '';
    let textClass = 'text-emerald-700 bg-emerald-50 border-emerald-200';

    if (daysAgo <= 0) {
      relative = 'Hoje';
    } else if (daysAgo === 1) {
      relative = 'Ontem';
    } else if (daysAgo < 30) {
      relative = `Há ${daysAgo}d`;
    } else {
      const months = Math.floor(daysAgo / 30);
      relative = `Há ${months}m`;
      textClass = months >= 3 ? 'text-rose-700 bg-rose-50 border-rose-200' : 'text-amber-700 bg-amber-50 border-amber-200';
    }

    return { formatted, relative, textClass, ts };
  }, [getProductCountTimestamp]);

  const filtered = useMemo(() => {
    const t = search.toLowerCase().trim();
    const isConflictSearch = t === 'conflito' || t === 'duplicado' || t === 'conflito-sku' || t === 'conflitos';
    const isExcluidoSearch = t === 'excluido' || t === 'excluídos' || t === 'excluidos' || t === 'deletado' || t === 'deletados' || filter === 'excluido';
    
    let result = prods.filter(p => {
      const isDeleted = p.nome?.startsWith('[EXCLUÍDO]');
      if (isDeleted && !isExcluidoSearch) return false;

      if (isConflictSearch) {
        return !isDeleted && skuConflictMap.has((p.sku_principal || '').trim().toLowerCase());
      }

      if (isExcluidoSearch) {
        if (!isDeleted) return false;
      }

      const isComp = isCompositionProduct(p);

      if ((filter === 'compositions' || filter === 'composition') && !isComp) {
        return false;
      }
      if ((filter === 'no-composition' || filter === 'no-comp-no-dup') && isComp) {
        return false;
      }
      if (filter === 'unallocated' || filter === 'pending') {
        if (p.id_rua && p.id_rua !== '') return false;
      }
      if (filter === 'zero') {
        const est = p.estoque_bling ?? 0;
        if (est > 0) return false;
      }

      const extras = (p.extras || "").toLowerCase();
      const codForn = (p.codigo_fornecedor || "").toLowerCase();
      const m = !t || (p.nome || "").toLowerCase().includes(t) || 
                (String(p.sku_principal) || "").toLowerCase().includes(t) ||
                codForn.includes(t) ||
                extras.includes(t);
      
      if (filter === 'street' && selStreet) {
        let match = m && String(p.id_rua) === String(selStreet);
        if (selLado) {
          const pLado = (p.lado !== undefined && p.lado !== null && p.lado !== '') ? p.lado : (p.lado === '' ? '' : (p.id_rua ? 'A' : ''));
          const filterLado = selLado === 'SEM' ? '' : selLado;
          match = match && String(pLado) === String(filterLado);
        }
        return match;
      }
      
      return m;
    });

    if (filter === 'duplicates' || filter === 'no-duplicates' || filter === 'no-comp-no-dup') {
      const seenSkus = new Set<string>();
      result = result.filter(p => {
        const skuKey = (p.sku_principal || '').trim().toLowerCase();
        if (!skuKey) return true;
        if (seenSkus.has(skuKey)) return false;
        seenSkus.add(skuKey);
        return true;
      });
    }

    if (filter === 'recent') {
      return [...result].sort((a, b) => {
        const tsA = getProductCountTimestamp(a) || 0;
        const tsB = getProductCountTimestamp(b) || 0;
        return tsB - tsA;
      });
    }

    if (filter === 'street' && selStreet) {
        return [...result].sort((a, b) => {
            const numA = parseInt(String(a.numero), 10) || 0;
            const numB = parseInt(String(b.numero), 10) || 0;
            if (numA !== numB) return numA - numB;
            return (parseInt(String(a.nivel), 10) || 0) - (parseInt(String(b.nivel), 10) || 0);
        });
    }

    return [...result].reverse();
  }, [prods, search, filter, selStreet, selLado, skuConflictMap, getProductCountTimestamp]);

  const historyUsers = useMemo(() => {
    const namesSeen = new Set<string>();
    const result: { id: string; name: string }[] = [];

    // Adiciona usuários atuais primeiro
    users.forEach(u => {
      const name = (u.nome || u.email || "Sem Nome").trim();
      const nameUpper = name.toUpperCase();
      if (!namesSeen.has(nameUpper)) {
        namesSeen.add(nameUpper);
        result.push({ id: u.id, name });
      }
    });

    // Adiciona usuários do histórico que podem não estar mais no sistema
    movements.forEach(m => {
      const name = (m.usuario || "Sistema").trim();
      const nameUpper = name.toUpperCase();
      if (!namesSeen.has(nameUpper)) {
        namesSeen.add(nameUpper);
        result.push({ id: m.id_usuario || name, name });
      }
    });

    return result;
  }, [users, movements]);

  const filteredHistory = useMemo(() => {
    return movements.filter(m => {
      const product = prods.find(p => p.id === m.id_produto);
      const searchLower = historySearch.toLowerCase();
      const matchesSearch = !historySearch || 
        (product?.nome?.toLowerCase()?.includes(searchLower)) ||
        (product?.sku_principal?.toLowerCase()?.includes(searchLower)) ||
        (product?.codigo_fornecedor?.toLowerCase()?.includes(searchLower)) ||
        (m.nome_produto?.toLowerCase()?.includes(searchLower)) ||
        (m.sku_produto?.toLowerCase()?.includes(searchLower)) ||
        (m.detalhes?.toLowerCase()?.includes(searchLower)) ||
        (m.local_origem?.toLowerCase()?.includes(searchLower)) ||
        (m.local_destino?.toLowerCase()?.includes(searchLower)) ||
        (m.usuario?.toLowerCase()?.includes(searchLower));
      
      const matchesType = historyType === 'all' 
        ? true 
        : historyType === 'PENDENTE_BLING'
        ? (m.detalhes || '').toLowerCase().includes('pendente')
        : m.tipo === historyType;
      const selectedUser = historyUsers.find(u => u.id === historyUser);
      const matchesUser = historyUser === 'all' || 
        m.id_usuario === historyUser || 
        (selectedUser && m.usuario === selectedUser.name) ||
        m.usuario === historyUser;
      
      const matchesDate = (!historyStart || m.data_hora >= new Date(historyStart).getTime()) &&
                         (!historyEnd || m.data_hora <= new Date(historyEnd).getTime());
      
      return matchesSearch && matchesType && matchesUser && matchesDate;
    }).sort((a, b) => b.data_hora - a.data_hora);
  }, [movements, prods, historySearch, historyType, historyUser, historyStart, historyEnd, historyUsers]);

  const groupedHistory = useMemo(() => {
    return filteredHistory.map(m => ({
      id: m.id,
      tipo: m.tipo,
      usuario: m.usuario,
      local_origem: m.local_origem,
      local_destino: m.local_destino,
      data_hora: m.data_hora,
      detalhes: m.detalhes,
      movements: [m]
    }));
  }, [filteredHistory]);

  const sortedStreets = useMemo(() => {
    return [...streets].sort((a, b) => String(a.nome).localeCompare(String(b.nome), undefined, { numeric: true, sensitivity: 'base' }));
  }, [streets]);

  const availablePositions = useMemo(() => {
    if (!selStreet) return [];
    const posSet = new Set<number>();
    prods.filter(p => String(p.id_rua) === String(selStreet)).forEach(p => posSet.add(Number(p.numero)));
    return Array.from(posSet).sort((a, b) => a - b);
  }, [prods, selStreet]);

  const groupedByPos = useMemo<{ [key: string]: Product[] } | null>(() => {
    if (filter !== 'street' || !selStreet) return null;
    const groups: { [key: string]: Product[] } = {};
    filtered.forEach(p => {
      if (selPos && String(p.numero) !== String(selPos)) return;
      const pLado = (p.lado !== undefined && p.lado !== null && p.lado !== '') ? p.lado : (p.lado === '' ? '' : (p.id_rua ? 'A' : ''));
      if (selLado && String(pLado) !== String(selLado === 'SEM' ? '' : selLado)) return;
      const pos = `P${p.numero}${p.lado ? ' - Lado ' + p.lado : ''}`;
      if (!groups[pos]) groups[pos] = [];
      groups[pos].push(p);
    });
    return groups;
  }, [filtered, filter, selStreet, selPos, selLado]);

  const handleAiAnalysis = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setAiLoading(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = (reader.result as string).split(',')[1];
          resolve(res);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const info = await analyzeProductImage(base64, file.type);
      setRawText(info.raw_text || "");
      
      if (nomeRef.current) nomeRef.current.value = info.nome;
      if (skuRef.current) skuRef.current.value = info.sku_principal;
      if (extrasRef.current) extrasRef.current.value = info.extras;
      
      showToast("Informações extraídas com sucesso!");
    } catch (error) {
      console.error("AI Analysis error:", error);
      showToast("Erro ao analisar imagem.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleAiSearchAnalysis = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setAiSearchLoading(true);
    showToast("Gerando informações via IA Gemini...");
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = (reader.result as string).split(',')[1];
          resolve(res);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const info = await analyzeProductImage(base64, file.type);
      
      const searchTerm = info.sku_principal || info.nome;
      if (searchTerm) {
          setSearch(searchTerm);
          showToast(`Busca preenchida via Imagem/IA: ${searchTerm}`);
      } else {
         showToast("IA: Não foi possível identificar o produto.");
      }
    } catch (error) {
      console.error("AI Analysis error:", error);
      showToast("Erro ao analisar imagem com IA.");
    } finally {
      setAiSearchLoading(false);
      // reset file input
      e.target.value = '';
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(event.active.id as string);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);
    
    if (!over || active.id === over.id) return;

    const [activeStreetId, activePosStr] = (active.id as string).split('|');
    const [overStreetId, overPosStr] = (over.id as string).split('|');
    const activePos = Number(activePosStr);
    const overPos = Number(overPosStr);

    const activeProds = prods.filter(p => String(p.id_rua) === activeStreetId && Number(p.numero) === activePos);
    const overProds = prods.filter(p => String(p.id_rua) === overStreetId && Number(p.numero) === overPos);

    if (activeProds.length === 0 && overProds.length === 0) return;

    const activeStreetName = streets.find(s => s.id === activeStreetId)?.nome || activeStreetId;
    const overStreetName = streets.find(s => s.id === overStreetId)?.nome || overStreetId;

    confirmAction(`Deseja realmente trocar os paletes entre a RUA ${activeStreetName} P${activePos} e a RUA ${overStreetName} P${overPos}?`, () => {
      const newProds = prods.map(p => {
        const isFromActive = String(p.id_rua) === activeStreetId && Number(p.numero) === activePos;
        const isFromOver = String(p.id_rua) === overStreetId && Number(p.numero) === overPos;

        if (isFromActive) {
          return { ...p, id_rua: overStreetId, numero: overPos };
        }
        if (isFromOver) {
          return { ...p, id_rua: activeStreetId, numero: activePos };
        }
        return p;
      });

      setProds(newProds);
      
      // Add to queue for sync
      const deltas: QueueItem[] = [];
      newProds.forEach(p => {
        const wasActive = String(p.id_rua) === overStreetId && Number(p.numero) === overPos && activeProds.some(ap => ap.id === p.id);
        const wasOver = String(p.id_rua) === activeStreetId && Number(p.numero) === activePos && overProds.some(op => op.id === p.id);
        
        if (wasActive || wasOver) {
          deltas.push({
            type: 'UPDATE_PRODUCT',
            id: p.id,
            payload: p,
            timestamp: Date.now()
          });

          // Registrar movimentação no histórico
          const streetName = streets.find(s => s.id === p.id_rua)?.nome || p.id_rua;
          const oldStreetId = wasActive ? activeStreetId : overStreetId;
          const oldPos = wasActive ? activePos : overPos;
          const oldStreetName = streets.find(s => s.id === oldStreetId)?.nome || oldStreetId;

          recordMovement({
            id_produto: p.id,
            tipo: 'TRANSFERENCIA',
            local_origem: `RUA ${oldStreetName} P${oldPos}`,
            local_destino: `RUA ${streetName} P${p.numero}`,
            detalhes: `Troca de posição via Mapa (Drag & Drop)`
          });
        }
      });
      
      setQueue(prev => [...prev, ...deltas]);
      showToast(`Posições ${activePos} e ${overPos} trocadas!`);
    });
  };

  const reportFilteredProds = useMemo(() => {
    const t = search.toLowerCase().trim();
    const isConflictSearch = t === 'conflito' || t === 'duplicado' || t === 'conflito-sku' || t === 'conflitos';
    const now = Date.now();
    const ONE_DAY = 1000 * 60 * 60 * 24;

    let res = prods.filter(p => {
      if (p.nome?.startsWith('[EXCLUÍDO]')) return false;
      if (isConflictSearch) {
        return skuConflictMap.has((p.sku_principal || '').trim().toLowerCase());
      }
      const matchesSearch = (p.nome || "").toLowerCase().includes(t) || 
                            (String(p.sku_principal) || "").toLowerCase().includes(t) ||
                            (p.codigo_fornecedor || "").toLowerCase().includes(t) ||
                            (p.extras || "").toLowerCase().includes(t);
      if (!matchesSearch) return false;

      if (filterWithCountOnly && (!p.ultima_contagem || p.ultima_contagem <= 0)) {
        return false;
      }

      const ts = getProductCountTimestamp(p);

      // Inactivity / Period Filter
      if (reportInactivityFilter === 'recent_30d') {
        if (!ts || (now - ts) > 30 * ONE_DAY) return false;
      } else if (reportInactivityFilter === 'sem_contagem_1m') {
        if (ts && (now - ts) <= 30 * ONE_DAY) return false;
      } else if (reportInactivityFilter === 'sem_contagem_2m') {
        if (ts && (now - ts) <= 60 * ONE_DAY) return false;
      } else if (reportInactivityFilter === 'sem_contagem_3m') {
        if (ts && (now - ts) <= 90 * ONE_DAY) return false;
      } else if (reportInactivityFilter === 'sem_contagem_6m') {
        if (ts && (now - ts) <= 180 * ONE_DAY) return false;
      } else if (reportInactivityFilter === 'never_counted') {
        if (ts !== null) return false;
      }

      // Specific Month Filter (YYYY-MM)
      if (reportMonthFilter) {
        if (!ts) return false;
        const d = new Date(ts);
        const yearMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (yearMonth !== reportMonthFilter) return false;
      }

      return true;
    });

    // Sort
    return res.sort((a, b) => {
      if (reportSort === 'date_desc') {
        const tsA = getProductCountTimestamp(a) || 0;
        const tsB = getProductCountTimestamp(b) || 0;
        return tsB - tsA;
      }
      if (reportSort === 'date_asc') {
        const tsA = getProductCountTimestamp(a) || 0;
        const tsB = getProductCountTimestamp(b) || 0;
        return tsA - tsB;
      }
      if (reportSort === 'qty_desc') {
        return (b.ultima_contagem || 0) - (a.ultima_contagem || 0);
      }
      if (reportSort === 'qty_asc') {
        return (a.ultima_contagem || 0) - (b.ultima_contagem || 0);
      }
      // Default name_asc
      return (a.nome || "").localeCompare(b.nome || "");
    });
  }, [prods, movements, search, filterWithCountOnly, reportInactivityFilter, reportMonthFilter, reportSort, getProductCountTimestamp, skuConflictMap]);

  const handleExportReportCSV = () => {
    if (reportFilteredProds.length === 0) {
      showToast("Nenhum produto no relatório para exportar.");
      return;
    }
    const headers = ["SKU_Atual", "SKU_Antigo_Fornecedor", "Nome_Produto", "Vinc_Extras", "Localizacao", "Ultima_Contagem_Qtd", "Data_Contagem", "Estoque_Bling"];
    const rows = reportFilteredProds.map(p => {
      const dateInfo = formatCountDate(p);
      const loc = p.id_rua ? `RUA ${streets.find(s => s.id === p.id_rua)?.nome || '?'} - P${p.numero}/N${p.nivel}${p.lado ? ` (${p.lado})` : ''}` : 'Sem local';
      const oldSkuOrForn = p.codigo_fornecedor || p.extras || '';
      return [
        `"${(p.sku_principal || '').replace(/"/g, '""')}"`,
        `"${oldSkuOrForn.replace(/"/g, '""')}"`,
        `"${(p.nome || '').replace(/"/g, '""')}"`,
        `"${(p.extras || '').replace(/"/g, '""')}"`,
        `"${loc.replace(/"/g, '""')}"`,
        p.ultima_contagem !== undefined ? p.ultima_contagem : '',
        `"${dateInfo.formatted}"`,
        p.estoque_bling !== undefined ? p.estoque_bling : ''
      ].join(',');
    });

    const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + [headers.join(','), ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `relatorio_estoque_skus_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("Relatório exportado em CSV com sucesso!");
  };

  return (
    <div className="flex flex-col md:flex-row h-screen overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {!isLogged ? (
        <div className="fixed inset-0 bg-slate-900 flex items-center justify-center p-4 z-[9999] overflow-y-auto">
          <div className="card-neo w-full max-w-md p-8 md:p-12 space-y-6 animate-in fade-in zoom-in duration-500 my-auto">
            <div className="text-center space-y-2">
              <h1 className="text-4xl font-black italic tracking-tighter uppercase">WMS <span className="text-indigo-600">Mapa Estoque</span></h1>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Sistema Inteligente de Gestão de Armazém</p>
            </div>
            
            <form onSubmit={handleLogin} className="space-y-5">
              <div className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase ml-1">E-mail</label>
                  <input name="email" type="email" defaultValue={!isSupabaseConfigured ? 'admin@demo.com' : ''} required className="w-full" />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black text-slate-500 uppercase ml-1">Senha</label>
                  <div className="relative">
                    <input 
                      name="p" 
                      type={showPassword ? "text" : "password"} 
                      defaultValue={!isSupabaseConfigured ? '123' : ''}
                      required 
                      className="w-full pr-12" 
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-indigo-600 transition-colors"
                    >
                      {showPassword ? <Icons.EyeOff size={18} /> : <Icons.Eye size={18} />}
                    </button>
                  </div>
                </div>
              </div>
              
              <button 
                type="submit" 
                disabled={loading}
                className="w-full bg-indigo-600 text-white py-4 rounded-2xl font-black uppercase tracking-widest shadow-xl shadow-indigo-200 hover:bg-indigo-700 transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <Icons.RefreshCw className="animate-spin" size={16} />
                    ENTRANDO...
                  </>
                ) : (
                  "ENTRAR NO SISTEMA"
                )}
              </button>
            </form>

            {!isSupabaseConfigured && (
              <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-2xl space-y-3">
                <div className="flex items-start gap-2.5 text-left">
                  <Icons.Sparkles size={16} className="text-indigo-600 shrink-0 mt-0.5" />
                  <div className="text-[11px] text-indigo-950 leading-relaxed">
                    <p className="font-black uppercase text-[10px] text-indigo-700">Modo Demonstração Disponível</p>
                    <p className="font-medium text-slate-600">
                      Banco Supabase não configurado. Teste todas as funcionalidades com dados fictícios salvos localmente.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleEnterDemoMode}
                  className="w-full py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-black text-[10px] uppercase tracking-widest transition-all flex items-center justify-center gap-2 shadow-md"
                >
                  <Icons.Play size={14} />
                  ENTRAR EM MODO DEMONSTRAÇÃO
                </button>
              </div>
            )}
            
            <div className="pt-2 text-center">
              <p className="text-[8px] font-black text-slate-300 uppercase tracking-[0.2em]">WMS Portfolio Edition • 2026</p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Header Mobile */}
      <header className="md:hidden bg-white border-b border-slate-100 px-6 py-4 flex items-center justify-between sticky top-0 z-[100] backdrop-blur-md bg-white/80 print:hidden">
        <div className="flex items-center gap-3">
          <button 
            onClick={() => setIsMobileMenuOpen(true)}
            className="p-2 -ml-2 text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
          >
            <Icons.Menu size={24} />
          </button>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center text-white font-black text-xs">WMS</div>
            <h1 className="text-slate-900 font-black text-sm tracking-tighter uppercase">WMS <span className="text-indigo-500">Mapa Estoque</span></h1>
          </div>
        </div>
        <button 
          onClick={() => setShowProfileModal(true)}
          className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 border border-slate-200 overflow-hidden"
        >
          {currentUser?.foto ? (
            <img src={currentUser.foto} alt="" className="w-full h-full object-cover" />
          ) : (
            <Icons.User size={16} />
          )}
        </button>
      </header>

      {/* Sidebar Mobile (Drawer) */}
      {isMobileMenuOpen && (
        <div className="fixed inset-0 z-[1000] md:hidden">
          <div 
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300"
            onClick={() => setIsMobileMenuOpen(false)}
          />
          <aside className="absolute left-0 top-0 bottom-0 w-72 bg-slate-900 shadow-2xl animate-in slide-in-from-left duration-300 flex flex-col">
            <div className="p-6 flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center text-white font-black text-xs">WMS</div>
                <h1 className="text-white font-black text-lg tracking-tighter uppercase">WMS <span className="text-indigo-500">Mapa Estoque</span></h1>
              </div>
              <button 
                onClick={() => setIsMobileMenuOpen(false)}
                className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors"
              >
                <Icons.X size={20} />
              </button>
            </div>
            
            <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
              {menuItems.map((item: { id: string; label: string; icon: string }) => {
                const Icon = (Icons as any)[item.icon];
                const isActive = view === item.id;
                return (
                  <button 
                    key={item.id} 
                    onClick={() => { 
                      if (item.id === 'reg_prod') { setShowProdModal(true); setEditItem(null); }
                      else if (item.id === 'reg_street') { setShowStreetModal(true); setEditStreet(null); }
                      else { setView(item.id); setEditItem(null); setEditStreet(null); }
                      setIsMobileMenuOpen(false);
                    }} 
                    className={`w-full flex items-center gap-3 px-4 py-4 rounded-2xl transition-all ${isActive ? 'bg-indigo-600 text-white shadow-lg' : 'text-slate-400 hover:bg-slate-800'}`}
                  >
                    {Icon && <Icon size={20} strokeWidth={2.5} />}
                    <span className="text-xs font-black uppercase tracking-widest">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-4 border-t border-slate-800 space-y-3">
              <button 
                onClick={() => {
                  setShowProfileModal(true);
                  setIsMobileMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 p-3 rounded-2xl bg-slate-800/50 border border-slate-700/50 hover:border-indigo-500 transition-all text-left"
              >
                <div className="w-10 h-10 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 border border-slate-700 overflow-hidden">
                  {currentUser?.foto ? (
                    <img src={currentUser.foto} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <Icons.User size={20} />
                  )}
                </div>
                <div className="flex-1 overflow-hidden">
                  <p className="text-xs font-black text-white uppercase truncate">{currentUser?.nome}</p>
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest truncate">{currentUser?.role}</p>
                </div>
              </button>
              
              <button 
                onClick={() => {
                  setShowLogoutConfirm(true);
                  setIsMobileMenuOpen(false);
                }}
                className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 transition-all font-black text-[10px] uppercase tracking-widest"
              >
                <Icons.LogOut size={16} />
                SAIR DO SISTEMA
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Sidebar Desktop */}
      <aside className="sidebar w-64 bg-slate-900 text-slate-400 flex flex-col shrink-0 hidden md:flex print:hidden">
        <div className="p-8">
          <h1 className="text-white font-black text-xl tracking-tighter uppercase">WMS <span className="text-indigo-500">Mapa Estoque</span></h1>
        </div>
        <nav className="flex-1 px-4 space-y-1">
          {menuItems.map((item: { id: string; label: string; icon: string }) => {
            const Icon = (Icons as any)[item.icon];
            return (
              <button key={item.id} onClick={() => { 
                if (item.id === 'reg_prod') { setShowProdModal(true); setEditItem(null); }
                else if (item.id === 'reg_street') { setShowStreetModal(true); setEditStreet(null); }
                else if (item.id === 'sku_generator') { setShowSkuGeneratorModal(true); }
                else { setView(item.id); setEditItem(null); setEditStreet(null); }
              }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all ${view === item.id ? 'bg-indigo-600 text-white shadow-lg' : 'hover:bg-slate-800'}`}>
                {Icon && <Icon size={16} color={view === item.id ? "white" : "#64748b"} strokeWidth={2.5} />}
                <span className="text-[10px] font-black uppercase tracking-widest">{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="p-6 border-t border-slate-800 space-y-4">
          <button 
            onClick={() => setShowProfileModal(true)}
            className="flex items-center gap-3 px-2 w-full text-left group"
          >
            <div className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 border border-slate-700 overflow-hidden group-hover:border-indigo-500 transition-all">
              {currentUser?.foto ? (
                <img src={currentUser.foto} alt="" className="w-full h-full object-cover" />
              ) : (
                <Icons.User size={16} />
              )}
            </div>
            <div className="overflow-hidden flex-1">
              <p className="text-[10px] font-black text-white uppercase truncate group-hover:text-indigo-400 transition-colors">{currentUser?.nome}</p>
              <p className="text-[8px] font-bold text-slate-500 uppercase tracking-widest truncate">{currentUser?.role}</p>
            </div>
            <Icons.Settings size={12} className="text-slate-600 group-hover:text-indigo-400 transition-colors" />
          </button>
          <button 
            onClick={() => setShowLogoutConfirm(true)}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border-2 border-slate-800 text-slate-500 hover:text-white hover:border-slate-700 transition-all font-black text-[10px] uppercase tracking-widest"
          >
            <Icons.LogOut size={14} />
            SAIR
          </button>
        </div>
      </aside>


      {/* Modal de Confirmação de Logout */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 bg-slate-900/90 backdrop-blur-sm z-[500] flex items-center justify-center p-6">
          <div className="bg-white w-full max-w-xs rounded-[2.5rem] p-8 shadow-2xl animate-in fade-in zoom-in duration-300 text-center space-y-6">
            <div className="w-20 h-20 bg-rose-50 text-rose-500 rounded-full flex items-center justify-center mx-auto shadow-inner">
              <Icons.LogOut size={32} strokeWidth={2.5} />
            </div>
            <div className="space-y-2">
              <h3 className="text-xl font-black uppercase italic tracking-tighter text-slate-900">Encerrar Sessão?</h3>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest leading-relaxed">Você precisará entrar novamente para acessar os dados.</p>
            </div>
            <div className="flex flex-col gap-3">
              <button 
                onClick={() => {
                  setIsLogged(false);
                  setCurrentUser(null);
                  localStorage.removeItem('wms_auth');
                  localStorage.removeItem('wms_user');
                  setShowLogoutConfirm(false);
                }}
                className="w-full py-4 bg-rose-600 text-white rounded-2xl font-black text-[10px] uppercase tracking-widest shadow-lg shadow-rose-200 hover:bg-rose-700 transition-all active:scale-95"
              >
                SIM, SAIR AGORA
              </button>
              <button 
                onClick={() => setShowLogoutConfirm(false)}
                className="w-full py-4 bg-slate-100 text-slate-500 rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-slate-200 transition-all active:scale-95"
              >
                CANCELAR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Perfil */}
      {showProfileModal && currentUser && (
        <div className="fixed inset-0 bg-slate-900/90 backdrop-blur-sm z-[500] flex items-center justify-center p-6">
          <div className="bg-white w-full max-w-md rounded-[2.5rem] p-8 shadow-2xl animate-in fade-in zoom-in duration-300 space-y-8">
            <div className="flex justify-between items-center">
              <h3 className="text-2xl font-black uppercase italic tracking-tighter text-slate-900 border-b-4 border-indigo-500 pb-1">Meu Perfil</h3>
              <button onClick={() => setShowProfileModal(false)} className="p-2 hover:bg-slate-100 rounded-full transition-colors">
                <Icons.X size={24} className="text-slate-400" />
              </button>
            </div>

            <div className="flex flex-col items-center gap-6">
              <div className="relative group">
                <div className="w-32 h-32 rounded-full bg-slate-100 border-4 border-white shadow-xl overflow-hidden flex items-center justify-center">
                  {currentUser.foto ? (
                    <img src={currentUser.foto} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <Icons.User size={48} className="text-slate-300" />
                  )}
                </div>
                <label className="absolute bottom-0 right-0 w-10 h-10 bg-indigo-600 text-white rounded-full flex items-center justify-center cursor-pointer shadow-lg hover:bg-indigo-700 transition-all active:scale-90 border-2 border-white">
                  <Icons.Camera size={18} strokeWidth={2.5} />
                  <input 
                    type="file" 
                    className="hidden" 
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onloadend = () => {
                          handleUpdateProfile({ ...currentUser, foto: reader.result as string });
                        };
                        reader.readAsDataURL(file);
                      }
                    }}
                  />
                </label>
              </div>

              <div className="w-full space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Nome Completo</label>
                  <div className="relative">
                    <input 
                      type="text" 
                      id="profile-name"
                      defaultValue={currentUser.nome}
                      className="w-full px-6 py-4 bg-slate-50 border-2 border-slate-100 rounded-2xl font-bold text-sm focus:border-indigo-500 focus:bg-white transition-all outline-none"
                      placeholder="Seu nome"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">E-mail (Não editável)</label>
                  <div className="relative">
                    <input 
                      type="email" 
                      value={currentUser.email}
                      disabled
                      className="w-full px-6 py-4 bg-slate-100 border-2 border-slate-100 rounded-2xl font-bold text-sm text-slate-400 cursor-not-allowed outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex gap-3">
              <button 
                onClick={() => setShowProfileModal(false)}
                className="flex-1 py-4 bg-slate-100 text-slate-500 rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-slate-200 transition-all active:scale-95"
              >
                CANCELAR
              </button>
              <button 
                onClick={() => {
                  const nameInput = document.getElementById('profile-name') as HTMLInputElement;
                  handleUpdateProfile({ ...currentUser, nome: nameInput.value });
                }}
                className="flex-1 py-4 bg-indigo-600 text-white rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-indigo-700 transition-all active:scale-95 shadow-lg shadow-indigo-200"
              >
                SALVAR ALTERAÇÕES
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Conteúdo Principal */}
      <main className="flex-1 overflow-y-auto p-4 md:p-8 custom-scrollbar bg-slate-50 text-slate-900 print:overflow-visible print:p-0 print:bg-white print:m-0">
        {!isSupabaseConfigured && (
          <div className="mb-6 p-4 bg-indigo-50 border-2 border-indigo-200 rounded-xl text-indigo-950 text-[10px] font-black uppercase tracking-widest flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
            <div className="flex items-center gap-3">
              <Icons.Sparkles size={20} className="text-indigo-600 shrink-0" />
              <span>Modo Demonstração ativo (dados fictícios salvos localmente). Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY para conectar ao seu banco Supabase.</span>
            </div>
            <button
              type="button"
              onClick={handleResetDemoData}
              className="px-3 py-2 bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-300 rounded-lg font-black text-[10px] uppercase tracking-wider shrink-0 transition-all"
            >
              Restaurar Dados Demo
            </button>
          </div>
        )}
        {toast && (
          <div className="fixed top-4 right-4 bg-slate-900 text-white px-6 py-3 rounded-xl shadow-2xl z-[9999] font-black text-[10px] uppercase tracking-widest animate-bounce">
            {toast}
          </div>
        )}
        <div className="max-w-6xl mx-auto">
          
          {view === 'users' && currentUser?.role === 'admin' && (
            <div className="space-y-6">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <h2 className="text-2xl md:text-3xl font-black italic tracking-tighter uppercase border-b-4 border-indigo-500 pb-1">Gestão de Usuários</h2>
                <button onClick={() => setShowUserModal(true)} className="btn-action bg-indigo-600 text-white border-none w-full md:w-auto">
                  <Icons.UserPlus size={16} strokeWidth={2.5} /> NOVO USUÁRIO
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {users.map(u => (
                  <div key={u.id} className="card-neo p-6 flex flex-col gap-4 relative overflow-hidden">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600">
                        <Icons.User size={24} />
                      </div>
                      <div>
                        <h4 className="font-black uppercase text-sm">{u.nome}</h4>
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{u.email}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                      <div className="flex items-center gap-2">
                        <span className={`text-[10px] font-black px-3 py-1 rounded-full uppercase ${u.role === 'admin' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                          {u.role}
                        </span>
                        <button 
                          onClick={() => setShowUserHistory(u)}
                          className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-all flex items-center gap-1"
                          title="Ver Histórico de Ações"
                        >
                          <Icons.History size={16} />
                        </button>
                      </div>
                      {u.role !== 'admin' && (
                        <div className="flex gap-2">
                          <button onClick={() => { setEditUser(u); setShowUserModal(true); }} className="p-2 text-indigo-600 hover:bg-indigo-50 rounded-lg transition-all">
                            <Icons.Pencil size={16} />
                          </button>
                          <button onClick={() => {
                            confirmAction(`Excluir usuário ${u.nome}?`, () => {
                              setUsers(prev => prev.filter(x => x.id !== u.id));
                              setQueue(prev => [...prev, { type: 'DELETE_USER', id: u.id, timestamp: Date.now() }]);
                            });
                          }} className="p-2 text-rose-600 hover:bg-rose-50 rounded-lg transition-all">
                            <Icons.Trash2 size={16} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {view === 'dashboard' && (() => {
            const activeProds = prods.filter(p => !p.nome?.startsWith('[EXCLUÍDO]'));
            const pendingCount = activeProds.filter(p => !p.id_rua).length;
            const totalUnits = activeProds.reduce((acc, p) => acc + (Number(p.ultima_contagem) || 0), 0);
            const divergentCount = activeProds.filter(p => p.estoque_bling !== undefined && p.ultima_contagem !== undefined && Number(p.estoque_bling) !== Number(p.ultima_contagem)).length;

            return (
              <div className="space-y-6">
                 <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                    <div>
                      <h2 className="text-2xl md:text-3xl font-black italic tracking-tighter uppercase border-b-4 border-indigo-500 pb-1 w-fit">Painel Geral</h2>
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-1.5">Visão operacional do armazém e ocupação física</p>
                    </div>
                    <button onClick={load} className="btn-action bg-white border-2 w-full md:w-auto">
                       <Icons.RefreshCw color="#0f172a" className={loading ? 'animate-spin' : ''} size={16} strokeWidth={2.5}/>
                       ATUALIZAR DADOS
                    </button>
                 </div>

                 <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div onClick={() => { setFilter('all'); setView('search'); }} className="card-neo p-6 cursor-pointer hover:border-indigo-400 transition-all">
                       <div className="flex items-center justify-between mb-2">
                         <span className="p-2 bg-indigo-50 text-indigo-600 rounded-xl"><Icons.Package size={18} /></span>
                         <span className="text-[10px] font-black text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-lg">{totalUnits} UN.</span>
                       </div>
                       <p className="text-3xl md:text-4xl font-black">{activeProds.length}</p>
                       <p className="text-[10px] font-bold text-slate-500 uppercase mt-1">Produtos Ativos no Mapa</p>
                    </div>

                    <div onClick={() => { setFilter('pending'); setView('search'); }} className="card-neo p-6 cursor-pointer border-amber-300 bg-amber-50 hover:bg-amber-100/70 transition-all">
                       <div className="flex items-center justify-between mb-2">
                         <span className="p-2 bg-amber-200/70 text-amber-800 rounded-xl"><Icons.MapPinOff size={18} /></span>
                         <span className="text-[10px] font-black text-amber-800 uppercase">Ação</span>
                       </div>
                       <p className="text-3xl md:text-4xl font-black text-amber-700">{pendingCount}</p>
                       <p className="text-[10px] font-bold text-slate-600 uppercase mt-1">Pendentes de Endereço</p>
                    </div>

                    <div onClick={() => setView('view_streets')} className="card-neo p-6 bg-sky-50 border-sky-200 cursor-pointer hover:bg-sky-100 transition-all">
                       <div className="flex items-center justify-between mb-2">
                         <span className="p-2 bg-sky-200/70 text-sky-700 rounded-xl"><Icons.Map size={18} /></span>
                         <span className="text-[10px] font-black text-sky-700 uppercase">Mapa 2D</span>
                       </div>
                       <p className="text-3xl md:text-4xl font-black text-slate-900">{streets.length}</p>
                       <p className="text-[10px] font-bold text-slate-500 uppercase mt-1">Ruas Configuradas</p>
                    </div>

                    {skuConflictMap.size > 0 ? (
                       <div onClick={() => { setSearch('conflito'); setView('search'); }} className="card-neo p-6 bg-rose-50 border-rose-300 cursor-pointer hover:bg-rose-100 transition-all">
                          <div className="flex items-center justify-between mb-2">
                             <span className="p-2 bg-rose-200 text-rose-700 rounded-xl"><Icons.AlertTriangle size={18} /></span>
                             <span className="text-[10px] font-black text-rose-700 uppercase">Conflito</span>
                          </div>
                          <p className="text-3xl md:text-4xl font-black text-rose-700">{skuConflictMap.size}</p>
                          <p className="text-[10px] font-bold text-rose-800 uppercase mt-1">SKUs Duplicados</p>
                       </div>
                    ) : (
                       <div onClick={() => setView('reports')} className="card-neo p-6 bg-emerald-50 border-emerald-200 cursor-pointer hover:bg-emerald-100 transition-all">
                          <div className="flex items-center justify-between mb-2">
                            <span className="p-2 bg-emerald-200/70 text-emerald-700 rounded-xl"><Icons.ClipboardCheck size={18} /></span>
                            <span className="text-[10px] font-black text-emerald-700 uppercase">Inventário</span>
                          </div>
                          <p className="text-3xl md:text-4xl font-black text-emerald-800">{divergentCount}</p>
                          <p className="text-[10px] font-bold text-slate-600 uppercase mt-1">Divergências ERP vs. Físico</p>
                       </div>
                    )}
                 </div>

                 {/* Ações Rápidas */}
                 <div className="card-neo p-5">
                   <div className="flex items-center gap-2 mb-3">
                     <Icons.Zap size={15} className="text-indigo-600" />
                     <h3 className="text-xs font-black uppercase tracking-widest text-slate-600">Ações Rápidas</h3>
                   </div>
                   <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                     <button
                       onClick={() => { setEditItem(null); setClonedProduct(null); setShowProdModal(true); }}
                       className="p-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-[11px] uppercase tracking-wider flex items-center justify-center gap-2 shadow-md transition-all active:scale-95"
                     >
                       <Icons.PlusCircle size={16} /> Novo Produto
                     </button>
                     <button
                       onClick={() => setView('view_streets')}
                       className="p-3.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-black text-[11px] uppercase tracking-wider flex items-center justify-center gap-2 shadow-md transition-all active:scale-95"
                     >
                       <Icons.LayoutGrid size={16} /> Abrir Mapa 2D
                     </button>
                     <button
                       onClick={() => setShowSkuGeneratorModal(true)}
                       className="p-3.5 rounded-2xl bg-purple-50 hover:bg-purple-100 text-purple-800 border-2 border-purple-200 font-black text-[11px] uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95"
                     >
                       <Icons.Sparkles size={16} className="text-purple-600" /> Gerador SKU (IA)
                     </button>
                     <button
                       onClick={() => setView('reports')}
                       className="p-3.5 rounded-2xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-2 border-emerald-200 font-black text-[11px] uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95"
                     >
                       <Icons.FileSpreadsheet size={16} className="text-emerald-600" /> Relatórios CSV
                     </button>
                   </div>
                 </div>

                 {/* Grid 2 Colunas: Ocupação por Rua + Últimas Movimentações */}
                 <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                   <div className="card-neo p-6 space-y-4">
                     <div className="flex items-center justify-between">
                       <h3 className="font-black text-sm uppercase tracking-tight flex items-center gap-2 text-slate-800">
                         <Icons.Warehouse size={18} className="text-indigo-600" />
                         Ocupação por Rua
                       </h3>
                       <button onClick={() => setView('view_streets')} className="text-[10px] font-black uppercase text-indigo-600 hover:underline">
                         Ver Mapa →
                       </button>
                     </div>
                     <div className="space-y-3">
                       {streets.length > 0 ? streets.map(st => {
                         const stProds = activeProds.filter(p => String(p.id_rua) === String(st.id));
                         const occupiedPositions = new Set(stProds.map(p => p.numero).filter(n => n > 0)).size;
                         const totalPos = Math.max(1, Number(st.max_numeros) || 1);
                         const pct = Math.min(100, Math.round((occupiedPositions / totalPos) * 100));
                         return (
                           <div
                             key={st.id}
                             onClick={() => { setSelStreet(st.id); setFilter('all'); setView('search'); }}
                             className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-indigo-300 cursor-pointer transition-all space-y-2"
                           >
                             <div className="flex items-center justify-between gap-2">
                               <div className="min-w-0">
                                 <span className="font-black text-xs uppercase text-slate-800">RUA {st.nome}</span>
                                 {st.descricao && <p className="text-[10px] font-medium text-slate-500 truncate">{st.descricao}</p>}
                               </div>
                               <div className="text-right shrink-0">
                                 <span className="text-xs font-black text-indigo-700">{stProds.length} itens</span>
                                 <p className="text-[9px] font-bold text-slate-400 uppercase">{occupiedPositions}/{totalPos} pos. ({pct}%)</p>
                               </div>
                             </div>
                             <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                               <div className="h-full bg-indigo-600 rounded-full transition-all" style={{ width: `${pct}%` }} />
                             </div>
                           </div>
                         );
                       }) : (
                         <p className="text-xs text-slate-400 font-bold italic py-6 text-center">Nenhuma rua cadastrada ainda.</p>
                       )}
                     </div>
                   </div>

                   <div className="card-neo p-6 space-y-4">
                     <div className="flex items-center justify-between">
                       <h3 className="font-black text-sm uppercase tracking-tight flex items-center gap-2 text-slate-800">
                         <Icons.History size={18} className="text-indigo-600" />
                         Últimas Movimentações
                       </h3>
                       <button onClick={() => setView('history')} className="text-[10px] font-black uppercase text-indigo-600 hover:underline">
                         Ver Tudo →
                       </button>
                     </div>
                     <div className="space-y-2.5">
                       {movements.slice(0, 5).length > 0 ? movements.slice(0, 5).map(m => (
                         <div key={m.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-100 flex items-start justify-between gap-3">
                           <div className="min-w-0 space-y-1">
                             <div className="flex flex-wrap items-center gap-1.5">
                               <span className={`text-[9px] font-black px-2 py-0.5 rounded-md uppercase ${
                                 m.tipo === 'ENTRADA' ? 'bg-emerald-100 text-emerald-700' :
                                 m.tipo === 'CONTAGEM' ? 'bg-amber-100 text-amber-700' :
                                 m.tipo === 'EXCLUÍDO' ? 'bg-rose-100 text-rose-700' :
                                 m.tipo === 'EDIÇÃO' ? 'bg-sky-100 text-sky-700' :
                                 'bg-indigo-100 text-indigo-700'
                               }`}>
                                 {m.tipo}
                               </span>
                               {m.sku_produto && (
                                 <span className="text-[10px] font-mono font-black text-slate-600">{formatSKU(m.sku_produto)}</span>
                               )}
                             </div>
                             <p className="text-xs font-bold text-slate-800 truncate">{m.nome_produto || m.detalhes || 'Movimentação'}</p>
                             {m.detalhes && <p className="text-[10px] text-slate-500 truncate">{m.detalhes}</p>}
                           </div>
                           <div className="text-right shrink-0">
                             <span className="text-[9px] font-bold text-slate-400 block">{new Date(m.data_hora).toLocaleDateString('pt-BR')}</span>
                             <span className="text-[9px] font-black text-slate-500 uppercase">{m.usuario}</span>
                           </div>
                         </div>
                       )) : (
                         <p className="text-xs text-slate-400 font-bold italic py-6 text-center">Nenhuma movimentação registrada ainda.</p>
                       )}
                     </div>
                   </div>
                 </div>
              </div>
            );
          })()}

          {view === 'history' && (
            <div className="space-y-6">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <h2 className="text-2xl md:text-3xl font-black italic tracking-tighter uppercase border-b-4 border-indigo-500 pb-1">Histórico Geral</h2>
                <div className="flex gap-2 w-full md:w-auto">
                  <button onClick={load} className="btn-action bg-white border-2 flex-1 md:flex-none">
                    <Icons.RefreshCw color="#0f172a" className={loading ? 'animate-spin' : ''} size={16} strokeWidth={2.5}/>
                    ATUALIZAR
                  </button>
                  {(historySearch || historyType !== 'all' || historyUser !== 'all' || historyStart || historyEnd) && (
                    <button 
                      onClick={() => {
                        setHistorySearch('');
                        setHistoryType('all');
                        setHistoryUser('all');
                        setHistoryStart('');
                        setHistoryEnd('');
                      }} 
                      className="btn-action bg-rose-50 text-rose-600 border-rose-100 flex-1 md:flex-none"
                    >
                      <Icons.X size={16} strokeWidth={2.5}/>
                      LIMPAR
                    </button>
                  )}
                </div>
              </div>

              <div className="card-neo p-4 flex flex-col md:flex-row gap-3">
                <div className="relative flex-1">
                  <Icons.Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                  <input 
                    placeholder="Buscar por produto, SKU, detalhes ou usuário..." 
                    value={historySearch} 
                    onChange={e => setHistorySearch(e.target.value)} 
                    className="w-full !pl-12 pr-4 py-3 rounded-xl outline-none font-bold bg-slate-50 border-2 border-transparent focus:border-indigo-500 transition-all" 
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <select 
                    value={historyType} 
                    onChange={e => setHistoryType(e.target.value)} 
                    className="rounded-xl px-4 py-3 font-bold border-2 text-[10px] uppercase outline-none focus:border-indigo-500"
                  >
                    <option value="all">TODOS OS TIPOS</option>
                    <option value="PENDENTE_BLING">⚠️ PENDENTES NO BLING</option>
                    <option value="ENTRADA">ENTRADA</option>
                    <option value="EXCLUÍDO">EXCLUÍDO</option>
                    <option value="TRANSFERENCIA">TRANSFERÊNCIA</option>
                    <option value="CONTAGEM">CONTAGEM</option>
                    <option value="EDIÇÃO">EDIÇÃO</option>
                  </select>
                  <select 
                    value={historyUser} 
                    onChange={e => setHistoryUser(e.target.value)} 
                    className="rounded-xl px-4 py-3 font-bold border-2 text-[10px] uppercase outline-none focus:border-indigo-500"
                  >
                    <option value="all">TODOS USUÁRIOS</option>
                    {historyUsers.map(u => (
                      <option key={u.id} value={u.id}>{u.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
                <div className="bg-slate-50 px-5 py-3 border-b border-slate-100 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Icons.Filter size={14} className="text-slate-400" />
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Filtrar por Período</span>
                  </div>
                  {(historyStart || historyEnd) && (
                    <button 
                      onClick={() => { setHistoryStart(''); setHistoryEnd(''); }}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 text-rose-600 text-[10px] font-black uppercase rounded-xl border border-rose-100 hover:bg-rose-100 transition-all shadow-sm active:scale-95"
                    >
                      <Icons.Trash2 size={12} />
                      Limpar Datas
                    </button>
                  )}
                </div>
                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-bold text-slate-400 uppercase ml-1">Data Inicial</label>
                    <input 
                      type="datetime-local" 
                      value={historyStart} 
                      onChange={e => setHistoryStart(e.target.value)} 
                      className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50/50 font-bold focus:bg-white focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/5 outline-none transition-all text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-bold text-slate-400 uppercase ml-1">Data Final</label>
                    <input 
                      type="datetime-local" 
                      value={historyEnd} 
                      onChange={e => setHistoryEnd(e.target.value)} 
                      className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50/50 font-bold focus:bg-white focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/5 outline-none transition-all text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                {groupedHistory.length > 0 ? (
                  groupedHistory.map(group => {
                    return (
                      <div key={group.id} className="card-neo p-4 md:p-6 flex flex-col md:flex-row md:items-start gap-4 hover:border-indigo-200 transition-all">
                        <div className="flex-1 space-y-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`text-[10px] font-black px-2 py-1 rounded-lg uppercase ${
                              group.tipo === 'ENTRADA' ? 'bg-emerald-100 text-emerald-700' :
                              group.tipo === 'SAIDA' ? 'bg-rose-100 text-rose-700' :
                              group.tipo === 'EXCLUÍDO' ? 'bg-rose-600 text-white' :
                              group.tipo === 'CONTAGEM' ? 'bg-amber-100 text-amber-700' :
                              group.tipo === 'EDIÇÃO' ? 'bg-sky-100 text-sky-700' :
                              'bg-indigo-100 text-indigo-700'
                            }`}>
                              {group.tipo}
                            </span>
                            <span className="text-[10px] font-black text-slate-400 uppercase">
                              {new Date(group.data_hora).toLocaleString('pt-BR')}
                            </span>
                          </div>
                          
                          <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                            <div className="space-y-2">
                              {group.movements.map(m => {
                                  const product = prods.find(p => p.id === m.id_produto);
                                  const sku = product?.sku_principal || m.sku_produto;
                                  const isExcluded = group.tipo === 'EXCLUÍDO' || (product && product.nome.startsWith('[EXCLUÍDO]'));

                                  return (
                                    <div 
                                      key={m.id} 
                                      className={`flex items-center justify-between gap-3 ${sku && !isExcluded ? 'cursor-pointer hover:bg-indigo-50/50 -mx-2 px-2 py-1 rounded-lg transition-colors group' : ''}`}
                                      onClick={() => sku && !isExcluded && goToProduct(sku)}
                                    >
                                      <div className="flex-1 min-w-0">
                                        <span className={`font-bold text-sm text-slate-800 ${sku && !isExcluded ? 'group-hover:text-indigo-600' : ''}`}>
                                          {product?.nome || m.nome_produto || 'Produto Removido'}
                                          {sku && <span className="ml-2 text-[10px] text-slate-400 font-bold group-hover:text-indigo-400">({formatSKU(sku)})</span>}
                                        </span>
                                      </div>

                                      {isExcluded && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleRestoreProduct(m.id_produto, m.sku_produto, m.nome_produto);
                                          }}
                                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[10px] uppercase rounded-xl shadow-md transition-all flex items-center gap-1.5 shrink-0 active:scale-95"
                                          title="Restaurar este produto de volta para o sistema"
                                        >
                                          <Icons.RotateCcw size={13} strokeWidth={2.5} />
                                          RESTAURAR PRODUTO
                                        </button>
                                      )}

                                    {group.tipo === 'CONTAGEM' && (
                                      <div className="flex flex-col items-end gap-0.5">
                                        <span className="text-[10px] font-black bg-amber-100 text-amber-700 px-2 py-0.5 rounded-lg">
                                          QTD: {m.quantidade}
                                        </span>
                                        {m.quantidade_anterior !== undefined && (
                                          <span className={`text-[8px] font-bold ${
                                            (m.quantidade || 0) > (m.quantidade_anterior || 0) ? 'text-emerald-600' : 'text-rose-600'
                                          }`}>
                                            {(m.quantidade || 0) > (m.quantidade_anterior || 0) ? '+' : ''}
                                            {(m.quantidade || 0) - (m.quantidade_anterior || 0)} unidades
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="text-[10px] font-bold text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                            {group.tipo === 'TRANSFERENCIA' && (
                              <>
                                <p className="uppercase"><span className="text-slate-400">DE:</span> {group.local_origem}</p>
                                <p className="uppercase"><span className="text-slate-400">PARA:</span> {group.local_destino}</p>
                              </>
                            )}
                            {group.tipo === 'ENTRADA' && (
                              <p className="uppercase"><span className="text-slate-400">DESTINO:</span> {group.local_destino}</p>
                            )}
                            {group.tipo === 'SAIDA' && (
                              <p className="uppercase"><span className="text-slate-400">ORIGEM:</span> {group.local_origem}</p>
                            )}
                          </div>
                          {group.detalhes && (
                            <div className="border-t border-slate-100 pt-2">
                              {group.tipo === 'EDIÇÃO' && group.detalhes.startsWith('Campos alterados:') ? (
                                <div className="space-y-1">
                                  <p className="text-[9px] font-black text-slate-400 uppercase mb-1">Detalhamento da Edição:</p>
                                  {group.detalhes.replace('Campos alterados: ', '').split(' | ').map((change, idx) => (
                                    <div key={idx} className="flex items-start gap-1.5">
                                      <div className="w-1 h-1 rounded-full bg-sky-400 mt-1.5 shrink-0" />
                                      <p className="text-[10px] text-slate-600 font-medium leading-tight">{change}</p>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-[10px] text-slate-500 italic">
                                  {group.detalhes}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-12 text-slate-400 font-bold uppercase text-xs">
                    Nenhum registro de movimentação encontrado
                  </div>
                )}
              </div>
            </div>
          )}

          {(view === 'search' || view === 'produtos' || view === 'estoque') && (
            <div className="space-y-6">
               {/* BARRA DE PESQUISA PRINCIPAL */}
               <div className="card-neo p-4 md:p-6 space-y-4">
                  <div className="flex flex-col md:flex-row gap-3">
                     <div className="relative flex-1">
                        <Icons.Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={20} strokeWidth={2.5} />
                        <input 
                           type="text" 
                           placeholder="Buscar por produto, SKU, código fornecedor..." 
                           value={search} 
                           onChange={e => setSearch(e.target.value)} 
                           className="w-full pl-12 pr-12 py-4 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/10 transition-all outline-none text-sm md:text-base" 
                        />
                        {search && (
                           <button 
                              onClick={() => setSearch('')} 
                              className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                              title="Limpar pesquisa"
                           >
                              <Icons.X size={18} />
                           </button>
                        )}
                     </div>

                     <div className="flex gap-2 shrink-0">
                        <label 
                           className={`px-4 py-3.5 rounded-2xl border-2 font-black text-xs uppercase flex items-center justify-center gap-2 cursor-pointer transition-all ${
                              aiSearchLoading 
                                 ? 'bg-purple-100 border-purple-300 text-purple-700 animate-pulse' 
                                 : 'bg-purple-50 border-purple-200 text-purple-700 hover:bg-purple-100 hover:border-purple-300'
                           }`}
                           title="Buscar produto por foto"
                        >
                           <Icons.Camera size={18} strokeWidth={2.5} />
                           <span className="hidden sm:inline">{aiSearchLoading ? 'Analisando...' : 'Foto'}</span>
                           <input 
                              type="file" 
                              accept="image/*" 
                              capture="environment" 
                              className="hidden" 
                              onChange={handleAiSearchAnalysis}
                              disabled={aiSearchLoading}
                           />
                        </label>
                     </div>
                  </div>

                  {/* SELEÇÃO DE RUA E FILTROS COMPLEMENTARES SE ESTIVER FILTRADO POR RUA */}
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                     <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                        <Icons.MapPin size={16} className="text-indigo-600 shrink-0" />
                        <select 
                           value={selStreet} 
                           onChange={e => {
                              const val = e.target.value;
                              setSelStreet(val);
                              if (val) {
                                 setFilter('street');
                              } else if (filter === 'street') {
                                 setFilter('all');
                              }
                           }}
                           className="w-full py-2.5 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-indigo-500"
                        >
                           <option value="">TODAS AS RUAS</option>
                           {streets.map(s => (
                              <option key={s.id} value={s.id}>RUA {s.nome}</option>
                           ))}
                        </select>
                     </div>

                     {selStreet && (
                        <>
                           <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                              <button 
                                 onClick={() => setSelLado('')}
                                 className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all ${!selLado ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                              >
                                 Ambos
                              </button>
                              <button 
                                 onClick={() => setSelLado('A')}
                                 className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all ${selLado === 'A' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                              >
                                 Lado A
                              </button>
                              <button 
                                 onClick={() => setSelLado('B')}
                                 className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all ${selLado === 'B' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                              >
                                 Lado B
                              </button>
                           </div>

                           <select 
                              value={selPos}
                              onChange={e => setSelPos(e.target.value)}
                              className="py-2.5 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-indigo-500"
                           >
                              <option value="">TODAS POSIÇÕES</option>
                              {Array.from(new Set(prods.filter(p => String(p.id_rua) === String(selStreet)).map(p => p.numero))).sort((a,b) => (Number(a)||0) - (Number(b)||0)).map(num => (
                                 <option key={num} value={num}>Posição P{num}</option>
                              ))}
                           </select>
                        </>
                     )}

                     {(search || selStreet || filter !== 'all' || selLado || selPos) && (
                        <button 
                           onClick={() => {
                              setSearch('');
                              setSelStreet('');
                              setSelLado('');
                              setSelPos('');
                              setFilter('all');
                           }}
                           className="px-3 py-2 text-rose-600 hover:bg-rose-50 rounded-xl text-[10px] font-black uppercase flex items-center gap-1 transition-all ml-auto"
                        >
                           <Icons.XCircle size={14} /> Limpar Filtros
                        </button>
                     )}
                  </div>
               </div>

               <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
                  <div>
                     <h2 className="text-2xl md:text-3xl font-black uppercase tracking-tighter italic">
                        {filter === 'all' && 'Todos os Produtos'}
                        {filter === 'street' && (selStreet ? `Rua ${streets.find(s => String(s.id) === String(selStreet))?.nome}` : 'Por Ruas')}
                        {filter === 'unallocated' && 'Não Alocados'}
                        {filter === 'zero' && 'Estoque Zerado'}
                        {filter === 'recent' && 'Últimos Alterados'}
                        {filter === 'compositions' && 'Kits / Composições'}
                        {filter === 'duplicates' && 'Sem Duplicatas'}
                        {filter === 'no-comp-no-dup' && 'Sem Kits & Duplicatas'}
                     </h2>
                     <p className="text-xs text-slate-400 font-bold uppercase tracking-wider">
                        {filtered.length} {filtered.length === 1 ? 'PRODUTO ENCONTRADO' : 'PRODUTOS ENCONTRADOS'}
                     </p>
                  </div>

                  <div className="flex flex-wrap gap-2 w-full lg:w-auto">
                     <button onClick={() => { setFilter('all'); setSelStreet(''); setSelPos(''); setSelLado(''); }} className={`flex-1 md:flex-none px-3 py-2 rounded-xl font-black uppercase text-[10px] border-2 transition-all ${filter === 'all' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'}`}>
                        TODOS ({prods.filter(p => !p.nome.startsWith('[EXCLUÍDO]')).length})
                     </button>
                     <button 
                        onClick={handleSyncStockBalancesOnly} 
                        disabled={syncingBling} 
                        className="flex-1 md:flex-none px-3.5 py-2 rounded-xl font-black uppercase text-[10px] border-2 border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 flex items-center justify-center gap-1.5 transition-all shadow-sm active:scale-95"
                        title="Atualizar apenas as quantidades em estoque do Bling (Depósito configurado)"
                     >
                        <Icons.RefreshCw size={13} className={syncingBling ? "animate-spin text-indigo-600" : "text-indigo-600"} />
                        {syncingBling ? 'ATUALIZANDO...' : '🔄 ATUALIZAR ESTOQUE'}
                     </button>
                     <button onClick={() => { setFilter(filter === 'compositions' ? 'all' : 'compositions'); setSelStreet(''); setSelPos(''); setSelLado(''); }} className={`flex-1 md:flex-none px-3 py-2 rounded-xl font-black uppercase text-[10px] border-2 flex items-center justify-center gap-1.5 transition-all ${filter === 'compositions' ? 'bg-purple-600 text-white border-purple-600' : 'bg-purple-50 text-purple-800 border-purple-200 hover:bg-purple-100'}`}>
                        <Icons.Layers size={13} /> KITS ({prods.filter(p => !p.nome.startsWith('[EXCLUÍDO]') && isCompositionProduct(p)).length})
                     </button>
                     <button onClick={handleSyncCompositionsFromBling} disabled={syncingBling} className="flex-1 md:flex-none px-3 py-2 rounded-xl font-black uppercase text-[10px] border-2 border-purple-300 bg-white text-purple-700 hover:bg-purple-50 flex items-center justify-center gap-1.5 transition-all shadow-sm">
                        <Icons.Download size={13} className={syncingBling ? "animate-bounce" : ""} /> {syncingBling ? 'SINCRONIZANDO...' : 'SINC. COMPOSIÇÕES'}
                     </button>
                     <button onClick={() => { setFilter(filter === 'duplicates' ? 'all' : 'duplicates'); setSelStreet(''); setSelPos(''); setSelLado(''); }} className={`flex-1 md:flex-none px-3 py-2 rounded-xl font-black uppercase text-[10px] border-2 transition-all ${filter === 'duplicates' ? 'bg-amber-500 text-white border-amber-500' : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'}`}>
                        SEM DUPLICATAS
                     </button>
                     <button onClick={() => { setFilter(filter === 'no-comp-no-dup' ? 'all' : 'no-comp-no-dup'); setSelStreet(''); setSelPos(''); setSelLado(''); }} className={`flex-1 md:flex-none px-3 py-2 rounded-xl font-black uppercase text-[10px] border-2 flex items-center justify-center gap-1.5 transition-all ${filter === 'no-comp-no-dup' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'}`}>
                        ⚡ SEM KITS & DUP.
                     </button>
                     {!isTransferMode ? (
                       <button 
                          onClick={() => setIsTransferMode(true)} 
                          className="flex-1 md:flex-none px-4 py-3 rounded-xl font-black uppercase text-[10px] border-2 bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700 transition-colors"
                       >
                          TRANSFERÊNCIA EM MASSA
                       </button>
                     ) : (
                       <>
                         <button 
                            onClick={() => {
                              let itemsToSelect: Product[] = [];
                              if (groupedByPos) {
                                itemsToSelect = Object.values(groupedByPos).flat();
                              } else {
                                itemsToSelect = filtered;
                              }
                              const ids = itemsToSelect.map(p => p.id);
                              const allSelected = ids.length > 0 && ids.every(id => selectedIds.includes(id));
                              if (allSelected) {
                                setSelectedIds(prev => prev.filter(id => !ids.includes(id)));
                              } else {
                                setSelectedIds(prev => Array.from(new Set([...prev, ...ids])));
                              }
                            }} 
                            className="flex-1 md:flex-none px-4 py-3 rounded-xl font-black uppercase text-[10px] border-2 bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700 transition-colors"
                         >
                            {(() => {
                              let items = groupedByPos ? Object.values(groupedByPos).flat() : filtered;
                              let ids = items.map(p => p.id);
                              return ids.length > 0 && ids.every(id => selectedIds.includes(id)) ? 'Desmarcar Tudo' : 'Selecionar Tudo';
                            })()}
                         </button>
                         <button 
                            onClick={() => {
                              setIsTransferMode(false);
                              setSelectedIds([]);
                            }} 
                            className="flex-1 md:flex-none px-4 py-3 rounded-xl font-black uppercase text-[10px] border-2 bg-rose-600 text-white border-rose-600 hover:bg-rose-700 transition-colors"
                         >
                            CANCELAR
                         </button>
                       </>
                     )}
                  </div>
               </div>
               
               <div className="space-y-8">
                  {filter === 'street' && selStreet && groupedByPos ? (
                    Object.keys(groupedByPos).sort((a, b) => {
                      const numA = parseInt(a.replace(/\D/g, '')) || 0;
                      const numB = parseInt(b.replace(/\D/g, '')) || 0;
                      return numA - numB;
                    }).map(pos => (
                      <div key={pos} className="space-y-4">
                        <div className="flex items-center gap-4">
                          <div className="h-1 flex-1 bg-indigo-100 rounded-full"></div>
                          <h3 className="text-4xl font-black text-indigo-900 uppercase tracking-tighter italic">{pos}</h3>
                          <div className="h-1 flex-1 bg-indigo-100 rounded-full"></div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
                          {groupedByPos[pos].map(p => {
                            const rua = streets.find(s => String(s.id) === String(p.id_rua));
                            return (
                              <div key={p.id} className={`card-neo p-4 md:p-6 flex flex-col gap-3 border-2 transition-all relative ${selectedIds.includes(p.id) ? 'border-indigo-500 bg-indigo-50/30' : 'border-slate-100 hover:border-indigo-200'}`}>
                                {isTransferMode && (
                                  <div className="absolute top-2 right-2 z-10">
                                    <input 
                                      type="checkbox" 
                                      checked={selectedIds.includes(p.id)} 
                                      onChange={() => {
                                        setSelectedIds(prev => prev.includes(p.id) ? prev.filter(id => id !== p.id) : [...prev, p.id]);
                                      }}
                                      className="w-5 h-5 rounded border-2 border-indigo-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                    />
                                  </div>
                                )}
                                <div className="img-container">
                                   {p.image_url ? (
                                      <img src={p.image_url} className="w-full h-full object-contain" referrerPolicy="no-referrer" />
                                   ) : (
                                      <div className="text-[10px] text-slate-400 font-black uppercase tracking-tighter">S/ Imagem</div>
                                   )}
                                </div>
                                
                                <div className="flex-1">
                                   <h4 className="font-black text-xs md:text-sm uppercase line-clamp-2 h-9 leading-tight mb-2">{p.nome}</h4>
                                   <div className="flex flex-wrap gap-1 items-center">
                                      <span className="text-[9px] font-black text-indigo-700 bg-indigo-50 px-2 py-1 rounded border border-indigo-200">{formatSKU(p.sku_principal)}</span>
                                      {isCompositionProduct(p) && (
                                        <span className="text-[9px] font-black text-purple-700 bg-purple-100 px-2 py-0.5 rounded border border-purple-300 flex items-center gap-1" title="Anúncio com Composição (Kit) no Bling">
                                          <Icons.Layers size={10} className="text-purple-600" /> COMPOSIÇÃO (KIT)
                                        </span>
                                      )}
                                      {skuConflictMap.has((p.sku_principal || '').trim().toLowerCase()) && (
                                        <span className="text-[9px] font-black text-rose-700 bg-rose-100 px-2 py-0.5 rounded border border-rose-300 flex items-center gap-1" title="Atenção: Este SKU está sendo usado por outro produto com nome diferente!">
                                          <Icons.AlertTriangle size={10} className="text-rose-600" /> SKU DUPLICADO
                                        </span>
                                      )}
                                      {(p.extras || "").split(',').filter(s => s.trim()).map((v, idx) => (
                                        <span key={idx} className="text-[9px] font-bold text-slate-500 bg-slate-100 px-2 py-1 rounded border border-slate-200">
                                          {v.trim()}
                                        </span>
                                      ))}
                                   </div>
                                </div>
<div className="pt-3 border-t border-slate-100">
                                    <div className="mb-2 grid grid-cols-3 gap-2 items-stretch">
                                       <div className="text-left flex flex-col justify-between">
                                          <p className="text-indigo-600 text-[9px] font-black uppercase mb-1 truncate">NÍVEL</p>
                                          <div className="loc-highlight !text-xl md:!text-2xl flex-1 flex items-center justify-center bg-slate-50 rounded-xl border border-slate-200 py-1">
                                             N{p.nivel}
                                          </div>
                                       </div>
                                       <div className="text-left flex flex-col justify-between" title="Estoque Atual no ERP (Bling)">
                                          <p className="text-blue-600 text-[9px] font-black uppercase mb-1 truncate">EST. ERP</p>
                                          <div className="loc-highlight !bg-blue-50 !text-blue-700 !border-blue-200 !text-xl md:!text-2xl px-2 py-1 text-center rounded-xl border flex-1 flex flex-col items-center justify-center shadow-sm">
                                             {p.estoque_bling ?? 0}
                                          </div>
                                       </div>
                                       <div className="text-left flex flex-col justify-between">
                                          <p className="text-emerald-600 text-[9px] font-black uppercase mb-1 truncate">ÚLT. CONT.</p>
                                          <div className="loc-highlight !bg-emerald-50 !text-emerald-700 !border-emerald-200 !text-xl md:!text-2xl px-2 py-1 text-center rounded-xl border flex-1 flex flex-col items-center justify-center shadow-sm">
                                             {p.ultima_contagem ?? 0}
                                          </div>
                                       </div>
                                    </div>

                                   {/* BANNER DATA DA ÚLTIMA CONTAGEM (GRANDONA E VISÍVEL) */}
                                   <div className="bg-slate-900 text-white rounded-xl p-3 my-3 flex items-center justify-between shadow-md border border-slate-800">
                                     <div className="flex items-center gap-2.5">
                                       <div className="p-2 bg-emerald-500/20 text-emerald-400 rounded-lg shrink-0">
                                         <Icons.Calendar size={20} strokeWidth={2.5} />
                                       </div>
                                       <div className="flex flex-col">
                                         <span className="text-[9px] font-black uppercase tracking-wider text-slate-400">DATA DA ÚLTIMA CONTAGEM</span>
                                         <span className="text-sm font-black text-white font-mono tracking-tight">{formatCountDate(p).formatted}</span>
                                       </div>
                                     </div>
                                     <span className={`text-[10px] font-black px-2.5 py-1 rounded-lg border shrink-0 ${formatCountDate(p).textClass}`}>
                                       {formatCountDate(p).relative}
                                     </span>
                                   </div>
                                   
                                   {isCompositionProduct(p) && (
                                     <button
                                       type="button"
                                       onClick={() => openCompositionCheck(p)}
                                       className="w-full mb-2 py-2 px-3 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-300 font-black text-[10px] uppercase rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-sm"
                                       title="Clique para expandir e ver os SKUs que compõem este kit"
                                     >
                                       <Icons.Layers size={13} className="text-purple-600 shrink-0" />
                                       <span>EXPANDIR ITENS DO KIT</span>
                                     </button>
                                   )}
                                   <div className="flex flex-wrap gap-2">
                                      {p.nome.startsWith('[EXCLUÍDO]') ? (
                                        <button onClick={() => handleRestoreProduct(p.id)} className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase rounded-xl flex items-center justify-center gap-2 shadow-md transition-all">
                                          <Icons.RotateCcw size={16} strokeWidth={2.5} /> RESTAURAR PRODUTO
                                        </button>
                                      ) : (
                                        <>
                                          <button onClick={() => { setEditItem(p); setClonedProduct(null); setShowProdModal(true); }} className="btn-action btn-edit flex-[2]">
                                            <Icons.Pencil size={14} strokeWidth={2.5} /> EDITAR
                                          </button>
                                          <button onClick={() => { setEditItem(null); setClonedProduct(p); setShowProdModal(true); }} className="btn-action btn-history flex-[2] bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border-indigo-200">
                                            <Icons.Copy size={14} strokeWidth={2.5} /> CLONAR P/ NOVA POSIÇÃO
                                          </button>
                                          <button onClick={() => setShowHistoryModal(p.id)} className="btn-action btn-history flex-1 bg-slate-100 text-slate-600 hover:bg-slate-200 border-slate-200">
                                            <Icons.History size={14} strokeWidth={2.5} /> HISTÓRICO
                                          </button>
                                        </>
                                      )}
                                   </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
                      {filtered.slice(0, displayLimit).map(p => {
                        const rua = streets.find(s => String(s.id) === String(p.id_rua));
                        return (
                          <div key={p.id} className={`card-neo p-4 md:p-6 flex flex-col gap-3 border-2 transition-all relative ${selectedIds.includes(p.id) ? 'border-indigo-500 bg-indigo-50/30' : 'border-slate-100 hover:border-indigo-200'}`}>
                            {isTransferMode && (
                              <div className="absolute top-2 right-2 z-10">
                                <input 
                                  type="checkbox" 
                                  checked={selectedIds.includes(p.id)} 
                                  onChange={() => {
                                    setSelectedIds(prev => prev.includes(p.id) ? prev.filter(id => id !== p.id) : [...prev, p.id]);
                                  }}
                                  className="w-5 h-5 rounded border-2 border-indigo-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                />
                              </div>
                            )}
                            <div className="img-container">
                               {p.image_url ? (
                                  <img src={p.image_url} className="w-full h-full object-contain" referrerPolicy="no-referrer" />
                               ) : (
                                  <div className="text-[10px] text-slate-400 font-black uppercase tracking-tighter">S/ Imagem</div>
                               )}
                            </div>
                            
                            <div className="flex-1">
                               <h4 className="font-black text-xs md:text-sm uppercase line-clamp-2 h-9 leading-tight mb-2">{p.nome}</h4>
                               <div className="flex flex-wrap gap-1 items-center">
                                  <span className="text-[9px] font-black text-indigo-700 bg-indigo-50 px-2 py-1 rounded border border-indigo-200">{formatSKU(p.sku_principal)}</span>
                                  {isCompositionProduct(p) && (
                                    <span className="text-[9px] font-black text-purple-700 bg-purple-100 px-2 py-0.5 rounded border border-purple-300 flex items-center gap-1" title="Anúncio com Composição (Kit) no Bling">
                                      <Icons.Layers size={10} className="text-purple-600" /> COMPOSIÇÃO (KIT)
                                    </span>
                                  )}
                                  {skuConflictMap.has((p.sku_principal || '').trim().toLowerCase()) && (
                                    <span className="text-[9px] font-black text-rose-700 bg-rose-100 px-2 py-0.5 rounded border border-rose-300 flex items-center gap-1" title="Atenção: Este SKU está sendo usado por outro produto com nome diferente!">
                                      <Icons.AlertTriangle size={10} className="text-rose-600" /> SKU DUPLICADO
                                    </span>
                                  )}
                                  {(p.extras || "").split(',').filter(s => s.trim()).map((v, idx) => (
                                    <span key={idx} className="text-[9px] font-bold text-slate-500 bg-slate-100 px-2 py-1 rounded border border-slate-200">
                                      {v.trim()}
                                    </span>
                                  ))}
                               </div>
                            </div>

                            <div className="pt-3 border-t border-slate-100">
                               <div className="mb-2">
                                  {rua ? (
                                     <div className="text-left w-full">
                                        <p className="text-indigo-600 text-xs font-black uppercase mb-1.5 flex items-center gap-1">
                                           <Icons.MapPin size={12} strokeWidth={2.5} />
                                           RUA {rua.nome} {p.lado ? `(LADO ${p.lado})` : ''}
                                        </p>
                                        <div className="grid grid-cols-3 gap-2 items-stretch">
                                           <div className="loc-highlight text-xl md:text-2xl py-2 px-1 text-center bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-center shadow-sm">
                                              P{p.numero}<span className="text-slate-300 mx-0.5">/</span>N{p.nivel}
                                           </div>
                                           <div className="loc-highlight !bg-blue-50 !text-blue-700 !border-blue-200 text-xl md:text-2xl py-1.5 px-1 text-center border rounded-xl flex flex-col justify-center shadow-sm" title="Estoque Atual no ERP (Bling)">
                                              <span className="text-[8px] font-black uppercase block opacity-70 tracking-wider">EST. ERP</span>
                                              <span>{p.estoque_bling ?? 0}</span>
                                           </div>
                                           <div className="loc-highlight !bg-emerald-50 !text-emerald-700 !border-emerald-200 text-xl md:text-2xl py-1.5 px-1 text-center border rounded-xl flex flex-col justify-center shadow-sm" title="Última contagem registrada no app">
                                              <span className="text-[8px] font-black uppercase block opacity-70 tracking-wider">ÚLT. CONT.</span>
                                              <span>{p.ultima_contagem ?? 0}</span>
                                           </div>
                                        </div>
                                     </div>
                                  ) : (
                                     <div className="text-left w-full space-y-1.5">
                                        <span className="inline-block text-amber-700 font-black uppercase text-[10px] bg-amber-50 px-2.5 py-0.5 rounded-lg border border-amber-200">
                                           ⚠️ NÃO ALOCADO
                                        </span>
                                        <div className="grid grid-cols-2 gap-2 items-stretch">
                                           <div className="loc-highlight !bg-blue-50 !text-blue-700 !border-blue-200 text-xl md:text-2xl py-1.5 px-2 text-center border rounded-xl flex flex-col justify-center shadow-sm" title="Estoque Atual no ERP (Bling)">
                                              <span className="text-[8px] font-black uppercase block opacity-70 tracking-wider">EST. ERP</span>
                                              <span>{p.estoque_bling ?? 0}</span>
                                           </div>
                                           <div className="loc-highlight !bg-emerald-50 !text-emerald-700 !border-emerald-200 text-xl md:text-2xl py-1.5 px-2 text-center border rounded-xl flex flex-col justify-center shadow-sm" title="Última contagem registrada no app">
                                              <span className="text-[8px] font-black uppercase block opacity-70 tracking-wider">ÚLT. CONT.</span>
                                              <span>{p.ultima_contagem ?? 0}</span>
                                           </div>
                                        </div>
                                     </div>
                                  )}
                               </div>

                               {/* BANNER DATA DA ÚLTIMA CONTAGEM (GRANDONA E VISÍVEL) */}
                               <div className="bg-slate-900 text-white rounded-xl p-3 my-3 flex items-center justify-between shadow-md border border-slate-800">
                                 <div className="flex items-center gap-2.5">
                                   <div className="p-2 bg-emerald-500/20 text-emerald-400 rounded-lg shrink-0">
                                     <Icons.Calendar size={20} strokeWidth={2.5} />
                                   </div>
                                   <div className="flex flex-col">
                                     <span className="text-[9px] font-black uppercase tracking-wider text-slate-400">DATA DA ÚLTIMA CONTAGEM</span>
                                     <span className="text-sm font-black text-white font-mono tracking-tight">{formatCountDate(p).formatted}</span>
                                   </div>
                                 </div>
                                 <span className={`text-[10px] font-black px-2.5 py-1 rounded-lg border shrink-0 ${formatCountDate(p).textClass}`}>
                                   {formatCountDate(p).relative}
                                 </span>
                               </div>
                               
                                   {isCompositionProduct(p) && (
                                     <button
                                       type="button"
                                       onClick={() => openCompositionCheck(p)}
                                       className="w-full mb-2 py-2 px-3 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-300 font-black text-[10px] uppercase rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-sm"
                                       title="Clique para expandir e ver os SKUs que compõem este kit"
                                     >
                                       <Icons.Layers size={13} className="text-purple-600 shrink-0" />
                                       <span>EXPANDIR ITENS DO KIT</span>
                                     </button>
                                   )}
                               <div className="flex flex-wrap gap-2">
                                  {p.nome.startsWith('[EXCLUÍDO]') ? (
                                    <button onClick={() => handleRestoreProduct(p.id)} className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase rounded-xl flex items-center justify-center gap-2 shadow-md transition-all">
                                      <Icons.RotateCcw size={16} strokeWidth={2.5} /> RESTAURAR PRODUTO
                                    </button>
                                  ) : (
                                    <>
                                      <button onClick={() => { setEditItem(p); setClonedProduct(null); setShowProdModal(true); }} className="btn-action btn-edit flex-[2]">
                                        <Icons.Pencil size={14} strokeWidth={2.5} /> EDITAR
                                      </button>
                                      <button onClick={() => { setEditItem(null); setClonedProduct(p); setShowProdModal(true); }} className="btn-action btn-history flex-[2] bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border-indigo-200">
                                        <Icons.Copy size={14} strokeWidth={2.5} /> CLONAR P/ NOVA POSIÇÃO
                                      </button>
                                      <button onClick={() => setShowHistoryModal(p.id)} className="btn-action btn-history flex-1 bg-slate-100 text-slate-600 hover:bg-slate-200 border-slate-200">
                                        <Icons.History size={14} strokeWidth={2.5} /> HISTÓRICO
                                      </button>
                                    </>
                                  )}
                               </div>
                            </div>
                          </div>
                        );
                      })}
                      {filtered.length === 0 && <div className="col-span-full py-10 text-center text-slate-400 font-bold uppercase text-xs">Nenhum produto encontrado</div>}
                      {filtered.length > displayLimit && (
                        <div className="col-span-full py-6 flex flex-col items-center gap-2">
                          <button 
                            type="button" 
                            onClick={() => setDisplayLimit(prev => prev + 48)} 
                            className="px-8 py-4 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-black text-xs uppercase rounded-2xl shadow-xl shadow-indigo-600/20 transition-all flex items-center gap-2"
                          >
                            <Icons.ChevronDown size={18} strokeWidth={2.5} />
                            CARREGAR MAIS PRODUTOS (Exibindo {Math.min(displayLimit, filtered.length)} de {filtered.length})
                          </button>
                          <span className="text-[10px] text-slate-400 font-bold uppercase">Ou digite na busca para filtrar exatamente o item desejado</span>
                        </div>
                      )}
                    </div>
                  )}
               </div>
            </div>
          )}

          {/* Barra de Ações em Massa */}
          {selectedIds.length > 0 && !showBulkModal && (
            <div className="fixed bottom-20 md:bottom-8 left-1/2 -translate-x-1/2 z-[100] w-[90%] max-w-2xl">
              <div className="bg-slate-900 text-white p-4 rounded-2xl shadow-2xl flex items-center justify-between gap-4 border border-white/10">
                <div className="flex items-center gap-3">
                  <div className="bg-indigo-500 text-white w-8 h-8 rounded-full flex items-center justify-center font-black text-xs">
                    {selectedIds.length}
                  </div>
                  <span className="text-[10px] font-black uppercase tracking-widest hidden sm:inline">Selecionados</span>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setShowBulkModal(true)} className="bg-white text-slate-900 px-4 py-2 rounded-xl font-black text-[10px] uppercase flex items-center gap-2 hover:bg-indigo-50 transition-colors">
                    <Icons.Move size={14} strokeWidth={2.5} /> TRANSFERIR
                  </button>
                  <button onClick={() => { setSelectedIds([]); setIsTransferMode(false); }} className="bg-slate-800 text-slate-400 px-4 py-2 rounded-xl font-black text-[10px] uppercase hover:text-white transition-colors">
                    CANCELAR
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Modal de Ação em Massa */}
          {showBulkModal && (
            <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                  <h3 className="text-xl font-black uppercase italic tracking-tighter text-slate-900">Transferência em Massa</h3>
                  <button onClick={() => setShowBulkModal(false)} className="text-slate-400 hover:text-slate-600">
                    <Icons.X size={24} strokeWidth={2.5} />
                  </button>
                </div>
                <div className="p-6 space-y-6">
                  <p className="text-xs font-bold text-slate-500 uppercase">Defina o novo endereço para os {selectedIds.length} itens selecionados:</p>
                  
                  <div className="space-y-4">
                    <div>
                      <label className="text-[10px] font-black text-indigo-600 uppercase mb-1 block">Rua de Destino</label>
                      <select 
                        value={bulkDest.id_rua} 
                        onChange={e => setBulkDest({...bulkDest, id_rua: e.target.value})}
                        className="w-full p-4 rounded-2xl border-2 border-slate-100 font-bold focus:border-indigo-500 outline-none transition-all"
                      >
                        <option value="">REMOVER ENDEREÇO (PENDENTE)</option>
                        {streets.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
                      </select>
                    </div>

                    {bulkDest.id_rua && (
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <label className="text-[10px] font-black text-indigo-600 uppercase mb-1 block">Posição</label>
                          <input 
                            type="number" 
                            min="1"
                            placeholder="P"
                            value={bulkDest.numero}
                            onChange={e => setBulkDest({...bulkDest, numero: e.target.value})}
                            className="w-full p-4 rounded-2xl border-2 border-slate-100 font-bold focus:border-indigo-500 outline-none transition-all"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-black text-indigo-600 uppercase mb-1 block">Lado</label>
                          <select 
                            value={bulkDest.lado}
                            onChange={e => setBulkDest({...bulkDest, lado: e.target.value})}
                            className="w-full p-4 rounded-2xl border-2 border-slate-100 font-bold focus:border-indigo-500 outline-none transition-all"
                          >
                            <option value="A">LADO A</option>
                            <option value="B">LADO B</option>
                            <option value="">SEM LADO</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-black text-indigo-600 uppercase mb-1 block">Nível</label>
                          <input 
                            type="number" 
                            min="0"
                            placeholder="N"
                            value={bulkDest.nivel}
                            onChange={e => setBulkDest({...bulkDest, nivel: e.target.value})}
                            className="w-full p-4 rounded-2xl border-2 border-slate-100 font-bold focus:border-indigo-500 outline-none transition-all"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="pt-4 flex flex-col sm:flex-row gap-3">
                    <button 
                      onClick={() => setShowBulkModal(false)}
                      className="flex-1 bg-white text-slate-600 p-4 rounded-2xl font-black uppercase tracking-widest border-2 border-slate-100 hover:bg-slate-50 transition-all"
                    >
                      Cancelar
                    </button>
                    <button 
                      onClick={() => {
                        const updatedProds: Product[] = [];
                        const newProds = prods.map(p => {
                          if (selectedIds.includes(p.id)) {
                            const updated = {
                              ...p,
                              id_rua: bulkDest.id_rua || null,
                              numero: bulkDest.id_rua ? Math.max(1, Number(bulkDest.numero)) : 0,
                              nivel: bulkDest.id_rua ? Math.max(0, Number(bulkDest.nivel)) : 0,
                              lado: bulkDest.id_rua ? bulkDest.lado : ''
                            };
                            
                            const ruaOrigem = streets.find(s => s.id === p.id_rua)?.nome || 'N/A';
                            const ruaDestino = streets.find(s => s.id === updated.id_rua)?.nome || 'N/A';
                            
                            recordMovement({
                              id_produto: p.id,
                              tipo: 'TRANSFERENCIA',
                              local_origem: `RUA ${ruaOrigem} - P${p.numero} / N${p.nivel}${p.lado ? ` (${p.lado})` : ''}`,
                              local_destino: `RUA ${ruaDestino} - P${updated.numero} / N${updated.nivel}${updated.lado ? ` (${updated.lado})` : ''}`,
                              detalhes: `Transferência em massa (${selectedIds.length} itens)`
                            });
                            
                            updatedProds.push(updated);
                            return updated;
                          }
                          return p;
                        });
                        setProds(newProds);
                        
                        const updates = selectedIds.map(id => ({
                          type: 'UPDATE_PRODUCT',
                          id: id,
                          payload: newProds.find(p => p.id === id),
                          timestamp: Date.now()
                        }));
                        setQueue(prev => [...prev, ...updates]);
                        
                        setSelectedIds([]);
                        setIsTransferMode(false);
                        setShowBulkModal(false);
                        setBulkDest({ id_rua: '', numero: '', nivel: '', lado: '' });
                        showToast(`${selectedIds.length} itens atualizados com sucesso!`);
                      }}
                      className="flex-1 bg-indigo-600 text-white p-4 rounded-2xl font-black uppercase tracking-widest hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200"
                    >
                      Confirmar Alteração
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {showPickingModal && (
            <PickingModal 
              items={pickingOrderItems} 
              streets={streets} 
              onClose={() => setShowPickingModal(false)} 
              onUpdateProduct={(p) => {
                  setProds(prev => prev.map(prod => prod.id === p.id ? p : prod));
                  setQueue(prev => [...prev, { type: 'UPDATE_PRODUCT', id: p.id, payload: p, timestamp: Date.now() }]);
                  showToast("Produto alocado com sucesso!");
              }}
            />
          )}
          {showProdModal && (
            <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-xl rounded-[2rem] shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col max-h-[90vh]">
                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                  <h3 className="text-xl font-black uppercase italic tracking-tighter text-slate-900">{editItem ? 'Editar Produto' : clonedProduct ? 'Nova Posição' : 'Novo Cadastro'}</h3>
                  <button onClick={() => { setShowProdModal(false); setEditItem(null); setClonedProduct(null); setRawText(""); }} className="text-slate-400 hover:text-slate-600">
                    <Icons.X size={24} strokeWidth={2.5} />
                  </button>
                </div>
                <div className="p-6 overflow-y-auto custom-scrollbar">
                  {/* AI Section */}
                  {!editItem && (
                    <div className="mb-6 space-y-4">
                      <div className="p-4 bg-indigo-50 rounded-2xl border-2 border-indigo-100 border-dashed">
                        <div className="flex items-center justify-between mb-3">
                          <p className="text-[10px] font-black text-indigo-600 uppercase flex items-center gap-2">
                            <Icons.Sparkles size={14} strokeWidth={2.5} /> Leitura de Código & IA (Google Gemini)
                          </p>
                        </div>
                        <div className="flex gap-3 w-full">
                          <label className="flex-1 flex flex-col items-center justify-center h-28 border-2 border-indigo-200 border-dashed rounded-xl cursor-pointer bg-white hover:bg-indigo-50 transition-all">
                            {aiLoading ? (
                              <Icons.RefreshCw className="w-6 h-6 mb-2 text-indigo-500 animate-spin" strokeWidth={2.5} />
                            ) : (
                              <Icons.Camera className="w-6 h-6 mb-2 text-indigo-500" strokeWidth={2.5} />
                            )}
                            <p className="text-[10px] font-bold text-slate-500 uppercase text-center px-2">
                              {aiLoading ? "Analisando..." : "Tirar Foto"}
                            </p>
                            <input type="file" className="hidden" accept="image/*" capture="environment" onChange={handleAiAnalysis} disabled={aiLoading} />
                          </label>
                          <label className="flex-1 flex flex-col items-center justify-center h-28 border-2 border-indigo-200 border-dashed rounded-xl cursor-pointer bg-white hover:bg-indigo-50 transition-all">
                            {aiLoading ? (
                              <Icons.RefreshCw className="w-6 h-6 mb-2 text-indigo-500 animate-spin" strokeWidth={2.5} />
                            ) : (
                              <Icons.Image className="w-6 h-6 mb-2 text-indigo-500" strokeWidth={2.5} />
                            )}
                            <p className="text-[10px] font-bold text-slate-500 uppercase text-center px-2">
                              {aiLoading ? "Analisando..." : "Galeria"}
                            </p>
                            <input type="file" className="hidden" accept="image/*" onChange={handleAiAnalysis} disabled={aiLoading} />
                          </label>
                        </div>
                      </div>

                      {rawText && (
                        <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200">
                          <p className="text-[10px] font-black text-slate-400 uppercase mb-2">Texto Extraído (OCR):</p>
                          <p className="text-[10px] font-medium text-slate-600 leading-relaxed max-h-24 overflow-y-auto custom-scrollbar">
                            {rawText}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  <form onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    const oldItem = editItem;
                    
                    const newSku = String(fd.get('s') || '').trim();
                    const newName = String(fd.get('n') || '').trim();

                    const isCompItem = oldItem && ((isCompositionProduct(oldItem)));
                    if (isCompItem) {
                      if (oldItem.sku_principal && newSku.toLowerCase() !== oldItem.sku_principal.toLowerCase()) {
                        showToast("🔒 BLOQUEADO: Não é permitido alterar o SKU de um produto Composto (Kit).");
                        return;
                      }
                      if (oldItem.nome && newName.toLowerCase() !== oldItem.nome.toLowerCase()) {
                        showToast("🔒 BLOQUEADO: Não é permitido alterar a Descrição de um produto Composto (Kit).");
                        return;
                      }
                    }

                    const rawCodForn = fd.get('cod_forn');
                    const newCodForn = rawCodForn !== null ? String(rawCodForn).trim() : (editItem?.codigo_fornecedor || '');
                    const newVinc = String(fd.get('vinc') || '').trim();
                    const newImg = String(fd.get('img') || '').trim();

                    const rawRua = fd.get('r');
                    const targetRua = rawRua && String(rawRua).trim() !== '' ? String(rawRua).trim() : null;
                    const targetNum = targetRua ? Math.max(1, Number(fd.get('num') || 1)) : 0;
                    const targetNiv = targetRua ? Math.max(0, Number(fd.get('niv') || 0)) : 0;
                    const targetLado = targetRua ? String(fd.get('lado') || 'A') : '';
                    
                    // Check if the EXACT SAME product is already in the EXACT SAME position
                    const exactDuplicate = prods.find(prod => 
                      prod.sku_principal.trim().toLowerCase() === newSku.toLowerCase() && 
                      prod.id_rua === targetRua &&
                      prod.numero === targetNum &&
                      prod.nivel === targetNiv &&
                      prod.lado === targetLado &&
                      prod.id !== oldItem?.id &&
                      !prod.nome.startsWith('[EXCLUÍDO]')
                    );
                    
                    if (exactDuplicate) {
                      showToast("Erro: Este produto já está cadastrado nesta exata posição!");
                      return;
                    }

                    // Check if another product with a DIFFERENT name already uses this SKU
                    const conflictingOtherProd = prods.find(prod => 
                      !prod.nome.startsWith('[EXCLUÍDO]') &&
                      prod.id !== oldItem?.id &&
                      prod.sku_principal.trim().toLowerCase() === newSku.toLowerCase() &&
                      prod.nome.trim().toLowerCase() !== newName.toLowerCase()
                    );

                    if (conflictingOtherProd) {
                      const otherRua = streets.find(s => s.id === conflictingOtherProd.id_rua)?.nome || 'Sem Posição';
                      const confirmSave = window.confirm(
                        `⚠️ ALERTA DE CONFLITO DE SKU!\n\n` +
                        `O SKU "${newSku}" já é utilizado por um produto com NOME DIFERENTE:\n` +
                        `• "${conflictingOtherProd.nome}" (${otherRua}, P${conflictingOtherProd.numero})\n\n` +
                        `Deseja realmente aplicar o SKU "${newSku}" e unificar o nome de todos os produtos com este SKU para "${newName}"?`
                      );
                      if (!confirmSave) return;
                    }

                    const idToSave = editItem ? editItem.id : (clonedProduct ? `p_${Date.now()}_clone` : `p_${Date.now()}`);
                    const newUc = Math.max(0, Number(fd.get('uc') || 0));
                    const rawDateUc = fd.get('data_uc') ? String(fd.get('data_uc')) : '';
                    let parsedCountDate: number | undefined = undefined;
                    if (rawDateUc) {
                      const t = new Date(rawDateUc).getTime();
                      if (!isNaN(t) && t > 0) parsedCountDate = t;
                    }
                    if (!parsedCountDate) {
                      const existingItem = editItem || clonedProduct;
                      if (existingItem?.data_ultima_contagem) {
                        const t = typeof existingItem.data_ultima_contagem === 'number' ? existingItem.data_ultima_contagem : new Date(existingItem.data_ultima_contagem).getTime();
                        if (!isNaN(t) && t > 0) parsedCountDate = t;
                      } else if (newUc > 0) {
                        parsedCountDate = Date.now();
                      }
                    }
                    
                    const p: Product = {
                      id: idToSave,
                      nome: newName, 
                      sku_principal: newSku,
                      codigo_fornecedor: newCodForn,
                      extras: newVinc,
                      id_rua: targetRua, 
                      numero: targetNum,
                      nivel: targetNiv, 
                      lado: targetLado,
                      image_url: newImg,
                      ultima_contagem: newUc,
                      data_ultima_contagem: parsedCountDate,
                      id_bling: editItem?.id_bling || clonedProduct?.id_bling,
                      estoque_bling: editItem?.estoque_bling || clonedProduct?.estoque_bling
                    };

                    const oldSku = oldItem?.sku_principal;

                    setProds(prev => {
                      return prev.map(item => {
                        if (item.id === p.id) {
                          return p;
                        }
                        if (!item.nome.startsWith('[EXCLUÍDO]') && ((oldSku && item.sku_principal === oldSku) || item.sku_principal === newSku)) {
                          return {
                            ...item,
                            nome: newName,
                            sku_principal: newSku,
                            codigo_fornecedor: newCodForn,
                            extras: newVinc,
                            image_url: newImg,
                            ultima_contagem: newUc,
                            data_ultima_contagem: parsedCountDate,
                            id_bling: p.id_bling,
                            estoque_bling: p.estoque_bling
                          };
                        }
                        return item;
                      });
                    });

                    const sisterInstancesToUpdate = prods.filter(item => 
                      item.id !== p.id && 
                      !item.nome.startsWith('[EXCLUÍDO]') && 
                      ((oldSku && item.sku_principal === oldSku) || item.sku_principal === newSku)
                    ).map(item => ({
                      ...item,
                      nome: newName,
                      sku_principal: newSku,
                      codigo_fornecedor: newCodForn,
                      extras: newVinc,
                      image_url: newImg,
                      id_bling: p.id_bling,
                      estoque_bling: p.estoque_bling
                    }));

                    const newQueueItems = [{ type: 'UPDATE_PRODUCT', id: p.id, payload: p, timestamp: Date.now() }];
                    for (const inst of sisterInstancesToUpdate) {
                      newQueueItems.push({ type: 'UPDATE_PRODUCT', id: inst.id, payload: inst, timestamp: Date.now() });
                    }
                    setQueue(prev => [...prev, ...newQueueItems]);

                    if (oldItem) {
                      const ruaOrigem = streets.find(s => s.id === oldItem.id_rua)?.nome || 'N/A';
                      const ruaDestino = streets.find(s => s.id === p.id_rua)?.nome || 'N/A';
                      
                      if (oldItem.id_rua !== p.id_rua || oldItem.numero !== p.numero || oldItem.nivel !== p.nivel || oldItem.lado !== p.lado) {
                         recordMovement({
                           id_produto: p.id,
                           nome_produto: p.nome,
                           sku_produto: p.sku_principal,
                           tipo: 'TRANSFERENCIA',
                           local_origem: `RUA ${ruaOrigem} - P${oldItem.numero} / N${oldItem.nivel}${oldItem.lado ? ` (${oldItem.lado})` : ''}`,
                           local_destino: `RUA ${ruaDestino} - P${p.numero} / N${p.nivel}${p.lado ? ` (${p.lado})` : ''}`,
                           detalhes: `Transferência manual via edição`
                         });
                      }
                      if (oldItem.ultima_contagem !== p.ultima_contagem) {
                        recordMovement({
                          id_produto: p.id,
                          nome_produto: p.nome,
                          sku_produto: p.sku_principal,
                          tipo: 'CONTAGEM',
                          quantidade: p.ultima_contagem,
                          quantidade_anterior: oldItem.ultima_contagem || 0,
                          detalhes: `Ajuste de estoque: ${oldItem.ultima_contagem || 0} → ${p.ultima_contagem || 0}`
                        });
                      }
                      const changes = [];
                      if (oldItem.nome !== p.nome) changes.push(`Nome: "${oldItem.nome}" → "${p.nome}"`);
                      if (oldItem.sku_principal !== p.sku_principal) changes.push(`SKU: ${oldItem.sku_principal} → ${p.sku_principal}`);
                      if (oldItem.extras !== p.extras) changes.push(`Vínculos alterados`);
                      if (oldItem.image_url !== p.image_url) changes.push(`Imagem alterada`);
                      
                      if (changes.length > 0) {
                        recordMovement({
                          id_produto: p.id,
                          nome_produto: p.nome,
                          sku_produto: p.sku_principal,
                          tipo: 'EDIÇÃO',
                          detalhes: `Campos alterados: ${changes.join(' | ')}`
                        });
                      }
                    } else {
                      const ruaDestino = streets.find(s => s.id === p.id_rua)?.nome || 'N/A';
                      recordMovement({
                        id_produto: p.id,
                        nome_produto: p.nome,
                        sku_produto: p.sku_principal,
                        tipo: 'ENTRADA',
                        local_destino: `RUA ${ruaDestino} - P${p.numero} / N${p.nivel}${p.lado ? ` (${p.lado})` : ''}`,
                        detalhes: `Cadastro inicial do produto`
                      });
                    }

                    // Sincronizar alterações de SKU, Nome e Código de Fornecedor com o Bling (Apenas para produtos simples)
                    const isCompSave = isCompositionProduct(p);
                    if (isCompSave) {
                      showToast(editItem ? '✅ Posição e dados locais salvos! (Bling: Cadastro do Kit mantido intacto)' : '✅ Cadastrado localmente!');
                    } else if (p.id_bling && parseFloat(String(p.id_bling)) > 0) {
                      const blingId = Number(p.id_bling);
                      import('./services/bling').then(({ updateBlingProduct }) => {
                        updateBlingProduct(blingId, {
                          codigo: p.sku_principal,
                          nome: p.nome,
                          codigo_fornecedor: p.codigo_fornecedor || p.extras || ''
                        }).then(() => {
                          showToast("✅ Produto e SKU sincronizados no Bling!");
                        }).catch(err => {
                          console.error("Erro ao atualizar produto no Bling:", err);
                          showToast(`⚠️ Salvo localmente. Bling: ${err.message || 'Erro de sincronização'}`);
                        });
                      }).catch(err => console.error(err));
                    } else {
                      showToast(editItem ? '✅ Produto atualizado com sucesso!' : '✅ Produto cadastrado com sucesso!');
                    }

                    setEditItem(null); setShowProdModal(false); setClonedProduct(null); setRawText("");
                  }} className="space-y-4">
                     {/* Logic to determine if this is a clone or has SKU conflicts */}
                     {(() => {
                        const currentSkuVal = (editItem?.sku_principal || clonedProduct?.sku_principal || '').trim().toLowerCase();
                        const currentNameVal = (editItem?.nome || clonedProduct?.nome || '').trim().toLowerCase();

                        const allSameSkuProds = prods.filter(p => !p.nome.startsWith('[EXCLUÍDO]') && currentSkuVal !== '' && p.sku_principal.trim().toLowerCase() === currentSkuVal);

                        const sameNameInstances = allSameSkuProds.filter(p => p.nome.trim().toLowerCase() === currentNameVal);
                        const diffNameInstances = allSameSkuProds.filter(p => p.nome.trim().toLowerCase() !== currentNameVal && p.id !== (editItem?.id || clonedProduct?.id));

                        const sortedInstances = [...sameNameInstances].sort((a,b) => a.id.localeCompare(b.id));
                        const isClone = (editItem && editItem.id !== sortedInstances[0]?.id) || !!clonedProduct;
                        const isCompItem = !!(editItem && ((isCompositionProduct(editItem))));
                        const itemForDate = editItem || (clonedProduct ? (clonedProduct as Product) : null);
                        const countTs = itemForDate ? getProductCountTimestamp(itemForDate, movements) : null;
                        const defaultDateStr = countTs 
                          ? new Date(countTs - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) 
                          : '';
                        
                        return (
                          <>
                             {isCompItem && (
                               <div className="p-4 mb-4 bg-purple-50 border-2 border-purple-300 rounded-2xl space-y-2 shadow-sm">
                                 <div className="flex items-center gap-2 text-purple-900 font-black text-xs uppercase">
                                   <Icons.Layers className="text-purple-600 shrink-0" size={18} />
                                   <span>🔒 COMPOSIÇÃO (KIT) - CADASTRO BLOQUEADO NO BLING</span>
                                 </div>
                                 <p className="text-xs text-purple-900 font-medium leading-relaxed">
                                   Este item é um <strong>Kit / Produto Composto</strong> no Bling. As alterações de SKU e Descrição foram <strong>bloqueadas</strong> para não corromper o kit e suas fotos no Bling. Você pode alterar a localização (Rua, Posição) e realizar contagens normalmente.
                                 </p>
                               </div>
                             )}

                             {diffNameInstances.length > 0 && (
                               <div className="p-4 mb-4 bg-rose-50 border-2 border-rose-300 rounded-2xl space-y-2.5 shadow-sm">
                                 <div className="flex items-center gap-2 text-rose-800 font-black text-xs uppercase">
                                   <Icons.AlertTriangle className="text-rose-600 shrink-0 animate-bounce" size={18} />
                                   <span>⚠️ ATENÇÃO: SKU Duplicado em Produto Diferente!</span>
                                 </div>
                                 <p className="text-xs text-rose-900 font-medium">
                                   O SKU <strong>"{editItem?.sku_principal || clonedProduct?.sku_principal}"</strong> pertence a outro(s) produto(s) com descrição diferente:
                                 </p>
                                 <div className="space-y-1.5 bg-white p-2.5 rounded-xl border border-rose-200 text-xs">
                                   {diffNameInstances.map(other => (
                                     <div key={other.id} className="flex justify-between items-center text-rose-950 py-1 border-b border-rose-100 last:border-0">
                                       <span className="font-bold">"{other.nome}"</span>
                                       <span className="text-[10px] font-bold text-rose-700 bg-rose-100 px-2 py-0.5 rounded-md font-mono">
                                         {other.id_rua ? `RUA ${streets.find(s => s.id === other.id_rua)?.nome || '?'} - P${other.numero}` : 'Sem Posição'}
                                       </span>
                                     </div>
                                   ))}
                                 </div>
                                 <p className="text-[10px] text-rose-800 font-bold uppercase tracking-tight">
                                   💡 Se estes forem produtos distintos, troque o SKU. Salvar com o mesmo SKU alterará a descrição de todos!
                                 </p>
                               </div>
                             )}

                             {isClone && sortedInstances[0] && (
                               <div className="p-4 mb-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
                                 <p className="text-[10px] uppercase font-black text-amber-800">⚠️ Posição secundária / Clonada (Campos Globais bloqueados)</p>
                                 <button type="button" onClick={() => { 
                                     setEditItem(sortedInstances[0]);
                                     setClonedProduct(null);
                                 }} className="w-full text-center px-4 py-2 bg-amber-500 text-white text-[10px] font-black rounded-lg hover:bg-amber-600 uppercase">
                                     Editar Anúncio Principal
                                 </button>
                               </div>
                             )}
                             {((editItem || clonedProduct) && sameNameInstances.filter(p => p.id !== (editItem?.id || clonedProduct?.id)).length > 0) && (
                               <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-xl space-y-2">
                                 <label className="font-bold text-[10px] uppercase text-indigo-800">Outras Posições deste Produto</label>
                                 <div className="flex flex-wrap gap-2">
                                   {sameNameInstances.filter(p => p.id !== (editItem?.id || clonedProduct?.id)).map(p => (
                                     <button key={p.id} type="button" onClick={() => { 
                                       setEditItem(p); 
                                       setClonedProduct(null);                
                                     }} className="px-3 py-1 bg-white text-indigo-700 text-[10px] font-bold rounded-lg border border-indigo-200 hover:bg-indigo-100">
                                       RUA: {streets.find(s => String(s.id) === String(p.id_rua))?.nome || 'N/A'} - P: {p.numero}
                                     </button>
                                   ))}
                                 </div>
                               </div>
                             )}
                             <div className="space-y-1">
                               <label className="font-bold text-[10px] uppercase ml-1">Descrição</label>
                               <input ref={nomeRef} name="n" defaultValue={editItem?.nome || clonedProduct?.nome} readOnly={isClone || isCompItem} placeholder="Ex: Torneira Lavatório" required className={`w-full rounded-xl ${isClone || isCompItem ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : ''}`} />
                             </div>
                             <div className="space-y-1">
                               <label className="font-bold text-[10px] uppercase ml-1">Outros SKUs Vinculados (Separados por vírgula)</label>
                               <input ref={extrasRef} name="vinc" defaultValue={editItem?.extras || clonedProduct?.extras} readOnly={isClone || isCompItem} placeholder="Ex: SKU1, SKU2, SKU3" className={`w-full rounded-xl ${isClone || isCompItem ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : ''}`} />
                              </div>
                              <div className="space-y-1">
                                <label className="font-bold text-[10px] uppercase ml-1">Código do Fornecedor (SKU Antigo)</label>
                                <input ref={codigoFornecedorRef} name="cod_forn" defaultValue={editItem?.codigo_fornecedor || clonedProduct?.codigo_fornecedor || ''} readOnly={isClone || isCompItem} placeholder="Ex: FORN-1234" className={`w-full rounded-xl ${isClone || isCompItem ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : ''}`} />
                             </div>
                             <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div className="space-y-1">
                                  <div className="flex justify-between items-center gap-1">
                                    <label className="font-bold text-[10px] uppercase ml-1">Código SKU</label>
                                    {!isClone && !isCompItem && (
                                      <div className="flex items-center gap-2">
                                        <label className="flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200 cursor-pointer select-none">
                                          <input ref={isOriginalCheckboxRef} type="checkbox" defaultChecked className="rounded border-amber-300 text-amber-600 focus:ring-amber-500 w-3 h-3 cursor-pointer" />
                                          <span>Original</span>
                                        </label>
                                        <button type="button" onClick={handleGenerateSingleSkuInForm} disabled={generatingSkuInForm} className="text-[10px] font-black uppercase text-indigo-600 hover:text-indigo-800 flex items-center gap-1 bg-indigo-50 px-2 py-0.5 rounded-lg border border-indigo-200 transition-all hover:bg-indigo-100">
                                          {generatingSkuInForm ? (<><Icons.RefreshCw className="animate-spin" size={12} /> Gerando...</>) : (<><Icons.Sparkles size={12} className="text-indigo-500" /> Gerar SKU (IA)</>)}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                  <input ref={skuRef} name="s" defaultValue={editItem?.sku_principal || clonedProduct?.sku_principal} readOnly={isClone || isCompItem} placeholder="Código" required className={`w-full rounded-xl ${isClone || isCompItem ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : ''}`} />
                                </div>
                                <div className="space-y-1">
                                  <label className="font-bold text-[10px] uppercase ml-1">Link da Imagem</label>
                                  <input name="img" defaultValue={editItem?.image_url || clonedProduct?.image_url} readOnly={isClone} placeholder="https://..." className={`w-full rounded-xl ${isClone ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : ''}`} />
                                </div>
                                 <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                   <div className="space-y-1">
                                     <label className="font-bold text-[10px] uppercase ml-1">Última Contagem (Qtd)</label>
                                     <input name="uc" type="number" min="0" defaultValue={editItem?.ultima_contagem ?? clonedProduct?.ultima_contagem ?? 0} readOnly={isClone} onFocus={(e) => isClone && e.target.blur()} placeholder="Qtd" className={`w-full rounded-xl ${isClone ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : ''}`} />
                                   </div>
                                   <div className="space-y-1">
                                     <label className="font-bold text-[10px] uppercase ml-1 text-blue-700 flex items-center gap-1">
                                       <Icons.Package size={12} className="text-blue-600" /> Estoque ERP (Bling)
                                     </label>
                                     <div className="w-full py-2 px-3 bg-blue-50/70 border border-blue-200 rounded-xl font-black text-blue-800 text-sm flex items-center justify-between">
                                       <span>{editItem?.estoque_bling !== undefined ? editItem.estoque_bling : (clonedProduct?.estoque_bling ?? 0)}</span>
                                       <span className="text-[10px] font-bold text-blue-500 uppercase">unidades</span>
                                     </div>
                                   </div>
                                 </div>
                                <div className="space-y-1">
                                  <label className="font-bold text-[10px] uppercase ml-1 text-emerald-700 flex items-center gap-1">
                                    <Icons.Calendar size={12} className="text-emerald-600" /> Data e Hora da Última Contagem
                                  </label>
                                  <input name="data_uc" type="datetime-local" defaultValue={defaultDateStr} readOnly={isClone} onFocus={(e) => isClone && e.target.blur()} className={`w-full rounded-xl font-bold ${isClone ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : 'border-emerald-200 focus:border-emerald-500 bg-emerald-50/20'}`} />
                                </div>
                             </div>
                          </>
                        );
                     })()}
                     
                     <div className="p-6 md:p-8 bg-slate-900 rounded-2xl space-y-5 text-white">
                        <p className="text-[10px] font-black uppercase text-indigo-100 flex items-center gap-2">
                           <Icons.MapPin size={14} color="#818cf8" strokeWidth={2.5} /> Localização
                        </p>
                        <select name="r" defaultValue={editItem?.id_rua || clonedProduct?.id_rua || ""} className="w-full bg-slate-800 text-white border-slate-700 rounded-xl">
                           <option value="">Escolher Rua...</option>
                           {sortedStreets.map(s => <option key={s.id} value={s.id}>RUA {s.nome}</option>)}
                        </select>
                        <div className="grid grid-cols-3 gap-4">
                           <div className="space-y-1">
                              <label className="text-indigo-300 text-[10px] ml-1 uppercase font-bold">Posição (P)</label>
                              <input name="num" type="number" min="1" defaultValue={editItem?.numero || clonedProduct?.numero} className="w-full bg-slate-800 text-white border-slate-700 rounded-xl" />
                            </div>
                            <div className="space-y-1">
                               <label className="text-indigo-300 text-[10px] ml-1 uppercase font-bold">Lado</label>
                               <select name="lado" defaultValue={editItem?.lado || clonedProduct?.lado || 'A'} className="w-full bg-slate-800 text-white border-slate-700 rounded-xl">
                                  <option value="A">LADO A</option>
                                  <option value="B">LADO B</option>
                                  <option value="">SEM LADO (PALETE)</option>
                               </select>
                            </div>
                            <div className="space-y-1">
                              <label className="text-indigo-300 text-[10px] ml-1 uppercase font-bold">Nível (N)</label>
                              <input name="niv" type="number" min="0" defaultValue={editItem?.nivel || clonedProduct?.nivel} className="w-full bg-slate-800 text-white border-slate-700 rounded-xl" />
                           </div>
                        </div>
                     </div>
                     <div className="flex flex-col gap-3 pt-2">
                        {editItem && currentUser?.role === 'admin' && editItem.ultima_contagem !== undefined && parseFloat(String(editItem.id_bling || 0)) > 0 && (
                          <button 
                            type="button"
                            onClick={() => {
                               const ucInput = document.querySelector('input[name="uc"]') as HTMLInputElement;
                               const currentUc = ucInput ? parseFloat(ucInput.value) : editItem.ultima_contagem;
                               handleSyncItemBling(editItem, currentUc);
                            }} 
                            disabled={syncingItemId === editItem.id}
                            className={`w-full text-white rounded-xl py-4 font-black text-[10px] md:text-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50 ${syncingItemId === editItem.id ? 'bg-slate-400' : isCompositionProduct(editItem) ? 'bg-purple-600 hover:bg-purple-700 shadow-purple-500/20 shadow-lg' : 'bg-emerald-500 hover:bg-emerald-600 shadow-emerald-500/20 shadow-lg'}`}
                          >
                            {syncingItemId === editItem.id ? <Icons.Loader size={16} className="animate-spin" /> : isCompositionProduct(editItem) ? <Icons.Layers size={16} /> : <Icons.RefreshCw size={16} />}
                            {isCompositionProduct(editItem) ? 'VERIFICAR COMPOSIÇÃO / ESTRUTURA DO KIT' : 'ENVIAR BALANÇO PARA O BLING'}
                          </button>
                        )}
                        <div className="flex gap-3">
                           {editItem && (
                             <button type="button" onClick={() => {
                            confirmAction(`Deseja excluir ${editItem.nome}?`, () => {
                              recordMovement({
                                id_produto: editItem.id,
                                tipo: 'EXCLUÍDO',
                                local_origem: editItem.id_rua ? `RUA ${streets.find(s => s.id === editItem.id_rua)?.nome} - P${editItem.numero} / N${editItem.nivel}` : 'N/A',
                                detalhes: `Removido do estoque`
                              });
                              setProds(prev => prev.map(x => String(x.id) === String(editItem.id) ? { ...x, nome: '[EXCLUÍDO] ' + x.nome, id_rua: null, numero: 0, nivel: 0, lado: '' } : x)); 
                              setQueue(prev => [...prev, { type: 'DELETE_PRODUCT', id: editItem.id, payload: editItem, timestamp: Date.now() }]);
                              setShowProdModal(false);
                              setEditItem(null);
                              setRawText("");
                              showToast('Produto removido localmente');
                            });
                          }} className="flex-1 py-4 font-black uppercase text-[10px] bg-rose-50 text-rose-600 border-2 border-rose-100 rounded-xl hover:bg-rose-100 transition-colors flex items-center justify-center gap-2">
                            <Icons.Trash2 size={14} strokeWidth={2.5} /> EXCLUIR
                          </button>
                        )}
                        <button type="button" onClick={() => { setShowProdModal(false); setEditItem(null); setClonedProduct(null); setRawText(""); }} className="flex-1 py-4 font-black uppercase text-[10px] bg-white border-2 border-slate-200 rounded-xl hover:bg-slate-50 transition-colors">CANCELAR</button>
                        <button type="submit" className="flex-[2] bg-indigo-600 text-white py-4 font-black uppercase text-[10px] rounded-xl shadow-lg hover:bg-indigo-700 transition-colors">SALVAR PRODUTO</button>
                        </div>
                     </div>
                  </form>
                </div>
              </div>
            </div>
          )}

          {showUserHistory && (
            <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-2xl rounded-[2rem] shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col max-h-[90vh]">
                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                  <div>
                    <h3 className="text-lg font-black uppercase text-slate-900">Histórico de Ações</h3>
                    <p className="text-[10px] font-bold text-slate-400 uppercase">
                      Usuário: {showUserHistory.nome} ({showUserHistory.email})
                    </p>
                  </div>
                  <button onClick={() => setShowUserHistory(null)} className="p-2 hover:bg-slate-200 rounded-full transition-colors">
                    <Icons.X size={20} />
                  </button>
                </div>
                <div className="bg-slate-50 border-b border-slate-100 p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <Icons.Filter size={12} className="text-slate-400" />
                      <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Filtros</span>
                    </div>
                    {(historyStart || historyEnd || userHistorySku || historyType !== 'all') && (
                      <button 
                        onClick={() => { setHistoryStart(''); setHistoryEnd(''); setUserHistorySku(''); setHistoryType('all'); }}
                        className="flex items-center gap-1 px-2 py-1 bg-rose-50 text-rose-600 text-[9px] font-black uppercase rounded-lg border border-rose-100 hover:bg-rose-100 transition-all active:scale-95"
                      >
                        <Icons.Trash2 size={10} />
                        Limpar
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div className="space-y-1">
                      <label className="text-[8px] font-bold text-slate-400 uppercase ml-1">Tipo de Ação</label>
                      <select 
                        value={historyType} 
                        onChange={e => setHistoryType(e.target.value)} 
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold focus:border-indigo-500 outline-none transition-all text-[10px] uppercase"
                      >
                        <option value="all">TODOS OS TIPOS</option>
                        <option value="ENTRADA">ENTRADA</option>
                        <option value="SAIDA">SAÍDA</option>
                        <option value="TRANSFERENCIA">TRANSFERÊNCIA</option>
                        <option value="CONTAGEM">CONTAGEM</option>
                        <option value="EDIÇÃO">EDIÇÃO</option>
                        <option value="EXCLUÍDO">EXCLUÍDO</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-bold text-slate-400 uppercase ml-1">SKU ou Nome</label>
                      <input 
                        type="text" 
                        placeholder="Buscar por SKU ou Nome..."
                        value={userHistorySku} 
                        onChange={e => setUserHistorySku(e.target.value)} 
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold focus:border-indigo-500 outline-none transition-all text-[10px]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-bold text-slate-400 uppercase ml-1">Início</label>
                      <input 
                        type="datetime-local" 
                        value={historyStart} 
                        onChange={e => setHistoryStart(e.target.value)} 
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold focus:border-indigo-500 outline-none transition-all text-[10px]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-bold text-slate-400 uppercase ml-1">Fim</label>
                      <input 
                        type="datetime-local" 
                        value={historyEnd} 
                        onChange={e => setHistoryEnd(e.target.value)} 
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold focus:border-indigo-500 outline-none transition-all text-[10px]"
                      />
                    </div>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-6 space-y-4 custom-scrollbar">
                  {(() => {
                    const filteredUserHistory = movements.filter(m => {
                      const matchesUser = m.id_usuario === showUserHistory.id || 
                                          m.usuario === showUserHistory.nome || 
                                          m.usuario === showUserHistory.email;
                      const matchesDate = (!historyStart || m.data_hora >= new Date(historyStart).getTime()) &&
                                         (!historyEnd || m.data_hora <= new Date(historyEnd).getTime());
                      const matchesType = historyType === 'all' || m.tipo === historyType;
                      const product = prods.find(p => p.id === m.id_produto);
                      const searchLower = userHistorySku.toLowerCase();
                      const matchesSku = !userHistorySku || 
                                         (product?.sku_principal?.toLowerCase()?.includes(searchLower)) ||
                                         (product?.codigo_fornecedor?.toLowerCase()?.includes(searchLower)) ||
                                         (product?.nome?.toLowerCase()?.includes(searchLower)) ||
                                         (m.sku_produto?.toLowerCase()?.includes(searchLower)) ||
                                         (m.nome_produto?.toLowerCase()?.includes(searchLower));
                      return matchesUser && matchesDate && matchesSku && matchesType;
                    }).sort((a, b) => b.data_hora - a.data_hora);

                    const groupedUserHistory = filteredUserHistory.map(m => ({
                      id: m.id,
                      tipo: m.tipo,
                      usuario: m.usuario,
                      local_origem: m.local_origem,
                      local_destino: m.local_destino,
                      data_hora: m.data_hora,
                      detalhes: m.detalhes,
                      movements: [m]
                    }));

                    groupedUserHistory.sort((a, b) => b.data_hora - a.data_hora);

                      return groupedUserHistory.length > 0 ? (
                        groupedUserHistory.map(group => {
                          return (
                            <div key={group.id} className="p-4 rounded-2xl border border-slate-100 bg-slate-50 space-y-3">
                              <div className="flex justify-between items-start">
                                <div className="flex flex-col gap-2">
                                  <div className="flex items-center gap-2">
                                    <span className={`text-[10px] font-black px-2 py-1 rounded-lg uppercase w-fit ${
                                      group.tipo === 'ENTRADA' ? 'bg-emerald-100 text-emerald-700' :
                                      group.tipo === 'SAIDA' ? 'bg-rose-100 text-rose-700' :
                                      group.tipo === 'EXCLUÍDO' ? 'bg-rose-600 text-white' :
                                      group.tipo === 'CONTAGEM' ? 'bg-amber-100 text-amber-700' :
                                      group.tipo === 'EDIÇÃO' ? 'bg-sky-100 text-sky-700' :
                                      'bg-indigo-100 text-indigo-700'
                                    }`}>
                                      {group.tipo}
                                    </span>
                                  </div>
                                </div>
                                <span className="text-[10px] font-bold text-slate-400">
                                  {new Date(group.data_hora).toLocaleString('pt-BR')}
                                </span>
                              </div>

                              <div className="bg-white rounded-xl p-3 border border-slate-100">
                                <div className="space-y-2">
                                {group.movements.map(m => {
                                  const product = prods.find(p => p.id === m.id_produto);
                                  const sku = product?.sku_principal || m.sku_produto;
                                  const isExcluded = group.tipo === 'EXCLUÍDO' || (product && product.nome.startsWith('[EXCLUÍDO]'));

                                  return (
                                    <div 
                                      key={m.id} 
                                      className={`flex items-center justify-between gap-3 ${sku && !isExcluded ? 'cursor-pointer hover:bg-indigo-50/50 -mx-2 px-2 py-1 rounded-lg transition-colors group' : ''}`}
                                      onClick={() => sku && !isExcluded && goToProduct(sku)}
                                    >
                                      <div className="flex-1 min-w-0">
                                        <span className={`font-bold text-sm text-slate-800 ${sku && !isExcluded ? 'group-hover:text-indigo-600' : ''}`}>
                                          {product?.nome || m.nome_produto || 'Produto Removido'}
                                          {sku && <span className="ml-2 text-[10px] text-slate-400 font-bold group-hover:text-indigo-400">({formatSKU(sku)})</span>}
                                        </span>
                                      </div>

                                      {isExcluded && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleRestoreProduct(m.id_produto, m.sku_produto, m.nome_produto);
                                          }}
                                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[10px] uppercase rounded-xl shadow-md transition-all flex items-center gap-1.5 shrink-0 active:scale-95"
                                          title="Restaurar este produto de volta para o sistema"
                                        >
                                          <Icons.RotateCcw size={13} strokeWidth={2.5} />
                                          RESTAURAR
                                        </button>
                                      )}

                                      {group.tipo === 'CONTAGEM' && (
                                        <div className="flex flex-col items-end gap-0.5">
                                          <span className="text-[10px] font-black bg-amber-100 text-amber-700 px-2 py-0.5 rounded-lg">
                                            QTD: {m.quantidade}
                                          </span>
                                          {m.quantidade_anterior !== undefined && (
                                            <span className={`text-[8px] font-bold ${
                                              (m.quantidade || 0) > (m.quantidade_anterior || 0) ? 'text-emerald-600' : 'text-rose-600'
                                            }`}>
                                              {(m.quantidade || 0) > (m.quantidade_anterior || 0) ? '+' : ''}
                                              {(m.quantidade || 0) - (m.quantidade_anterior || 0)} unidades
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="text-xs font-bold text-slate-700">
                              {group.tipo === 'TRANSFERENCIA' && (
                                <div className="space-y-1">
                                  <p className="text-slate-400 uppercase text-[9px]">De: {group.local_origem}</p>
                                  <p className="text-slate-400 uppercase text-[9px]">Para: {group.local_destino}</p>
                                </div>
                              )}
                              {group.tipo === 'ENTRADA' && (
                                <p className="text-slate-400 uppercase text-[9px]">Destino: {group.local_destino}</p>
                              )}
                              {group.tipo === 'SAIDA' && (
                                <p className="text-slate-400 uppercase text-[9px]">Origem: {group.local_origem}</p>
                              )}
                            </div>
                            {group.detalhes && (
                              <p className="text-[10px] text-slate-500 italic border-t border-slate-200 pt-2 mt-2">
                                {group.detalhes}
                              </p>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      <div className="py-10 text-center text-slate-400 font-bold uppercase text-xs">
                        Nenhuma ação registrada para este usuário
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}

          {showHistoryModal && (
            <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-2xl rounded-[2rem] shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col max-h-[90vh]">
                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                  <div>
                    <h3 className="text-lg font-black uppercase text-slate-900">Histórico de Movimentações</h3>
                    <p className="text-[10px] font-bold text-slate-400 uppercase">
                      {prods.find(p => p.id === showHistoryModal)?.nome || movements.find(m => m.id_produto === showHistoryModal)?.nome_produto || 'Produto Removido'}
                    </p>
                  </div>
                  <button onClick={() => setShowHistoryModal(null)} className="p-2 hover:bg-slate-200 rounded-full transition-colors">
                    <Icons.X size={20} />
                  </button>
                </div>
                <div className="bg-slate-50 border-b border-slate-100 p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <Icons.Filter size={12} className="text-slate-400" />
                      <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Filtros</span>
                    </div>
                    {(historyStart || historyEnd || historyType !== 'all') && (
                      <button 
                        onClick={() => { setHistoryStart(''); setHistoryEnd(''); setHistoryType('all'); }}
                        className="flex items-center gap-1 px-2 py-1 bg-rose-50 text-rose-600 text-[9px] font-black uppercase rounded-lg border border-rose-100 hover:bg-rose-100 transition-all active:scale-95"
                      >
                        <Icons.Trash2 size={10} />
                        Limpar
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="text-[8px] font-bold text-slate-400 uppercase ml-1">Tipo de Ação</label>
                      <select 
                        value={historyType} 
                        onChange={e => setHistoryType(e.target.value)} 
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold focus:border-indigo-500 outline-none transition-all text-[10px] uppercase"
                      >
                        <option value="all">TODOS OS TIPOS</option>
                        <option value="ENTRADA">ENTRADA</option>
                        <option value="SAIDA">SAÍDA</option>
                        <option value="TRANSFERENCIA">TRANSFERÊNCIA</option>
                        <option value="CONTAGEM">CONTAGEM</option>
                        <option value="EDIÇÃO">EDIÇÃO</option>
                        <option value="EXCLUÍDO">EXCLUÍDO</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-bold text-slate-400 uppercase ml-1">Início</label>
                      <input 
                        type="datetime-local" 
                        value={historyStart} 
                        onChange={e => setHistoryStart(e.target.value)} 
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold focus:border-indigo-500 outline-none transition-all text-[10px]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-bold text-slate-400 uppercase ml-1">Fim</label>
                      <input 
                        type="datetime-local" 
                        value={historyEnd} 
                        onChange={e => setHistoryEnd(e.target.value)} 
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold focus:border-indigo-500 outline-none transition-all text-[10px]"
                      />
                    </div>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-6 space-y-4 custom-scrollbar">
                  {movements.filter(m => {
                    const matchesProd = m.id_produto === showHistoryModal;
                    const matchesType = historyType === 'all' || m.tipo === historyType;
                    const matchesDate = (!historyStart || m.data_hora >= new Date(historyStart).getTime()) &&
                                       (!historyEnd || m.data_hora <= new Date(historyEnd).getTime());
                    return matchesProd && matchesType && matchesDate;
                  }).length > 0 ? (
                    movements
                      .filter(m => {
                        const matchesProd = m.id_produto === showHistoryModal;
                        const matchesType = historyType === 'all' || m.tipo === historyType;
                        const matchesDate = (!historyStart || m.data_hora >= new Date(historyStart).getTime()) &&
                                           (!historyEnd || m.data_hora <= new Date(historyEnd).getTime());
                        return matchesProd && matchesType && matchesDate;
                      })
                      .sort((a, b) => b.data_hora - a.data_hora)
                      .map(m => {
                        const product = prods.find(p => p.id === m.id_produto);
                        const sku = product?.sku_principal || m.sku_produto;
                        return (
                          <div key={m.id} className="p-4 rounded-2xl border border-slate-100 bg-slate-50 space-y-2">
                            <div className="flex justify-between items-start">
                              <div className="flex flex-col gap-1">
                                <div 
                                  className={`flex items-center gap-2 ${sku ? 'cursor-pointer group' : ''}`}
                                  onClick={() => sku && goToProduct(sku)}
                                >
                                  <span className={`text-[10px] font-black px-2 py-1 rounded-lg uppercase w-fit ${
                                    m.tipo === 'ENTRADA' ? 'bg-emerald-100 text-emerald-700' :
                                    m.tipo === 'SAIDA' ? 'bg-rose-100 text-rose-700' :
                                    m.tipo === 'CONTAGEM' ? 'bg-amber-100 text-amber-700' :
                                    'bg-indigo-100 text-indigo-700'
                                  }`}>
                                    {m.tipo}
                                  </span>
                                  {sku && (
                                    <span className="text-[9px] font-black text-indigo-400 uppercase group-hover:text-indigo-600 transition-colors">
                                      Ver no Estoque
                                    </span>
                                  )}
                                </div>
                                <span className="text-[9px] font-black text-slate-400 uppercase flex items-center gap-1">
                                  <Icons.User size={10} /> {m.usuario}
                                </span>
                              </div>
                              <span className="text-[10px] font-bold text-slate-400">
                                {new Date(m.data_hora).toLocaleString('pt-BR')}
                              </span>
                            </div>
                            <div className="text-xs font-bold text-slate-700">
                              {m.tipo === 'TRANSFERENCIA' && (
                                <div className="space-y-1">
                                  <p className="text-slate-400 uppercase text-[9px]">Origem:</p>
                                  <p>{m.local_origem}</p>
                                  <p className="text-slate-400 uppercase text-[9px] mt-1">Destino:</p>
                                  <p>{m.local_destino}</p>
                                </div>
                              )}
                              {m.tipo === 'CONTAGEM' && (
                                <div className="flex flex-col gap-1">
                                  <p>Quantidade: <span className="text-indigo-600 font-black">{m.quantidade}</span></p>
                                  {m.quantidade_anterior !== undefined && (
                                    <p className={`text-[10px] font-bold ${
                                      (m.quantidade || 0) > (m.quantidade_anterior || 0) ? 'text-emerald-600' : 'text-rose-600'
                                    }`}>
                                      {(m.quantidade || 0) > (m.quantidade_anterior || 0) ? 'Aumento' : 'Redução'} de {Math.abs((m.quantidade || 0) - (m.quantidade_anterior || 0))} unidades
                                      <span className="ml-1 text-slate-400">({m.quantidade_anterior} → {m.quantidade})</span>
                                    </p>
                                  )}
                                </div>
                              )}
                              {m.tipo === 'ENTRADA' && (
                                <p>Destino: {m.local_destino}</p>
                              )}
                            </div>
                            {m.detalhes && (
                              <p className="text-[10px] text-slate-500 italic border-t border-slate-200 pt-2">
                                {m.detalhes}
                              </p>
                            )}
                          </div>
                        );
                      })
                  ) : (
                    <div className="py-10 text-center text-slate-400 font-bold uppercase text-xs">
                      Nenhuma movimentação registrada
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {showUserModal && (
            <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-md rounded-[2rem] shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                  <h3 className="text-xl font-black uppercase italic tracking-tighter text-slate-900">{editUser ? 'Editar Usuário' : 'Novo Usuário'}</h3>
                  <button onClick={() => { setShowUserModal(false); setEditUser(null); }} className="text-slate-400 hover:text-slate-600">
                    <Icons.X size={24} strokeWidth={2.5} />
                  </button>
                </div>
                <div className="p-6">
                  <form onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    const u: User = {
                      id: editUser?.id || `u_${Date.now()}`,
                      nome: String(fd.get('n')),
                      email: String(fd.get('email')).toLowerCase(),
                      password: String(fd.get('pw')),
                      role: fd.get('role') as 'admin' | 'operador'
                    };
                    setUsers(prev => {
                       const ex = prev.find(x => x.id === u.id);
                       return ex ? prev.map(x => x.id === u.id ? u : x) : [u, ...prev];
                    });
                    setQueue(prev => [...prev, { type: 'UPDATE_USER', id: u.id, payload: u, timestamp: Date.now() }]);
                    setEditUser(null); setShowUserModal(false);
                    showToast(editUser ? 'Usuário atualizado' : 'Usuário cadastrado');
                  }} className="space-y-4">
                     <div className="space-y-1">
                       <label className="font-bold text-[10px] uppercase ml-1">Nome Completo</label>
                       <input name="n" defaultValue={editUser?.nome} placeholder="Ex: João Silva" required className="w-full rounded-xl" />
                     </div>
                     <div className="space-y-1">
                       <label className="font-bold text-[10px] uppercase ml-1">E-mail (Login)</label>
                       <input name="email" type="email" defaultValue={editUser?.email} placeholder="Ex: joao@empresa.com" required className="w-full rounded-xl" />
                     </div>
                     <div className="space-y-1">
                       <label className="font-bold text-[10px] uppercase ml-1">Senha</label>
                       <input name="pw" type="password" defaultValue={editUser?.password} placeholder="••••••" required className="w-full rounded-xl" />
                     </div>
                     <div className="space-y-1">
                       <label className="font-bold text-[10px] uppercase ml-1">Cargo/Permissão</label>
                       <select name="role" defaultValue={editUser?.role || 'operador'} className="w-full rounded-xl">
                         <option value="operador">OPERADOR (APENAS ESTOQUE)</option>
                         <option value="admin">ADMINISTRADOR (ACESSO TOTAL)</option>
                       </select>
                     </div>
                     <div className="flex gap-3 pt-2">
                        <button type="button" onClick={() => { setShowUserModal(false); setEditUser(null); }} className="flex-1 py-4 font-black uppercase text-[10px] bg-white border-2 border-slate-200 rounded-xl">CANCELAR</button>
                        <button type="submit" className="flex-[2] bg-indigo-600 text-white py-4 font-black uppercase text-[10px] rounded-xl shadow-lg">SALVAR USUÁRIO</button>
                     </div>
                  </form>
                </div>
              </div>
            </div>
          )}
          {showStreetModal && (
            <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-lg rounded-[2rem] shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                  <h3 className="text-xl font-black uppercase italic tracking-tighter text-slate-900">{editStreet ? 'Editar Rua' : 'Nova Rua'}</h3>
                  <button onClick={() => { setShowStreetModal(false); setEditStreet(null); }} className="text-slate-400 hover:text-slate-600">
                    <Icons.X size={24} strokeWidth={2.5} />
                  </button>
                </div>
                <div className="p-6">
                  <form onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    const s: Street = {
                      id: editStreet?.id || `r_${Date.now()}`,
                      nome: String(fd.get('n')).toUpperCase(),
                      descricao: String(fd.get('desc')),
                      max_numeros: Math.max(1, Number(fd.get('mn')) || 20),
                      max_niveis: Math.max(1, Number(fd.get('mnv')) || 5)
                    };
                    setStreets(prev => {
                       const ex = prev.find(x => x.id === s.id);
                       return ex ? prev.map(x => x.id === s.id ? s : x) : [s, ...prev];
                    });
                    setQueue(prev => [...prev, { type: 'UPDATE_STREET', id: s.id, payload: s, timestamp: Date.now() }]);
                    setEditStreet(null); setShowStreetModal(false);
                    showToast(editStreet ? 'Rua atualizada' : 'Rua cadastrada');
                  }} className="space-y-4">
                     <div className="space-y-1">
                       <label className="font-bold text-[10px] uppercase ml-1">Letra/Identificação (Ex: A)</label>
                       <input name="n" defaultValue={editStreet?.nome} placeholder="Ex: A" required className="w-full rounded-xl" />
                     </div>
                     <div className="space-y-1">
                       <label className="font-bold text-[10px] uppercase ml-1">Descrição/Setor</label>
                       <input name="desc" defaultValue={editStreet?.descricao} placeholder="Ex: Setor de Hidráulica" className="w-full rounded-xl" />
                     </div>
                     <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="font-bold text-[10px] uppercase ml-1">Qtd Posições (P)</label>
                          <input name="mn" type="number" min="1" defaultValue={editStreet?.max_numeros || 20} className="w-full rounded-xl" />
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-[10px] uppercase ml-1">Qtd Níveis (N)</label>
                          <input name="mnv" type="number" min="1" defaultValue={editStreet?.max_niveis || 5} className="w-full rounded-xl" />
                        </div>
                     </div>
                     <div className="flex gap-3 pt-2">
                        <button type="button" onClick={() => { setShowStreetModal(false); setEditStreet(null); }} className="flex-1 py-4 font-black uppercase text-[10px] bg-white border-2 border-slate-200 rounded-xl">CANCELAR</button>
                        <button type="submit" className="flex-[2] bg-indigo-600 text-white py-4 font-black uppercase text-[10px] rounded-xl shadow-lg">SALVAR RUA</button>
                     </div>
                  </form>
                </div>
              </div>
            </div>
          )}

          {view === 'warehouse_map' && (
            <>
              <DndContext 
                sensors={sensors} 
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
              >
              <div className="space-y-8">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                    <h2 className="text-2xl font-black uppercase tracking-tighter italic">Mapa do Estoque</h2>
                    <div className="flex gap-4">
                      <div className="flex items-center gap-2 text-[10px] font-bold uppercase">
                          <div className="w-3 h-3 bg-white border border-slate-200 rounded"></div> Vazio
                      </div>
                      <div className="flex items-center gap-2 text-[10px] font-bold uppercase">
                          <div className="w-3 h-3 bg-indigo-100 border border-indigo-200 rounded"></div> Ocupado
                      </div>
                      <div className="flex items-center gap-2 text-[10px] font-bold uppercase">
                          <div className="w-3 h-3 bg-indigo-600 rounded"></div> Cheio (+5)
                      </div>
                    </div>
                </div>

                <div className="space-y-12">
                    {sortedStreets.map(s => {
                      const streetProds = prods.filter(p => String(p.id_rua) === String(s.id));
                      const maxPos = s.max_numeros || 20;
                      
                      return (
                        <div key={s.id} className="bg-white p-6 rounded-[2rem] shadow-sm border border-slate-100">
                          <div className="flex items-center gap-4 mb-6">
                              <div className="bg-slate-900 text-white min-w-[3rem] px-3 h-12 overflow-hidden rounded-2xl flex items-center justify-center font-black text-xl shrink-0">
                                {s.nome}
                              </div>
                              <div className="min-w-0">
                                <h3 className="font-black uppercase tracking-tight truncate">Rua {s.nome}</h3>
                                <p className="text-[10px] text-slate-500 font-bold uppercase truncate">{streetProds.length} itens nesta rua</p>
                              </div>
                          </div>

                          <div className="grid grid-cols-[repeat(auto-fill,minmax(50px,1fr))] gap-2">
                              {Array.from({ length: maxPos }).map((_, i) => {
                                const posNum = i + 1;
                                const posProds = streetProds.filter(p => Number(p.numero) === posNum);
                                const count = posProds.length;
                                const posId = `${s.id}|${posNum}`;
                                
                                return (
                                  <PalletPosition 
                                    key={posId}
                                    id={posId}
                                    posNum={posNum}
                                    count={count}
                                    onClick={() => {
                                      setMapSidebarPosition({ streetId: s.id, streetName: s.nome, numero: posNum });
                                    }}
                                  />
                                );
                              })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
              <DragOverlay>
                {activeDragId ? (
                  <div className="w-12 h-12 bg-indigo-600 rounded-xl flex flex-col items-center justify-center text-white shadow-2xl scale-110 opacity-80 border-2 border-white">
                    <span className="text-[8px] font-black opacity-50">P</span>
                    <span className="text-xs font-black leading-none">{activeDragId.split('|')[1]}</span>
                  </div>
                ) : null}
              </DragOverlay>
              </DndContext>

              {mapSidebarPosition && (
                <>
                  <div 
                    onClick={() => setMapSidebarPosition(null)}
                    className="fixed inset-0 bg-slate-900/50 z-40 transition-opacity"
                  />
                  <div className="fixed top-0 right-0 h-full w-full max-w-sm bg-white shadow-2xl border-l border-slate-200 z-50 overflow-y-auto transform transition-transform duration-300">
                    <div className="p-6">
                      <div className="flex justify-between items-center mb-8">
                        <div>
                          <h3 className="text-xl font-black uppercase tracking-tight leading-none mb-1">Detalhes da Posição</h3>
                          <p className="text-slate-500 font-medium text-xs uppercase tracking-widest">Rua {mapSidebarPosition.streetName} • Coluna {mapSidebarPosition.numero}</p>
                        </div>
                        <button onClick={() => setMapSidebarPosition(null)} className="p-2 bg-slate-100 rounded-xl hover:bg-slate-200 transition-colors">
                           <Icons.X size={18} className="text-slate-600" />
                        </button>
                      </div>
                      <div className="space-y-3">
                        {(() => {
                           const posProds = prods.filter(p => p.id_rua === mapSidebarPosition.streetId && Number(p.numero) === mapSidebarPosition.numero);
                           if (posProds.length === 0) {
                             return (
                                <div className="text-center py-16 px-4 border-2 border-dashed border-slate-200 rounded-[2rem] bg-slate-50">
                                  <Icons.Package className="mx-auto text-slate-300 mb-6" size={56} strokeWidth={1.5} />
                                  <h4 className="font-black text-slate-700 text-lg uppercase tracking-tight">Posição Vazia</h4>
                                  <p className="text-sm text-slate-500 mt-2 font-medium">Nenhum produto está armazenado neste local.</p>
                                </div>
                             )
                           }
                           return posProds.map(prod => (
                              <div 
                                key={prod.id} 
                                className="bg-white border-2 border-slate-100 p-4 rounded-2xl flex items-center gap-4 hover:border-indigo-200 hover:shadow-md transition-all cursor-pointer group" 
                                onClick={() => { setMapSidebarPosition(null); goToProduct(prod.sku_principal); }}
                              >
                                {prod.image_url ? (
                                  <img src={prod.image_url} alt={prod.nome} className="w-14 h-14 object-cover rounded-xl shadow-sm" />
                                ) : (
                                  <div className="w-14 h-14 bg-indigo-50 text-indigo-500 rounded-xl flex items-center justify-center shrink-0">
                                    <Icons.Package size={24} />
                                  </div>
                                )}
                                <div className="flex-1 min-w-0">
                                  <p className="font-black text-slate-800 text-sm whitespace-nowrap truncate overflow-hidden group-hover:text-indigo-600 transition-colors">{prod.nome}</p>
                                  <p className="text-slate-500 font-bold text-[10px] uppercase tracking-wider mt-1">SKU: {prod.sku_principal}</p>
                                </div>
                                <div className="text-slate-300 group-hover:text-indigo-500 transition-colors">
                                  <Icons.ChevronRight size={20} />
                                </div>
                              </div>
                           ))
                        })()}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {view === 'view_streets' && (
            <div className="space-y-6">
               <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <h2 className="text-2xl font-black uppercase tracking-tighter italic">Gestão de Ruas</h2>
                  <button onClick={() => { setEditStreet(null); setShowStreetModal(true); }} className="btn-action bg-indigo-600 text-white border-none px-6 w-full md:w-auto py-4">
                    <Icons.Plus size={18} strokeWidth={2.5} /> ADICIONAR RUA
                  </button>
               </div>
               <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6 items-start">
                  {sortedStreets.map(s => {
                    const streetProds = prods.filter(p => String(p.id_rua) === String(s.id));
                    const isExpanded = expandedStreet === s.id;
                    return (
                      <div key={s.id} className="card-neo p-6 flex flex-col gap-4">
                         <div className="flex justify-between items-start">
                            <div className="w-10 h-10 bg-indigo-50 rounded-xl flex items-center justify-center border border-indigo-100">
                              <Icons.Map color="#4f46e5" size={20} strokeWidth={2.5} />
                            </div>
                            <div className="flex gap-2">
                               <button onClick={() => { setEditStreet(s); setShowStreetModal(true); }} className="btn-action btn-edit !text-black !px-2">
                                 <Icons.Pencil color="black" size={16} strokeWidth={2.5} /> <span className="text-black font-black">EDITAR</span>
                               </button>
                                <button onClick={() => { 
                                  const streetProds = prods.filter(p => String(p.id_rua) === String(s.id));
                                  if (streetProds.length > 0) {
                                    showToast(`Não é possível excluir a rua ${s.nome} pois ela contém ${streetProds.length} produtos. Mova-os primeiro.`);
                                    return;
                                  }
                                  confirmAction(`Deseja excluir a RUA ${s.nome}?`, () => {
                                    setStreets(prev => prev.filter(x => String(x.id) !== String(s.id))); 
                                    setQueue(prev => [...prev, { type: 'DELETE_STREET', id: s.id, timestamp: Date.now() }]);
                                    showToast('Rua removida localmente');
                                  });
                                }} className="btn-action btn-delete !text-black !px-2">
                                 <Icons.Trash2 color="black" size={16} strokeWidth={2.5} /> <span className="text-black font-black">EXCLUIR</span>
                               </button>
                            </div>
                         </div>
                         <div>
                            <p className="text-4xl font-black uppercase">RUA {s.nome}</p>
                            {s.descricao && <p className="text-sm text-slate-500 font-medium italic mt-1 leading-tight">{s.descricao}</p>}
                            <div className="flex justify-between items-center mt-2">
                              <p className="text-xs font-bold text-indigo-600 uppercase tracking-widest">{streetProds.length} SKUs Alocados</p>
                              {streetProds.length > 0 && (
                                <button 
                                  onClick={() => setExpandedStreet(isExpanded ? null : s.id)}
                                  className="text-[10px] font-black uppercase text-indigo-500 hover:text-indigo-700 transition-colors flex items-center gap-1"
                                >
                                  {isExpanded ? 'OCULTAR ITENS' : 'VER ITENS'}
                                  {isExpanded ? <Icons.ChevronUp size={14} /> : <Icons.ChevronDown size={14} />}
                                </button>
                              )}
                            </div>
                         </div>
                         
                         {isExpanded && streetProds.length > 0 && (
                           <div className="mt-2 border-t border-slate-100 pt-4 flex flex-col gap-2 max-h-60 overflow-y-auto pr-2 custom-scrollbar">
                             {streetProds.map(p => (
                               <div key={p.id} className="flex justify-between items-center p-2 bg-slate-50 rounded-lg border border-slate-100">
                                 <div className="flex flex-col">
                                   <span className="text-xs font-black text-slate-800">{p.sku_principal}</span>
                                   <span className="text-[10px] font-bold text-slate-500 truncate max-w-[150px]">{p.nome}</span>
                                 </div>
                                 <div className="flex flex-col items-end">
                                   <span className="text-[10px] font-black text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md">
                                     P{p.numero} / N{p.nivel}{p.lado ? ` (${p.lado})` : ''}
                                   </span>
                                   <span className="text-[9px] font-bold text-slate-400 mt-1">QTD: {p.ultima_contagem}</span>
                                 </div>
                               </div>
                             ))}
                           </div>
                         )}
                      </div>
                    );
                  })}
                  {streets.length === 0 && <div className="col-span-full py-10 text-center text-slate-400 font-bold uppercase text-xs italic">Nenhuma rua cadastrada</div>}
               </div>
            </div>
          )}

          {view === 'report' && (
            <div className="space-y-6 print:space-y-0 print:block">
               <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 print:hidden">
                  <div>
                    <h2 className="text-2xl font-black uppercase tracking-tighter italic">Relatório & Balanço de Estoque</h2>
                    <p className="text-xs font-bold text-slate-400">Consulte datas da última contagem, SKUs atuais e antigos para alinhamento e auditoria.</p>
                  </div>
                  <div className="flex flex-col sm:flex-row items-center gap-2 w-full md:w-auto">
                    <button onClick={handleExportReportCSV} className="btn-action bg-slate-800 text-white border-none px-5 py-4 text-xs font-bold shadow-md hover:bg-slate-900 w-full sm:w-auto flex items-center justify-center gap-2">
                      <Icons.Download size={16} strokeWidth={2.5} /> EXPORTAR CSV
                    </button>
                    <button onClick={() => window.print()} className="btn-action bg-indigo-600 text-white border-none px-6 py-4 shadow-lg shadow-indigo-100 w-full sm:w-auto flex items-center justify-center gap-2">
                      <Icons.Printer size={18} strokeWidth={2.5} /> IMPRIMIR RELATÓRIO
                    </button>
                  </div>
               </div>

               {/* Summary Cards */}
               <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 print:hidden">
                  <div className="card-neo p-4 border-l-4 border-l-indigo-600 flex flex-col justify-between">
                     <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Produtos Exibidos</span>
                     <span className="text-2xl font-black text-slate-900 mt-1">{reportFilteredProds.length} <span className="text-xs font-bold text-slate-400">SKUs</span></span>
                  </div>
                  <div className="card-neo p-4 border-l-4 border-l-emerald-500 flex flex-col justify-between">
                     <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Contados Recentes (&le; 30d)</span>
                     <span className="text-2xl font-black text-emerald-600 mt-1">
                        {reportFilteredProds.filter(p => {
                           const info = formatCountDate(p);
                           return info.ts && (Date.now() - info.ts) <= 30 * 24 * 60 * 60 * 1000;
                        }).length}
                     </span>
                  </div>
                  <div className="card-neo p-4 border-l-4 border-l-rose-500 flex flex-col justify-between">
                     <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Sem Contagem Há +1 Mês / Nunca</span>
                     <span className="text-2xl font-black text-rose-600 mt-1">
                        {reportFilteredProds.filter(p => {
                           const info = formatCountDate(p);
                           return !info.ts || (Date.now() - info.ts) > 30 * 24 * 60 * 60 * 1000;
                        }).length}
                     </span>
                  </div>
               </div>
               
               <div className="card-neo p-4 md:p-6 flex flex-col gap-4 print:shadow-none print:border-none print:p-0">
                  <div className="print:hidden space-y-4">
                     <div className="relative">
                       <Icons.Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={20} strokeWidth={2.5} />
                       <input 
                         type="text" 
                         placeholder="Buscar por nome ou SKU..." 
                         value={search}
                         onChange={e => setSearch(e.target.value)}
                         className="w-full pl-12 pr-4 py-4 bg-slate-50 border-2 border-slate-200 rounded-xl font-bold text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/20 transition-all outline-none"
                       />
                     </div>

                     {/* Filters bar */}
                     <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-200/80">
                        {/* Filter by Inactivity */}
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-1">
                            <Icons.Clock size={12} /> Recência da Contagem
                          </label>
                          <select 
                            value={reportInactivityFilter}
                            onChange={e => setReportInactivityFilter(e.target.value)}
                            className="w-full p-2.5 text-xs font-bold bg-white border border-slate-200 rounded-xl text-slate-700 outline-none focus:border-indigo-500"
                          >
                            <option value="all">Todos os Períodos</option>
                            <option value="recent_30d">Contados nos últimos 30 dias</option>
                            <option value="sem_contagem_1m">Sem contagem há +1 mês (+30d)</option>
                            <option value="sem_contagem_2m">Sem contagem há +2 meses (+60d)</option>
                            <option value="sem_contagem_3m">Sem contagem há +3 meses (+90d)</option>
                            <option value="sem_contagem_6m">Sem contagem há +6 meses (+180d)</option>
                            <option value="never_counted">Nunca contados / Sem registro</option>
                          </select>
                        </div>

                        {/* Filter by Month */}
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-1">
                            <Icons.Calendar size={12} /> Mês Específico
                          </label>
                          <div className="relative flex items-center">
                            <input 
                              type="month"
                              value={reportMonthFilter}
                              onChange={e => setReportMonthFilter(e.target.value)}
                              className="w-full p-2.5 text-xs font-bold bg-white border border-slate-200 rounded-xl text-slate-700 outline-none focus:border-indigo-500"
                            />
                            {reportMonthFilter && (
                              <button 
                                onClick={() => setReportMonthFilter('')}
                                className="absolute right-2 text-slate-400 hover:text-slate-600 p-1"
                                title="Limpar filtro de mês"
                              >
                                <Icons.X size={14} />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Sorting */}
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-1">
                            <Icons.ArrowUpDown size={12} /> Ordenar por
                          </label>
                          <select 
                            value={reportSort}
                            onChange={e => setReportSort(e.target.value)}
                            className="w-full p-2.5 text-xs font-bold bg-white border border-slate-200 rounded-xl text-slate-700 outline-none focus:border-indigo-500"
                          >
                            <option value="name_asc">Nome (A-Z)</option>
                            <option value="date_desc">Contagem mais recente primeiro</option>
                            <option value="date_asc">Contagem mais antiga primeiro</option>
                            <option value="qty_desc">Maior quantidade contada</option>
                            <option value="qty_asc">Menor quantidade contada</option>
                          </select>
                        </div>

                        {/* Checkbox / Clear button */}
                        <div className="flex flex-col justify-end gap-2">
                          <label className="flex items-center gap-2 cursor-pointer py-1">
                            <div className="relative flex items-center">
                              <input 
                                type="checkbox" 
                                checked={filterWithCountOnly}
                                onChange={e => setFilterWithCountOnly(e.target.checked)}
                                className="peer sr-only"
                              />
                              <div className="w-4 h-4 border-2 border-slate-300 rounded peer-checked:bg-indigo-600 peer-checked:border-indigo-600 transition-colors"></div>
                              <Icons.Check size={12} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-white opacity-0 peer-checked:opacity-100 transition-opacity" strokeWidth={3} />
                            </div>
                            <span className="text-[10px] font-bold text-slate-600 select-none uppercase tracking-widest">Qtd Contagem {'>'} 0</span>
                          </label>

                          {(reportInactivityFilter !== 'all' || reportMonthFilter !== '' || reportSort !== 'name_asc' || filterWithCountOnly || search) && (
                             <button 
                               onClick={() => {
                                 setReportInactivityFilter('all');
                                 setReportMonthFilter('');
                                 setReportSort('name_asc');
                                 setFilterWithCountOnly(false);
                                 setSearch('');
                               }}
                               className="text-[10px] font-black text-rose-600 hover:text-rose-700 uppercase tracking-wider flex items-center gap-1 w-fit"
                             >
                               <Icons.XCircle size={12} /> Limpar Filtros
                             </button>
                          )}
                        </div>
                     </div>
                  </div>
                  
                  <div className="hidden print:block mb-6">
                    <h1 className="text-3xl font-black uppercase italic mb-2">WMS Mapa Estoque</h1>
                    <h2 className="text-xl font-bold text-slate-600 uppercase">Relatório de Inventário & Datas de Contagem</h2>
                    <p className="text-sm font-bold text-slate-400 mt-1">Data de Emissão: {new Date().toLocaleDateString()}</p>
                  </div>

                  <div className="overflow-x-auto print:overflow-visible">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b-2 border-slate-200">
                          <th className="py-3 px-4 font-black uppercase text-xs tracking-widest text-slate-500">SKU Atual</th>
                          <th className="py-3 px-4 font-black uppercase text-xs tracking-widest text-amber-600">SKU Antigo / Cód. Fornecedor</th>
                          <th className="py-3 px-4 font-black uppercase text-xs tracking-widest text-slate-500">Nome / Localização</th>
                          <th className="py-3 px-4 font-black uppercase text-xs tracking-widest text-slate-500 text-center">Última Contagem (Qtd)</th>
                          <th className="py-3 px-4 font-black uppercase text-xs tracking-widest text-slate-500 text-center">Data da Contagem</th>
                          <th className="py-3 px-4 font-black uppercase text-xs tracking-widest text-blue-600 text-center">Estoque ERP (Bling)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reportFilteredProds.map(p => {
                          const dateInfo = formatCountDate(p);
                          const oldSku = p.codigo_fornecedor || p.extras || '';
                          return (
                            <tr key={p.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50 transition-colors print:border-b print:border-slate-300 print:break-inside-avoid">
                              <td className="py-3 px-4">
                                <div className="flex flex-col gap-1">
                                  <span className="font-black text-sm text-slate-800">{p.sku_principal}</span>
                                  {isCompositionProduct(p) && (
                                    <span className="text-[9px] font-black text-purple-700 bg-purple-100 border border-purple-300 px-2 py-0.5 rounded-md w-fit flex items-center gap-1">
                                      <Icons.Layers size={10} className="text-purple-600" /> COMPOSIÇÃO (KIT)
                                    </span>
                                  )}
                                  {skuConflictMap.has((p.sku_principal || '').trim().toLowerCase()) && (
                                    <span className="text-[9px] font-black text-rose-700 bg-rose-100 border border-rose-300 px-2 py-0.5 rounded-md w-fit flex items-center gap-1">
                                      <Icons.AlertTriangle size={10} className="text-rose-600" /> SKU Duplicado (Nome Dif.)
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono font-bold text-xs">
                                {oldSku ? (
                                  <span className="bg-amber-50 text-amber-800 border border-amber-200/80 px-2 py-1 rounded-md inline-block">
                                    {oldSku}
                                  </span>
                                ) : (
                                  <span className="text-slate-300">-</span>
                                )}
                              </td>
                              <td className="py-3 px-4">
                                <span className="font-bold text-sm text-slate-700">{p.nome}</span>
                                {(p.id_rua || (p.extras && p.extras !== oldSku)) && (
                                  <div className="flex flex-col mt-1 gap-1">
                                    {p.extras && p.extras !== oldSku && <span className="text-[10px] font-bold text-slate-400">{p.extras}</span>}
                                    {p.id_rua && (
                                      <span className="text-[10px] inline-flex items-center gap-1 font-bold text-indigo-600 w-fit">
                                        <Icons.MapPin size={10} strokeWidth={3} />
                                        RUA {streets.find(s => s.id === p.id_rua)?.nome || '?'} - P{p.numero}/N{p.nivel}{p.lado ? ` (${p.lado})` : ''}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 font-black text-lg text-slate-900 text-center">{p.ultima_contagem !== undefined ? p.ultima_contagem : '-'}</td>
                              <td className="py-3 px-4 text-center">
                                <div className="flex flex-col items-center gap-1">
                                  <span className="text-xs font-bold text-slate-700">{dateInfo.formatted}</span>
                                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-md border ${dateInfo.textClass}`}>
                                    {dateInfo.relative}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 px-4 font-black text-lg text-indigo-600 text-center">{p.estoque_bling !== undefined ? p.estoque_bling : '-'}</td>
                            </tr>
                          );
                        })}
                        {reportFilteredProds.length === 0 && (
                          <tr>
                            <td colSpan={6} className="py-12 text-center text-slate-400 font-bold uppercase text-xs italic">Nenhum produto encontrado com os filtros selecionados</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
               </div>
            </div>
          )}

          {view === 'bling' && currentUser?.role === 'admin' && (
            <div className="space-y-6">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <h2 className="text-2xl font-black uppercase tracking-tighter italic">Integração Bling</h2>
              </div>
              
              <div className="card-neo p-6 space-y-6 max-w-2xl">
                <div>
                  <h3 className="font-bold text-lg text-slate-800">Configurar Acesso</h3>
                  <p className="text-sm text-slate-500 mt-1">Insira suas credenciais do aplicativo Bling (API v3) para sincronizar seus produtos e estoque.</p>
                  <div className="mt-3 p-3 bg-indigo-50 border border-indigo-200 rounded-xl space-y-2 text-xs text-indigo-900">
                    <p className="font-bold flex items-center gap-2 text-indigo-700">
                      <Icons.Info size={16} /> URLs de Configuração no Aplicativo Bling (API v3):
                    </p>
                    <div className="space-y-1">
                      <p className="font-semibold text-[11px] text-slate-600">
                        • <strong>URL de Redirecionamento (Callback OAuth):</strong>
                      </p>
                      <code className="block p-2 bg-white rounded border border-indigo-200 text-indigo-950 font-mono text-[11px] select-all">
                        {window.location.origin}/
                      </code>
                    </div>
                    <div className="space-y-1 pt-1">
                      <p className="font-semibold text-[11px] text-slate-600">
                        • <strong>URL do Webhook (Notificações do Bling):</strong>
                      </p>
                      <code className="block p-2 bg-white rounded border border-indigo-200 text-emerald-700 font-mono text-[11px] select-all">
                        {window.location.origin}/api/bling-webhook
                      </code>
                    </div>
                  </div>
                </div>
                
                <div className="space-y-4">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black tracking-widest text-slate-400 uppercase">Client ID</label>
                    <input 
                      value={blingClientId} 
                      onChange={e => setBlingClientId(e.target.value)}
                      className="w-full bg-slate-50 border-2 border-slate-100 rounded-xl px-4 py-3 font-bold focus:border-indigo-500 outline-none" 
                      placeholder="Client ID gerado no Bling"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black tracking-widest text-slate-400 uppercase">Client Secret</label>
                    <input 
                      value={blingClientSecret} 
                      onChange={e => setBlingClientSecret(e.target.value)}
                      className="w-full bg-slate-50 border-2 border-slate-100 rounded-xl px-4 py-3 font-bold focus:border-indigo-500 outline-none" 
                      placeholder="Client Secret gerado no Bling"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black tracking-widest text-slate-400 uppercase">Depósito Alvo no Bling (Opcional)</label>
                    <input 
                      value={blingDepositName} 
                      onChange={e => {
                        setBlingDepositName(e.target.value);
                        localStorage.setItem('wms_bling_deposit', e.target.value);
                      }}
                      className="w-full bg-slate-50 border-2 border-slate-100 rounded-xl px-4 py-3 font-bold focus:border-indigo-500 outline-none" 
                      placeholder="Deixe em branco para usar o Depósito Padrão do Bling"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-4 pt-4">
                  <button 
                    className="btn-action bg-indigo-600 hover:bg-indigo-700 text-white w-full py-4 border-none flex-1 justify-center whitespace-nowrap shadow-md"
                    onClick={handleAuthorizeBling}
                  >
                    <Icons.Link size={18} /> AUTORIZAR COM BLING
                  </button>
                  <button 
                    className="btn-action bg-slate-900 hover:bg-slate-800 text-white w-full py-4 border-none flex-1 justify-center whitespace-nowrap flex-col gap-1 shadow-md"
                    onClick={() => setSyncModalState(prev => ({ ...prev, isOpen: true }))}
                    disabled={syncingBling}
                  >
                    <div className="flex items-center gap-2">
                       {syncingBling ? <Icons.Loader className="animate-spin" size={18} /> : <Icons.RefreshCw size={18} />} 
                       SINCRONIZAR TUDO COM BLING
                    </div>
                    <span className="text-[10px] text-indigo-300 font-bold tracking-widest uppercase">
                      {syncingBling ? (syncProgress || 'Sincronizando...') : 'Abrir Painel de Sincronização'}
                    </span>
                  </button>
                </div>
              </div>

              {/* CARD DE ATUALIZAÇÃO RÁPIDA DE SALDOS DE ESTOQUE */}
              <div className="card-neo p-6 space-y-4 max-w-2xl bg-indigo-500/10 border-2 border-indigo-500/30">
                <div className="flex items-start gap-3">
                  <div className="p-3 bg-indigo-600 text-white rounded-xl shrink-0 shadow-md">
                    <Icons.Package size={24} className={syncingBling ? "animate-spin" : ""} />
                  </div>
                  <div>
                    <h3 className="font-black text-lg text-slate-800 uppercase tracking-tight flex items-center gap-2">
                      Atualizar Apenas Saldos de Estoque (Bling)
                    </h3>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      Consulta a API de saldos do Bling (Depósito <strong>{blingDepositName.trim() || 'Padrão'}</strong>) e atualiza imediatamente as quantidades de estoque de todos os produtos cadastrados. Super rápido!
                    </p>
                  </div>
                </div>

                <button 
                  className="btn-action bg-indigo-600 text-white w-full py-4 border-none justify-center font-black text-sm shadow-lg hover:bg-indigo-700 transition-all flex items-center gap-2"
                  onClick={handleSyncStockBalancesOnly}
                  disabled={syncingBling}
                >
                  <Icons.RefreshCw size={20} className={syncingBling ? "animate-spin" : ""} />
                  {syncingBling ? "ATUALIZANDO SALDOS..." : "SINCRONIZAR SALDOS DE ESTOQUE AGORA"}
                </button>
              </div>

              {/* CARD DE SINCRONIZAÇÃO EM LOTE DOS PRODUTOS CONTADOS HOJE */}
              <div className="card-neo p-6 space-y-4 max-w-2xl bg-emerald-500/10 border-2 border-emerald-500/30">
                <div className="flex items-start gap-3">
                  <div className="p-3 bg-emerald-500 text-white rounded-xl shrink-0 shadow-md">
                    <Icons.RefreshCw size={24} className={syncingBling ? "animate-spin" : ""} />
                  </div>
                  <div>
                    <h3 className="font-black text-lg text-slate-800 uppercase tracking-tight flex items-center gap-2">
                      Substituir SKUs no Bling (Contados Hoje)
                    </h3>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      Substitui no Bling o SKU antigo pelo <strong>Novo SKU Principal</strong> e vincula o <strong>Código do Fornecedor</strong> para todos os produtos contados no dia de hoje. Não cria produtos duplicados!
                    </p>
                  </div>
                </div>

                <button 
                  className="btn-action bg-emerald-600 text-white w-full py-4 border-none justify-center font-black text-sm shadow-lg hover:bg-emerald-700 transition-all flex items-center gap-2"
                  onClick={handleSyncTodayBlingProducts}
                  disabled={syncingBling}
                >
                  <Icons.Upload size={20} />
                  {syncingBling && syncProgress ? syncProgress : "ATUALIZAR SKUS DOS CONTADOS HOJE NO BLING"}
                </button>
              </div>
            </div>
          )}

          {showSkuGeneratorModal && (
            <SkuGeneratorModal
              products={prods}
              onClose={() => setShowSkuGeneratorModal(false)}
              onApplySKUs={handleApplyBulkSKUs}
            />
          )}

          {compositionModal.isOpen && compositionModal.product && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[350] flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
              <div className="bg-white rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl border border-slate-100 flex flex-col max-h-[90vh]">
                <div className="bg-gradient-to-r from-purple-700 to-indigo-700 text-white p-6 relative">
                  <button 
                    onClick={() => setCompositionModal(prev => ({ ...prev, isOpen: false }))}
                    className="absolute top-5 right-5 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all"
                  >
                    <Icons.X size={18} />
                  </button>
                  <div className="flex items-center gap-3 mb-2">
                    <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center backdrop-blur-md">
                      <Icons.Layers size={22} className="text-purple-100" />
                    </div>
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-widest text-purple-200 bg-purple-900/40 px-2 py-0.5 rounded border border-purple-400/30">
                        Anúncio Composto / Kit Bling
                      </span>
                      <h3 className="text-xl font-black tracking-tight leading-tight mt-0.5">
                        Alerta de Composição de Produto
                      </h3>
                    </div>
                  </div>
                  <p className="text-xs text-purple-100/90 font-medium">
                    {compositionModal.product.nome} &bull; SKU: <span className="font-mono font-bold bg-white/10 px-1.5 py-0.5 rounded">{compositionModal.product.sku_principal}</span>
                  </p>
                </div>

                <div className="p-6 space-y-5 overflow-y-auto flex-1">
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-amber-900 text-xs space-y-2">
                    <div className="flex items-center gap-2 font-black uppercase tracking-wider text-amber-800">
                      <Icons.AlertTriangle size={16} className="text-amber-600 flex-shrink-0" />
                      ⚠️ Atenção ao Alterar Anúncio com Composição
                    </div>
                    <p className="leading-relaxed font-medium">
                      Este item é uma <strong>Composição (Kit / Produto Estruturado)</strong> no Bling. Alterar o estoque diretamente na composição pode causar falhas no Bling ou manter desatualizado o estoque dos produtos individuais que compõem este kit.
                    </p>
                    <p className="font-semibold text-amber-800">
                      Você pode mapear e atualizar os componentes abaixo ou prosseguir enviando o saldo no anúncio composto.
                    </p>
                  </div>

                  {compositionModal.loading ? (
                    <div className="py-8 text-center space-y-3">
                      <Icons.Loader2 size={32} className="animate-spin text-purple-600 mx-auto" />
                      <p className="text-sm font-bold text-slate-600">
                        Consultando estrutura e componentes da composição no Bling...
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                          <Icons.Package size={14} className="text-purple-600" />
                          Componentes Mapeados no Bling ({compositionModal.components.length})
                        </h4>
                        {compositionModal.overrideCount !== undefined && (
                          <span className="text-xs font-black text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200">
                            Contagem Solicitada: {compositionModal.overrideCount} Kits
                          </span>
                        )}
                      </div>

                      {compositionModal.components.length > 0 ? (
                        <div className="space-y-2 max-h-72 overflow-y-auto pr-1 custom-scrollbar">
                          {compositionModal.components.map((comp: any, idx: number) => {
                            const compSku = comp.produto?.codigo || 'N/A';
                            const compName = comp.produto?.nome || 'Componente';
                            const compQty = comp.quantidade || 1;
                            const totalNeeded = (compositionModal.overrideCount !== undefined ? compositionModal.overrideCount : (compositionModal.product?.ultima_contagem || 0)) * compQty;
                            
                            const localMatch = prods.find(p => (comp.produto?.id && String(p.id_bling) === String(comp.produto.id)) || (compSku !== 'SEM SKU' && p.sku_principal?.trim().toLowerCase() === compSku.trim().toLowerCase()));

                            const handleEditComponentItem = () => {
                              setCompositionModal(prev => ({ ...prev, isOpen: false }));
                              if (localMatch) {
                                setEditItem(localMatch);
                                setClonedProduct(null);
                                setShowProdModal(true);
                                showToast(`✏️ Abrindo edição do item do kit: ${localMatch.sku_principal}`);
                              } else {
                                const tempItem: Product = {
                                  id: 'new_comp_' + Date.now(),
                                  sku_principal: compSku,
                                  nome: compName,
                                  id_bling: String(comp.produto?.id || ''),
                                  estoque_bling: 0,
                                  ultima_contagem: 0,
                                  id_rua: '',
                                  numero: 0,
                                  nivel: 1,
                                  lado: '',
                                  extras: '',
                                  codigo_fornecedor: ''
                                };
                                setEditItem(tempItem);
                                setClonedProduct(null);
                                setShowProdModal(true);
                                showToast(`📝 Abrindo formulário para cadastrar localização do item: ${compSku}`);
                              }
                            };

                            return (
                              <div key={idx} className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-purple-50/50 hover:border-purple-200 transition-all">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2 mb-1">
                                    <button
                                      type="button"
                                      onClick={handleEditComponentItem}
                                      title="Clique para editar este item individual no estoque"
                                      className="text-[11px] font-mono font-black text-indigo-700 bg-indigo-100 hover:bg-indigo-200 px-2 py-0.5 rounded-lg border border-indigo-300 flex items-center gap-1 transition-all"
                                    >
                                      <Icons.Pencil size={11} className="text-indigo-600" />
                                      SKU: {compSku}
                                    </button>
                                    <span className="text-[10px] font-bold text-slate-600 bg-slate-200/80 px-2 py-0.5 rounded-lg">
                                      {compQty} un por Kit
                                    </span>
                                  </div>
                                  <p className="text-xs font-bold text-slate-800 line-clamp-1">{compName}</p>
                                  {localMatch ? (
                                    <p className="text-[10px] text-emerald-700 font-semibold mt-0.5 flex items-center gap-1">
                                      <Icons.CheckCircle2 size={11} className="text-emerald-600 shrink-0" />
                                      Localizado na Rua {streets.find(s => String(s.id) === String(localMatch.id_rua))?.nome || localMatch.id_rua || 'N/A'} - P{localMatch.numero} / N{localMatch.nivel} (Estoque: {localMatch.estoque_bling || 0})
                                    </p>
                                  ) : (
                                    <p className="text-[10px] text-amber-700 font-semibold mt-0.5 flex items-center gap-1">
                                      <Icons.AlertCircle size={11} className="text-amber-600 shrink-0" />
                                      Não cadastrado localmente &bull; Clique para cadastrar no mapa
                                    </p>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={handleEditComponentItem}
                                    className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-black text-[10px] uppercase rounded-xl flex items-center gap-1 transition-all shadow-sm"
                                    title="Editar cadastro / localização deste item real"
                                  >
                                    <Icons.Pencil size={12} className="text-indigo-600" />
                                    Editar Item
                                  </button>

                                  <button
                                    type="button"
                                    onClick={async () => {
                                      if (localMatch) {
                                        await handleSyncItemBling(localMatch, totalNeeded, true);
                                      } else if (comp.produto?.id) {
                                        try {
                                          const { fetchBlingDeposits, postBlingStock } = await import('./services/bling');
                                          const depositos = await fetchBlingDeposits();
                                          const targetDep = findTargetBlingDeposit(depositos, blingDepositName) || depositos[0];
                                          if (targetDep) {
                                            await postBlingStock(comp.produto.id, targetDep.id, totalNeeded, `Componente do kit ${compositionModal.product?.sku_principal}`);
                                            showToast(`✅ Estoque de ${compName} enviado para o Bling (${totalNeeded} un)!`);
                                          }
                                        } catch (err: any) {
                                          showToast(`Erro ao atualizar componente: ${err.message}`);
                                        }
                                      }
                                    }}
                                    className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-[10px] uppercase rounded-xl flex items-center gap-1.5 shadow-sm transition-all"
                                  >
                                    <Icons.Send size={12} />
                                    Lançar {totalNeeded} un
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center text-xs text-slate-500 font-medium">
                          Nenhum componente foi retornado automaticamente pelo Bling para esta composição.
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="bg-slate-50 border-t border-slate-200 p-4 flex flex-col sm:flex-row gap-2 justify-end">
                  <button
                    onClick={() => setCompositionModal(prev => ({ ...prev, isOpen: false }))}
                    className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-black text-xs uppercase rounded-xl transition-all"
                  >
                    Cancelar
                  </button>

                  {compositionModal.components.length > 0 && (
                    <button
                      onClick={async () => {
                        let successCount = 0;
                        const kitQty = compositionModal.overrideCount !== undefined ? compositionModal.overrideCount : (compositionModal.product?.ultima_contagem || 0);
                        for (const comp of compositionModal.components) {
                          const compSku = comp.produto?.codigo;
                          const compQty = comp.quantidade || 1;
                          const totalNeeded = kitQty * compQty;
                          const localMatch = prods.find(p => p.sku_principal?.trim().toLowerCase() === compSku?.trim().toLowerCase());
                          
                          if (localMatch) {
                            await handleSyncItemBling(localMatch, totalNeeded, true);
                            successCount++;
                          } else if (comp.produto?.id) {
                            try {
                              const { fetchBlingDeposits, postBlingStock } = await import('./services/bling');
                              const depositos = await fetchBlingDeposits();
                              const targetDep = findTargetBlingDeposit(depositos, blingDepositName) || depositos[0];
                              if (targetDep) {
                                await postBlingStock(comp.produto.id, targetDep.id, totalNeeded, `Componente do kit ${compositionModal.product?.sku_principal}`);
                                successCount++;
                              }
                            } catch (err) {}
                          }
                        }
                        showToast(`✅ Atualizados ${successCount} componentes da composição!`);
                        setCompositionModal(prev => ({ ...prev, isOpen: false }));
                      }}
                      className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs uppercase rounded-xl flex items-center justify-center gap-2 shadow-md transition-all"
                    >
                      <Icons.PackageCheck size={16} />
                      Atualizar Todos os Componentes ({compositionModal.components.length})
                    </button>
                  )}

                  <button
                    onClick={() => {
                      if (compositionModal.product) {
                        handleSyncItemBling(compositionModal.product, compositionModal.overrideCount, true);
                      }
                    }}
                    className="px-4 py-2.5 bg-purple-700 hover:bg-purple-800 text-white font-black text-xs uppercase rounded-xl flex items-center justify-center gap-2 shadow-md transition-all"
                  >
                    <Icons.Send size={16} />
                    Enviar no Kit (Item Composto)
                  </button>
                </div>
              </div>
            </div>
          )}

          <BlingSyncModal
            isOpen={syncModalState.isOpen}
            onClose={() => setSyncModalState(prev => ({ ...prev, isOpen: false }))}
            isSyncing={syncingBling}
            step={syncModalState.step}
            progressPercent={syncModalState.progressPercent}
            currentMessage={syncModalState.currentMessage}
            logs={syncModalState.logs}
            stats={syncModalState.stats}
            syncKits={syncModalState.syncKits}
            setSyncKits={v => setSyncModalState(prev => ({ ...prev, syncKits: v }))}
            syncRemoved={syncModalState.syncRemoved}
            setSyncRemoved={v => setSyncModalState(prev => ({ ...prev, syncRemoved: v }))}
            onStartSync={() => handleFullBlingSync(false)}
            onStartKitsOnly={() => handleFullBlingSync(true)}
            onStartStockOnly={handleSyncStockBalancesOnly}
          />

          {confirmDialog.isOpen && (
            <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[400] flex items-center justify-center p-4">
              <div className="bg-white rounded-3xl w-full max-w-sm overflow-hidden shadow-2xl border border-slate-100 animate-in fade-in zoom-in duration-200">
                <div className="p-6 text-center space-y-4">
                  <div className="w-16 h-16 bg-rose-100 rounded-full flex items-center justify-center mx-auto mb-2">
                    <Icons.AlertTriangle size={32} className="text-rose-600" />
                  </div>
                  <h3 className="text-xl font-black text-slate-800 uppercase tracking-tight">Confirmação</h3>
                  <p className="text-sm font-bold text-slate-500">{confirmDialog.message}</p>
                </div>
                <div className="flex border-t border-slate-100">
                  <button 
                    onClick={() => setConfirmDialog({ isOpen: false, message: '', onConfirm: () => {} })}
                    className="flex-1 py-4 text-sm font-black text-slate-500 hover:bg-slate-50 transition-colors uppercase tracking-wider"
                  >
                    Cancelar
                  </button>
                  <div className="w-px bg-slate-100"></div>
                  <button 
                    onClick={() => {
                      confirmDialog.onConfirm();
                      setConfirmDialog({ isOpen: false, message: '', onConfirm: () => {} });
                    }}
                    className="flex-1 py-4 text-sm font-black text-rose-600 hover:bg-rose-50 transition-colors uppercase tracking-wider"
                  >
                    Confirmar
                  </button>
                </div>
              </div>
            </div>
          )}

        </div>
      </main>
    </div>
  );
};

export default App;
