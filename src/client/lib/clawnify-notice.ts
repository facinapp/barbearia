// Dispensa do "clone notice" da Clawnify (@clawnify/app).
//
// O AppNav da lib mostra, em cópia self-hosted (fora de clawnify.com),
// um diálogo "You're running your own copy of Salon" + um card
// "Built on Clawnify" com upsell da Clawnify. A lib só abre o diálogo /
// mostra o card se as chaves abaixo NÃO estiverem marcadas no
// localStorage — exatamente o que o clique em "Continue to Salon" / no
// X grava. O piloto facin é produto próprio (base MIT) e o dono da
// barbearia não pode ver upsell de terceiros: marcamos as duas chaves
// antes de qualquer render, usando o próprio mecanismo de dispensa da
// lib — sem editar node_modules e sem forkar a lib.
//
// A leitura das chaves acontece num useEffect da lib (depois do mount,
// após o probe assíncrono de self-hosted), por isso basta marcá-las
// antes do render() em main.tsx; o script inline no index.html faz o
// mesmo ainda antes, como garantia extra. Ver também o reforço
// secundário em styles.css (.cn-clone-dialog, .cn-clone-card).
export const CLAWNIFY_NOTICE_SEEN_KEY = "clawnify_clone_notice_seen";
export const CLAWNIFY_NOTICE_CARD_KEY = "clawnify_clone_card_dismissed";

export function dismissClawnifyNotice(
  storage?: Pick<Storage, "setItem">,
): void {
  const store =
    storage ??
    (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!store) return;
  try {
    store.setItem(CLAWNIFY_NOTICE_SEEN_KEY, "1");
    store.setItem(CLAWNIFY_NOTICE_CARD_KEY, "1");
  } catch {
    // localStorage indisponível (ex.: modo privado restrito) — o CSS em
    // styles.css é o reforço secundário nesse caso.
  }
}
