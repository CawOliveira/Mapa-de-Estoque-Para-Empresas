import React from 'react';
import * as Icons from 'lucide-react';

export interface BlingSyncStats {
  totalBlingProducts: number;
  updatedProducts: number;
  newProducts: number;
  removedProducts: number;
  kitsProcessed: number;
}

export interface BlingSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  isSyncing: boolean;
  step: 'idle' | 'fetching_products' | 'updating_db' | 'fetching_kits' | 'saving_kits' | 'done' | 'error';
  progressPercent: number;
  currentMessage: string;
  logs: string[];
  stats: BlingSyncStats;
  syncKits: boolean;
  setSyncKits: (v: boolean) => void;
  syncRemoved: boolean;
  setSyncRemoved: (v: boolean) => void;
  onStartSync: () => void;
  onStartKitsOnly: () => void;
  onStartStockOnly?: () => void;
}

export const BlingSyncModal: React.FC<BlingSyncModalProps> = ({
  isOpen,
  onClose,
  isSyncing,
  step,
  progressPercent,
  currentMessage,
  logs,
  stats,
  syncKits,
  setSyncKits,
  syncRemoved,
  setSyncRemoved,
  onStartSync,
  onStartKitsOnly,
  onStartStockOnly
}) => {
  if (!isOpen) return null;

  const logsEndRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const getStepStatus = (stepName: 'products' | 'db' | 'kits' | 'saving') => {
    if (step === 'done') return 'completed';
    if (step === 'error') return 'error';

    if (stepName === 'products') {
      if (step === 'fetching_products') return 'active';
      if (['updating_db', 'fetching_kits', 'saving_kits'].includes(step)) return 'completed';
    }
    if (stepName === 'db') {
      if (step === 'updating_db') return 'active';
      if (['fetching_kits', 'saving_kits'].includes(step)) return 'completed';
    }
    if (stepName === 'kits') {
      if (step === 'fetching_kits') return 'active';
      if (step === 'saving_kits') return 'completed';
    }
    if (stepName === 'saving') {
      if (step === 'saving_kits') return 'active';
    }
    return 'pending';
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-6 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-indigo-600/30 border border-indigo-400/30 rounded-2xl text-indigo-400">
              <Icons.RefreshCw className={isSyncing ? "animate-spin" : ""} size={24} />
            </div>
            <div>
              <h2 className="font-black text-xl uppercase tracking-tight italic">
                Sincronização com o Bling
              </h2>
              <p className="text-xs text-slate-300">
                Sincronize o catálogo, atualização de dados, kits e remoções em tempo real
              </p>
            </div>
          </div>
          {!isSyncing && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-white hover:bg-white/10 rounded-xl transition-all"
            >
              <Icons.X size={20} />
            </button>
          )}
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1 custom-scrollbar">
          {/* Options (if idle or done) */}
          {!isSyncing && step !== 'done' && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-4">
              <h3 className="font-bold text-sm text-slate-800 uppercase tracking-wide flex items-center gap-2">
                <Icons.Sliders size={16} className="text-indigo-600" />
                Opções de Sincronização
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <label className="flex items-start gap-3 p-3 bg-white border border-slate-200 rounded-xl cursor-pointer hover:border-indigo-300 transition-all select-none">
                  <input
                    type="checkbox"
                    checked={syncKits}
                    onChange={e => setSyncKits(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                  />
                  <div>
                    <span className="font-bold text-slate-800 block">Sincronizar Kits & Composições</span>
                    <span className="text-[11px] text-slate-500">Busca os componentes e estrutura de cada kit cadastrado no Bling.</span>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3 bg-white border border-slate-200 rounded-xl cursor-pointer hover:border-indigo-300 transition-all select-none">
                  <input
                    type="checkbox"
                    checked={syncRemoved}
                    onChange={e => setSyncRemoved(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                  />
                  <div>
                    <span className="font-bold text-slate-800 block">Marcar Excluídos do Bling</span>
                    <span className="text-[11px] text-slate-500">Identifica produtos desativados/deletados no Bling e marca no catálogo.</span>
                  </div>
                </label>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button
                  type="button"
                  onClick={onStartSync}
                  className="btn-action bg-indigo-600 hover:bg-indigo-700 text-white flex-1 py-3.5 justify-center font-black text-xs uppercase shadow-lg shadow-indigo-600/20"
                >
                  <Icons.Zap size={18} />
                  INICIAR SINCRONIZAÇÃO COMPLETA
                </button>
                {onStartStockOnly && (
                  <button
                    type="button"
                    onClick={onStartStockOnly}
                    className="btn-action bg-emerald-600 hover:bg-emerald-700 text-white py-3.5 justify-center font-black text-xs uppercase shadow-md"
                  >
                    <Icons.RefreshCw size={18} />
                    Atualizar Apenas Estoque
                  </button>
                )}
                <button
                  type="button"
                  onClick={onStartKitsOnly}
                  className="btn-action bg-purple-700 hover:bg-purple-800 text-white py-3.5 justify-center font-black text-xs uppercase shadow-md"
                >
                  <Icons.Layers size={18} />
                  Sincronizar Kits
                </button>
              </div>
            </div>
          )}

          {/* Active Step Progress */}
          {(isSyncing || step === 'done' || step === 'error') && (
            <div className="space-y-5">
              {/* Steps Indicator */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                {[
                  { key: 'products', label: '1. Catálogo Bling', icon: Icons.Package },
                  { key: 'db', label: '2. Banco de Dados', icon: Icons.Database },
                  { key: 'kits', label: '3. Estrutura de Kits', icon: Icons.Layers },
                  { key: 'saving', label: '4. Finalizando', icon: Icons.CheckCircle2 }
                ].map(st => {
                  const status = getStepStatus(st.key as any);
                  let badgeStyle = "bg-slate-100 text-slate-400 border-slate-200";
                  if (status === 'active') badgeStyle = "bg-indigo-600 text-white border-indigo-600 shadow-md shadow-indigo-500/30 animate-pulse";
                  if (status === 'completed') badgeStyle = "bg-emerald-500 text-white border-emerald-500";
                  if (status === 'error') badgeStyle = "bg-red-500 text-white border-red-500";

                  const IconComp = st.icon;

                  return (
                    <div key={st.key} className={`p-2.5 rounded-xl border text-[11px] font-black uppercase flex flex-col items-center justify-center gap-1 transition-all ${badgeStyle}`}>
                      <IconComp size={16} />
                      <span className="line-clamp-1">{st.label}</span>
                    </div>
                  );
                })}
              </div>

              {/* Progress Bar */}
              <div className="space-y-2">
                <div className="flex justify-between items-center text-xs font-bold text-slate-700">
                  <span className="flex items-center gap-2">
                    {isSyncing && <Icons.Loader size={14} className="animate-spin text-indigo-600" />}
                    <span>{currentMessage || 'Aguardando início...'}</span>
                  </span>
                  <span className="font-mono text-indigo-600 font-black">{progressPercent}%</span>
                </div>
                <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden border border-slate-200 p-0.5">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${step === 'done' ? 'bg-emerald-500' : step === 'error' ? 'bg-red-500' : 'bg-gradient-to-r from-indigo-500 to-purple-600'}`}
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>

              {/* Console Log */}
              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider flex items-center justify-between">
                  <span>Log Detalhado em Tempo Real</span>
                  <span className="text-slate-400 font-normal">{logs.length} eventos</span>
                </label>
                <div className="bg-slate-950 text-slate-200 font-mono text-[11px] p-3 rounded-2xl h-44 overflow-y-auto space-y-1 custom-scrollbar border border-slate-800">
                  {logs.length === 0 ? (
                    <p className="text-slate-500 italic">Nenhum log gravado ainda...</p>
                  ) : (
                    logs.map((log, i) => (
                      <p key={i} className="leading-tight break-all">
                        {log}
                      </p>
                    ))
                  )}
                  <div ref={logsEndRef} />
                </div>
              </div>

              {/* Summary stats if done */}
              {step === 'done' && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center gap-2 text-emerald-800 font-black text-sm uppercase">
                    <Icons.CheckCircle size={18} className="text-emerald-600" />
                    Sincronização Concluída com Sucesso!
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                    <div className="bg-white p-2 rounded-xl border border-emerald-200">
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">No Bling</span>
                      <span className="font-black text-slate-800 text-sm">{stats.totalBlingProducts}</span>
                    </div>
                    <div className="bg-white p-2 rounded-xl border border-emerald-200">
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">Novos</span>
                      <span className="font-black text-emerald-600 text-sm">+{stats.newProducts}</span>
                    </div>
                    <div className="bg-white p-2 rounded-xl border border-emerald-200">
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">Atualizados</span>
                      <span className="font-black text-indigo-600 text-sm">{stats.updatedProducts}</span>
                    </div>
                    <div className="bg-white p-2 rounded-xl border border-emerald-200">
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">Kits/Comp.</span>
                      <span className="font-black text-purple-600 text-sm">{stats.kitsProcessed}</span>
                    </div>
                    <div className="bg-white p-2 rounded-xl border border-emerald-200 col-span-2 sm:col-span-1">
                      <span className="text-[10px] text-slate-400 uppercase font-bold block">Excluídos</span>
                      <span className="font-black text-amber-600 text-sm">{stats.removedProducts}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-3">
          {step === 'done' || step === 'error' ? (
            <button
              type="button"
              onClick={onClose}
              className="btn-action bg-slate-900 text-white px-6 py-2.5 text-xs font-black uppercase rounded-xl"
            >
              Concluir e Fechar
            </button>
          ) : !isSyncing ? (
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 text-slate-600 font-bold text-xs uppercase hover:bg-slate-200 rounded-xl transition-colors"
            >
              Cancelar
            </button>
          ) : (
            <span className="text-xs text-slate-400 italic flex items-center gap-2">
              <Icons.ShieldAlert size={14} /> Sincronização em andamento... Por favor, aguarde.
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
