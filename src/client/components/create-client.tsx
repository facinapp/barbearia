import { useState } from "preact/hooks";
import { useApp } from "../context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format";
import { friendlyMessage } from "../lib/friendly-message";

export function CreateClient({ onClose }: { onClose: () => void }) {
  const { addClient, setError } = useApp();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async () => {
    if (!name.trim()) { setError("O nome é obrigatório"); return; }
    if (!isValidPhoneBR(phone)) { setError("Informe o telefone com DDD, ex.: (11) 99999-9999"); return; }
    setSaving(true);
    try {
      await addClient({ name: name.trim(), email, phone, notes });
      onClose();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Adicionar cliente</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Nome *</Label>
            <Input value={name} onChange={(e) => setName((e.target as HTMLInputElement).value)} placeholder="Nome completo" />
          </div>
          <div className="space-y-1.5">
            <Label>WhatsApp *</Label>
            <Input
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(formatPhoneBR((e.target as HTMLInputElement).value))}
              placeholder="(11) 99999-9999"
            />
            <p className="text-xs text-muted-foreground">É por aqui que você fala com o cliente: lembretes e mensagens vão para esse número.</p>
          </div>
          <div className="space-y-1.5">
            <Label>E-mail (opcional)</Label>
            <Input type="email" value={email} onChange={(e) => setEmail((e.target as HTMLInputElement).value)} placeholder="Se tiver, senão deixe vazio" />
          </div>
          <div className="space-y-1.5">
            <Label>Observações</Label>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes((e.target as HTMLTextAreaElement).value)} placeholder="Preferências, alergias etc." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={saving} onClick={handleSubmit}>{saving ? "Salvando..." : "Adicionar cliente"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
