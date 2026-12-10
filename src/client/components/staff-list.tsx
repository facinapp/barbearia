import { useState } from "preact/hooks";
import { useApp } from "../context";
import { Plus, Trash2 } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CreateStaff } from "./create-staff";
import { EmptyState } from "./page-states";
import { formatBRL } from "../../shared/format";

export function StaffList() {
  const { staffMembers, deleteStaff, updateStaff } = useApp();
  const [showCreate, setShowCreate] = useState(false);

  return (
    <div className="space-y-4 overflow-x-hidden p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Profissionais</h1>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar profissional
        </Button>
      </div>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Visitas concluídas e valor de serviços agendados no total. O valor de serviços não é pagamento recebido nem ganho líquido: a comissão é o % de cada profissional sobre o valor concluído.
      </p>

      {showCreate && <CreateStaff onClose={() => setShowCreate(false)} />}

      <Card>
        <CardContent className="p-0">
          {staffMembers.length === 0 ? (
            <EmptyState
              title="Nenhum profissional cadastrado"
              description="Cadastre quem atende na barbearia para montar a agenda e calcular comissão."
              action={
                <Button onClick={() => setShowCreate(true)}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar profissional
                </Button>
              }
            />
          ) : (
          <>
          <div className="divide-y lg:hidden">
            {staffMembers.map((s) => (
              <div key={s.id} className="p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base font-bold text-white" style={{ backgroundColor: s.color }}>
                    {s.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold">{s.name}</h2>
                      {!s.active && <span className="rounded-md bg-secondary px-2 py-0.5 text-sm text-secondary-foreground">Inativo</span>}
                    </div>
                    <p className="text-sm text-muted-foreground">{s.title || "Sem cargo definido"}</p>
                    {(s.email || s.phone) && (
                      <p className="break-words text-sm text-muted-foreground">{[s.phone, s.email].filter(Boolean).join(" · ")}</p>
                    )}
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-4 gap-4 border-t pt-4">
                  <div><dt className="text-sm text-muted-foreground">Agendamentos</dt><dd className="font-semibold tabular-nums">{s.appointment_count || 0}</dd></div>
                  <div><dt className="text-sm text-muted-foreground">Concluídos</dt><dd className="font-semibold tabular-nums">{s.completed_appointment_count || 0}</dd></div>
                  <div><dt className="text-sm text-muted-foreground">Valor de serviços</dt><dd className="font-semibold tabular-nums">{formatBRL(s.completed_service_value || 0)}</dd></div>
                  <div><dt className="text-sm text-muted-foreground">Comissão</dt><dd className="font-semibold tabular-nums">{(s.comissao_percent ?? 0).toString().replace(".", ",")}%</dd></div>
                </dl>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => updateStaff(s.id, { active: s.active ? 0 : 1 })}>
                    {s.active ? "Desativar" : "Ativar"}
                  </Button>
                  <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => deleteStaff(s.id)}>
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Excluir
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden overflow-x-auto lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Profissional</TableHead>
                  <TableHead>Cargo</TableHead>
                  <TableHead className="w-24 text-right">Agendamentos</TableHead>
                  <TableHead className="w-24 text-right">Concluídos</TableHead>
                  <TableHead className="w-36 text-right">Valor de serviços</TableHead>
                  <TableHead className="w-24 text-right">Comissão</TableHead>
                  <TableHead className="w-44" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {staffMembers.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white" style={{ backgroundColor: s.color }}>
                          {s.name.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{s.name}</span>
                            {!s.active && <span className="rounded-md bg-secondary px-2 py-0.5 text-sm text-secondary-foreground">Inativo</span>}
                          </div>
                          <p className="text-sm text-muted-foreground">{s.phone || s.email || "Sem contato"}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{s.title || "–"}</TableCell>
                    <TableCell className="text-right tabular-nums">{s.appointment_count || 0}</TableCell>
                    <TableCell className="text-right tabular-nums">{s.completed_appointment_count || 0}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{formatBRL(s.completed_service_value || 0)}</TableCell>
                    <TableCell className="text-right tabular-nums">{(s.comissao_percent ?? 0).toString().replace(".", ",")}%</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={() => updateStaff(s.id, { active: s.active ? 0 : 1 })}>
                          {s.active ? "Desativar" : "Ativar"}
                        </Button>
                        <Button aria-label={`Excluir ${s.name}`} variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive" onClick={() => deleteStaff(s.id)}>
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
    </div>
  );
}
