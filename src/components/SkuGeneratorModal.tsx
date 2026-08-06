import React, { useState } from 'react';
import * as Icons from 'lucide-react';
import { Product } from '../types';
import { generateStandardizedSKU, generateBatchSKUs, generateLocalFallbackSKU, SKU_SYSTEM_INSTRUCTION } from '../services/skuGenerator';

interface SkuGeneratorModalProps {
  products: Product[];
  onClose: () => void;
  onApplySKUs: (updates: { id: string; oldSku: string; newSku: string }[]) => Promise<void>;
}

export const SkuGeneratorModal: React.FC<SkuGeneratorModalProps> = ({
  products,
  onClose,
  onApplySKUs,
}) => {
  const [activeTab, setActiveTab] = useState<'batch' | 'sandbox'>('batch');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  
  // Results map: productId -> { newSku, oldSku, tipo }
  const [generatedResults, setGeneratedResults] = useState<Record<string, { oldSku: string; newSku: string; tipo?: string }>>({});

  // Per-item or global 'isOriginal' selection state
  const [isOriginalMap, setIsOriginalMap] = useState<Record<string, boolean>>({});
  const [isGlobalOriginal, setIsGlobalOriginal] = useState(false);

  // Sandbox state
  const [sandboxInput, setSandboxInput] = useState('Kit Instalação Vaso Ligação Cromada Metal + Anel + Parafusos');
  const [sandboxIsOriginal, setSandboxIsOriginal] = useState(false);
  const [sandboxOutput, setSandboxOutput] = useState<{ sku: string; oldSku: string } | null>(null);
  const [sandboxLoading, setSandboxLoading] = useState(false);

  const filteredProds = products.filter(p => {
    if (p.nome?.startsWith('[EXCLUÍDO]')) return false;
    const term = search.toLowerCase().trim();
    if (!term) return true;
    return (
      (p.nome || '').toLowerCase().includes(term) ||
      (p.sku_principal || '').toLowerCase().includes(term) ||
      (p.codigo_fornecedor || '').toLowerCase().includes(term)
    );
  });

  const handleSelectAll = () => {
    if (selectedIds.length === filteredProds.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredProds.map(p => p.id));
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds(prev => 
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  const handleGenerateBatch = async () => {
    const toProcess = products.filter(p => selectedIds.includes(p.id));
    if (toProcess.length === 0) return;

    setLoading(true);
    try {
      const results = await generateBatchSKUs(
        toProcess.map(p => ({
          id: p.id,
          nome: p.nome,
          sku_principal: p.sku_principal,
          isOriginal: isOriginalMap[p.id] !== undefined ? isOriginalMap[p.id] : isGlobalOriginal
        }))
      );

      const newMap: Record<string, { oldSku: string; newSku: string; tipo?: string }> = { ...generatedResults };
      for (const res of results) {
        newMap[res.id] = {
          oldSku: res.old_sku,
          newSku: res.new_sku,
          tipo: res.tipo
        };
      }
      setGeneratedResults(newMap);
    } catch (err) {
      console.error("Erro ao gerar SKUs:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateSingle = async (p: Product) => {
    setLoading(true);
    try {
      const isOrig = isOriginalMap[p.id] !== undefined ? isOriginalMap[p.id] : isGlobalOriginal;
      const newSku = await generateStandardizedSKU(p.nome, isOrig);
      setGeneratedResults(prev => ({
        ...prev,
        [p.id]: {
          oldSku: p.sku_principal,
          newSku: newSku
        }
      }));
    } finally {
      setLoading(false);
    }
  };

  const handleApply = async () => {
    const itemsToApply = Object.entries(generatedResults).map(([id, val]) => ({
      id,
      oldSku: val.oldSku,
      newSku: val.newSku
    }));

    if (itemsToApply.length === 0) return;

    setSaving(true);
    try {
      await onApplySKUs(itemsToApply);
      onClose();
    } catch (err) {
      console.error("Erro ao aplicar SKUs:", err);
    } finally {
      setSaving(false);
    }
  };

  const handleTestSandbox = async () => {
    if (!sandboxInput.trim()) return;
    setSandboxLoading(true);
    try {
      const result = await generateStandardizedSKU(sandboxInput, sandboxIsOriginal);
      setSandboxOutput({
        sku: result,
        oldSku: 'OLD-SKU-123'
      });
    } finally {
      setSandboxLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-4xl rounded-[2rem] shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-gradient-to-r from-slate-900 to-indigo-950 text-white">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-indigo-600/30 rounded-2xl border border-indigo-500/30">
              <Icons.Sparkles className="w-6 h-6 text-indigo-400" strokeWidth={2.5} />
            </div>
            <div>
              <h3 className="text-xl font-black uppercase italic tracking-tighter">Gerador de SKUs Logísticos</h3>
              <p className="text-xs font-semibold text-indigo-200">
                Gere SKUs padronizados com IA. O SKU antigo é preservado como Código do Fornecedor.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-2 rounded-xl">
            <Icons.X size={24} strokeWidth={2.5} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-6">
          <button
            onClick={() => setActiveTab('batch')}
            className={`py-3 px-5 text-xs font-black uppercase tracking-wider border-b-2 flex items-center gap-2 transition-all ${
              activeTab === 'batch'
                ? 'border-indigo-600 text-indigo-600 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Icons.Layers size={16} /> Padronizar Produtos do Estoque ({filteredProds.length})
          </button>
          <button
            onClick={() => setActiveTab('sandbox')}
            className={`py-3 px-5 text-xs font-black uppercase tracking-wider border-b-2 flex items-center gap-2 transition-all ${
              activeTab === 'sandbox'
                ? 'border-indigo-600 text-indigo-600 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Icons.Terminal size={16} /> Testador Manual (Sandbox IA)
          </button>
        </div>

        {/* Tab 1: Batch SKU Generator */}
        {activeTab === 'batch' && (
          <div className="p-6 overflow-y-auto custom-scrollbar flex-1 space-y-4">
            {/* Search and Action Bar */}
            <div className="flex flex-col md:flex-row items-center justify-between gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <div className="relative w-full md:w-72">
                <Icons.Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} strokeWidth={2.5} />
                <input
                  type="text"
                  placeholder="Buscar por nome ou SKU..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="w-full pl-11 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 w-full md:w-auto justify-end">
                <label className="flex items-center gap-2 cursor-pointer bg-amber-50/80 px-3 py-2 rounded-xl border border-amber-200 text-xs font-bold text-amber-900 hover:bg-amber-100 select-none transition-colors">
                  <input
                    type="checkbox"
                    checked={isGlobalOriginal}
                    onChange={e => {
                      const val = e.target.checked;
                      setIsGlobalOriginal(val);
                      const newMap: Record<string, boolean> = {};
                      filteredProds.forEach(p => { newMap[p.id] = val; });
                      setIsOriginalMap(newMap);
                    }}
                    className="rounded border-amber-300 text-amber-600 focus:ring-amber-500 w-4 h-4 cursor-pointer"
                  />
                  <span className="flex items-center gap-1">
                    <Icons.ShieldCheck size={16} className="text-amber-600 shrink-0" />
                    <span>Este(s) Item(ns) é/são Original(is)? (Sem -GEN)</span>
                  </span>
                </label>

                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="px-3 py-2 text-xs font-black uppercase text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-100"
                >
                  {selectedIds.length === filteredProds.length ? 'Desmarcar Todos' : 'Selecionar Todos'}
                </button>

                <button
                  type="button"
                  disabled={selectedIds.length === 0 || loading}
                  onClick={handleGenerateBatch}
                  className="px-5 py-2.5 bg-indigo-600 text-white font-black text-xs uppercase tracking-wider rounded-xl shadow-lg shadow-indigo-200 hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2"
                >
                  {loading ? (
                    <>
                      <Icons.RefreshCw className="animate-spin" size={16} /> Gerando com IA...
                    </>
                  ) : (
                    <>
                      <Icons.Sparkles size={16} /> Gerar SKUs Selecionados ({selectedIds.length})
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Instruction Notice */}
            <div className="p-4 bg-indigo-50/80 rounded-2xl border border-indigo-100 flex items-start gap-3">
              <Icons.Info size={20} className="text-indigo-600 shrink-0 mt-0.5" />
              <div className="text-xs text-indigo-900 space-y-1">
                <p className="font-bold uppercase tracking-wider">Como funciona a transformação de SKU:</p>
                <p>
                  1. O <strong>SKU Antigo</strong> de cada produto é movido para o campo <strong>Código do Fornecedor / Vínculos</strong>.
                </p>
                <p>
                  2. Marque a caixinha <strong>"É Original"</strong> para produtos originais de marca para <u>NÃO incluir o sufixo -GEN</u>. As cores e modelos são mantidos.
                </p>
              </div>
            </div>

            {/* Table */}
            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <div className="max-h-96 overflow-y-auto custom-scrollbar">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-200 text-[10px] font-black uppercase tracking-widest text-slate-500">
                    <tr>
                      <th className="py-3 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={selectedIds.length === filteredProds.length && filteredProds.length > 0}
                          onChange={handleSelectAll}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                      </th>
                      <th className="py-3 px-3">Produto</th>
                      <th className="py-3 px-3 text-center">Original?</th>
                      <th className="py-3 px-3">SKU Antigo (Irá p/ Fornecedor)</th>
                      <th className="py-3 px-3">Novo SKU Sugerido (IA)</th>
                      <th className="py-3 px-3 text-center">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredProds.map(p => {
                      const isSelected = selectedIds.includes(p.id);
                      const result = generatedResults[p.id];
                      const isOrig = isOriginalMap[p.id] !== undefined ? isOriginalMap[p.id] : isGlobalOriginal;

                      return (
                        <tr key={p.id} className={`hover:bg-slate-50 transition-colors ${isSelected ? 'bg-indigo-50/30' : ''}`}>
                          <td className="py-3 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleToggleSelect(p.id)}
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-800 max-w-xs">
                            <p className="line-clamp-2">{p.nome}</p>
                            {p.codigo_fornecedor && (
                              <span className="text-[10px] font-semibold text-slate-400 block mt-0.5">
                                Cod. Fornecedor atual: {p.codigo_fornecedor}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={isOrig}
                                onChange={e => {
                                  const val = e.target.checked;
                                  setIsOriginalMap(prev => ({ ...prev, [p.id]: val }));
                                }}
                                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500 w-4 h-4 cursor-pointer"
                              />
                              <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${isOrig ? 'bg-amber-100 text-amber-900 border border-amber-300' : 'bg-slate-100 text-slate-400'}`}>
                                {isOrig ? 'ORIGINAL' : 'GENÉRICO'}
                              </span>
                            </label>
                          </td>
                          <td className="py-3 px-3 font-mono font-bold text-slate-600">
                            <span className="px-2 py-1 bg-slate-100 border border-slate-200 rounded-md">
                              {p.sku_principal}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            {result ? (
                              <div className="space-y-1">
                                <input
                                  type="text"
                                  value={result.newSku}
                                  onChange={e => {
                                    const val = e.target.value.toUpperCase();
                                    setGeneratedResults(prev => ({
                                      ...prev,
                                      [p.id]: { ...prev[p.id], newSku: val }
                                    }));
                                  }}
                                  className="w-full font-mono font-black text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1 text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                                />
                                {result.tipo && (
                                  <span className="text-[9px] font-black uppercase px-2 py-0.5 bg-indigo-100 text-indigo-800 rounded">
                                    {result.tipo}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 italic text-[11px]">Aguardando geração...</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => handleGenerateSingle(p)}
                              disabled={loading}
                              className="p-2 text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors title='Gerar individualmente'"
                            >
                              <Icons.Sparkles size={16} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredProds.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-400 italic font-bold">
                          Nenhum produto encontrado.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Manual Sandbox / Tester */}
        {activeTab === 'sandbox' && (
          <div className="p-6 overflow-y-auto custom-scrollbar flex-1 space-y-6">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
              <label className="text-xs font-black uppercase text-slate-700 tracking-wider block">
                Nome / Descrição do Produto para Testar:
              </label>
              <textarea
                rows={3}
                value={sandboxInput}
                onChange={e => setSandboxInput(e.target.value)}
                placeholder="Ex: Kit Instalação Vaso Ligação Cromada Metal + Anel + Parafusos"
                className="w-full p-4 bg-white border border-slate-200 rounded-xl font-bold text-sm text-slate-800 outline-none focus:border-indigo-500"
              />

              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700 select-none">
                  <input
                    type="checkbox"
                    checked={sandboxIsOriginal}
                    onChange={e => setSandboxIsOriginal(e.target.checked)}
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500 w-4 h-4 cursor-pointer"
                  />
                  <span className="flex items-center gap-1 text-amber-900">
                    <Icons.ShieldCheck size={16} className="text-amber-600" />
                    <span>Este item é ORIGINAL? (Não incluir sufixo -GEN)</span>
                  </span>
                </label>

                <button
                  type="button"
                  onClick={handleTestSandbox}
                  disabled={sandboxLoading || !sandboxInput.trim()}
                  className="px-6 py-3 bg-indigo-600 text-white font-black text-xs uppercase tracking-wider rounded-xl shadow-lg shadow-indigo-200 hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2"
                >
                  {sandboxLoading ? (
                    <>
                      <Icons.RefreshCw className="animate-spin" size={16} /> Processando IA...
                    </>
                  ) : (
                    <>
                      <Icons.Zap size={16} /> Gerar SKU de Teste
                    </>
                  )}
                </button>
              </div>
            </div>

            {sandboxOutput && (
              <div className="p-6 bg-emerald-50 border-2 border-emerald-200 rounded-2xl space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase text-emerald-800 tracking-widest flex items-center gap-2">
                    <Icons.CheckCircle2 size={18} className="text-emerald-600" /> SKU Gerado com Sucesso!
                  </span>
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-3 py-1 rounded-full border border-emerald-200">
                    Padrão Logístico Aprovado
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-4 bg-white rounded-xl border border-emerald-100 shadow-sm">
                    <span className="text-[10px] font-black uppercase text-slate-400 block mb-1">SKU Antigo (Vira Cod. Fornecedor)</span>
                    <span className="font-mono font-bold text-slate-700 text-sm">{sandboxOutput.oldSku}</span>
                  </div>
                  <div className="p-4 bg-white rounded-xl border border-emerald-300 shadow-sm">
                    <span className="text-[10px] font-black uppercase text-emerald-600 block mb-1">Novo SKU Sugerido</span>
                    <span className="font-mono font-black text-emerald-700 text-lg">{sandboxOutput.sku}</span>
                  </div>
                </div>

                <div className="p-4 bg-white/80 rounded-xl text-xs text-slate-600 space-y-1">
                  <p className="font-bold text-slate-800">Regras aplicadas neste SKU:</p>
                  <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                    <li>Utiliza apenas letras maiúsculas, números e hifens (-).</li>
                    <li>
                      Inicia com <strong>KIT</strong> e detalha componentes com abreviações literais (Ex: LIGA, CRO, ANEL, PARAFUSO).
                    </li>
                    <li>Omitiu a quantidade "1X" por ser 1 unidade de cada item.</li>
                    <li>Adicionou o sufixo <strong>-GEN</strong> por se tratar de produto intercambiável.</li>
                  </ul>
                </div>
              </div>
            )}

            {/* Manual Rules Reference */}
            <div className="p-5 bg-slate-900 text-slate-200 rounded-2xl space-y-3">
              <h4 className="text-xs font-black uppercase tracking-wider text-indigo-400 flex items-center gap-2">
                <Icons.BookOpen size={16} /> Manual de Formatação de SKUs
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] leading-relaxed text-slate-300">
                <div className="p-3 bg-slate-800/80 rounded-xl border border-slate-700/50">
                  <p className="font-bold text-white mb-1">Kits Mistos:</p>
                  <p>Unir "KIT" + abreviações literais dos componentes (Ex: LIGA, CRO, PARAFUSO). Omitir "1X" quando for 1un de cada item.</p>
                </div>
                <div className="p-3 bg-slate-800/80 rounded-xl border border-slate-700/50">
                  <p className="font-bold text-white mb-1">Kits Simples (Mesmo Item):</p>
                  <p>Iniciar com "KIT", seguido da quantidade ("5X") e código base (Ex: KIT-5X-CAN-HYDRA-GEN).</p>
                </div>
                <div className="p-3 bg-slate-800/80 rounded-xl border border-slate-700/50">
                  <p className="font-bold text-white mb-1">Sufixo Genérico (-GEN):</p>
                  <p>Obrigatoriamente no final para produtos flutuantes ou marcas variadas do fornecedor.</p>
                </div>
                <div className="p-3 bg-slate-800/80 rounded-xl border border-slate-700/50">
                  <p className="font-bold text-white mb-1">Variação:</p>
                  <p>SKU Pai + variação no final (Ex: CX-10-GV-12-BRA).</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="p-6 border-t border-slate-100 bg-slate-50 flex justify-between items-center">
          <span className="text-xs font-bold text-slate-500">
            {Object.keys(generatedResults).length > 0 
              ? `${Object.keys(generatedResults).length} SKU(s) gerados e prontos para aplicar.` 
              : 'Selecione produtos e clique em "Gerar SKUs Selecionados".'}
          </span>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-3 bg-white text-slate-700 font-black text-xs uppercase tracking-wider rounded-xl border border-slate-200 hover:bg-slate-100"
            >
              Cancelar
            </button>
            {activeTab === 'batch' && (
              <button
                type="button"
                disabled={Object.keys(generatedResults).length === 0 || saving}
                onClick={handleApply}
                className="px-6 py-3 bg-emerald-600 text-white font-black text-xs uppercase tracking-wider rounded-xl shadow-lg shadow-emerald-200 hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-2"
              >
                {saving ? (
                  <>
                    <Icons.RefreshCw className="animate-spin" size={16} /> Salvando...
                  </>
                ) : (
                  <>
                    <Icons.Check size={16} strokeWidth={3} /> Aplicar e Salvar no Estoque ({Object.keys(generatedResults).length})
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
