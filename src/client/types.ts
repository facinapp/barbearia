export type View = "dashboard" | "calendar" | "appointments" | "clients" | "staff" | "services" | "messages" | "settings" | "login";

export type AppointmentStatus = "booked" | "confirmed" | "in_progress" | "completed" | "cancelled" | "no_show";

export interface Appointment {
  id: number;
  identifier: string;
  client_id: number;
  staff_id: number | null;
  status: AppointmentStatus;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  total_price: number;
  forma_pagamento?: string;
  comissao_valor?: number;
  notes: string;
  is_recurring: number;
  recurrence_interval: string;
  client_name?: string;
  client_phone?: string;
  staff_name?: string | null;
  staff_color?: string | null;
  service_names?: string | null;
  latest_note?: string | null;
  appointment_services?: AppointmentService[];
  appointment_notes?: AppointmentNote[];
  created_at: string;
  updated_at: string;
}

export interface AppointmentService {
  id: number;
  appointment_id: number;
  service_id: number;
  service_name?: string;
  price: number;
  duration: number;
}

export interface AppointmentNote {
  id: number;
  appointment_id: number;
  content: string;
  created_at: string;
}

export interface Client {
  id: number;
  name: string;
  email: string;
  phone: string;
  notes: string;
  appointment_count?: number;
  created_at: string;
  updated_at: string;
}

export interface Staff {
  id: number;
  name: string;
  email: string;
  phone: string;
  title: string;
  color: string;
  active: number;
  comissao_percent?: number;
  appointment_count?: number;
  completed_appointment_count?: number;
  completed_service_value?: number;
  created_at: string;
}

export interface Service {
  id: number;
  name: string;
  description: string;
  duration: number;
  price: number;
  color: string;
  category: string;
  active: number;
  created_at: string;
}

export interface BlockedSlot {
  id: number;
  staff_id: number;
  staff_name?: string;
  blocked_date: string;
  start_time: string;
  end_time: string;
  reason: string;
  created_at: string;
}

export interface Product {
  id: number;
  name: string;
  brand: string;
  category: string;
  sku: string;
  price: number;
  cost: number;
  stock: number;
  low_stock_alert: number;
  created_at: string;
  updated_at: string;
}

export interface Stats {
  appointments: number;
  clients: number;
  staff: number;
  services: number;
  products: number;
  today_appointments: number;
  upcoming_appointments: number;
  completed_appointments: number;
  revenue: number;
  low_stock_products: number;
}

export interface PaginatedState {
  page: number;
  limit: number;
  total: number;
}

export interface ClientLookup {
  id: number;
  name: string;
}

/** Um envio de mensagem por WhatsApp para um cliente. */
export interface MensagemEnvio {
  id: number;
  client_id: number;
  client_name: string;
  client_phone: string;
  status: string;
  enviado_em: string;
}

/** Mensagem salva para disparo manual via wa.me (o app nunca envia sozinho). */
export interface Mensagem {
  id: number;
  mensagem: string;
  agendar_para: string;
  status: string;
  created_at: string;
  envios: MensagemEnvio[];
}

export interface StaffLookup {
  id: number;
  name: string;
  color: string;
}

/** Configurações da barbearia (tela Configurações). Dia 0 = domingo. */
export interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

export interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
}

/** Folga fixa de um profissional num dia da semana (0 = domingo). */
export interface Folga {
  id: number;
  staff_id: number;
  staff_name: string;
  dia_semana: number;
}

/** Formas de pagamento aceitas ao concluir um atendimento. */
export const FORMAS_PAGAMENTO = [
  { valor: "pix", rotulo: "Pix" },
  { valor: "dinheiro", rotulo: "Dinheiro" },
  { valor: "cartao", rotulo: "Cartão" },
] as const;
