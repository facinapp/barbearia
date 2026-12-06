/**
 * Rotas públicas — a agenda que o cliente vê, sem conta e sem login.
 *
 * GET  /api/public/servicos        serviços ativos do tenant
 * GET  /api/public/profissionais   profissionais ativos do tenant
 * GET  /api/public/disponibilidade?data=&profissional_id=&servico_id=
 * POST /api/public/agendamentos    cria cliente (nome + telefone) + agendamento
 *
 * Preço nunca é inventado: vem do cadastro do serviço feito pelo dono.
 * Pix só aparece com `FACIN_PIX_CHAVE` configurada; WhatsApp só aparece
 * com `FACIN_WHATSAPP` (número da barbearia) configurado.
 */
import { createRoute, z } from "@clawnify/app";
import { query, get, run } from "../db.js";
import { findConflicts, toMinutes, type Busy } from "../scheduling.js";
import { tenantId } from "../lib/tenancy.js";
import { nextAppointmentIdentifier } from "../lib/identifiers.js";
import { buildPixPayload } from "../lib/pix.js";
import { buildWhatsAppLink, confirmMessage } from "../lib/whatsapp.js";
import { digitsOnly, isValidPhoneBR } from "../../shared/format.ts";

const ErrorSchema = z.object({ error: z.string() }).openapi("PublicError");

function shopName(c: any): string {
  return (c.env?.FACIN_SHOP_NAME as string) || "Barbearia";
}

function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

async function busyForTenant(staffId: number, date: string, tenant: string): Promise<Busy[]> {
  const appts = await query<{ start_time: string; end_time: string; client_name: string | null }>(
    `SELECT a.start_time, a.end_time, cl.name as client_name
     FROM appointments a
     LEFT JOIN clients cl ON cl.id = a.client_id
     WHERE a.tenant_id = ? AND a.staff_id = ? AND a.scheduled_date = ? AND a.status != 'cancelled'`,
    [tenant, staffId, date],
  );
  const blocks = await query<{ start_time: string; end_time: string; reason: string | null }>(
    "SELECT start_time, end_time, reason FROM blocked_slots WHERE tenant_id = ? AND staff_id = ? AND blocked_date = ?",
    [tenant, staffId, date],
  );
  return [
    ...appts.map((a): Busy => ({ kind: "appointment", start_time: a.start_time, end_time: a.end_time, label: a.client_name || "outro agendamento" })),
    ...blocks.map((b): Busy => ({ kind: "blocked", start_time: b.start_time, end_time: b.end_time, label: b.reason || "bloqueado" })),
  ];
}

