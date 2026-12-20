(function () {
  var phrases = [
    "Pour votre santé, évitez de manger gras, salée, sucret, et au buffet à volonté.",
    "Tout médicament peut exposé à des risques, parlez-en à votre pharmacien",
    "Faites attention à l'espace entre le quai et le marche pied, en décendant.",
    "Attention à l'intevale entre le train et le quai",
    "Pour votre santé, mangez au moins 5 fruits et légumes par jours.",
    "Dispositif médicale",
    "Offre soumise à conditions.",
    "Voir conditions en magasin.",
    "Tous nos conseillers sont actuellement en ligne.",
    "Cet appel est susceptible d\u2019être enregistré.",
    "Attention, sol glissant.",
    "Prière de ne pas toucher.",
    "Pour votre santé, évitez de grignoter entre les repas.",
    "Pour votre santé, pratiquez une activité physique régulière.",
    "L\u2019abus d\u2019alcool est dangereux pour la santé. À consommer avec modération.",
  ];
  var isDesktop = Boolean(window.__TAURI_INTERNALS__);
  var chosen = isDesktop
    ? phrases[Math.floor(Math.random() * phrases.length)]
    : "Chargement de la ressource...";
  window.__mpLoadingPhrase = chosen;
  window.__mpBootStart = Date.now();

  var saved = null;
  try {
    saved = localStorage.getItem("mp-theme");
  } catch (e) {}
  var prefersDark =
    !window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches;
  var dark = saved === "dark" ? true : saved === "light" ? false : saved === "system" ? prefersDark : true;
  var root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.classList.toggle("light", !dark);
  root.setAttribute("data-theme", dark ? "dark" : "light");

  var el = document.getElementById("mp-boot-phrase");
  if (el) el.textContent = chosen;

  var show = function () {
    try {
      if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === "function") {
        window.__TAURI_INTERNALS__.invoke("show_main_window", { dark: dark });
      }
    } catch (e) {}
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(function () {
      requestAnimationFrame(show);
    });
  } else {
    show();
  }
})();
