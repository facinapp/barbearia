/**
 * Tela de login do dono — e de primeira entrada.
 *
 * Sem acesso configurado: avisa que o acesso é criado pelo suporte (o setup
 * anônimo foi fechado). Com PIN: só o login (PINs antigos de 4 dígitos
 * continuam entrando; PINs novos têm 6 a 8, trocados em Configurações). O PIN nunca sai daqui em texto claro
 * para outro lugar que não o POST de login/setup, e nunca é guardado.
 */
import { useState } from "preact/hooks";
import { ownerLogin, ownerSetup, type OwnerStatus } from "../lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Scissors } from "lucide-preact";

export function LoginView({ status, onSuccess }: { status: OwnerStatus; onSuccess: () => void }) {
  const isSetup = !status.configurado;
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const digits = pin.replace(/\D/g, "").slice(0, 8);

  async function submit() {
    if (digits.length < 4) {
      setError("O PIN precisa ter de 4 a 8 dígitos, só números.");
      return;
    }
    if (isSetup && confirm.replace(/\D/g, "") !== digits) {
      setError("Os dois PINs não são iguais.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (isSetup) {
        await ownerSetup(digits);
      } else {
        await ownerLogin(digits);
      }
      onSuccess();
    } catch (err) {
      const msg = (err as Error).message;
      setError(
        !msg || msg === "Failed to fetch" || msg.startsWith("NetworkError") || msg.startsWith("Erro do servidor")
          ? "Não consegui salvar o PIN agora. Confira a conexão e toque de novo para tentar."
          : msg,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#faf7f1] px-4 py-8">
      <div className="w-full max-w-sm rounded-[20px] bg-white p-6 shadow-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-700 text-white">
            <Scissors className="h-6 w-6" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">facin.app</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight">
            {isSetup ? "Crie o PIN de acesso" : "Área do dono"}
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            {isSetup
              ? "O acesso desta barbearia ainda não foi criado. Fale com o suporte do facin, ou crie a sua barbearia em /comecar."
              : "Digite o PIN para abrir o painel da barbearia."}
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {!isSetup && <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="pin">{isSetup ? "PIN de acesso" : "PIN"}</Label>
            <Input
              id="pin"
              type="password"
              inputMode="numeric"
              autoComplete={isSetup ? "new-password" : "current-password"}
              value={pin}
              onChange={(e) => setPin((e.target as HTMLInputElement).value)}
              placeholder="••••"
              className="min-h-14 text-center text-2xl tracking-[0.5em]"
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
          </div>
          {isSetup && (
            <div className="space-y-1.5">
              <Label htmlFor="confirmar-pin">Confirme o PIN</Label>
              <Input
                id="confirmar-pin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm((e.target as HTMLInputElement).value)}
                placeholder="••••"
                className="min-h-14 text-center text-2xl tracking-[0.5em]"
                onKeyDown={(e) => e.key === "Enter" && submit()}
              />
            </div>
          )}
          <Button className="min-h-14 w-full text-lg" disabled={saving} onClick={submit}>
            {saving ? "Entrando..." : isSetup ? "Criar PIN e entrar" : "Entrar no painel"}
          </Button>
        </div>}

        <p className="mt-4 text-center text-xs text-stone-500">
          A agenda pública continua aberta para os clientes. O PIN só protege o painel do dono.
        </p>
      </div>
    </div>
  );
}
