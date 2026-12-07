import { get, run } from "./db.js";

/**
 * Sample data + the appointment counter rows.
 *
 * These used to live at the bottom of schema.sql, but Clawnify applies that
 * file as DDL only — a single INSERT there fails the entire deploy. They run
 * from the app instead, on the first request an isolate serves.
 */

type StaffSeed = [id: number, name: string, email: string, title: string, color: string];
type ServiceSeed = [id: number, name: string, description: string, duration: number, price: number, color: string, category: string];
type ClientSeed = [id: number, name: string, email: string, phone: string];
type ProductSeed = [id: number, name: string, brand: string, category: string, price: number, cost: number, stock: number];

const STAFF: StaffSeed[] = [
  [1, "Carlos", "", "Barbeiro — Dono", "#3b82f6"],
  [2, "Rafael", "", "Barbeiro", "#10b981"],
  [3, "Lucas", "", "Barbeiro", "#f59e0b"],
  [4, "Diego", "", "Aprendiz", "#8b5cf6"],
];

// Serviços de barbearia brasileira, com preço real em R$.
const SERVICES: ServiceSeed[] = [
  [1, "Corte + Barba", "Corte social com barba desenhada na navalha e toalha quente.", 60, 50, "#10b981", "Combo"],
  [2, "Corte Social", "Corte clássico na tesoura e na máquina, finalizado com pomada.", 30, 35, "#3b82f6", "Corte"],
  [3, "Barba Completa", "Barba desenhada na navalha, toalha quente e óleo finalizador.", 30, 25, "#8b5cf6", "Barba"],
  [4, "Sobrancelha", "Sobrancelha alinhada na navalha, desenho limpo.", 15, 15, "#f59e0b", "Acabamento"],
  [5, "Pigmentação", "Pigmentação da barba e do cabelo para disfarçar falhas.", 30, 20, "#6b7280", "Acabamento"],
  [6, "Dia de Noivo", "Corte + barba + sobrancelha + bebida gelada: o pacote completo para o grande dia.", 120, 120, "#ec4899", "Combo"],
];

const CLIENTS: ClientSeed[] = [
  [1, "João Silva", "", "(11) 99999-0001"],
  [2, "Pedro Santos", "", "(11) 99999-0002"],
  [3, "Lucas Oliveira", "", "(11) 99999-0003"],
  [4, "Rafael Costa", "", "(11) 99999-0004"],
];

const PRODUCTS: ProductSeed[] = [
  [1, "Pomada Modeladora", "Forte", "Modelagem", 29.9, 12.0, 25],
  [2, "Shampoo", "Clássica", "Cabelo", 24.9, 10.0, 40],
  [3, "Óleo para Barba", "Clássica", "Barba", 34.9, 15.0, 18],
  [4, "Balm para Barba", "Forte", "Barba", 27.9, 12.0, 12],
];

let seeded = false;

/** Insert `rows` into `table` only while it is still empty. */
async function seedIfEmpty(table: string, columns: string[], rows: readonly unknown[][]): Promise<void> {
  const existing = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((existing?.count ?? 0) > 0) return;
  const placeholders = rows.map(() => `(${columns.map(() => "?").join(", ")})`).join(", ");
  await run(
    `INSERT OR IGNORE INTO ${table} (${columns.join(", ")}) VALUES ${placeholders}`,
    rows.flat(),
  );
}

/**
 * Idempotent. The demo tables are only seeded while still empty, so a redeploy
 * never resurrects a row the user deleted; the _meta rows are INSERT OR IGNORE
 * so an existing counter is never reset.
 */
export async function ensureSeeded(): Promise<void> {
  if (seeded) return;
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('appointment_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('appointment_prefix', 'APT')");
    await seedIfEmpty("staff", ["id", "name", "email", "title", "color"], STAFF);
    await seedIfEmpty("services", ["id", "name", "description", "duration", "price", "color", "category"], SERVICES);
    await seedIfEmpty("clients", ["id", "name", "email", "phone"], CLIENTS);
    await seedIfEmpty("products", ["id", "name", "brand", "category", "price", "cost", "stock"], PRODUCTS);
    seeded = true;
  } catch {
    // Sample data must never fail a request; retry on the next one.
    seeded = false;
  }
}

/**
 * Seed de um tenant novo (cadastro): os mesmos profissionais, serviços e
 * produtos de exemplo do piloto, mas com o tenant_id do novo tenant e ids
 * próprios (autoincremento). O tenant piloto ("default") continua sendo
 * semeado por ensureSeeded; tenants novos nunca passam por ele, porque o
 * seed global só insere quando a tabela está vazia no D1 inteiro.
 * Idempotente: se o tenant já tem profissionais, não faz nada.
 */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM staff WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, email, title, color] of STAFF) {
    await run(
      "INSERT INTO staff (tenant_id, name, email, title, color) VALUES (?, ?, ?, ?, ?)",
      [tenant, name, email, title, color],
    );
  }
  for (const [, name, description, duration, price, color, category] of SERVICES) {
    await run(
      "INSERT INTO services (tenant_id, name, description, duration, price, color, category) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, description, duration, price, color, category],
    );
  }
  for (const [, name, brand, category, price, cost, stock] of PRODUCTS) {
    await run(
      "INSERT INTO products (tenant_id, name, brand, category, price, cost, stock) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, brand, category, price, cost, stock],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')",
    [tenant],
  );
}
