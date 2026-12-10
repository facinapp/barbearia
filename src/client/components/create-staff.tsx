import { useState } from "preact/hooks";
import { useApp } from "../context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format";
import { friendlyMessage } from "../lib/friendly-message";

const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#ef4444", "#14b8a6", "#f97316"];

export function CreateStaff({ onClose }: { onClose: () => void }) {
  const { addStaff, setError } = useApp();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [title, setTitle] = useState("");
  const [comissao, setComissao] = useState("");
  const [color, setColor] = useState(COLORS[0]);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async () => {
    if (!name.trim()) { setError("O nome é obrigatório"); return; }
    if (!isValidPhoneBR(phone)) { setError("Informe o telefone com DDD, ex.: (11) 99999-9999"); return; }
    const comissaoNum = comissao.trim() === "" ? 0 : Number(comissao.replace(",", "."));
    if (!Number.isFinite(comissaoNum) || comissaoNum < 0 || comissaoNum > 100) {
      setError("A comissão precisa ser um número de 0 a 100.");
      return;
    }
    setSaving(true);
    try {
      await addStaff({ name: name.trim(), email, phone, title, color, comissao_percent: comissaoNum });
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
          <DialogTitle>Adicionar profissional</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Nome *</Label>
            <Input value={name} onChange={(e) => setName((e.target as HTMLInputElement).value)} placeholder="Nome completo" />
          </div>
          <div className="space-y-1.5">
            <Label>Cargo</Label>
            <Input value={title} onChange={(e) => setTitle((e.target as HTMLInputElement).value)} placeholder="ex.: Barbeiro sênior" />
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
          </div>
          <div className="space-y-1.5">
            <Label>E-mail (opcional)</Label>
            <Input type="email" value={email} onChange={(e) => setEmail((e.target as HTMLInputElement).value)} placeholder="Se tiver, senão deixe vazio" />
          </div>
          <div className="space-y-1.5">
            <Label>Comissão %</Label>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              value={comissao}
              onChange={(e) => setComissao((e.target as HTMLInputElement).value)}
              placeholder="Ex.: 30"
            />
            <p className="text-xs text-muted-foreground">% do valor concluído que vai para o profissional. 0 = sem comissão.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Cor</Label>
            <div className="flex gap-2">
              {COLORS.map((c) => (
                <button
                  key={c}
                  className={`h-8 w-8 rounded-full transition-transform ${color === c ? "scale-110 ring-2 ring-ring ring-offset-2" : "hover:scale-105"}`}
                  style={{ backgroundColor: c }}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={saving} onClick={handleSubmit}>{saving ? "Salvando..." : "Adicionar profissional"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
