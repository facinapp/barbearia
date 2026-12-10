import { useState } from "preact/hooks";
import { useApp } from "../context";
import { Plus, Search, Trash2, AlertTriangle, Pencil } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Pagination } from "./pagination";
import { CreateProduct } from "./create-product";
import { EmptyState } from "./page-states";
import type { Product } from "../types";
import { formatBRL } from "../../shared/format";

export function ProductList() {
  const { products, productsPag, setProductsPage, productsSearch, setProductsSearch, deleteProduct } = useApp();
  const [showCreate, setShowCreate] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  return (
    <div className="space-y-4 overflow-x-hidden p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Produtos</h1>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar produto
        </Button>
      </div>

      {showCreate && <CreateProduct onClose={() => setShowCreate(false)} />}
      {editingProduct && <CreateProduct product={editingProduct} onClose={() => setEditingProduct(null)} />}

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" placeholder="Buscar produtos" value={productsSearch} onInput={(e) => setProductsSearch((e.target as HTMLInputElement).value)} />
      </div>

      <Card>
        <CardContent className="p-0">
          {products.length === 0 ? (
            <EmptyState
              title={productsSearch ? "Nenhum produto com esse nome" : "Nenhum produto cadastrado"}
              description={
                productsSearch
                  ? "Limpe a busca para ver a lista toda."
                  : "Cadastre pomadas, bebidas e outros itens para vender no atendimento."
              }
              action={
                productsSearch ? (
                  <Button variant="outline" onClick={() => setProductsSearch("")}>Limpar busca</Button>
                ) : (
                  <Button onClick={() => setShowCreate(true)}>
                    <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar produto
                  </Button>
                )
              }
            />
          ) : (
          <>
          <div className="divide-y lg:hidden">
            {products.map((p) => (
              <div key={p.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{p.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {[p.brand, p.category, p.sku && `SKU: ${p.sku}`].filter(Boolean).join(" · ") || "Sem detalhes do produto"}
                    </p>
                  </div>
                  {p.stock <= p.low_stock_alert && (
                    <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-700">Estoque baixo</span>
                  )}
                </div>
                <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
                  <div><p className="text-xs text-muted-foreground">Preço</p><p className="font-medium tabular-nums">{formatBRL(p.price)}</p></div>
                  <div><p className="text-xs text-muted-foreground">Custo</p><p className="tabular-nums">{formatBRL(p.cost)}</p></div>
                  <div><p className="text-xs text-muted-foreground">Estoque</p><p className="flex items-center gap-1 font-medium tabular-nums">{p.stock <= p.low_stock_alert && <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />}{p.stock}</p></div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Button variant="outline" className="min-h-12" onClick={() => setEditingProduct(p)}>
                    <Pencil className="mr-1.5 h-3.5 w-3.5" /> Editar
                  </Button>
                  <Button variant="outline" className="min-h-12 text-destructive hover:text-destructive" onClick={() => deleteProduct(p.id)}>
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Excluir
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden lg:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Produto</TableHead>
                <TableHead className="w-24">Marca</TableHead>
                <TableHead className="w-24">Categoria</TableHead>
                <TableHead className="w-20 text-right">Preço</TableHead>
                <TableHead className="w-16 text-right">Custo</TableHead>
                <TableHead className="w-20 text-center">Estoque</TableHead>
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <div className="font-medium">{p.name}</div>
                    {p.sku && <div className="text-xs text-muted-foreground">SKU: {p.sku}</div>}
                  </TableCell>
                  <TableCell className="text-sm">{p.brand || "–"}</TableCell>
                  <TableCell>
                    {p.category && <Badge variant="outline" className="text-xs">{p.category}</Badge>}
                  </TableCell>
                  <TableCell className="text-right font-medium">{formatBRL(p.price)}</TableCell>
                  <TableCell className="text-right text-sm text-muted-foreground">{formatBRL(p.cost)}</TableCell>
                  <TableCell className="text-center">
                    <span className="flex items-center justify-center gap-1">
                      {p.stock <= p.low_stock_alert && (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                      )}
                      <span className={p.stock <= p.low_stock_alert ? "font-medium text-amber-600" : ""}>{p.stock}</span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                    <Button aria-label={`Editar ${p.name}`} variant="ghost" size="icon" className="text-muted-foreground" onClick={() => setEditingProduct(p)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button aria-label={`Excluir ${p.name}`} variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive" onClick={() => deleteProduct(p.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
          </>
          )}
        </CardContent>
      </Card>
      <Pagination pag={productsPag} setPage={setProductsPage} />
    </div>
  );
}
