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
  var chosen = phrases[Math.floor(Math.random() * phrases.length)];
  window.__mpLoadingPhrase = chosen;
  var el = document.getElementById("mp-boot-phrase");
  if (el) el.textContent = chosen;
})();
