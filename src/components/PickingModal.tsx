import React, { useState, useEffect } from 'react';
import * as Icons from 'lucide-react';
import { Product, Street } from '../types';

interface PickingItem {
  product?: Product;
  suggestion?: Product;
  requestedQuantity: number;
  inputSku: string;
}

interface PickingModalProps {
  items: PickingItem[];
  streets: Street[];
  onClose: () => void;
  onUpdateProduct: (p: Product) => void;
}

export const PickingModal: React.FC<PickingModalProps> = ({ items, streets, onClose, onUpdateProduct }) => {
  const [view, setView] = useState<'table' | 'map'>('table');
  const [selectedPos, setSelectedPos] = useState<PickingItem | null>(null);
  const [newLoc, setNewLoc] = useState({ id_rua: '', numero: 0, nivel: 0, lado: 'A' });

  useEffect(() => {
    if (selectedPos) {
      const prod = selectedPos.product || selectedPos.suggestion;
      setNewLoc({
        id_rua: prod?.id_rua || '',
        numero: prod?.numero || 0,
        nivel: prod?.nivel || 0,
        lado: prod?.lado || 'A'
      });
    }
  }, [selectedPos]);

  const sortedItems = [...items].sort((a, b) => {
    const prodA = a.product || a.suggestion;
    const prodB = b.product || b.suggestion;
    const ruaA = streets.find(s => s.id === prodA?.id_rua)?.nome || '';
    const ruaB = streets.find(s => s.id === prodB?.id_rua)?.nome || '';
    if (ruaA !== ruaB) return ruaA.localeCompare(ruaB);
    return (prodA?.numero || 0) - (prodB?.numero || 0);
  });

  return (
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[500] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-4xl rounded-[2rem] shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col max-h-[90vh]">
        <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
          <h3 className="text-xl font-black uppercase italic tracking-tighter text-slate-900">Itens para Coleta</h3>
          <div className="flex gap-2">
            <button 
                onClick={() => setView('table')} 
                className={`p-2 rounded-lg ${view === 'table' ? 'bg-indigo-600 text-white' : 'bg-slate-200'}`}>
                <Icons.List size={18} />
            </button>
            <button 
                onClick={() => setView('map')} 
                className={`p-2 rounded-lg ${view === 'map' ? 'bg-indigo-600 text-white' : 'bg-slate-200'}`}>
                <Icons.Map size={18} />
            </button>
            <button onClick={onClose} className="text-slate-400 hover:text-slate-600 ml-4">
                <Icons.X size={24} strokeWidth={2.5} />
            </button>
          </div>
        </div>
        <div className="p-6 overflow-y-auto custom-scrollbar flex-1">
          {view === 'table' ? (
            <table className="w-full text-xs">
                <thead>
                <tr className="text-slate-400 uppercase font-black tracking-widest text-[10px]">
                    <th className="text-left pb-4">SKU</th>
                    <th className="text-left pb-4">Produto</th>
                    <th className="text-center pb-4">Qtd</th>
                    <th className="text-left pb-4">Local</th>
                    <th className="text-center pb-4">Conf</th>
                </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                {sortedItems.map((item, idx) => {
                    const product = item.product || item.suggestion;
                    if (!product) return (
                        <tr key={idx} className="bg-red-50 text-red-700">
                        <td className="py-4 font-black">{item.inputSku}</td>
                        <td className="py-4" colSpan={4}>Produto não encontrado</td>
                        </tr>
                    );

                    const rua = streets.find(s => s.id === product.id_rua)?.nome || 'N/A';
                    return (
                        <tr key={product.id} className={`hover:bg-indigo-50/30 transition-colors ${!item.product ? 'bg-amber-50' : ''} cursor-pointer`} onClick={() => setSelectedPos(item)}>
                            <td className="py-4 font-black">{item.inputSku}</td>
                            <td className="py-4 font-bold">
                                {product.nome}
                                {!item.product && <p className="text-[9px] text-amber-700 uppercase font-black mt-1">Possível Localização: {product.sku_principal}</p>}
                            </td>
                            <td className="py-4 text-center font-black text-indigo-700">{item.requestedQuantity}</td>
                            <td className="py-4 font-bold">{rua} - P{product.numero} N{product.nivel} L{product.lado}</td>
                            <td className="py-4 text-center" onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" className="w-5 h-5 accent-indigo-600" />
                            </td>
                        </tr>
                    );
                })}
                </tbody>
            </table>
          ) : (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    {streets.map(street => (
                        <div key={street.id} className="border border-slate-200 rounded-xl p-4">
                            <h4 className="font-black text-xs uppercase mb-2">RUA {street.nome}</h4>
                            <div className="grid grid-cols-2 gap-1">
                                {Array.from({length: street.max_numeros}).map((_, i) => {
                                    const pos = i + 1;
                                    const item = sortedItems.find(item => {
                                        const prod = item.product || item.suggestion;
                                        return prod?.id_rua === street.id && prod?.numero === pos;
                                    });
                                    const prod = item?.product || item?.suggestion;
                                    return (
                                        <div 
                                        key={i} 
                                        onClick={() => item && setSelectedPos(item)}
                                        className={`p-2 rounded text-[10px] cursor-pointer ${item ? 'bg-indigo-600 text-white font-black' : 'bg-slate-100 text-slate-400'}`}>
                                            P{pos} {prod?.nivel ? `N${prod.nivel}` : ''}
                                            {item && <p className="text-[8px] truncate mt-0.5 opacity-90">{prod?.nome}</p>}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
          )}
                {selectedPos && (
                    <div className="fixed inset-0 z-[700] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm">
                        <div className="bg-white p-8 rounded-3xl shadow-2xl w-full max-w-sm border border-slate-100">
                        <div className="flex justify-between items-center mb-6">
                            <h5 className="font-black text-xl italic text-slate-900 uppercase">Alocar Produto</h5>
                            <button onClick={() => setSelectedPos(null)} className="text-slate-400 hover:text-slate-900"><Icons.X size={24} /></button>
                        </div>
                        
                        <div className="bg-indigo-50 p-4 rounded-2xl mb-6">
                            <p className="text-sm font-black text-indigo-900 mb-1">{selectedPos.product?.nome || selectedPos.suggestion?.nome}</p>
                            <p className="text-xs text-indigo-600 font-mono">SKU: {selectedPos.inputSku}</p>
                        </div>

                        <div className="space-y-4">
                            <div>
                                <label className="text-[10px] text-slate-500 uppercase font-black tracking-wider">Rua</label>
                                <select 
                                    className="w-full text-sm text-slate-900 p-3 rounded-xl border border-slate-200 bg-slate-50 font-bold"
                                    value={newLoc.id_rua}
                                    onChange={(e) => setNewLoc({...newLoc, id_rua: e.target.value})}
                                >
                                    <option value="">Selecione a Rua...</option>
                                    {streets.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
                                </select>
                            </div>
                            
                            <div className="grid grid-cols-3 gap-3">
                                <div>
                                    <label className="text-[10px] text-slate-500 uppercase font-black tracking-wider">Posição (P)</label>
                                    <input type="number" className="text-sm text-slate-900 p-3 rounded-xl border border-slate-200 bg-slate-50 font-bold w-full" value={newLoc.numero} onChange={(e) => setNewLoc({...newLoc, numero: parseInt(e.target.value) || 0})} />
                                </div>
                                <div>
                                    <label className="text-[10px] text-slate-500 uppercase font-black tracking-wider">Nível (N)</label>
                                    <input type="number" className="text-sm text-slate-900 p-3 rounded-xl border border-slate-200 bg-slate-50 font-bold w-full" value={newLoc.nivel} onChange={(e) => setNewLoc({...newLoc, nivel: parseInt(e.target.value) || 0})} />
                                </div>
                                <div>
                                    <label className="text-[10px] text-slate-500 uppercase font-black tracking-wider">Lado (L)</label>
                                    <select className="text-sm text-slate-900 p-3 rounded-xl border border-slate-200 bg-slate-50 font-bold w-full" value={newLoc.lado} onChange={(e) => setNewLoc({...newLoc, lado: e.target.value})}>
                                        <option value="A">A</option>
                                        <option value="B">B</option>
                                    </select>
                                </div>
                            </div>
                            <button 
                                onClick={() => {
                                    const prod = selectedPos.product || selectedPos.suggestion;
                                    if (prod) {
                                        onUpdateProduct({ ...prod, ...newLoc });
                                        setSelectedPos(null);
                                    }
                                }}
                                className="w-full bg-indigo-600 text-white text-sm uppercase font-black py-4 rounded-2xl mt-4 hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-200"
                            >
                                Salvar Nova Localização
                            </button>
                        </div>
                    </div>
                </div>
                )}
        </div>
        <div className="p-6 border-t border-slate-100 bg-slate-50 flex gap-3">
           <button onClick={onClose} className="flex-1 py-4 font-black uppercase text-[10px] bg-white border-2 border-slate-200 rounded-xl hover:bg-slate-50 transition-colors">FECHAR</button>
        </div>
      </div>
    </div>
  );
};
