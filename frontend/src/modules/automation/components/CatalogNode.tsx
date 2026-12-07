import { Store } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const CatalogNode = ({ data, selected }: any) => {
  const product = data.selectedProduct;

  return (
    <NodeShell
      type="catalog"
      title="Catálogo"
      subtitle="Enviar Producto"
      icon={<Store className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      {product ? (
        <div className="space-y-2.5">
          {product.media_url && (
            <div className="aspect-video bg-slate-50 dark:bg-slate-800 rounded-xl flex items-center justify-center overflow-hidden border border-slate-200 dark:border-slate-700">
              <img src={product.media_url} alt={product.title} className="w-full h-full object-cover" />
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">{product.title}</span>
            <span className="text-xs font-bold text-amber-600 dark:text-amber-400 shrink-0">${product.price}</span>
          </div>
          {product.description && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">{product.description}</div>
          )}
          {data.catalogName && (
            <div className="text-[10px] text-slate-400 font-semibold pt-2 border-t border-slate-100 dark:border-slate-800 truncate">
              {data.catalogName}
            </div>
          )}
        </div>
      ) : (
        <div className="py-6 flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
          <Store className="w-7 h-7 text-slate-300 dark:text-slate-600 mb-1.5" />
          <span className="text-xs text-slate-400 italic">Sin producto</span>
        </div>
      )}
    </NodeShell>
  );
};