export function registerPublicRoutes(app: any): void {
  const listServices = createRoute({
    method: "get",
    path: "/api/public/servicos",
    responses: { 200: { description: "Serviços ativos", content: { "application/json": { schema: z.object({ services: z.array(z.object({ id: z.number().int(), name: z.string(), description: z.string(), duration: z.number().int(), price: z.number(), color: z.string(), category: z.string() })) }) } } } },
  });
  app.openapi(listServices, async (c: any) => {
    const services = await query<Record<string, unknown>>(
      "SELECT id, name, description, duration, price, color, category FROM services WHERE tenant_id = ? AND active = 1 ORDER BY category ASC, name ASC",
      [tenantId(c)],
    );
    return c.json({ services }, 200);
  });

  const listStaff = createRoute({
    method: "get",
    path: "/api/public/profissionais",
    responses: { 200: { description: "Profissionais ativos", content: { "application/json": { schema: z.object({ staff: z.array(z.object({ id: z.number().int(), name: z.string(), title: z.string(), color: z.string() })) }) } } } },
  });
  app.openapi(listStaff, async (c: any) => {
    const staff = await query<Record<string, unknown>>(
      "SELECT id, name, title, color FROM staff WHERE tenant_id = ? AND active = 1 ORDER BY name ASC",
      [tenantId(c)],
    );
    return c.json({ staff }, 200);
  });

  const availability = createRoute({
    method: "get",
    path: "/api/public/disponibilidade",
    request: { query: z.object({ data: z.string(), profissional_id: z.string(), servico_id: z.string() }) },
    responses: {
      200: { description: "Horários do dia", content: { "application/json": { schema: z.object({ slots: z.array(z.object({ horario: z.string(), disponivel: z.boolean() })) }) } } },
      404: { description: "Serviço ou profissional não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(availability, async (c: any) => {
    const q = c.req.valid("query");
    const tenant = tenantId(c);
    const service = await get<{ duration: number }>("SELECT duration FROM services WHERE tenant_id = ? AND id = ?", [tenant, Number(q.servico_id)]);
    if (!service) return c.json({ error: "Serviço não encontrado." }, 404);
    const staff = await get<{ id: number }>("SELECT id FROM staff WHERE tenant_id = ? AND id = ? AND active = 1", [tenant, Number(q.profissional_id)]);
    if (!staff) return c.json({ error: "Profissional não encontrado." }, 404);
    const busy = await busyForTenant(staff.id, q.data, tenant);
    const slots: { horario: string; disponivel: boolean }[] = [];
    for (let minutes = 9 * 60; minutes + service.duration <= 19 * 60; minutes += 30) {
      const start = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
      const end = addMinutes(start, service.duration);
      slots.push({ horario: start, disponivel: findConflicts(start, end, busy).length === 0 });
    }
    return c.json({ slots }, 200);
  });

  const book = createRoute({
    method: "post",
    path: "/api/public/agendamentos",
    request: {
      body: { content: { "application/json": { schema: z.object({
        servico_id: z.number().int(),
        profissional_id: z.number().int().nullable().optional(),
        data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        horario: z.string().regex(/^\d{2}:\d{2}$/),
        nome: z.string().min(2).max(80),
        telefone: z.string().min(10).max(20),
      }) } } },
    },
    responses: {
      201: { description: "Agendamento criado", content: { "application/json": { schema: z.object({ appointment: z.object({ identifier: z.string(), scheduled_date: z.string(), start_time: z.string(), end_time: z.string(), total_price: z.number() }), total_price: z.number(), pix_copia_cola: z.string().nullable(), whatsapp_link: z.string().nullable() }) } } },
      400: { description: "Dados inválidos", content: { "application/json": { schema: ErrorSchema } } },
      404: { description: "Serviço ou profissional não encontrado", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "Horário ocupado", content: { "application/json": { schema: z.object({ error: z.string(), conflicts: z.array(z.object({ kind: z.enum(["appointment", "blocked"]), start_time: z.string(), end_time: z.string(), label: z.string() })) }) } } },
    },
  });
  app.openapi(book, async (c: any) => {
    const body = c.req.valid("json");
    const tenant = tenantId(c);
    if (!isValidPhoneBR(body.telefone)) {
      return c.json({ error: "Telefone inválido — use DDD + número, ex.: (11) 99999-9999." }, 400);
    }
    const phone = digitsOnly(body.telefone);
    const service = await get<{ id: number; name: string; duration: number; price: number }>(
      "SELECT id, name, duration, price FROM services WHERE tenant_id = ? AND id = ? AND active = 1",
      [tenant, body.servico_id],
    );
    if (!service) return c.json({ error: "Serviço não encontrado." }, 404);

    let staffId: number | null = body.profissional_id ?? null;
    let staffName = "a equipe";
    if (staffId !== null) {
      const staff = await get<{ id: number; name: string }>(
        "SELECT id, name FROM staff WHERE tenant_id = ? AND id = ? AND active = 1", [tenant, staffId],
      );
      if (!staff) return c.json({ error: "Profissional não encontrado." }, 404);
      staffName = staff.name;
    } else {
      const first = await get<{ id: number; name: string }>(
        "SELECT id, name FROM staff WHERE tenant_id = ? AND active = 1 ORDER BY id ASC", [tenant],
      );
      if (!first) return c.json({ error: "Nenhum profissional disponível." }, 400);
      staffId = first.id;
      staffName = first.name;
    }

    const start = toMinutes(body.horario);
    if (start === null || service.duration <= 0 || start + service.duration >= 24 * 60) {
      return c.json({ error: "Horário inválido para este serviço." }, 400);
    }
    const endTime = addMinutes(body.horario, service.duration);
    const conflicts = findConflicts(body.horario, endTime, await busyForTenant(staffId, body.data, tenant));
    if (conflicts.length > 0) {
      return c.json({ error: `${staffName} já está ocupado nesse horário. Escolha outro horário.`, conflicts }, 409);
    }

    let client = await get<{ id: number }>(
      "SELECT id FROM clients WHERE tenant_id = ? AND phone = ?", [tenant, phone],
    );
    if (!client) {
      const result = await run(
        "INSERT INTO clients (tenant_id, name, email, phone, notes) VALUES (?, ?, ?, ?, ?)",
        [tenant, body.nome.trim(), "", phone, ""],
      );
      client = { id: Number(result.lastInsertRowid) };
    }

    const identifier = await nextAppointmentIdentifier(tenant);
    const created = await run(
      `INSERT INTO appointments (tenant_id, identifier, client_id, staff_id, scheduled_date, start_time, end_time, total_price, notes, is_recurring, recurrence_interval)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tenant, identifier, client.id, staffId, body.data, body.horario, endTime, service.price, "", 0, ""],
    );
    await run(
      "INSERT INTO appointment_services (tenant_id, appointment_id, service_id, price, duration) VALUES (?, ?, ?, ?, ?)",
      [tenant, Number(created.lastInsertRowid), service.id, service.price, service.duration],
    );

    const pixChave = c.env?.FACIN_PIX_CHAVE as string | undefined;
    const pix = pixChave && service.price > 0
      ? buildPixPayload({
          chave: pixChave,
          nome: (c.env?.FACIN_PIX_NOME as string) || shopName(c),
          cidade: (c.env?.FACIN_PIX_CIDADE as string) || "BRASIL",
          valor: service.price,
          txid: identifier,
        })
      : null;
    const shopPhone = c.env?.FACIN_WHATSAPP as string | undefined;
    const whatsapp = shopPhone
      ? buildWhatsAppLink(shopPhone, confirmMessage({
          clientName: body.nome.trim(), serviceName: service.name, staffName,
          date: body.data, startTime: body.horario,
        }))
      : null;

    return c.json({
      appointment: { identifier, scheduled_date: body.data, start_time: body.horario, end_time: endTime, total_price: service.price },
      total_price: service.price,
      pix_copia_cola: pix,
      whatsapp_link: whatsapp,
    }, 201);
  });
}
