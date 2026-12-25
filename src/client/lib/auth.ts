/**
 * Login do dono no client — PIN + token JWT em localStorage.
 *
 * O token dura 8h. Sem token (ou com token expirado/inválido), o painel
 * volta para a tela de login; a /agendar nunca passa por aqui.
 */
import { api, setOwnerToken, clearOwnerToken } from "../api";

export { getOwnerToken, clearOwnerToken } from "../api";

export interface OwnerStatus {
  configurado: boolean;
  fonte: "d1" | null;
  /** false quando a conta entra por e-mail/Google/Access, não por PIN. */
  pin?: boolean;
}

export async function ownerStatus(): Promise<OwnerStatus> {
  return api<OwnerStatus>("GET", "/api/owner/status");
}

export async function ownerLogin(pin: string): Promise<void> {
  const data = await api<{ token: string }>("POST", "/api/owner/login", { pin });
  setOwnerToken(data.token);
}

export async function ownerSetup(pin: string): Promise<void> {
  const data = await api<{ token: string }>("POST", "/api/owner/setup", { pin, confirmar_pin: pin });
  setOwnerToken(data.token);
}

/** Cria ou troca o PIN (6 a 8 dígitos) com o PIN atual ou a senha da conta. Guarda o token novo. */
export async function ownerTrocarPin(dados: { pin_novo: string; pin_atual?: string; senha?: string }): Promise<void> {
  const data = await api<{ token: string }>("POST", "/api/owner/pin", dados);
  setOwnerToken(data.token);
}

export async function ownerMe(): Promise<boolean> {
  try {
    const data = await api<{ ok: boolean }>("GET", "/api/owner/me");
    return data.ok === true;
  } catch {
    return false;
  }
}

export function ownerLogout(): void {
  clearOwnerToken();
}
