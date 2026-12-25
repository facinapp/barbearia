import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type {
  Appointment, Client, Staff, Service, Product, BlockedSlot, Stats, PaginatedState,
  ClientLookup, StaffLookup, Mensagem, Settings, Folga, LembretesFila, RetornoCliente, Plano,
} from "./types";

export interface AppContextValue {
  navigate: (to: string) => void;
  logout: () => void;
  isAgent: boolean;
  stats: Stats;

  // Appointments
  appointments: Appointment[];
  appointmentsPag: PaginatedState;
  setAppointmentsPage: (page: number) => void;
  appointmentsSearch: string;
  setAppointmentsSearch: (s: string) => void;
  appointmentsStatusFilter: string;
  setAppointmentsStatusFilter: (s: string) => void;
  addAppointment: (data: {
    client_id: number;
    staff_id?: number | null;
    scheduled_date: string;
    start_time?: string;
    notes?: string;
    is_recurring?: number;
    recurrence_interval?: string;
    service_ids?: number[];
    allow_conflict?: boolean;
  }) => Promise<void>;
  updateAppointment: (id: number, data: Partial<Appointment> & { allow_conflict?: boolean }) => Promise<void>;
  deleteAppointment: (id: number) => Promise<void>;

  // Appointment detail
  selectedAppointment: Appointment | null;
  selectAppointment: (id: number | null) => Promise<void>;
  addAppointmentNote: (aptId: number, content: string) => Promise<void>;
  deleteAppointmentNote: (noteId: number) => Promise<void>;

  // Calendar
  calendarAppointments: Appointment[];
  calendarBlocked: BlockedSlot[];
  calendarDate: string;
  setCalendarDate: (date: string) => void;
  addBlockedSlot: (data: { staff_id: number; blocked_date: string; start_time: string; end_time: string; reason?: string; allow_conflict?: boolean }) => Promise<void>;
  deleteBlockedSlot: (id: number) => Promise<void>;

  // Clients
  clients: Client[];
  clientsPag: PaginatedState;
  setClientsPage: (page: number) => void;
  clientsSearch: string;
  setClientsSearch: (s: string) => void;
  addClient: (data: Partial<Client>) => Promise<void>;
  updateClient: (id: number, data: Partial<Client>) => Promise<void>;
  deleteClient: (id: number) => Promise<void>;
  selectedClient: Client | null;
  selectedClientAppointments: Appointment[];
  selectClient: (id: number | null) => Promise<void>;

  // Staff
  staffMembers: Staff[];
  addStaff: (data: Partial<Staff>) => Promise<void>;
  updateStaff: (id: number, data: Partial<Staff>) => Promise<void>;
  deleteStaff: (id: number) => Promise<void>;

  // Services
  services: Service[];
  addService: (data: Partial<Service>) => Promise<void>;
  updateService: (id: number, data: Partial<Service>) => Promise<void>;
  deleteService: (id: number) => Promise<void>;

  // Products
  products: Product[];
  productsPag: PaginatedState;
  setProductsPage: (page: number) => void;
  productsSearch: string;
  setProductsSearch: (s: string) => void;
  addProduct: (data: Partial<Product>) => Promise<void>;
  updateProduct: (id: number, data: Partial<Product>) => Promise<void>;
  deleteProduct: (id: number) => Promise<void>;

  // Lookups
  clientLookup: ClientLookup[];
  staffLookup: StaffLookup[];

  // Mensagens por WhatsApp (disparo manual via wa.me)
  mensagens: Mensagem[];
  createMensagem: (data: { mensagem: string; agendar_para?: string; client_ids?: number[] }) => Promise<void>;
  markEnvioEnviado: (mensagemId: number, envioId: number) => Promise<void>;
  deleteMensagem: (id: number) => Promise<void>;

  // Configurações da barbearia
  settings: Settings | null;
  saveSettings: (data: Partial<Settings>) => Promise<void>;
  folgas: Folga[];
  addFolga: (staffId: number, diaSemana: number) => Promise<void>;
  deleteFolga: (id: number) => Promise<void>;

  // Fila de WhatsApp MANUAL (confirmação + lembretes) e retenção
  lembretes: LembretesFila | null;
  fetchLembretes: () => Promise<void>;
  markLembreteEnviado: (id: number) => Promise<void>;
  gerarLembretes: () => Promise<void>;
  retorno: RetornoCliente[];
  retornoDias: number;
  fetchRetorno: () => Promise<void>;
  confirmarSinal: (appointmentId: number) => Promise<void>;
  aplicarCortesiaClube: (appointmentId: number) => Promise<void>;
  venderProduto: (appointmentId: number, data: { produto_id: number; quantidade: number; forma_pagamento: string }) => Promise<void>;
  registrarClubePagamento: (clientId: number, data: { forma_pagamento: string; valor?: number }) => Promise<void>;

  // Plano da barbearia (uso do mês, teto, carência). Sem cobrança automática.
  plano: Plano | null;
  fetchPlano: () => Promise<void>;

  loading: boolean;
  error: string | null;
  setError: (msg: string | null) => void;
}

export const AppContext = createContext<AppContextValue>(null!);

export function useApp() {
  return useContext(AppContext);
}
