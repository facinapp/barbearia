import { useState } from "preact/hooks";
import { useApp } from "../context";
import { Plus, Search, Trash2, MessageCircle } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pagination } from "./pagination";
import { CreateClient } from "./create-client";
import { EmptyState } from "./page-states";
import { waMeLink } from "../../shared/mensagens";
import { formatPhoneBR } from "../../shared/format";

export function ClientList() {
  const { clients, clientsPag, setClientsPage, clientsSearch, setClientsSearch, deleteClient, navigate } = useApp();
  const [showCreate, setShowCreate] = useState(false);

  return (
    <div className="space-y-4 overflow-x-hidden p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Clientes</h1>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar cliente
        </Button>
      </div>

      {showCreate && <CreateClient onClose={() => setShowCreate(false)} />}

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" placeholder="Buscar por nome ou WhatsApp" value={clientsSearch} onInput={(e) => setClientsSearch((e.target as HTMLInputElement).value)} />
      </div>

      <Card>
        <CardContent className="p-0">
          {clients.length === 0 ? (
            <EmptyState
              title={clientsSearch ? "Nenhum cliente com esse nome ou telefone" : "Ainda não tem clientes cadastrados"}
              description={
                clientsSearch
                  ? "Confira a busca ou limpe o campo para ver a lista toda."
                  : "Cadastre o primeiro cliente para marcar horários e mandar mensagens no WhatsApp."
              }
              action={
                clientsSearch ? (
                  <Button variant="outline" onClick={() => setClientsSearch("")}>Limpar busca</Button>
                ) : (
                  <Button onClick={() => setShowCreate(true)}>
                    <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar cliente
                  </Button>
                )
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nome</TableHead>
                    <TableHead className="w-44">WhatsApp</TableHead>
                    <TableHead className="w-24 text-center">Visitas</TableHead>
                    <TableHead className="w-12" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {clients.map((c) => {
                    const link = waMeLink(c.phone || "", `Oi ${c.name.split(" ")[0]}, tudo bem? Aqui é da barbearia.`);
                    return (
                      <TableRow key={c.id} className="cursor-pointer" onClick={() => navigate(`/clients/${c.id}`)}>
                        <TableCell className="font-medium">{c.name}</TableCell>
                        <TableCell className="text-sm">
                          {link ? (
                            <a
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-12 items-center gap-1.5 font-medium text-primary hover:underline"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <MessageCircle className="h-3.5 w-3.5" /> {formatPhoneBR(c.phone || "") || c.phone}
                            </a>
                          ) : (formatPhoneBR(c.phone || "") || c.phone || "–")}
                        </TableCell>
                        <TableCell className="text-center">{c.appointment_count || 0}</TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground hover:text-destructive"
                            aria-label={`Excluir ${c.name}`}
                            onClick={(e) => { e.stopPropagation(); deleteClient(c.id); }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      <Pagination pag={clientsPag} setPage={setClientsPage} />
    </div>
  );
}
