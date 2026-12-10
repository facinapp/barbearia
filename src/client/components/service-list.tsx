import { useState } from "preact/hooks";
import { useApp } from "../context";
import { Plus, Trash2 } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { CreateService } from "./create-service";
import { EmptyState } from "./page-states";
import { formatBRL } from "../../shared/format";

export function ServiceList() {
  const { services, deleteService, updateService } = useApp();
  const [showCreate, setShowCreate] = useState(false);

  return (
    <div className="space-y-4 overflow-x-hidden p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Serviços</h1>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar serviço
        </Button>
      </div>

      {showCreate && <CreateService onClose={() => setShowCreate(false)} />}

      <Card>
        <CardContent className="p-0">
          {services.length === 0 ? (
            <EmptyState
              title="Nenhum serviço cadastrado"
              description="Cadastre corte, barba e outros serviços para o cliente poder marcar horário."
              action={
                <Button onClick={() => setShowCreate(true)}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar serviço
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8" />
                    <TableHead>Nome</TableHead>
                    <TableHead className="w-28">Categoria</TableHead>
                    <TableHead className="w-24 text-center">Duração</TableHead>
                    <TableHead className="w-20 text-right">Preço</TableHead>
                    <TableHead className="w-20">Status</TableHead>
                    <TableHead className="w-12" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {services.map((svc) => (
                    <TableRow key={svc.id}>
                      <TableCell>
                        <span className="inline-block h-3 w-3 rounded-full" style={{ backgroundColor: svc.color }} />
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">{svc.name}</div>
                        {svc.description && <div className="text-xs text-muted-foreground">{svc.description}</div>}
                      </TableCell>
                      <TableCell>
                        {svc.category && <Badge variant="outline" className="text-xs">{svc.category}</Badge>}
                      </TableCell>
                      <TableCell className="text-center">{svc.duration} min</TableCell>
                      <TableCell className="text-right font-medium">{formatBRL(svc.price)}</TableCell>
                      <TableCell>
                        <button
                          className={`min-h-12 px-1 text-xs font-medium ${svc.active ? "text-emerald-600" : "text-muted-foreground"}`}
                          onClick={() => updateService(svc.id, { active: svc.active ? 0 : 1 })}
                        >
                          {svc.active ? "Ativo" : "Inativo"}
                        </button>
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={`Excluir ${svc.name}`}
                          onClick={() => deleteService(svc.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
