// Política de Privacidade pública do facin.app — GET /privacidade.
//
// 100% pública por construção:
// - vive fora de /api/*, e o guarda do dono em index.ts só cobre /api/*.
// Servida pelo Worker (HTML no corpo da resposta, sem JS do SPA) — por
// isso o wrangler.toml inclui "/privacidade" no run_worker_first; sem
// isso o SPA fallback serviria o index.html e a política não estaria no
// HTML. É a URL que o Google pede na tela de consentimento OAuth.

export const PRIVACIDADE_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Política de Privacidade e Termos de Uso · facin.app</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: #fafaf7;
    color: #1c1917;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    line-height: 1.6;
  }
  main { max-width: 40rem; margin: 0 auto; padding: 2.5rem 1.25rem 3rem; }
  .marca {
    font-size: 1.5rem;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #15803d;
    margin: 0;
  }
  h1 { font-size: 1.75rem; line-height: 1.25; letter-spacing: -0.02em; margin: 1.5rem 0 0.5rem; }
  h2 { font-size: 1.125rem; margin: 2rem 0 0.5rem; color: #15803d; }
  p, li { margin: 0.5rem 0; }
  ul { padding-left: 1.25rem; }
  a { color: #15803d; }
  .voltar { display: inline-block; margin-top: 2.5rem; font-weight: 600; text-decoration: none; }
  footer { margin-top: 2.5rem; padding-top: 1rem; border-top: 1px solid #e7e5e4; color: #78716c; font-size: 0.875rem; }
</style>
</head>
<body>
<main>
  <p class="marca">facin.app</p>
  <h1>Política de Privacidade</h1>
  <p>O facin.app para barbearias (barbearia.facin.app) é um aplicativo de agendamento e gestão para barbearias. Cada barbearia tem a sua conta, separada das outras.</p>

  <h2>Dados que coletamos</h2>
  <ul>
    <li><strong>Do cliente final</strong>, que agenda um horário: nome, telefone, agendamentos e serviços escolhidos.</li>
    <li><strong>Do dono da barbearia:</strong> nome, e-mail e a senha (guardada só de forma cifrada, nunca em texto); quando entra com a conta Google, o nome e o e-mail da conta Google. Também os dados da barbearia que ele cadastra: nome, WhatsApp, endereço, serviços, profissionais e o caixa.</li>
  </ul>

  <h2>Para que usamos os dados</h2>
  <p>Usamos os dados para o agendamento, os lembretes, o acesso à conta da barbearia e para contar o uso do plano (quantos agendamentos foram concluídos no mês).</p>

  <h2>Compartilhamento</h2>
  <p>Não vendemos os seus dados nem os compartilhamos com terceiros. Só o necessário para o aplicativo funcionar:</p>
  <ul>
    <li><strong>Cloudflare</strong>, onde o aplicativo e o banco de dados ficam hospedados;</li>
    <li><strong>Google</strong>, só quando o dono escolhe entrar com a conta Google;</li>
    <li><strong>thelinkpays</strong>, que cobra a assinatura: recebe o identificador da conta da barbearia e o número de agendamentos do mês, para saber o plano e o limite. Os dados de pagamento ficam com o thelinkpays e não passam pelo facin.app. Os dados dos clientes da barbearia não são enviados.</li>
  </ul>

  <h2>Assinatura e cobrança</h2>
  <p>O facin.app tem um plano grátis, com limite de agendamentos concluídos por mês, e um plano pago por assinatura. A assinatura é vendida e cobrada pelo <strong>thelinkpays</strong> (thelinkpays.com), que cuida do pagamento, da renovação e do cancelamento. O preço e o limite do plano grátis são os mostrados na página da assinatura no thelinkpays. Quando o limite do grátis é atingido, a agenda já marcada, o caixa e os dados continuam acessíveis; só novos agendamentos ficam pausados até virar o mês ou até assinar o plano pago.</p>

  <h2>Exclusão dos dados</h2>
  <p>O dono da barbearia pode pedir a exclusão dos dados da barbearia dele pelo contato abaixo. O cliente final pode pedir à barbearia, ou a nós, a exclusão dos dados dele. Cancelar a assinatura no thelinkpays não apaga os dados: para isso, peça a exclusão.</p>

  <h2>Contato</h2>
  <p><a href="mailto:usefacin@gmail.com">usefacin@gmail.com</a></p>

  <a class="voltar" href="/">← Voltar para o início</a>
  <footer>
    <p>facin.app · contato: usefacin@gmail.com<br>Atualizado em 20/12/2026.</p>
  </footer>
</main>
</body>
</html>`;

export function registerPrivacidadeRoute(app: any) {
  app.get("/privacidade", (c: any) => c.html(PRIVACIDADE_HTML, 200));
}
