import { useState, useCallback, useEffect } from "preact/hooks";
import { api, ApiError } from "../api";
import { ownerLogout } from "../lib/auth";
import { today } from "../lib/dates";
import type {
  Appointment, Client, Staff, Service, Product, BlockedSlot, Stats, PaginatedState,
  ClientLookup, StaffLookup, Mensagem, Settings, Folga, LembretesFila, RetornoCliente, Plano,
} from "../types";
import type { AppContextValue } from "../context";
import { friendlyMessage } from "../lib/friendly-message";

export function useAppState(isAgent: boolean, navigate: (to: string) => void): AppContextValue {
  const [stats, setStats] = useState<Stats>({ appointments: 0, clients: 0, staff: 0, services: 0, products: 0, today_appointments: 0, upcoming_appointments: 0, completed_appointments: 0, revenue: 0, low_stock_products: 0 });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Appointments
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [appointmentsPag, setAppointmentsPag] = useState<PaginatedState>({ page: 1, limit: 50, total: 0 });
  const [appointmentsSearch, setAppointmentsSearch] = useState("");
  const [appointmentsStatusFilter, setAppointmentsStatusFilter] = useState("");
  const [selectedAppointment, setSelectedAppointment] = useState<Appointment | null>(null);

  // Calendar
  const todayStr = today();
  const [calendarDate, setCalendarDate] = useState(todayStr);
  const [calendarAppointments, setCalendarAppointments] = useState<Appointment[]>([]);
  const [calendarBlocked, setCalendarBlocked] = useState<BlockedSlot[]>([]);

  // Clients
  const [clients, setClients] = useState<Client[]>([]);
  const [clientsPag, setClientsPag] = useState<PaginatedState>({ page: 1, limit: 50, total: 0 });
  const [clientsSearch, setClientsSearch] = useState("");
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [selectedClientAppointments, setSelectedClientAppointments] = useState<Appointment[]>([]);

  // Staff, Services
  const [staffMembers, setStaffMembers] = useState<Staff[]>([]);
  const [services, setServices] = useState<Service[]>([]);

  // Products
  const [products, setProducts] = useState<Product[]>([]);
  const [productsPag, setProductsPag] = useState<PaginatedState>({ page: 1, limit: 50, total: 0 });
  const [productsSearch, setProductsSearch] = useState("");

  // Lookups
  const [clientLookup, setClientLookup] = useState<ClientLookup[]>([]);
  const [staffLookup, setStaffLookup] = useState<StaffLookup[]>([]);

  // Mensagens por WhatsApp
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);

  // Configurações da barbearia
  const [settings, setSettings] = useState<Settings | null>(null);
  const [folgas, setFolgas] = useState<Folga[]>([]);

  // Fila de WhatsApp MANUAL + retenção (fase 3)
  const [lembretes, setLembretes] = useState<LembretesFila | null>(null);
  const [retorno, setRetorno] = useState<RetornoCliente[]>([]);
  const [retornoDias, setRetornoDias] = useState(30);

  // Plano da barbearia: uso do mês, teto e estado (soft-paywall)
  const [plano, setPlano] = useState<Plano | null>(null);

  // ── Fetch helpers ──

  const fetchStats = useCallback(async () => {
    const data = await api<Stats>("GET", "/api/stats");
    setStats(data);
  }, []);

  const fetchAppointments = useCallback(async (pag: PaginatedState, search: string, status: string) => {
    const params = new URLSearchParams({ page: String(pag.page), limit: String(pag.limit) });
    if (search) params.set("search", search);
    if (status) params.set("status", status);
    const data = await api<{ appointments: Appointment[]; total: number }>("GET", `/api/appointments?${params}`);
    setAppointments(data.appointments);
    setAppointmentsPag((prev) => ({ ...prev, total: data.total }));
  }, []);

  const fetchCalendar = useCallback(async (date: string) => {
    const data = await api<{ appointments: Appointment[]; blocked_slots: BlockedSlot[] }>("GET", `/api/calendar?start=${date}&end=${date}`);
    setCalendarAppointments(data.appointments);
    setCalendarBlocked(data.blocked_slots);
  }, []);

  const fetchClients = useCallback(async (pag: PaginatedState, search: string) => {
    const params = new URLSearchParams({ page: String(pag.page), limit: String(pag.limit) });
    if (search) params.set("search", search);
    const data = await api<{ clients: Client[]; total: number }>("GET", `/api/clients?${params}`);
    setClients(data.clients);
    setClientsPag((prev) => ({ ...prev, total: data.total }));
  }, []);

  const fetchStaff = useCallback(async () => {
    const data = await api<{ staff: Staff[] }>("GET", "/api/staff");
    setStaffMembers(data.staff);
  }, []);

  const fetchServices = useCallback(async () => {
    const data = await api<{ services: Service[] }>("GET", "/api/services");
    setServices(data.services);
  }, []);

  const fetchProducts = useCallback(async (pag: PaginatedState, search: string) => {
    const params = new URLSearchParams({ page: String(pag.page), limit: String(pag.limit) });
    if (search) params.set("search", search);
    const data = await api<{ products: Product[]; total: number }>("GET", `/api/products?${params}`);
    setProducts(data.products);
    setProductsPag((prev) => ({ ...prev, total: data.total }));
  }, []);

  const fetchLookups = useCallback(async () => {
    const [c, s] = await Promise.all([
      api<{ clients: ClientLookup[] }>("GET", "/api/clients/all"),
      api<{ staff: StaffLookup[] }>("GET", "/api/staff/all"),
    ]);
    setClientLookup(c.clients);
    setStaffLookup(s.staff);
  }, []);

  const fetchMensagens = useCallback(async () => {
    const data = await api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens");
    setMensagens(data.mensagens);
  }, []);

  const fetchSettings = useCallback(async () => {
    const data = await api<{ settings: Settings }>("GET", "/api/settings");
    setSettings(data.settings);
  }, []);

  const fetchFolgas = useCallback(async () => {
    const data = await api<{ folgas: Folga[] }>("GET", "/api/settings/folgas");
    setFolgas(data.folgas);
  }, []);

  const fetchLembretes = useCallback(async () => {
    const data = await api<LembretesFila>("GET", "/api/lembretes");
    setLembretes(data);
  }, []);

  const fetchRetorno = useCallback(async () => {
    const data = await api<{ retorno_dias: number; clientes: RetornoCliente[] }>("GET", "/api/retencao/retorno");
    setRetorno(data.clientes);
    setRetornoDias(data.retorno_dias);
  }, []);

  const fetchPlano = useCallback(async () => {
    const data = await api<{ plano: Plano }>("GET", "/api/plano");
    setPlano(data.plano);
  }, []);

  // ── Initial load ──

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        await Promise.all([
          fetchStats(),
          fetchAppointments(appointmentsPag, "", ""),
          fetchCalendar(calendarDate),
          fetchClients(clientsPag, ""),
          fetchStaff(),
          fetchServices(),
          fetchProducts(productsPag, ""),
          fetchLookups(),
          fetchMensagens(),
          fetchSettings(),
          fetchFolgas(),
          fetchLembretes().catch(() => setLembretes(null)),
          fetchRetorno().catch(() => setRetorno([])),
          fetchPlano().catch(() => setPlano(null)),
        ]);
      } catch (err) {
        setError(friendlyMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchAppointments(appointmentsPag, appointmentsSearch, appointmentsStatusFilter).catch((err) => setError(friendlyMessage(err)));
  }, [appointmentsPag.page, appointmentsSearch, appointmentsStatusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchCalendar(calendarDate).catch((err) => setError(friendlyMessage(err)));
  }, [calendarDate]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchClients(clientsPag, clientsSearch).catch((err) => setError(friendlyMessage(err)));
  }, [clientsPag.page, clientsSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchProducts(productsPag, productsSearch).catch((err) => setError(friendlyMessage(err)));
  }, [productsPag.page, productsSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Appointments CRUD ──

  const setAppointmentsPage = useCallback((page: number) => setAppointmentsPag((p) => ({ ...p, page })), []);

  const addAppointment = useCallback(async (data: {
    client_id: number; staff_id?: number | null; scheduled_date: string;
    start_time?: string; notes?: string; is_recurring?: number; recurrence_interval?: string; service_ids?: number[];
    allow_conflict?: boolean;
  }) => {
    try {
      await api("POST", "/api/appointments", data);
    } catch (err) {
      // Pausa do plano: atualiza o aviso do painel junto com o erro.
      // Limite do grátis: em vez de só recusar, leva para a tela do plano,
      // onde está o botão de upgrade.
      if (err instanceof ApiError && err.status === 402) {
        fetchPlano().catch(() => {});
        navigate("/plano");
      }
      throw err;
    }
    await fetchAppointments(appointmentsPag, appointmentsSearch, appointmentsStatusFilter);
    await Promise.all([
      fetchStats(),
      fetchCalendar(calendarDate),
      ...(selectedClient?.id === data.client_id
        ? [api<{ client: Client; appointments: Appointment[] }>("GET", `/api/clients/${data.client_id}`).then((res) => {
            setSelectedClient(res.client);
            setSelectedClientAppointments(res.appointments);
          })]
        : []),
    ]);
  }, [appointmentsPag, appointmentsSearch, appointmentsStatusFilter, selectedClient, calendarDate, fetchAppointments, fetchStats, fetchCalendar, fetchPlano]);

  const updateAppointment = useCallback(async (id: number, data: Partial<Appointment> & { allow_conflict?: boolean }) => {
    await api("PUT", `/api/appointments/${id}`, data);
    if (data.status === "completed") fetchPlano().catch(() => {});
    await fetchAppointments(appointmentsPag, appointmentsSearch, appointmentsStatusFilter);
    if (selectedAppointment && selectedAppointment.id === id) {
      const res = await api<{ appointment: Appointment }>("GET", `/api/appointments/${id}`);
      setSelectedAppointment(res.appointment);
    }
    await Promise.all([fetchStats(), fetchCalendar(calendarDate)]);
  }, [appointmentsPag, appointmentsSearch, appointmentsStatusFilter, selectedAppointment, calendarDate, fetchAppointments, fetchStats, fetchCalendar, fetchPlano]);

  const deleteAppointment = useCallback(async (id: number) => {
    await api("DELETE", `/api/appointments/${id}`);
    if (selectedAppointment && selectedAppointment.id === id) { setSelectedAppointment(null); navigate("/appointments"); }
    await fetchAppointments(appointmentsPag, appointmentsSearch, appointmentsStatusFilter);
    await Promise.all([fetchStats(), fetchCalendar(calendarDate)]);
  }, [appointmentsPag, appointmentsSearch, appointmentsStatusFilter, selectedAppointment, calendarDate, navigate, fetchAppointments, fetchStats, fetchCalendar]);

  const selectAppointment = useCallback(async (id: number | null) => {
    if (id === null) { setSelectedAppointment(null); return; }
    const res = await api<{ appointment: Appointment }>("GET", `/api/appointments/${id}`);
    setSelectedAppointment(res.appointment);
  }, []);

  const addAppointmentNote = useCallback(async (aptId: number, content: string) => {
    await api("POST", `/api/appointments/${aptId}/notes`, { content });
    const res = await api<{ appointment: Appointment }>("GET", `/api/appointments/${aptId}`);
    setSelectedAppointment(res.appointment);
  }, []);

  const deleteAppointmentNote = useCallback(async (noteId: number) => {
    await api("DELETE", `/api/notes/${noteId}`);
    if (selectedAppointment) {
      const res = await api<{ appointment: Appointment }>("GET", `/api/appointments/${selectedAppointment.id}`);
      setSelectedAppointment(res.appointment);
    }
  }, [selectedAppointment]);

  // ── Calendar / Blocked Slots ──

  const addBlockedSlot = useCallback(async (data: { staff_id: number; blocked_date: string; start_time: string; end_time: string; reason?: string; allow_conflict?: boolean }) => {
    await api("POST", "/api/blocked-slots", data);
    await fetchCalendar(calendarDate);
  }, [calendarDate, fetchCalendar]);

  const deleteBlockedSlot = useCallback(async (id: number) => {
    await api("DELETE", `/api/blocked-slots/${id}`);
    await fetchCalendar(calendarDate);
  }, [calendarDate, fetchCalendar]);

  // ── Clients CRUD ──

  const setClientsPage = useCallback((page: number) => setClientsPag((p) => ({ ...p, page })), []);

  const addClient = useCallback(async (data: Partial<Client>) => {
    await api("POST", "/api/clients", data);
    await fetchClients(clientsPag, clientsSearch);
    await Promise.all([fetchStats(), fetchLookups()]);
  }, [clientsPag, clientsSearch, fetchClients, fetchStats, fetchLookups]);

  const updateClient = useCallback(async (id: number, data: Partial<Client>) => {
    await api("PUT", `/api/clients/${id}`, data);
    await fetchClients(clientsPag, clientsSearch);
    await fetchLookups();
    if (selectedClient && selectedClient.id === id) {
      const res = await api<{ client: Client; appointments: Appointment[] }>("GET", `/api/clients/${id}`);
      setSelectedClient(res.client);
      setSelectedClientAppointments(res.appointments);
    }
  }, [clientsPag, clientsSearch, selectedClient, fetchClients, fetchLookups]);

  const deleteClient = useCallback(async (id: number) => {
    await api("DELETE", `/api/clients/${id}`);
    if (selectedClient && selectedClient.id === id) {
      setSelectedClient(null);
      setSelectedClientAppointments([]);
      navigate("/clients");
    }
    await fetchClients(clientsPag, clientsSearch);
    await Promise.all([fetchStats(), fetchLookups()]);
  }, [clientsPag, clientsSearch, selectedClient, navigate, fetchClients, fetchStats, fetchLookups]);

  const selectClient = useCallback(async (id: number | null) => {
    if (id === null) { setSelectedClient(null); setSelectedClientAppointments([]); return; }
    const res = await api<{ client: Client; appointments: Appointment[] }>("GET", `/api/clients/${id}`);
    setSelectedClient(res.client);
    setSelectedClientAppointments(res.appointments);
  }, []);

  // ── Staff CRUD ──

  const addStaff = useCallback(async (data: Partial<Staff>) => {
    await api("POST", "/api/staff", data);
    await fetchStaff();
    await Promise.all([fetchStats(), fetchLookups()]);
  }, [fetchStaff, fetchStats, fetchLookups]);

  const updateStaff = useCallback(async (id: number, data: Partial<Staff>) => {
    await api("PUT", `/api/staff/${id}`, data);
    await fetchStaff();
    await fetchLookups();
  }, [fetchStaff, fetchLookups]);

  const deleteStaff = useCallback(async (id: number) => {
    await api("DELETE", `/api/staff/${id}`);
    await fetchStaff();
    await Promise.all([fetchStats(), fetchLookups()]);
  }, [fetchStaff, fetchStats, fetchLookups]);

  // ── Services CRUD ──

  const addService = useCallback(async (data: Partial<Service>) => {
    await api("POST", "/api/services", data);
    await fetchServices();
    await fetchStats();
  }, [fetchServices, fetchStats]);

  const updateService = useCallback(async (id: number, data: Partial<Service>) => {
    await api("PUT", `/api/services/${id}`, data);
    await fetchServices();
  }, [fetchServices]);

  const deleteService = useCallback(async (id: number) => {
    await api("DELETE", `/api/services/${id}`);
    await fetchServices();
    await fetchStats();
  }, [fetchServices, fetchStats]);

  // ── Products CRUD ──

  const setProductsPage = useCallback((page: number) => setProductsPag((p) => ({ ...p, page })), []);

  const addProduct = useCallback(async (data: Partial<Product>) => {
    await api("POST", "/api/products", data);
    await fetchProducts(productsPag, productsSearch);
    await fetchStats();
  }, [productsPag, productsSearch, fetchProducts, fetchStats]);

  const updateProduct = useCallback(async (id: number, data: Partial<Product>) => {
    await api("PUT", `/api/products/${id}`, data);
    await Promise.all([fetchProducts(productsPag, productsSearch), fetchStats()]);
  }, [productsPag, productsSearch, fetchProducts, fetchStats]);

  const deleteProduct = useCallback(async (id: number) => {
    await api("DELETE", `/api/products/${id}`);
    await fetchProducts(productsPag, productsSearch);
    await fetchStats();
  }, [productsPag, productsSearch, fetchProducts, fetchStats]);

  // ── Mensagens por WhatsApp ──

  const createMensagem = useCallback(async (data: { mensagem: string; agendar_para?: string; client_ids?: number[] }) => {
    await api("POST", "/api/mensagens", data);
    await fetchMensagens();
  }, [fetchMensagens]);

  const markEnvioEnviado = useCallback(async (mensagemId: number, envioId: number) => {
    await api("POST", `/api/mensagens/${mensagemId}/envios/${envioId}/enviado`, {});
    await fetchMensagens();
  }, [fetchMensagens]);

  const deleteMensagem = useCallback(async (id: number) => {
    await api("DELETE", `/api/mensagens/${id}`);
    await fetchMensagens();
  }, [fetchMensagens]);

  // ── Configurações ──

  const saveSettings = useCallback(async (data: Partial<Settings>) => {
    const res = await api<{ settings: Settings }>("PUT", "/api/settings", data);
    setSettings(res.settings);
  }, []);

  const addFolga = useCallback(async (staffId: number, diaSemana: number) => {
    await api("POST", "/api/settings/folgas", { staff_id: staffId, dia_semana: diaSemana });
    await fetchFolgas();
  }, [fetchFolgas]);

  const deleteFolga = useCallback(async (id: number) => {
    await api("DELETE", `/api/settings/folgas/${id}`);
    await fetchFolgas();
  }, [fetchFolgas]);

  // ── Fila de WhatsApp MANUAL + retenção (fase 3) ──

  const markLembreteEnviado = useCallback(async (id: number) => {
    await api("POST", `/api/lembretes/${id}/enviado`, {});
    await Promise.all([fetchLembretes(), fetchAppointments(appointmentsPag, appointmentsSearch, appointmentsStatusFilter)]);
  }, [fetchLembretes, fetchAppointments, appointmentsPag, appointmentsSearch, appointmentsStatusFilter]);

  const gerarLembretes = useCallback(async () => {
    await api("POST", "/api/lembretes/gerar", {});
    await fetchLembretes();
  }, [fetchLembretes]);

  const confirmarSinal = useCallback(async (appointmentId: number) => {
    await api("POST", `/api/appointments/${appointmentId}/sinal-confirmado`, {});
    if (selectedAppointment && selectedAppointment.id === appointmentId) {
      const res = await api<{ appointment: Appointment }>("GET", `/api/appointments/${appointmentId}`);
      setSelectedAppointment(res.appointment);
    }
  }, [selectedAppointment]);

  // Cortesia do clube: só o dono aplica, depois de conferir quem é o assinante.
  const aplicarCortesiaClube = useCallback(async (appointmentId: number) => {
    await api("POST", `/api/appointments/${appointmentId}/cortesia-clube`, {});
    if (selectedAppointment && selectedAppointment.id === appointmentId) {
      const res = await api<{ appointment: Appointment }>("GET", `/api/appointments/${appointmentId}`);
      setSelectedAppointment(res.appointment);
    }
  }, [selectedAppointment]);

  const venderProduto = useCallback(async (appointmentId: number, data: { produto_id: number; quantidade: number; forma_pagamento: string }) => {
    await api("POST", `/api/appointments/${appointmentId}/vendas`, data);
    if (selectedAppointment && selectedAppointment.id === appointmentId) {
      const res = await api<{ appointment: Appointment }>("GET", `/api/appointments/${appointmentId}`);
      setSelectedAppointment(res.appointment);
    }
    await Promise.all([fetchProducts(productsPag, productsSearch), fetchStats()]);
  }, [selectedAppointment, fetchProducts, productsPag, productsSearch, fetchStats]);

  const registrarClubePagamento = useCallback(async (clientId: number, data: { forma_pagamento: string; valor?: number }) => {
    await api("POST", `/api/clients/${clientId}/clube-pagamento`, data);
  }, []);

  const logout = useCallback(() => {
    ownerLogout();
    // Conta por e-mail/Google volta à landing; PIN do piloto usa /login.
    window.location.href = "/";
  }, []);

  return {
    navigate, logout, isAgent, stats,
    appointments, appointmentsPag, setAppointmentsPage, appointmentsSearch, setAppointmentsSearch,
    appointmentsStatusFilter, setAppointmentsStatusFilter,
    addAppointment, updateAppointment, deleteAppointment,
    selectedAppointment, selectAppointment, addAppointmentNote, deleteAppointmentNote,
    calendarAppointments, calendarBlocked, calendarDate, setCalendarDate,
    addBlockedSlot, deleteBlockedSlot,
    clients, clientsPag, setClientsPage, clientsSearch, setClientsSearch,
    addClient, updateClient, deleteClient,
    selectedClient, selectedClientAppointments, selectClient,
    staffMembers, addStaff, updateStaff, deleteStaff,
    services, addService, updateService, deleteService,
    products, productsPag, setProductsPage, productsSearch, setProductsSearch,
    addProduct, updateProduct, deleteProduct,
    clientLookup, staffLookup,
    mensagens, createMensagem, markEnvioEnviado, deleteMensagem,
    settings, saveSettings, folgas, addFolga, deleteFolga,
    lembretes, fetchLembretes, markLembreteEnviado, gerarLembretes,
    retorno, retornoDias, fetchRetorno,
    confirmarSinal, aplicarCortesiaClube, venderProduto, registrarClubePagamento,
    plano, fetchPlano,
    loading, error, setError,
  };
}
