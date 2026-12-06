/**
 * Middleware de tenancy — resolve o `tenant_id` do pedido e o deixa no
 * contexto, para que todo handler filtre por ele. Ver `lib/tenancy.ts`
 * para a ordem de resolução (contexto > env > header > `default`).
 */
import { resolveTenantId } from "../lib/tenancy.js";

export { resolveTenantId };

export async function tenantMiddleware(c: any, next: () => Promise<void>): Promise<void> {
  try {
    c.set("tenantId", resolveTenantId(c));
  } catch {
    c.set("tenantId", "default");
  }
  await next();
}
